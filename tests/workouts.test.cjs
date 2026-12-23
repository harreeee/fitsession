// Isolated tests for the workout library, assignments and weight logs (synthetic data only).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');

let db;
const u = {
  admin: crypto.randomUUID(),
  pt: crypto.randomUUID(),
  coach: crypto.randomUUID(),
  marketing: crypto.randomUUID(),
  client: crypto.randomUUID(),
  client2: crypto.randomUUID(),
};
const c1 = crypto.randomUUID();
const c2 = crypto.randomUUID();
let exerciseId;
let templateId;
let ptWorkout;
let selfWorkout;

async function root() {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub','',false)");
}
async function actor(id) {
  await root();
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  await db.exec('set role authenticated');
}
async function scalar(q, p = []) {
  return (await db.query(q, p)).rows[0]?.v;
}
async function rows(q, p = []) {
  return (await db.query(q, p)).rows;
}
async function items(workoutId) {
  await root();
  return rows('select id, exercise_name, sets from client_workout_items where client_workout_id=$1 order by position', [workoutId]);
}
const logArgs = (workoutId, sets, requestId = crypto.randomUUID()) => [
  'select public.log_workout_session($1,$2::jsonb,$3,$4) as v',
  [workoutId, JSON.stringify(sets), null, requestId],
];

before(async () => {
  db = new PGlite();
  await db.exec(fs.readFileSync('tests/base-schema.sql', 'utf8'));
  await db.exec("create or replace function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;");
  await db.exec(fs.readFileSync('supabase/migrations/20260907202306_core_booking_repair.sql', 'utf8'));
  await db.exec("create or replace function public.current_user_role() returns text language sql stable security definer set search_path='' as $$select role from public.profiles where id=auth.uid()$$;");
  await db.exec(fs.readFileSync('supabase/migrations/20261223120000_workout_library.sql', 'utf8'));
  const roles = { admin: 'admin', pt: 'trainer', coach: 'nutrition_coach', marketing: 'marketing_manager', client: 'client', client2: 'client' };
  for (const [k, id] of Object.entries(u)) await db.query('insert into profiles(id,role,full_name)values($1,$2,$3)', [id, roles[k], k]);
  await db.query("insert into clients(id,profile_id,full_name,qr_token)values($1,$2,'Client A','qr-a'),($3,$4,'Client B','qr-b')", [c1, u.client, c2, u.client2]);
});
after(async () => { await db?.close(); });

test('PT builds the library; coach can read and add to it', async () => {
  await actor(u.pt);
  exerciseId = await scalar("insert into workout_exercises(name,category,video_url) values('Test squat','legs','https://example.com/v') returning id as v");
  const second = await scalar("insert into workout_exercises(name) values('Test push-up') returning id as v");
  templateId = await scalar("insert into workout_templates(title,level) values('Full body A','beginner') returning id as v");
  await db.query('insert into workout_template_items(template_id,position,exercise_id,sets,reps) values($1,0,$2,3,$3),($1,1,$4,3,$5)', [templateId, exerciseId, '8-10', second, '12']);
  await actor(u.coach);
  assert.equal(await scalar('select count(*)::int as v from workout_template_items where template_id=$1', [templateId]), 2);
  await scalar("insert into workout_exercises(name) values('Test plank') returning id as v");
});

test('clients and other roles cannot see or edit the library', async () => {
  await actor(u.client);
  assert.equal(await scalar('select count(*)::int as v from workout_templates'), 0);
  assert.equal(await scalar('select count(*)::int as v from workout_exercises'), 0);
  await assert.rejects(db.query("insert into workout_exercises(name) values('Hack')"), /row-level security/);
  await actor(u.marketing);
  assert.equal(await scalar('select count(*)::int as v from workout_templates'), 0);
});

test('duplicate exercise names are rejected', async () => {
  await actor(u.pt);
  await assert.rejects(db.query("insert into workout_exercises(name) values(' goblet SQUAT ')"), /duplicate key/);
});

test('assigning copies the template; PT customises only the client copy', async () => {
  await actor(u.pt);
  ptWorkout = await scalar("select public.assign_workout_template($1,$2,'pt',null) as v", [c1, templateId]);
  await actor(u.coach);
  selfWorkout = await scalar("select public.assign_workout_template($1,$2,'self','Home day') as v", [c1, templateId]);
  const copy = await items(ptWorkout);
  assert.equal(copy.length, 2);
  assert.equal(copy[0].exercise_name, 'Test squat');
  await actor(u.pt);
  await db.query('update client_workout_items set sets=5, target_kg=20 where id=$1', [copy[0].id]);
  await root();
  assert.equal(await scalar('select sets as v from workout_template_items where template_id=$1 and position=0', [templateId]), 3);
  assert.equal((await items(ptWorkout))[0].sets, 5);
});

test('assign rejects bad mode and non-staff callers', async () => {
  await actor(u.pt);
  await assert.rejects(db.query("select public.assign_workout_template($1,$2,'group',null)", [c1, templateId]), /Mode must be/);
  await actor(u.client);
  await assert.rejects(db.query("select public.assign_workout_template($1,$2,'self',null)", [c1, templateId]), /Access denied|not allowed|permission/i);
});

test('client sees only their own assigned workouts', async () => {
  await actor(u.client);
  assert.equal(await scalar('select count(*)::int as v from client_workouts'), 2);
  assert.equal(await scalar('select count(*)::int as v from client_workout_items'), 4);
  await actor(u.client2);
  assert.equal(await scalar('select count(*)::int as v from client_workouts'), 0);
  assert.equal(await scalar('select count(*)::int as v from client_workout_items'), 0);
});

test('PT records weights for a PT workout; retry does not duplicate', async () => {
  const [squat] = await items(ptWorkout);
  const requestId = crypto.randomUUID();
  await actor(u.pt);
  const sets = [{ item_id: squat.id, set_no: 1, weight_kg: 20, reps: 10 }, { item_id: squat.id, set_no: 2, weight_kg: 22.5, reps: 8 }];
  const [q, p] = logArgs(ptWorkout, sets, requestId);
  const first = await scalar(q, p);
  const again = await scalar(q, p);
  assert.equal(first, again);
  await root();
  assert.equal(await scalar('select count(*)::int as v from workout_set_logs where session_id=$1', [first]), 2);
  assert.equal(await scalar('select logged_by::text as v from workout_sessions where id=$1', [first]), u.pt);
});

test('client cannot log a PT workout but can log a self workout', async () => {
  const [ptSquat] = await items(ptWorkout);
  const [selfSquat] = await items(selfWorkout);
  await actor(u.client);
  await assert.rejects(db.query(...logArgs(ptWorkout, [{ item_id: ptSquat.id, set_no: 1, weight_kg: 50, reps: 5 }])), /recorded by your trainer/);
  const id = await scalar(...logArgs(selfWorkout, [{ item_id: selfSquat.id, set_no: 1, weight_kg: 16, reps: 12 }]));
  assert.ok(id);
  assert.equal(await scalar('select count(*)::int as v from workout_set_logs'), 3);
});

test('another client cannot log or read these workouts', async () => {
  const [selfSquat] = await items(selfWorkout);
  await actor(u.client2);
  await assert.rejects(db.query(...logArgs(selfWorkout, [{ item_id: selfSquat.id, set_no: 1, weight_kg: 10, reps: 10 }])), /Workout not found/);
  assert.equal(await scalar('select count(*)::int as v from workout_set_logs'), 0);
  assert.equal(await scalar('select count(*)::int as v from workout_sessions'), 0);
});

test('invalid sets are rejected', async () => {
  const [ptSquat] = await items(ptWorkout);
  const [selfSquat] = await items(selfWorkout);
  await actor(u.pt);
  await assert.rejects(db.query(...logArgs(ptWorkout, [])), /at least one set/);
  await assert.rejects(db.query(...logArgs(ptWorkout, [{ item_id: ptSquat.id, set_no: 1, weight_kg: 5000, reps: 5 }])), /between 0 and 1000/);
  await assert.rejects(db.query(...logArgs(ptWorkout, [{ item_id: selfSquat.id, set_no: 1, weight_kg: 10, reps: 5 }])), /does not belong/);
});

test('direct writes to logs are blocked for everyone but the function', async () => {
  await actor(u.client);
  await assert.rejects(db.query("insert into workout_sessions(client_workout_id,client_id,mode,request_id) values($1,$2,'self',gen_random_uuid())", [selfWorkout, c1]), /permission denied|row-level security/);
  await actor(u.pt);
  await assert.rejects(db.query("insert into workout_sessions(client_workout_id,client_id,mode,request_id) values($1,$2,'pt',gen_random_uuid())", [ptWorkout, c1]), /permission denied|row-level security/);
});

test('archived workouts cannot be logged', async () => {
  const [ptSquat] = await items(ptWorkout);
  await actor(u.pt);
  await db.query("update client_workouts set status='archived' where id=$1", [ptWorkout]);
  await assert.rejects(db.query(...logArgs(ptWorkout, [{ item_id: ptSquat.id, set_no: 1, weight_kg: 10, reps: 10 }])), /Workout not found/);
});

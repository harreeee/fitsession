// Isolated tests for body weight, activity and goals (Release A part 1), synthetic data only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');

let db;
const u = {
  admin: crypto.randomUUID(),
  manager: crypto.randomUUID(),
  pt: crypto.randomUUID(),
  otherPt: crypto.randomUUID(),
  coach: crypto.randomUUID(),
  client: crypto.randomUUID(),
  client2: crypto.randomUUID(),
};
const c1 = crypto.randomUUID();
const c2 = crypto.randomUUID();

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
const addWeight = (clientId, by, source, kg = 80) =>
  db.query("insert into body_weight_entries(client_id,measured_at,weight_kg,source,recorded_by) values($1,now(),$2,$3,$4) returning id", [clientId, kg, source, by]);

before(async () => {
  db = new PGlite();
  await db.exec(fs.readFileSync('tests/base-schema.sql', 'utf8'));
  await db.exec("create or replace function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;");
  await db.exec(fs.readFileSync('supabase/migrations/20260907202306_core_booking_repair.sql', 'utf8'));
  await db.exec("create or replace function public.current_user_role() returns text language sql stable security definer set search_path='' as $$select role from public.profiles where id=auth.uid()$$;");
  await db.exec(fs.readFileSync('supabase/migrations/20261223140000_progress_tracking.sql', 'utf8'));
  const roles = { admin: 'admin', manager: 'manager', pt: 'trainer', otherPt: 'trainer', coach: 'nutrition_coach', client: 'client', client2: 'client' };
  for (const [k, id] of Object.entries(u)) await db.query('insert into profiles(id,role,full_name)values($1,$2,$3)', [id, roles[k], k]);
  await db.query("insert into clients(id,profile_id,full_name,qr_token,assigned_trainer_id,assigned_nutrition_coach_id)values($1,$2,'Client A','qr-a',$3,$4),($5,$6,'Client B','qr-b',null,null)", [c1, u.client, u.pt, u.coach, c2, u.client2]);
});
after(async () => { await db?.close(); });

test('client records, edits and deletes their own weight', async () => {
  await actor(u.client);
  const { rows } = await addWeight(c1, u.client, 'client', 81.4);
  await db.query('update body_weight_entries set weight_kg=81.2, notes=$2 where id=$1', [rows[0].id, 'morning']);
  assert.equal(Number(await scalar('select weight_kg as v from body_weight_entries where id=$1', [rows[0].id])), 81.2);
  const extra = await addWeight(c1, u.client, 'client', 81);
  await db.query('delete from body_weight_entries where id=$1', [extra.rows[0].id]);
  assert.equal(await scalar('select count(*)::int as v from body_weight_entries'), 1);
});

test('client cannot pose as coach or InBody, or write for another client', async () => {
  await actor(u.client);
  await assert.rejects(addWeight(c1, u.client, 'coach'), /row-level security/);
  await assert.rejects(addWeight(c1, u.client, 'inbody'), /row-level security/);
  await assert.rejects(addWeight(c2, u.client, 'client'), /row-level security/);
  await assert.rejects(addWeight(c1, u.pt, 'client'), /row-level security/);
});

test('out of range weight is rejected', async () => {
  await actor(u.client);
  await assert.rejects(addWeight(c1, u.client, 'client', 5), /check constraint/);
});

test('assigned PT and coach read and record; client cannot edit coach rows', async () => {
  await actor(u.pt);
  assert.equal(await scalar('select count(*)::int as v from body_weight_entries where client_id=$1', [c1]), 1);
  const { rows } = await addWeight(c1, u.pt, 'coach', 80.6);
  await actor(u.coach);
  assert.equal(await scalar('select count(*)::int as v from body_weight_entries where client_id=$1', [c1]), 2);
  await actor(u.client);
  await db.query('update body_weight_entries set weight_kg=70 where id=$1', [rows[0].id]);
  await db.query('delete from body_weight_entries where id=$1', [rows[0].id]);
  await root();
  assert.equal(Number(await scalar('select weight_kg as v from body_weight_entries where id=$1', [rows[0].id])), 80.6);
});

test('unrelated PT and other clients see nothing', async () => {
  await actor(u.otherPt);
  assert.equal(await scalar('select count(*)::int as v from body_weight_entries'), 0);
  await assert.rejects(addWeight(c1, u.otherPt, 'coach'), /row-level security/);
  await actor(u.client2);
  assert.equal(await scalar('select count(*)::int as v from body_weight_entries'), 0);
});

test('a PT who ran a recent session gets access', async () => {
  await root();
  await db.query("insert into session_history(client_id,trainer_id,session_type,status,created_at) values($1,$2,'training','success',now()-interval '3 days')", [c1, u.otherPt]);
  await actor(u.otherPt);
  assert.equal(await scalar('select count(*)::int as v from body_weight_entries where client_id=$1', [c1]), 2);
});

test('manager can read but not write', async () => {
  await actor(u.manager);
  assert.equal(await scalar('select count(*)::int as v from body_weight_entries where client_id=$1', [c1]), 2);
  await assert.rejects(addWeight(c1, u.manager, 'coach'), /row-level security/);
});

test('changing client, source or author is blocked', async () => {
  await actor(u.client);
  const id = await scalar("select id as v from body_weight_entries where source='client' limit 1");
  await assert.rejects(db.query('update body_weight_entries set recorded_by=$2 where id=$1', [id, u.pt]), /cannot change/);
});

test('activity: steps and cardio with validation', async () => {
  await actor(u.client);
  await db.query("insert into activity_entries(client_id,activity_date,kind,steps,source,recorded_by) values($1,current_date,'steps',8200,'client',$2)", [c1, u.client]);
  await db.query("insert into activity_entries(client_id,activity_date,kind,duration_min,cardio_type,source,recorded_by) values($1,current_date,'cardio',30,'bike','client',$2)", [c1, u.client]);
  await assert.rejects(db.query("insert into activity_entries(client_id,activity_date,kind,source,recorded_by) values($1,current_date,'steps','client',$2)", [c1, u.client]), /check constraint/);
  await assert.rejects(db.query("insert into activity_entries(client_id,activity_date,kind,steps,source,recorded_by) values($1,current_date,'steps',-5,'client',$2)", [c1, u.client]), /check constraint/);
  await actor(u.coach);
  assert.equal(await scalar('select count(*)::int as v from activity_entries where client_id=$1', [c1]), 2);
});

test('external source refs are de-duplicated', async () => {
  await root();
  await db.query("insert into activity_entries(client_id,activity_date,kind,steps,source,source_ref) values($1,current_date,'steps',100,'integration','hk-1')", [c1]);
  await assert.rejects(db.query("insert into activity_entries(client_id,activity_date,kind,steps,source,source_ref) values($1,current_date,'steps',100,'integration','hk-1')", [c1]), /duplicate key/);
});

test('goals: coach sets, client reads but cannot change', async () => {
  await actor(u.pt);
  await db.query("insert into client_goals(client_id,weight_direction,daily_steps,updated_by) values($1,'lose',9000,$2)", [c1, u.pt]);
  await actor(u.client);
  assert.equal(await scalar('select daily_steps as v from client_goals where client_id=$1', [c1]), 9000);
  await db.query('update client_goals set daily_steps=1 where client_id=$1', [c1]);
  await root();
  assert.equal(await scalar('select daily_steps as v from client_goals where client_id=$1', [c1]), 9000);
  await actor(u.client2);
  assert.equal(await scalar('select count(*)::int as v from client_goals'), 0);
});

test('daily steps: saving again replaces the total, one row per date and source', async () => {
  await actor(u.client);
  const yesterday = "current_date - 1";
  const a = await scalar(`select public.set_daily_steps($1, ${yesterday}, 6000) as v`, [c1]);
  const b = await scalar(`select public.set_daily_steps($1, ${yesterday}, 7400, 'walk') as v`, [c1]);
  assert.equal(a, b);
  assert.equal(await scalar(`select steps as v from activity_entries where client_id=$1 and kind='steps' and activity_date=${yesterday} and source='client'`, [c1]), 7400);
  await assert.rejects(db.query(`select public.set_daily_steps($1, ${yesterday}, -1)`, [c1]), /between 0 and 200000/);
  await assert.rejects(db.query(`select public.set_daily_steps($1, ${yesterday}, 500)`, [c2]), /row-level security/);
  // A coach total is kept separately from the client's total, never summed into it.
  await actor(u.pt);
  await db.query(`select public.set_daily_steps($1, ${yesterday}, 5000)`, [c1]);
  assert.equal(await scalar(`select count(*)::int as v from activity_entries where client_id=$1 and kind='steps' and activity_date=${yesterday}`, [c1]), 2);
  await actor(u.manager);
  await assert.rejects(db.query(`select public.set_daily_steps($1, ${yesterday}, 5000)`, [c1]), /row-level security/);
});

test('body measurements: client owns manual rows; coach rows and other clients are protected', async () => {
  await actor(u.client);
  const { rows } = await db.query("insert into body_measurements(client_id,measured_at,metric,value_cm,entered_unit,source,recorded_by) values($1,now(),'waist',82.0,'cm','client',$2) returning id", [c1, u.client]);
  await db.query('update body_measurements set value_cm=81.5 where id=$1', [rows[0].id]);
  await assert.rejects(db.query("insert into body_measurements(client_id,measured_at,metric,value_cm,source,recorded_by) values($1,now(),'waist',82,'inbody',$2)", [c1, u.client]), /row-level security/);
  await assert.rejects(db.query("insert into body_measurements(client_id,measured_at,metric,value_cm,source,recorded_by) values($1,now(),'height',170,'client',$2)", [c1, u.client]), /check constraint/);
  await assert.rejects(db.query('update body_measurements set source=$2 where id=$1', [rows[0].id, 'coach']), /row-level security|cannot change/);
  await actor(u.coach);
  const coachRow = await db.query("insert into body_measurements(client_id,measured_at,metric,value_cm,source,recorded_by) values($1,now(),'hips',94,'coach',$2) returning id", [c1, u.coach]);
  await actor(u.client);
  await db.query('delete from body_measurements where id=$1', [coachRow.rows[0].id]);
  await root();
  assert.equal(await scalar('select count(*)::int as v from body_measurements where client_id=$1', [c1]), 2);
  await actor(u.client2);
  assert.equal(await scalar('select count(*)::int as v from body_measurements'), 0);
  // The assigned PT of client A has no access to client B's rows.
  await root();
  await db.query("insert into body_measurements(client_id,measured_at,metric,value_cm,source) values($1,now(),'waist',70,'coach')", [c2]);
  await actor(u.pt);
  assert.equal(await scalar('select count(*)::int as v from body_measurements where client_id=$1', [c2]), 0);
});

test('recovery log: one per day, client-only writes, coach reads', async () => {
  await actor(u.client);
  await db.query("insert into recovery_logs(client_id,log_date,sleep_min,energy,soreness,stress,recorded_by) values($1,current_date,435,4,2,2,$2)", [c1, u.client]);
  await assert.rejects(db.query("insert into recovery_logs(client_id,log_date,energy,recorded_by) values($1,current_date,3,$2)", [c1, u.client]), /duplicate key/);
  await assert.rejects(db.query("insert into recovery_logs(client_id,log_date,energy,recorded_by) values($1,current_date - 1,9,$2)", [c1, u.client]), /check constraint/);
  await assert.rejects(db.query("insert into recovery_logs(client_id,log_date,recorded_by) values($1,current_date - 2,$2)", [c1, u.client]), /check constraint/);
  await actor(u.pt);
  assert.equal(await scalar('select count(*)::int as v from recovery_logs where client_id=$1', [c1]), 1);
  await assert.rejects(db.query("insert into recovery_logs(client_id,log_date,energy,recorded_by) values($1,current_date - 3,3,$2)", [c1, u.pt]), /row-level security/);
  await actor(u.client2);
  assert.equal(await scalar('select count(*)::int as v from recovery_logs'), 0);
});

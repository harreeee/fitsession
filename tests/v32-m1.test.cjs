// V3.2 Milestone 1: security, atomic writes and review integrity. Synthetic data only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');

const read = (f) => fs.readFileSync(f, 'utf8');
const M = 'supabase/migrations/';
const id = () => crypto.randomUUID();
const u = { admin: id(), manager: id(), ptA: id(), ptB: id(), ncA: id(), ncB: id(), clientA: id(), clientB: id() };
const cA = id();
const cB = id();
let db;
let exercise;

async function root() {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub','',false)");
}
async function as(user) {
  await root();
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  await db.exec('set role authenticated');
}
async function anon() {
  await root();
  await db.exec('set role anon');
}
const rows = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await rows(q, p))[0];
const denied = /permission denied|Access denied|row-level security|not assigned/;

const meal = (extra = {}) => JSON.stringify({ eaten_at: new Date(Date.now() - 3600e3).toISOString(), meal_type: 'lunch', mode: 'detailed', ...extra });
const foods = (...names) => JSON.stringify(names.map((name) => ({ name, amount: 100, unit: 'g', kcal: null })));
const saveMeal = (mealId, req, version, m, items) => one('select public.save_meal($1,$2,$3,$4::jsonb,$5::jsonb) as r', [mealId, req, version, m, items]).then((x) => x.r);

before(async () => {
  db = new PGlite();
  await db.exec(read('tests/base-schema.sql'));
  await db.exec("create or replace function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;");
  await db.exec(read(M + '20260907202306_core_booking_repair.sql'));
  await db.exec("create or replace function public.current_user_role() returns text language sql stable security definer set search_path='' as $$select role from public.profiles where id=auth.uid()$$;");
  // Reproduces the production state that the migration must repair.
  await db.exec(`
    alter table profiles add column if not exists phone text;
    alter table profiles enable row level security;
    create policy "Authenticated users can read basic profiles" on profiles for select to authenticated using (true);
    create policy "Authenticated users can read profiles" on profiles for select to authenticated using (true);
    create policy profiles_select_own on profiles for select to authenticated using (id = auth.uid());
    create policy admin_manager_can_read_profiles on profiles for select to authenticated using (public.current_user_role() in ('admin','manager'));
    create policy profiles_update_own on profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
    grant select, update on profiles to authenticated;
    grant all on all tables in schema public to anon;
    create table nutrition_client_status(client_id uuid primary key, next_follow_at timestamptz, nutrition_coach_id uuid);
    create table nutrition_follow_logs(id uuid primary key default gen_random_uuid(), follow_date date);
    create function public.staff_update_client_note(p_client_id uuid, p_client_note text) returns void language plpgsql security definer set search_path=public as $f$
    begin if public.current_user_role() not in ('admin','trainer','nutrition_coach') then raise exception 'Not allowed'; end if;
      update clients set client_note=p_client_note where id=p_client_id; end $f$;
    create function public.convert_lead_to_client(p_lead_id uuid) returns uuid language plpgsql security definer set search_path=public as $f$
    declare v_role text; v_id uuid; begin
      select role into v_role from profiles where id=auth.uid();
      if v_role not in ('admin', 'manager') then raise exception 'You do not have permission to convert leads.'; end if;
      insert into clients(full_name,qr_token) select full_name, gen_random_uuid()::text from leads where id=p_lead_id returning id into v_id; return v_id; end $f$;
    create function public.rotate_staff_checkin_code(p_label text) returns text language plpgsql security definer set search_path=public as $f$
    declare v_role text; begin select role into v_role from profiles where id=auth.uid();
      if v_role <> 'admin' then raise exception 'Only Admin can rotate the daily work QR code.'; end if; return p_label; end $f$;
  `);
  await db.exec(read('tests/production-policies.sql'));
  await db.exec(read(M + '20261223120000_workout_library.sql'));
  await db.exec(read(M + '20261223140000_progress_tracking.sql'));
  await db.exec(read(M + '20261223160000_meal_logging.sql'));
  const roles = { admin: 'admin', manager: 'manager', ptA: 'trainer', ptB: 'trainer', ncA: 'nutrition_coach', ncB: 'nutrition_coach', clientA: 'client', clientB: 'client' };
  for (const [k, v] of Object.entries(u)) await db.query('insert into profiles(id,role,full_name,email,phone) values($1,$2,$3,$4,$5)', [v, roles[k], k, `${k}@example.test`, '555']);
  await db.query("insert into clients(id,profile_id,full_name,qr_token,assigned_trainer_id,assigned_nutrition_coach_id) values($1,$2,'A','qa',$3,$4),($5,$6,'B','qb',null,null)", [cA, u.clientA, u.ptA, u.ncA, cB, u.clientB]);

  // The holes exist before the migration.
  await anon();
  await db.query('select public.staff_update_client_note($1,$2)', [cA, 'defaced']);
  await as(u.clientA);
  assert.equal((await rows('select email from profiles')).length, 8);
  await root();
  assert.equal((await one('select client_note from clients where id=$1', [cA])).client_note, 'defaced');

  await as(u.ptB);
  assert.equal((await rows('select phone from clients')).length, 2);
  await root();
  // Session history alone must not give access to anything (the former 90-day rule).
  await db.query("insert into session_history(client_id,trainer_id,status,session_type) values($1,$2,'success','training')", [cA, u.ptB]);
  await db.query("insert into session_packages(client_id,total_sessions,remaining_sessions,status) values($1,10,5,'active'),($2,10,5,'active')", [cA, cB]);
  await db.query("insert into client_purchases(client_id,plan_name) values($1,'x'),($2,'y')", [cA, cB]);

  await db.exec(read(M + '20261225090000_v32_m1_hotfix.sql'));
  await as(u.clientA);
  assert.equal((await rows("select 1 from profiles where role='client'")).length, 1); // closed from step 1
  await as(u.ptB);
  assert.equal((await one('select fxa_can_coach_client($1) v', [cA])).v, false);
  await root();
  await db.exec(read(M + '20261225100000_v32_m1_foundation.sql'));
  // Between step 2 and the deployment the previous app still edits exercises directly.
  exercise = (await one('select id from workout_exercises order by name limit 1')).id;
  const w = (await one("insert into client_workouts(client_id,title,mode) values($1,'old app','pt') returning id", [cA])).id;
  const direct = (sets) => db.query('insert into client_workout_items(client_workout_id,position,exercise_id,exercise_name,sets,reps) values($1,0,$2,$3,$4,$5) returning id', [w, exercise, 'Squat', sets, '10']);
  await as(u.ptA);
  const row = (await direct(3)).rows[0].id;
  assert.equal((await db.query('update client_workout_items set sets=4 where id=$1', [row])).affectedRows, 1);
  for (const who of ['ptB', 'ncB']) {
    await as(u[who]);
    await assert.rejects(direct(3), denied);
    assert.equal((await db.query('update client_workout_items set sets=9 where id=$1', [row])).affectedRows, 0);
  }
  await as(u.ptA);
  assert.equal((await db.query('delete from client_workout_items where id=$1', [row])).affectedRows, 1);
  await root();
  await db.query('delete from client_workouts where id=$1', [w]);
  await db.exec(read(M + '20261225110000_v32_m1_lockdown.sql'));
  exercise = (await one('select id from workout_exercises order by name limit 1')).id;
});
after(async () => { await db?.close(); });

test('signed-out callers cannot run any privileged function', async () => {
  await root();
  const open = await rows(`select p.proname from pg_proc p where p.pronamespace='public'::regnamespace and p.prosecdef
    and has_function_privilege('anon',p.oid,'execute') and p.proname not in ('current_user_role','current_profile_role','fxa_work_role')`);
  assert.deepEqual(open, []);
  await anon();
  await assert.rejects(db.query('select public.staff_update_client_note($1,$2)', [cA, 'x']), denied);
  await assert.rejects(db.query('select public.convert_lead_to_client($1)', [id()]), denied);
  await assert.rejects(db.query('select * from clients'), denied);
});

test('role checks reject accounts without a role, clients and unassigned staff', async () => {
  await as(id());
  await assert.rejects(db.query('select public.convert_lead_to_client($1)', [id()]), /permission to convert/);
  await assert.rejects(db.query("select public.rotate_staff_checkin_code('x')"), /Only Admin/);
  await as(u.clientA);
  await assert.rejects(db.query('select public.staff_update_client_note($1,$2)', [cA, 'x']), denied);
  await as(u.ptB);
  await assert.rejects(db.query('select public.staff_update_client_note($1,$2)', [cA, 'x']), denied);
  await as(u.ptA);
  await db.query('select public.staff_update_client_note($1,$2)', [cA, 'knee pain']);
  await root();
  assert.equal((await one('select client_note from clients where id=$1', [cA])).client_note, 'knee pain');
});

test('profiles: clients and coaches see only their own row; names come without contact details', async () => {
  for (const who of ['clientA', 'ptA', 'ncA']) {
    await as(u[who]);
    assert.deepEqual((await rows('select id from profiles')).map((r) => r.id), [u[who]]);
  }
  await as(u.admin);
  assert.equal((await rows('select id from profiles')).length, 8);
  await as(u.clientA);
  const names = await rows('select * from fxa_staff_names($1)', [Object.values(u)]);
  assert.deepEqual(names.map((r) => r.full_name).sort(), ['ncA', 'ptA', 'ptB']); // ptB trained this client once
  assert.deepEqual(Object.keys(names[0]).sort(), ['full_name', 'id']);
  await assert.rejects(db.query('select * from fxa_staff_directory()'), denied);
  await as(u.ptA);
  const staff = await rows('select * from fxa_staff_directory()');
  assert.equal(staff.length, 6);
  assert.deepEqual(Object.keys(staff[0]).sort(), ['full_name', 'id', 'role']);
});

test('a failed meal save keeps the earlier foods; repeating a request adds no second meal', async () => {
  await as(u.clientA);
  const req = id();
  const first = await saveMeal(null, req, null, meal(), foods('Rice', 'Chicken'));
  const again = await saveMeal(null, req, null, meal(), foods('Rice', 'Chicken', 'Egg'));
  assert.equal(again.id, first.id);
  assert.equal((await rows('select 1 from meals where client_id=$1', [cA])).length, 1);
  assert.equal((await rows('select 1 from meal_items where meal_id=$1', [first.id])).length, 3);
  const bad = JSON.stringify([{ name: 'Rice', amount: 100, unit: 'bucket' }]);
  await assert.rejects(saveMeal(first.id, null, again.version, meal(), bad), /check constraint/);
  await assert.rejects(saveMeal(first.id, null, again.version, meal(), '[]'), /at least one food/);
  assert.equal((await rows('select 1 from meal_items where meal_id=$1', [first.id])).length, 3);
  const kcal = await one('select kcal from meal_items where meal_id=$1 limit 1', [first.id]);
  assert.equal(kcal.kcal, null);
});

test('meals: other clients, foreign photos and direct writes are refused', async () => {
  await as(u.clientA);
  const mine = await one('select id, version from meals limit 1');
  await assert.rejects(saveMeal(null, id(), null, meal({ photo_path: `${cB}/x.jpg` }), foods('x')), /does not belong/);
  await assert.rejects(db.query("insert into meals(client_id,eaten_at,meal_type,recorded_by) values($1,now(),'lunch',$2)", [cA, u.clientA]), denied);
  await assert.rejects(db.query("update meals set review_status='reviewed'"), denied);
  await as(u.clientB);
  await assert.rejects(saveMeal(mine.id, null, mine.version, meal(), foods('x')), /Meal not found/);
  assert.equal((await rows('select 1 from meals')).length, 0);
  await as(u.ptA);
  await assert.rejects(saveMeal(null, id(), null, meal(), foods('x')), denied);
});

test('a review applies only to the version the coach opened', async () => {
  await as(u.clientA);
  const saved = await saveMeal(null, id(), null, meal(), foods('Pho'));
  await as(u.ncA);
  const seen = (await one('select version from meals where id=$1', [saved.id])).version;
  await as(u.clientA);
  const edited = await saveMeal(saved.id, null, seen, meal(), foods('Pho', 'Beef'));
  await as(u.ncA);
  await assert.rejects(db.query("select review_meal($1,$2,'reviewed',null)", [saved.id, seen]), /MEAL_CHANGED/);
  assert.equal((await one('select review_status s from meals where id=$1', [saved.id])).s, 'pending');
  await db.query("select review_meal($1,$2,'reviewed','Good')", [saved.id, edited.version]);
  let m = await one('select * from meals where id=$1', [saved.id]);
  assert.equal(m.review_status, 'reviewed');
  assert.equal(m.reviewed_by, u.ncA);
  assert.equal(m.reviewed_version, m.version);
  // Two edits from two screens: the older one is refused.
  await as(u.clientA);
  await assert.rejects(saveMeal(saved.id, null, seen, meal(), foods('Old')), /MEAL_CHANGED/);
  // Saving the same content keeps the review; a real change reopens it.
  const same = meal({ eaten_at: m.eaten_at });
  await saveMeal(saved.id, null, m.version, same, foods('Pho', 'Beef'));
  assert.equal((await one('select review_status s from meals where id=$1', [saved.id])).s, 'reviewed');
  await saveMeal(saved.id, null, m.version, same, foods('Pho'));
  m = await one('select * from meals where id=$1', [saved.id]);
  assert.equal(m.review_status, 'pending');
  assert.equal(m.version, m.reviewed_version + 1);
});

test('only the assigned nutrition coach or an admin reviews; the PT reads', async () => {
  await as(u.clientA);
  const m = await saveMeal(null, id(), null, meal(), foods('Soup'));
  const review = () => db.query("select review_meal($1,$2,'reviewed',null)", [m.id, m.version]);
  for (const who of ['ptA', 'ptB', 'ncB', 'manager', 'clientA']) {
    await as(u[who]);
    await assert.rejects(review(), denied, who);
  }
  await as(u.ptA);
  assert.equal((await rows('select 1 from meals where id=$1', [m.id])).length, 1);
  await as(u.ncB);
  assert.ok((await rows('select 1 from meals')).length > 0); // may look, may not review
  await as(u.ncA);
  await assert.rejects(db.query("select review_meal($1,$2,'needs_changes','  ')", [m.id, m.version]), /Feedback is required/);
  await review();
});

const item = (extra = {}) => ({ exercise_id: exercise, sets: 3, reps: '10', rest_seconds: 60, ...extra });
const saveTemplate = (tid, at, title, items) => one('select save_workout_template($1,$2,$3::jsonb,$4::jsonb) as v', [tid, at, JSON.stringify({ title }), JSON.stringify(items)]).then((r) => r.v);
const stamp = async (table, tid) => (await one(`select updated_at::text t from ${table} where id=$1`, [tid])).t;

test('a failed template save keeps every exercise; a stale save is refused', async () => {
  await as(u.ncA);
  const tid = await saveTemplate(null, null, 'Lower A', [item(), item({ sets: 4 })]);
  const at = await stamp('workout_templates', tid);
  await assert.rejects(saveTemplate(tid, at, 'Lower A', [item({ rest_seconds: 1000 })]), /between 0 and 900/);
  await assert.rejects(saveTemplate(tid, at, 'Lower A', []), /between 1 and 60/);
  await assert.rejects(saveTemplate(tid, at, 'Lower A', [item({ exercise_id: id() })]), /Exercise not found/);
  assert.equal((await rows('select 1 from workout_template_items where template_id=$1', [tid])).length, 2);
  await as(u.ptA);
  await saveTemplate(tid, at, 'Lower A v2', [item()]);
  await as(u.ncA);
  await assert.rejects(saveTemplate(tid, at, 'mine', [item()]), /WORKOUT_CHANGED/);
  await assert.rejects(db.query('delete from workout_template_items'), denied);
  await as(u.clientA);
  assert.equal((await rows('select 1 from workout_templates')).length, 0);
  await assert.rejects(saveTemplate(null, null, 'x', [item()]), denied);
});

let workout;
test('client workouts follow the coaching assignment', async () => {
  await as(u.ptA);
  const tid = (await one('select id from workout_templates limit 1')).id;
  workout = (await one('select assign_workout_template($1,$2) as v', [cA, tid])).v;
  for (const who of ['ptB', 'ncB']) {
    await as(u[who]);
    await assert.rejects(db.query('select assign_workout_template($1,$2)', [cA, tid]), denied);
    assert.equal((await rows('select 1 from client_workouts')).length, 1);
    assert.ok((await rows('select 1 from client_workout_items')).length > 0);
    await db.query("update client_workouts set status='archived' where id=$1", [workout]);
  }
  await as(u.ncA);
  assert.equal((await one('select status s from client_workouts where id=$1', [workout])).s, 'active');
  const row = await one('select * from client_workout_items where client_workout_id=$1', [workout]);
  assert.ok(row.exercise_name && row.exercise_name_en);
  const at = await stamp('client_workouts', workout);
  const edit = (list, when = at) => db.query('select save_client_workout_items($1,$2,$3::jsonb)', [workout, when, JSON.stringify(list)]);
  await assert.rejects(edit([{ ...row, sets: 99 }]), /Sets must be/);
  await edit([{ ...row, sets: 5 }, item({ exercise_name: 'Custom move' })]);
  await assert.rejects(edit([row]), /WORKOUT_CHANGED/);
  const after = await rows('select id, sets, exercise_name from client_workout_items where client_workout_id=$1 order by position', [workout]);
  assert.deepEqual(after.map((r) => [r.id === row.id, r.sets, r.exercise_name]), [[true, 5, row.exercise_name], [false, 3, 'Custom move']]);
  await as(u.manager);
  assert.equal((await rows('select 1 from client_workouts')).length, 1);
  await assert.rejects(edit([row]), denied);
});

test('workout drafts survive, detect a second device and end with the session', async () => {
  await as(u.ptA);
  const req = id();
  const draft = (r, v, kg) => one('select save_workout_draft($1,$2,$3,$4::jsonb) as v', [workout, r, v, JSON.stringify({ kg })]).then((x) => x.v);
  assert.equal(await draft(req, 0, 40), 1);
  assert.equal(await draft(req, 1, 42), 2);
  await assert.rejects(draft(req, 1, 10), /DRAFT_CHANGED/);
  await assert.rejects(draft(id(), 0, 10), /DRAFT_CHANGED/);
  assert.equal((await one('select payload from workout_drafts')).payload.kg, 42);
  await as(u.ncA);
  assert.equal((await rows('select 1 from workout_drafts')).length, 0);
  await as(u.clientA);
  assert.equal((await rows('select 1 from workout_drafts')).length, 0);
  await assert.rejects(draft(id(), 0, 1), /recorded by your trainer/);
  await as(u.ptB);
  await assert.rejects(draft(id(), 0, 1), denied);

  await as(u.ptA);
  const it = (await one('select id from client_workout_items where client_workout_id=$1 order by position', [workout])).id;
  const log = (r) => one('select log_workout_session($1,$2::jsonb,null,$3) as v', [workout, JSON.stringify([{ item_id: it, set_no: 1, weight_kg: 42.5, reps: 8 }]), r]).then((x) => x.v);
  const session = await log(req);
  assert.equal(await log(req), session);
  assert.equal((await rows('select 1 from workout_drafts')).length, 0);
  await assert.rejects(draft(req, 2, 50), /DRAFT_FINISHED/);
  const set = await one('select * from workout_set_logs where session_id=$1', [session]);
  assert.ok(set.exercise_name_en);
  await as(u.ptB);
  await assert.rejects(log(id()), denied);
  assert.ok((await rows('select 1 from workout_set_logs')).length > 0);
  await as(u.clientB);
  assert.equal((await rows('select 1 from workout_set_logs')).length, 0);
});

test('actual measurements cannot be dated in the future', async () => {
  await as(u.clientA);
  const tomorrow = "(now() at time zone 'America/Toronto')::date + 1";
  await assert.rejects(db.query(`select set_daily_steps($1, ${tomorrow}, 5000)`, [cA]), /in the future/);
  await db.query("select set_daily_steps($1, (now() at time zone 'America/Toronto')::date, 5000)", [cA]);
  await assert.rejects(db.query("insert into body_weight_entries(client_id,measured_at,weight_kg,source,recorded_by) values($1,now()+interval '2 hours',70,'client',$2)", [cA, u.clientA]), /in the future/);
  await assert.rejects(db.query(`insert into recovery_logs(client_id,log_date,energy,recorded_by) values($1,${tomorrow},3,$2)`, [cA, u.clientA]), /in the future/);
  await assert.rejects(saveMeal(null, id(), null, meal({ eaten_at: new Date(Date.now() + 7200e3).toISOString() }), foods('x')), /in the future/);
});

test('removing a staff account keeps the entries they recorded', async () => {
  await root();
  const temp = id();
  await db.query("insert into profiles(id,role,full_name) values($1,'trainer','Temp')", [temp]);
  await db.query('update clients set assigned_trainer_id=$1 where id=$2', [temp, cB]);
  await as(temp);
  await db.query("insert into body_weight_entries(client_id,measured_at,weight_kg,source,recorded_by) values($1,now(),80,'coach',$2)", [cB, temp]);
  await assert.rejects(db.query('update body_weight_entries set recorded_by=null where client_id=$1', [cB]), /cannot change|row-level/);
  await root();
  await db.query('delete from profiles where id=$1', [temp]);
  const row = await one('select recorded_by, weight_kg from body_weight_entries where client_id=$1', [cB]);
  assert.equal(row.recorded_by, null);
  assert.equal(Number(row.weight_kg), 80);
});

test('coaches view every client, change only assigned ones, and never see prices', async () => {
  const count = async (t) => (await rows(`select 1 from ${t}`)).length;
  for (const [who, expected] of Object.entries({ ptA: 2, ncA: 2, ptB: 2, ncB: 2, clientA: 1, clientB: 1, admin: 2, manager: 2 })) {
    await as(u[who]);
    assert.equal(await count('clients'), expected, `${who} clients`);
    assert.equal(await count('session_packages'), expected, `${who} packages`);
  }
  await as(u.ptB);
  assert.deepEqual((await rows('select full_name from fxa_client_names($1)', [[cA, cB]])).map((r) => r.full_name).sort(), ['A', 'B']);
  assert.equal(await count('fxa_my_clients()'), 0); // cannot start a session with them
  // Unassigned: every kind of change is refused.
  for (const who of ['ptB', 'ncB']) {
    await as(u[who]);
    await assert.rejects(db.query("insert into body_weight_entries(client_id,measured_at,weight_kg,source,recorded_by) values($1,now(),70,'coach',$2)", [cA, u[who]]), denied);
    await assert.rejects(db.query('insert into client_goals(client_id,daily_steps,updated_by) values($1,1,$2)', [cA, u[who]]), denied);
    await assert.rejects(db.query('select staff_update_client_note($1,$2)', [cA, 'x']), denied);
    for (const t of ['client_workouts', 'body_weight_entries', 'activity_entries']) assert.equal((await db.query(`update ${t} set client_id = client_id where client_id = $1`, [cA])).affectedRows, 0, t);
  }
  // A colleague who also trains here: their own record stays private from other coaches.
  await root();
  const own = (await one("insert into clients(profile_id,full_name,qr_token) values($1,'ptA self','qself') returning id", [u.ptA])).id;
  await db.query("insert into body_weight_entries(client_id,measured_at,weight_kg,source,recorded_by) values($1,now(),88,'client',$2)", [own, u.ptA]);
  await as(u.ptB);
  assert.equal(await count('clients'), 2);
  assert.equal((await rows('select 1 from body_weight_entries where client_id=$1', [own])).length, 0);
  await as(u.ptA);
  assert.equal((await rows('select 1 from body_weight_entries where client_id=$1', [own])).length, 1);
  await root();
  await db.query('delete from clients where id=$1', [own]);
  for (const who of ['ptA', 'ncA', 'ptB']) {
    await as(u[who]);
    assert.equal(await count('client_purchases'), 0, who);
    assert.equal((await db.query("update clients set client_note='x' where id=$1", [cB])).affectedRows, 0);
    await assert.rejects(db.query('insert into session_logs(client_id) values($1)', [cB]), denied);
  }
  await as(u.clientA);
  await assert.rejects(db.query('select * from fxa_my_clients()'), denied);
  await assert.rejects(db.query('select * from fxa_client_names($1)', [[cB]]), denied);
});

test('profile photos: own, own coaches and management', async () => {
  const can = async (who) => { await as(u[who]); return (await one('select fxa_can_view_profile_photo($1) v', [`${u.clientA}/p.jpg`])).v; };
  for (const who of ['clientA', 'ptA', 'ncA', 'admin', 'manager']) assert.equal(await can(who), true, who);
  for (const who of ['clientB', 'ptB', 'ncB']) assert.equal(await can(who), false, who);
});

test('a substitute may record the PT workout, only while granted, and edit nothing', async () => {
  const grant = (from, to, user = u.ptB) => one(`select fxa_grant_session_access($1,$2,now()+$3::interval,now()+$4::interval) v`, [cA, user, from, to]).then((r) => r.v);
  for (const who of ['ptA', 'ptB', 'clientA']) { await as(u[who]); await assert.rejects(grant('0', '2 hours'), denied); }
  await as(u.manager);
  await assert.rejects(grant('0', '25 hours'), /at most 24 hours/);
  await assert.rejects(grant('-3 hours', '-1 hour'), /end in the future/);
  await assert.rejects(grant('0', '1 hour', u.clientB), /active PT/);
  const later = await grant('1 hour', '3 hours');
  await as(u.ptB);
  assert.equal((await one('select fxa_can_conduct_session($1) v', [cA])).v, false); // not started
  await as(u.manager);
  const now = await grant('-1 minute', '2 hours');

  await as(u.ptB);
  assert.deepEqual((await rows('select relation from fxa_my_clients()')).map((r) => r.relation), ['substitute']);
  assert.equal((await rows('select 1 from client_workouts')).length, 1);
  assert.ok((await rows('select 1 from client_workout_items')).length > 0);
  assert.ok((await rows('select 1 from workout_set_logs')).length > 0);
  const it = (await one('select id from client_workout_items order by position limit 1')).id;
  const req = id();
  await db.query('select save_workout_draft($1,$2,0,$3::jsonb)', [workout, req, '{}']);
  await db.query('select log_workout_session($1,$2::jsonb,null,$3)', [workout, JSON.stringify([{ item_id: it, set_no: 1, weight_kg: 20, reps: 5 }]), req]);
  // Everything else stays closed.
  assert.equal((await rows('select 1 from client_purchases')).length, 0);
  const row = await one('select * from client_workout_items where id=$1', [it]);
  await assert.rejects(db.query('select save_client_workout_items($1,$2,$3::jsonb)', [workout, await stamp('client_workouts', workout), JSON.stringify([row])]), denied);
  await assert.rejects(db.query('select assign_workout_template($1,$2)', [cA, (await one('select id from workout_templates limit 1')).id]), denied);
  await assert.rejects(db.query('select staff_update_client_note($1,$2)', [cA, 'x']), denied);
  assert.equal((await db.query("update client_workouts set status='archived'")).affectedRows, 0);

  await as(u.admin);
  await db.query('select fxa_revoke_session_access($1)', [now]);
  await db.query('select fxa_revoke_session_access($1)', [later]);
  await as(u.ptB);
  await assert.rejects(db.query('select log_workout_session($1,$2::jsonb,null,$3)', [workout, '[]', id()]), denied);
  // Expiry works without anyone revoking.
  await root();
  await db.query("insert into session_access_grants(client_id,user_id,starts_at,ends_at) values($1,$2,now()-interval '3 hours',now()-interval '1 minute')", [cA, u.ptB]);
  await as(u.ptB);
  assert.equal((await one('select fxa_can_conduct_session($1) v', [cA])).v, false);
});

test('one manual step total per day; the last correction wins, whoever makes it', async () => {
  const day = "(now() at time zone 'America/Toronto')::date";
  await as(u.clientA);
  await db.query(`select set_daily_steps($1, ${day}, 6000)`, [cA]);
  await as(u.ptA);
  await db.query(`select set_daily_steps($1, ${day}, 7000)`, [cA]);
  const all = await rows(`select steps, source, recorded_by from activity_entries where client_id=$1 and activity_date=${day} and kind='steps'`, [cA]);
  assert.deepEqual(all, [{ steps: 7000, source: 'coach', recorded_by: u.ptA }]);
  await assert.rejects(db.query(`insert into activity_entries(client_id,activity_date,kind,steps,source,recorded_by) values($1,${day},'steps',1,'coach',$2)`, [cA, u.ptA]), /unique/);
  await as(u.ptB);
  await assert.rejects(db.query(`select set_daily_steps($1, ${day}, 1)`, [cA]), denied);
});

test('closing a past booking needs a real session or a reason, and never changes a balance', async () => {
  await root();
  const bk = async () => (await one("insert into bookings(client_id,trainer_id,client_name,starts_at,ends_at) values($1,$2,'A',now()-interval '26 hours',now()-interval '25 hours') returning id", [cA, u.ptA])).id;
  const b1 = await bk();
  const sess = (await one("insert into session_history(client_id,trainer_id,status,session_type,created_at) values($1,$2,'success','training',now()-interval '26 hours') returning id", [cA, u.ptA])).id;
  const wrong = (await one("insert into session_history(client_id,trainer_id,status,session_type,created_at) values($1,$2,'success','training',now()-interval '26 hours') returning id", [cB, u.ptA])).id;
  const balance = async () => rows('select client_id, remaining_sessions from session_packages order by client_id');
  const start = await balance();
  const close = (b, o, s, r) => db.query('select fxa_resolve_past_booking($1,$2,$3,$4)', [b, o, s, r]);
  await as(u.ptA);
  await assert.rejects(close(b1, 'cancelled', null, 'x'), denied);
  await as(u.manager);
  await assert.rejects(close(b1, 'completed', null, null), /Choose an unlinked/);
  await assert.rejects(close(b1, 'completed', wrong, null), /Choose an unlinked/);
  await assert.rejects(close(b1, 'cancelled', null, ' '), /reason/);
  await close(b1, 'completed', sess, null);
  await root();
  const b2 = await bk();
  await as(u.manager);
  await assert.rejects(close(b2, 'completed', sess, null), /Choose an unlinked/); // already used
  await close(b2, 'cancelled', null, 'Client was ill');
  await assert.rejects(close(b1, 'cancelled', null, 'again'), /still open/);
  await root();
  assert.deepEqual(await balance(), start);
  assert.equal((await one('select status s from bookings where id=$1', [b1])).s, 'completed');
});

test('deactivation closes everything at once, keeps history, and only restores the earlier role', async () => {
  await as(u.admin);
  await assert.rejects(db.query('select fxa_set_staff_active($1,$2,false)', [u.admin, u.ptA]), denied); // server only
  await db.query("select fxa_grant_session_access($1,$2,now()-interval '1 minute',now()+interval '2 hours')", [cB, u.ptA]);
  await root();
  const set = (actor, staff, on) => one('select fxa_set_staff_active($1,$2,$3) v', [actor, staff, on]).then((r) => r.v);
  await assert.rejects(set(u.manager, u.ptA, false), /Admin access/);
  await assert.rejects(set(u.admin, u.admin, false), /own account/);
  await assert.rejects(set(u.admin, u.clientA, false), /not found/);
  const before = (await one('select count(*)::int n from workout_sessions where logged_by=$1', [u.ptA])).n;
  assert.equal(await set(u.admin, u.ptA, false), 'deactivated');

  await as(u.ptA); // the same open session as before
  for (const t of ['clients', 'client_workouts', 'client_workout_items', 'workout_sessions', 'workout_drafts', 'workout_templates', 'meals', 'body_weight_entries', 'session_history', 'session_packages', 'session_access_grants', 'bookings']) assert.equal((await rows(`select 1 from ${t}`)).length, 0, t);
  await assert.rejects(db.query('select * from fxa_my_clients()'), denied);
  await assert.rejects(db.query('select staff_update_client_note($1,$2)', [cA, 'x']), denied);
  await assert.rejects(db.query('select save_workout_draft($1,$2,0,$3::jsonb)', [workout, id(), '{}']), denied);
  await assert.rejects(db.query("update profiles set role='trainer' where id=$1", [u.ptA]), /Account status|denied|administrator/);
  await assert.rejects(db.query('update profiles set deactivated_at=null where id=$1', [u.ptA]), /Account status/);
  await assert.rejects(db.query("update profiles set role_before_deactivation='admin' where id=$1", [u.ptA]), /Account status/);

  await as(u.ncA); // names stay in the history
  assert.equal((await one('select full_name n from fxa_staff_names($1)', [[u.ptA]])).n, 'ptA');
  assert.equal((await one('select role r from fxa_staff_directory() where id=$1', [u.ptA])).r, 'deactivated');
  await root();
  assert.equal((await one('select count(*)::int n from workout_sessions where logged_by=$1', [u.ptA])).n, before);
  assert.equal(await set(u.admin, u.ptA, true), 'trainer');
  await as(u.ptA);
  assert.deepEqual((await rows('select id from fxa_my_clients()')).map((r) => r.id), [cA]); // the assignment, not the old cover
  assert.equal((await one('select fxa_can_conduct_session($1) v', [cB])).v, false);
  await as(u.admin);
  assert.deepEqual((await rows('select action, role from staff_account_events order by created_at')).map((r) => r.action), ['deactivated', 'reactivated']);
});

test('dashboard counts and the conflict list need admin or manager', async () => {
  for (const who of ['ptB', 'ncA', 'clientA']) {
    await as(u[who]);
    await assert.rejects(db.query('select fxa_nutrition_overview(current_date)'), denied);
    await assert.rejects(db.query('select * from fxa_coach_mismatches()'), denied);
  }
  await as(u.manager);
  assert.deepEqual((await one('select fxa_nutrition_overview(current_date) as v')).v, { tracked: 0, due: 0, done_month: 0 });
  assert.equal((await rows('select * from fxa_coach_mismatches()')).length, 0);
  await root();
  await db.query("update clients set status='active'");
  await db.query('insert into nutrition_client_status(client_id,nutrition_coach_id) values($1,$2)', [cA, u.ncB]);
  await as(u.ncB);
  assert.equal((await one('select fxa_can_coach_client($1) v', [cA])).v, false); // the follow-up list alone gives no rights
  await assert.rejects(db.query('select fxa_set_nutrition_coach($1,$2)', [cA, u.ncB]), denied);
  await as(u.manager);
  assert.equal((await rows('select * from fxa_coach_mismatches()')).length, 1);
  await assert.rejects(db.query('select fxa_set_nutrition_coach($1,$2)', [cA, u.ptA]), /active nutrition coach/);
  await db.query('select fxa_set_nutrition_coach($1,$2)', [cA, u.ncA]);
  assert.equal((await rows('select * from fxa_coach_mismatches()')).length, 0);
  await root();
  await db.query('update clients set assigned_nutrition_coach_id=$1 where id=$2', [u.ncB, cA]); // a later change stays in step
  assert.equal((await one('select nutrition_coach_id c from nutrition_client_status where client_id=$1', [cA])).c, u.ncB);
  await db.query('update clients set assigned_nutrition_coach_id=$1 where id=$2', [u.ncA, cA]);
});

test('rollback gives the old app its writes back but reopens no known hole', async () => {
  await root();
  await db.exec(read('supabase/rollback/20261225110000_v32_m1_lockdown_down.sql'));
  await db.exec(read('supabase/rollback/20261225100000_v32_m1_foundation_down.sql'));
  assert.ok((await rows('select 1 from meals')).length > 0);
  await as(u.clientA);
  await db.query("insert into meals(client_id,eaten_at,meal_type,recorded_by) values($1,now(),'lunch',$2)", [cA, u.clientA]);
  assert.equal((await rows("select 1 from profiles where role='client'")).length, 1);
  await as(u.ptB);
  assert.equal((await rows('select 1 from client_purchases')).length, 0);
  assert.equal((await db.query("update client_workouts set title='x'")).affectedRows, 0);
  assert.equal((await one('select fxa_can_coach_client($1) v', [cA])).v, false);
  await as(u.ptA);
  assert.equal((await db.query("update meals set review_status='reviewed' where client_id=$1", [cA])).affectedRows, 0);
  await as(u.ncA);
  assert.ok((await db.query("update meals set review_status='reviewed' where client_id=$1", [cA])).affectedRows > 0);
  await anon();
  await assert.rejects(db.query('select public.staff_update_client_note($1,$2)', [cA, 'x']), denied);
  await assert.rejects(db.query('select * from clients'), denied);
});

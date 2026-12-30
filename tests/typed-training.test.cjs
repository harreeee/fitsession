// Typed training records: what a set, a block and a session really are; and building programs. Synthetic data only.
require('./register.cjs');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270113100000_scan_finishes_saved_session', G = '20270115100000_one_scan_finishes', T = '20270120100000_typed_training_records';
let db, u, c, as, rows, tpl, work, item;
const id = () => crypto.randomUUID();
const admin = async (q, p = []) => { await as(null); return rows(q, p); };
const one = async (who, q, p = []) => { await as(who); return Object.values((await rows(q, p))[0])[0]; };
const left = async () => (await admin('select remaining_sessions r from session_packages where client_id=$1', [c.A]))[0].r;
const SETS = [{ weight_kg: 20, reps: 10, kind: 'warmup' }, { weight_kg: 50, reps: 8, measure: 'reps', load_per: 'each' }, { weight_kg: 47.5, reps: 6, kind: 'drop' }, { weight_kg: 16, amount: 45, measure: 'seconds', per_side: true }, { amount: 400, measure: 'meters' }];
const EXTRA = { duration_seconds: 3120, results: [{ name: 'Finisher', protocol: 'amrap:600:burpee', measure: 'rounds', amount: 7, extra_reps: 5 }] };
before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await as(null); await db.exec(read(M + '20260908213400_package_expiry_admin_controls.sql'));
  await db.exec(read(M + '20261225160000_session_checkin.sql'));
  const [{ d }] = await rows("select pg_get_functiondef('public.record_staff_session(text,text,text)'::regprocedure) d");
  await db.exec(d.replace("r not in ('nutrition_coach','admin')", "v_role not in ('admin', 'nutrition_coach')").replaceAll(/\br text;/g, 'r text;v_role text;').replace('if auth.uid() is null', 'v_role:=r; if auth.uid() is null'));
  await db.exec(`alter table profiles add column if not exists can_view_revenue boolean default false, add column if not exists can_view_clients boolean default false, add column if not exists can_view_booked_calendar boolean default false, add column if not exists has_manager_access boolean default false;
    alter table finance_accounts add column if not exists is_active boolean default true, add column if not exists currency text default 'CAD';
    alter table client_purchases add column if not exists created_at timestamptz default now();
    alter table session_history add column if not exists charge_units int;
    alter table workout_templates add column if not exists goal text;`);
  for (const f of ['20261225180000_own_workouts', '20261226200000_session_mode', '20261210130000_account_on_client_payments', '20261227100000_workout_template_programs', '20261227110000_workout_program_import', '20261228110000_workout_program_goals', '20261229100000_advanced_programs', '20261230100000_client_programs', '20261231100000_workout_plan_details',
    '20270101100000_client_mode_mix', '20270105100000_client_chat', '20270106100000_online_session_without_checkin', '20270106110000_purchase_date', '20270107100000_online_list_and_mix_split', '20270108100000_teach_online_from_library', '20270104100000_client_status_log', '20270104120000_package_hold', '20270110100000_package_term_and_lock_requests', '20270112100000_daily_client_code', F, G]) await db.exec(read(M + f + '.sql'));
  await db.exec("create function fxa_private.require_client() returns uuid language plpgsql stable security definer set search_path='' as $$declare v uuid; begin perform fxa_private.require_role(array['client']); select id into v from public.clients where profile_id=auth.uid(); if v is null then raise exception 'No client'; end if; return v; end;$$");
  await db.exec("update clients set status='active'");
  await rows("insert into workout_exercises(name) values('Good morning')");
  for (const f of ['20261231110000_handbook_program_import', '20270116100000_staff_own_fitness', '20270117100000_longer_programs', '20270117110000_basic_hyper_import', '20270118100000_train_from_library', '20270119100000_edit_program_exercise', T]) await db.exec(read(M + f + '.sql'));
  tpl = (await admin("select id from workout_templates where status='ready' and is_active order by title limit 1"))[0].id;
});
after(() => db.close());
beforeEach(async () => {
  await as(null);
  await db.exec("delete from fxa_private.skipped_sessions; delete from fxa_private.saved_notes; delete from workout_sessions; delete from workout_drafts; delete from client_workouts; delete from client_programs; delete from session_history; delete from fxa_private.operations; delete from session_packages; delete from staff_fitness_workouts; delete from staff_fitness_programs; delete from workout_templates where program like 'P-%'; delete from workout_programs where name like 'P-%'; update app_policies set mode='off' where feature='dual_qr'");
  await rows("insert into session_packages(client_id,total_sessions,used_sessions,remaining_sessions,status) values($1,12,0,12,'active')", [c.A]);
  await admin("update clients set session_mode='mix' where id=$1", [c.A]);
  await as('ptA'); work = (await rows("select assign_workout_template($1,$2,'pt',null) id", [c.A, tpl]))[0].id;
  [item] = await admin('select id, exercise_id from client_workout_items where client_workout_id=$1 order by position', [work]);
});
const typed = "select kind, measure, amount::float, load_per, per_side, weight_kg::float kg, reps, exercise_id from workout_set_logs where session_id=$1 order by set_no";
const shape = (r) => [r.kind, r.measure, r.amount, r.load_per, r.per_side, r.kg, r.reps];
const WANT = [['warmup', null, null, null, null, 20, 10], [null, 'reps', null, 'each', null, 50, 8], ['drop', null, null, null, null, 47.5, 6], [null, 'seconds', 45, null, true, 16, null], [null, 'meters', 400, null, null, null, null]];
const log = (who, sets = SETS, extra = EXTRA, request = id()) => one(who, 'select log_workout_session($1,$2,$3,$4,null,$5)', [work, JSON.stringify(sets.map((s, i) => ({ item_id: item.id, set_no: i + 1, ...s }))), 'Tốt', request, JSON.stringify(extra)]);

test('a coach session keeps every fact, the exercise, the time and the block result; the history says what it was', async () => {
  const s = await log('ptA'); const got = await admin(typed, [s]);
  assert.deepEqual(got.map(shape), WANT); assert.ok(got.every((r) => r.exercise_id === item.exercise_id));
  const [w] = await admin('select duration_seconds, results, fxa_private.session_lines(id) t from workout_sessions where id=$1', [s]);
  assert.equal(w.duration_seconds, 3120); assert.deepEqual(w.results, EXTRA.results);
  assert.match(w.t, /warm-up 20 kg × 10, 50 kg × 8, ↓ 47.5 kg × 6, 16 kg × 45s, 400 m\n- Finisher: 7 rounds \+ 5 reps/);
});
test('a client and a trainer alone keep the same facts; editing keeps the time that was recorded', async () => {
  const ex = JSON.stringify([{ name: 'Test row', planned: '4 × 8', sets: SETS }]);
  const own = await one('clientA', 'select save_own_workout($1,$2,now(),$3,null,null,$4)', [id(), 'Own', ex, JSON.stringify(EXTRA)]); assert.deepEqual((await admin(typed, [own])).map(shape), WANT);
  await one('clientA', 'select save_own_workout($1,$2,now(),$3,null,$4)', [id(), 'Own', JSON.stringify([{ name: 'Test row', sets: [{ weight_kg: 1, reps: 1 }] }]), own]);
  assert.deepEqual((await admin('select duration_seconds d, jsonb_array_length(results) n from workout_sessions where id=$1', [own]))[0], { d: 3120, n: 1 });
  const mine = await one('ptA', 'select save_my_workout($1,$2,now(),$3,null,null,null,$4)', [id(), 'Mine', ex, JSON.stringify(EXTRA)]);
  const [w] = await admin('select duration_seconds d, results r, exercises e from staff_fitness_workouts where id=$1', [mine]);
  assert.equal(w.d, 3120); assert.equal(w.r.length, 1); assert.equal(w.e[0].planned, '4 × 8'); assert.deepEqual(w.e[0].sets[3], { weight_kg: 16, reps: null, measure: 'seconds', amount: 45, per_side: true });
  for (const who of ['ptB', 'admin', 'clientB']) { await as(who); assert.equal((await rows('select id from staff_fitness_workouts')).length, 0); }
  await as('clientB'); assert.equal((await rows('select id from workout_set_logs')).length, 0);
});
test('seconds never pass as reps, and nonsense is refused in all three ways to save', async () => {
  const bad = [[{ reps: 45, measure: 'seconds' }, /not reps/], [{ amount: 45 }, /what was measured/], [{ reps: 5, kind: 'other' }, /kind of set/], [{ reps: 5, load_per: 'both' }, /load/], [{ amount: -1, measure: 'seconds' }, /measured/]];
  for (const [set, message] of bad) {
    const ex = JSON.stringify([{ name: 'Test row', sets: [set] }]);
    await assert.rejects(log('ptA', [set]), message); await assert.rejects(one('clientA', 'select save_own_workout($1,$2,now(),$3)', [id(), 'x', ex]), message); await assert.rejects(one('ptA', 'select save_my_workout($1,$2,now(),$3)', [id(), 'x', ex]), message);
  }
  await assert.rejects(log('ptA', SETS, { duration_seconds: 30000 }), /under 6 hours/); await assert.rejects(log('ptA', SETS, { results: [{ protocol: 'x' }] }), /not complete/);
  await assert.rejects(admin("insert into workout_set_logs(session_id,exercise_name,set_no,reps,measure) select gen_random_uuid(),'x',1,5,'seconds'"), /amount_check/);
});
test('sent twice is saved once, and an online session still uses exactly one', async () => {
  const request = id(); assert.equal(await log('ptA', SETS, EXTRA, request), await log('ptA', SETS, EXTRA, request)); assert.equal(await left(), 12);
  const finish = (r) => one('ptA', 'select finish_online_workout($1,$2,$3,$4,$5)', [work, JSON.stringify([{ item_id: item.id, set_no: 1, weight_kg: 40, reps: 10 }]), 'Tốt', r, JSON.stringify(EXTRA)]);
  const r = id(), a = await finish(r), b = await finish(r); assert.equal(a.history_id, b.history_id); assert.equal(await left(), 11);
  assert.equal((await admin('select duration_seconds d from workout_sessions where id=$1', [a.workout_session_id]))[0].d, 3120);
  await one('ptA', 'select save_my_workout($1,$2,now(),$3)', [id(), 'Mine', JSON.stringify([{ name: 'x', sets: [{ reps: 5 }] }])]); await one('clientA', 'select save_own_workout($1,$2,now(),$3)', [id(), 'Own', JSON.stringify([{ name: 'x', sets: [{ reps: 5 }] }])]);
  assert.equal(await left(), 11, 'training alone uses nothing');
});
test('a program is built from another one, week by week, and stays a draft until published', async () => {
  const before = JSON.stringify(await admin("select t.*, (select jsonb_agg(i order by i.position) from workout_template_items i where i.template_id=t.id) i from workout_templates t where program='BH-01' order by t.id"));
  const request = id(), make = (who) => one(who, 'select create_library_program($1,$2,null,null,null,$3)', [request, 'Hyper của tôi', 'BH-01']);
  const name = await make('ptA'); assert.equal(await make('ptA'), name);
  let days = await admin('select id, title, program_day d, status, created_by, (select count(*)::int from workout_template_items i where i.template_id=t.id) n from workout_templates t where program=$1 order by program_day', [name]);
  assert.deepEqual([days.length, new Set(days.map((x) => x.status)).size, days[0].status, days[0].n, days[0].created_by], [24, 1, 'draft', 18, u.ptA]);
  const copied = await one('ptA', 'select copy_library_days($1,$2)', [name, JSON.stringify(days.slice(18).map((x, i) => ({ id: x.id, day: 25 + i, title: `Tuần 5 · Ngày ${i + 1}`, title_en: `Week 5 · Day ${i + 1}` })))]); assert.equal(copied.length, 6);
  await one('ptA', 'select arrange_library_program($1,$2)', [name, JSON.stringify([{ id: days[0].id, day: 2, title: 'Tuần 1 · Ngày 2' }, { id: days[1].id, day: 1, title: 'Tuần 1 · Ngày 1' }])]);
  days = await admin('select id, title, program_day d from workout_templates where program=$1 order by program_day', [name]); assert.equal(days.length, 30); assert.deepEqual([days[0].title, days[29].title], ['Tuần 1 · Ngày 1', 'Tuần 5 · Ngày 6']);
  const seen = async (who) => (await one(who, 'select library_to_train()')).programs.some((p) => p.name === name);
  assert.equal(await seen('clientA'), false); await assert.rejects(one('ptB', 'select publish_library_program($1)', [name]), /admin must approve/); await assert.rejects(one('ptA', 'select start_my_program($1,$2)', [id(), name]), /not available/);
  assert.equal(await one('ptA', 'select publish_library_program($1)', [name]), 30); assert.equal(await seen('clientA'), true);
  const [hb] = await admin("select id from workout_templates where status='draft' and is_active limit 1");
  if (hb) { await assert.rejects(one('ptA', "update workout_templates set created_by=auth.uid() where id=$1 returning id", [hb.id]), /admin can approve/); await assert.rejects(one('ptA', "update workout_templates set status='ready' where id=$1 returning id", [hb.id]), /admin can approve/); } else assert.fail('no imported draft to test with');
  const p = await one('ptA', 'select start_my_program($1,$2)', [id(), name]); assert.equal((await admin('select count(*)::int n from staff_fitness_routines where program_id=$1', [p]))[0].n, 30);
  for (const who of ['clientA', 'manager']) await assert.rejects(one(who, 'select create_library_program($1,$2)', [id(), 'x'])); await as(null); await db.exec('set role anon'); await assert.rejects(rows("select publish_library_program('x')")); await db.exec('reset role');
  await assert.rejects(one('ptA', 'select arrange_library_program($1,$2)', ['BH-01', JSON.stringify([{ id: days[0].id, day: 1 }])]), /not found/);
  assert.equal(JSON.stringify(await admin("select t.*, (select jsonb_agg(i order by i.position) from workout_template_items i where i.template_id=t.id) i from workout_templates t where program='BH-01' order by t.id")), before, 'Basic Hyper is untouched');
});
test('a workout can hold timed blocks; an unknown kind of block is refused', async () => {
  const [e] = await admin('select id from workout_exercises limit 1');
  const make = (type) => one('ptA', 'select save_workout_template(null,null,$1,$2)', [JSON.stringify({ title: 'EMOM', status: 'draft', program_day: 3 }), JSON.stringify([{ exercise_id: e.id, sets: 1, reps: '10', plan: { block: { block_type: type, block_name: 'A', order: 1, optional: false }, order: 1, prescription: { quantity_unit: 'reps', quantity_range: { min: 10, max: 10 }, per_side: false }, start: { sets: 1, reps: '10', rest_seconds: null } } }])]);
  const t = await make('emom'); assert.deepEqual((await admin('select status, program_day d from workout_templates where id=$1', [t]))[0], { status: 'draft', d: 3 }); await assert.rejects(make('party'), /kind of block/);
});
test('undo and apply again: the functions are the same, records survive', async () => {
  const s = await log('ptA');
  const body = async () => (await admin("select string_agg(pg_get_functiondef(p.oid), '' order by proname) s from pg_proc p where proname in ('log_workout_session','save_own_workout','save_my_workout','finish_online_workout','save_workout_template','check_workout_items','session_lines')"))[0].s;
  const grants = async () => (await admin("select string_agg(p.oid::regprocedure::text || has_function_privilege('authenticated', p.oid, 'execute') || has_function_privilege('anon', p.oid, 'execute'), ',' order by proname) s from pg_proc p where proname in ('log_workout_session','save_own_workout','save_my_workout','finish_online_workout')"))[0].s;
  const now = await body(), g = await grants(); assert.match(g, /truefalse/);
  await db.exec(read(`supabase/rollback/${T}_down.sql`)); assert.doesNotMatch(await body(), /facts|p_extra/); assert.equal((await admin('select count(*)::int n from workout_set_logs where session_id=$1', [s]))[0].n, 5);
  await one('ptA', 'select save_my_workout($1,$2,now(),$3)', [id(), 'Old page', JSON.stringify([{ name: 'x', sets: [{ reps: 5 }] }])]);
  // Old records: only what the plan says in words is filled in; the rest stays unclassified. Undoing it gives back the same numbers.
  await as(null); await db.exec('delete from workout_set_logs; delete from staff_fitness_workouts');
  const items = await admin('select id, exercise_name name from client_workout_items where client_workout_id=$1 order by position limit 4', [work]);
  const plan = async (i, reps, unit) => admin('update client_workout_items set sets=2, reps=$2, plan=$3 where id=$1', [items[i].id, reps, unit ? JSON.stringify({ prescription: { quantity_unit: unit } }) : null]);
  await plan(0, '10', 'reps'); await plan(1, '30', 'seconds'); await plan(2, '30 sec each', null); await plan(3, '10', null);
  for (const i of [0, 1, 2, 3]) for (const n of [1, 2, 3]) await admin('insert into workout_set_logs(session_id,item_id,exercise_name,set_no,weight_kg,reps) values($1,$2,$3,$4,20,30)', [s, items[i].id, items[i].name, n]);
  await admin("insert into workout_set_logs(session_id,exercise_name,set_no,weight_kg,reps) values($1,'Wall Sit',1,20,30)", [s]);
  const [lib] = await admin('select id, name from workout_exercises order by name limit 1'), routine = id();
  await admin("insert into staff_fitness_routines(id,owner_id,request_id,title,items) values($1,$2,$3,'R',$4)", [routine, u.ptA, id(), JSON.stringify([{ exercise_id: lib.id, sets: 1, reps: '30', plan: { prescription: { quantity_unit: 'seconds' } } }])]);
  const sets = [{ reps: 30, weight_kg: 10 }, { reps: 30, weight_kg: 10 }];
  await admin("insert into staff_fitness_workouts(owner_id,request_id,routine_id,title,performed_at,exercises) values($1,$2,$3,'W',now(),$4)", [u.ptA, id(), routine, JSON.stringify([{ exercise_id: lib.id, name: lib.name, sets }, { exercise_id: null, name: 'Free', sets }])]);
  const plain = async () => [await admin('select exercise_name, set_no, weight_kg::float, reps from workout_set_logs order by exercise_name, item_id, set_no'), (await admin("select exercises from staff_fitness_workouts where title='W'"))[0].exercises]; const before = await plain();
  await as(null); await db.exec(read(M + T + '.sql')); assert.equal(await body(), now); assert.equal(await grants(), g);
  const kinds = async (i) => (await admin('select measure m, reps r, amount::float a from workout_set_logs where item_id=$1 order by set_no', [items[i].id])).map((x) => [x.m, x.r, x.a]);
  const none = [null, 30, null]; assert.deepEqual(await kinds(0), [['reps', 30, null], ['reps', 30, null], none]); assert.deepEqual(await kinds(1), [['seconds', null, 30], ['seconds', null, 30], none]); assert.deepEqual(await kinds(2), await kinds(1)); assert.deepEqual(await kinds(3), [none, none, none], 'a bare number is not proof');
  assert.deepEqual((await admin("select measure, reps, exercise_id from workout_set_logs where exercise_name='Wall Sit'"))[0], { measure: null, reps: 30, exercise_id: null });
  assert.deepEqual((await plain())[1], [{ exercise_id: lib.id, name: lib.name, sets: [{ reps: null, amount: 30, measure: 'seconds', weight_kg: 10 }, sets[1]] }, { exercise_id: null, name: 'Free', sets }]);
  await db.exec(read(`supabase/rollback/${T}_down.sql`)); assert.deepEqual(await plain(), before); await db.exec(read(M + T + '.sql')); assert.equal(await body(), now);
});

// Supersets made while adding exercises: in the library, a client's workout, a session and a workout done alone. Synthetic data only.
require('./register.cjs');
const Module = require('node:module'); const path = require('node:path');
const resolve = Module._resolveFilename, load = Module._load;
Module._resolveFilename = function (name, ...rest) { return resolve.call(this, name.startsWith('@/') ? path.join(__dirname, '..', `${name.slice(2)}.ts`) : name, ...rest); };
Module._load = function (name, ...rest) { return name === '@/lib/supabaseClient' ? { supabase: {} } : name === 'react' ? { useSyncExternalStore() {} } : load.call(this, name, ...rest); };
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270113100000_scan_finishes_saved_session', G = '20270115100000_one_scan_finishes', T = '20270120100000_typed_training_records';
const N = '20270126100000_supersets_everywhere';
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
  await db.exec(read(M + N + '.sql'));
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

const E = require('../lib/planEdit.ts'), P = require('../lib/workoutPlan.ts');
const row = (id, reps = '10') => ({ id, sets: 3, reps, rest_seconds: null, plan: null });
const kinds = (list) => list.map((x) => x.plan?.block.block_type || '-');
const tags = (list) => P.places(list.map(P.groupOf)).map((x) => x?.tag || '-');

test('two joined are a superset, three a triset, four a giant set; taking one out keeps the rest', () => {
  let l = E.addGroup([row('a')], row('b'), row('c')); assert.deepEqual([kinds(l), tags(l)], [['-', 'superset', 'superset'], ['-', 'A1', 'A2']]);
  l = E.addToGroup(l, 1, row('d')); assert.deepEqual([l.map((x) => x.id), kinds(l)], [['a', 'b', 'c', 'd'], ['-', 'triset', 'triset', 'triset']]);
  l = E.addToGroup(l, 3, row('e')); assert.equal(kinds(l)[4], 'giant_set');
  l = E.splitOut(l, 1); assert.deepEqual(tags(l), ['-', '-', 'A1', 'A2', 'A3']); assert.equal(l[1].plan.prescription.quantity_range.max, 10);
});
test('groups made in a session come back from the draft', () => {
  const l = E.joinAbove([row('a'), row('b'), row('c')], 1); const again = E.withBlocks([row('a'), row('b'), row('c')], JSON.parse(JSON.stringify(E.blocksOf(l))));
  assert.deepEqual(tags(again), ['A1', 'A2', '-']); assert.deepEqual(tags(E.withBlocks([row('a'), row('x'), row('b')], E.blocksOf(l))), ['-', '-', '-'], 'no longer neighbours');
});
test('a workout done alone: join, split, remove, save and read back', () => {
  const ex = (n) => ({ name: n }); const t = (l) => P.places(l.map((x) => x.group)).map((x) => x?.tag || '-');
  let l = E.joinOwn([ex('a'), ex('b'), ex('c'), ex('d')], 1, 'g1'); l = E.joinOwn(l, 2, 'g2'); assert.deepEqual([t(l), l[0].group.kind], [['A1', 'A2', 'A3', '-'], 'triset']);
  assert.deepEqual(E.savedGroups(l), [{ kind: 'triset', at: [0, 1, 2] }]); assert.deepEqual(P.places(E.readGroups(E.savedGroups(l), 4)).map((x) => x?.tag || '-'), ['A1', 'A2', 'A3', '-']);
  assert.deepEqual(t(E.splitOwn(l, 0, 'g3')), ['-', 'A1', 'A2', '-']); assert.deepEqual(E.savedGroups(E.splitOwn(l, 1, 'g3')), []); assert.deepEqual(E.savedGroups(E.sizedGroups(l.slice(1))), [{ kind: 'superset', at: [0, 1] }]); assert.equal(E.sizedGroups(l.slice(2))[0].group, null);
});
const items = async () => admin('select id, exercise_id, exercise_name, sets, reps, rest_seconds, target_kg, notes, plan from client_workout_items where client_workout_id=$1 order by position', [work]);
const saveItems = async (who, list) => { const [{ u: at }] = await admin('select updated_at::text u from client_workouts where id=$1', [work]); await as(who); return rows('select save_client_workout_items($1,$2,$3)', [work, at, JSON.stringify(list)]); };
test('a superset added to a client\'s workout is saved; an older app keeps every plan as it was', async () => {
  const before = await items(); await saveItems('ptA', before.map(({ plan, ...x }) => x)); assert.deepEqual((await items()).map((x) => x.plan), before.map((x) => x.plan));
  const blank = (n) => ({ exercise_id: null, exercise_name: n, sets: 3, reps: '12', rest_seconds: null, plan: null });
  await saveItems('ptA', E.addGroup(before, blank('Curl'), blank('Pushdown')).map((x) => ({ ...x, structured: true })));
  const now = await items(); assert.equal(now.length, before.length + 2); assert.deepEqual(now.slice(-2).map((x) => [x.exercise_name, x.plan.block.block_type]), [['Curl', 'superset'], ['Pushdown', 'superset']]); assert.deepEqual(tags(now).slice(-2).map((x) => x[1]), ['1', '2']);
  assert.deepEqual(now.slice(0, -2).map((x) => x.id), before.map((x) => x.id));
  await saveItems('ptA', E.splitOut(now, now.length - 1).map((x) => ({ ...x, structured: true }))); assert.deepEqual(tags(await items()).slice(-2), ['-', '-']);
  await assert.rejects(saveItems('ptA', [{ ...blank('X'), structured: true, plan: { block: { block_type: 'other' } } }]), /Unknown kind/); await assert.rejects(saveItems('clientA', before), /denied/i);
});
const DONE = [{ name: 'Curl', sets: [{ weight_kg: 10, reps: 10 }] }, { name: 'Pushdown', sets: [{ weight_kg: 20, reps: 10 }] }]; const G2 = [{ kind: 'superset', at: [0, 1] }];
test('a client\'s and a trainer\'s own workout keep which exercises were back to back', async () => {
  for (const [who, fn, table, last] of [['clientA', 'save_own_workout', 'workout_sessions', '$5,$6,$7'], ['ptA', 'save_my_workout', 'staff_fitness_workouts', '$5,$6,null,$7']]) {
    const save = (extra, old = null) => one(who, `select ${fn}($1,$2,$3,$4,${last})`, [id(), 'Arms', new Date().toISOString(), JSON.stringify(DONE), null, old, extra && JSON.stringify(extra)]);
    const read = async (x) => (await admin(`select groups from ${table} where id=$1`, [x]))[0].groups;
    const w = await save({ groups: G2, duration_seconds: 600 }); assert.deepEqual(await read(w), G2, who); await as(who); assert.deepEqual((await rows(`select groups from ${table} where id=$1`, [w]))[0].groups, G2);
    await save(null, w); assert.deepEqual(await read(w), G2, 'an older app that changes it does not lose them'); await save({ groups: [] }, w); assert.deepEqual(await read(w), []);
    assert.equal(await read(await save(null)), null); for (const bad of [[{ kind: 'x', at: [0, 1] }], [{ kind: 'superset', at: [0] }], [{ kind: 'superset', at: [0, 'a'] }]]) await assert.rejects(save({ groups: bad }), /superset/i);
  }
});
test('a routine keeps its superset', async () => {
  const list = E.joinAbove([{ name: 'Curl', sets: 3, reps: '10', rest_seconds: null, plan: null }, { name: 'Pushdown', sets: 3, reps: '10', rest_seconds: null, plan: null }], 1);
  const r = await one('ptA', 'select save_my_routine($1,null,$2,$3)', [id(), 'Arms', JSON.stringify(list)]); const [{ items: saved }] = await admin('select items from staff_fitness_routines where id=$1', [r]); assert.deepEqual(tags(saved), ['A1', 'A2']);
});
test('undo and apply again', async () => { await as(null); await db.exec(read(`supabase/rollback/${N}_down.sql`)); await db.exec(read(M + N + '.sql')); });

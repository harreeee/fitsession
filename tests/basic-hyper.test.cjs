// Basic Hyper: the 17 acceptance checks of the import, on a database at the state of production. Synthetic people only.
require('./register.cjs');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const { prescription, setCount, repsBySet, choices, toBlocks, rowNames, forOtherExercise } = require('../lib/workoutPlan.ts');
const LIMITS = M + '20270117100000_longer_programs.sql';
const IMPORT = M + '20270117110000_basic_hyper_import.sql';
const source = JSON.parse(read('scripts/basic-hyper-import/program.json'));
const t = (key, v = {}) => `${key}${Object.values(v).length ? ':' + Object.values(v).join('/') : ''}`;
let db, u, c, as, rows, earlier;
const id = () => crypto.randomUUID();
const admin = async (q, p = []) => { await as(null); return rows(q, p); };
const one = async (who, q, p = []) => { await as(who); return Object.values((await rows(q, p))[0])[0]; };
const TABLES = ['workout_exercises', 'workout_programs', 'workout_templates', 'workout_template_items', 'client_workouts', 'client_workout_items', 'client_programs', 'workout_sessions', 'workout_set_logs'];
const all = async () => { const out = {}; for (const x of TABLES) out[x] = await admin(`select * from ${x} order by 1`); return out; };
const day = async (w, d) => admin('select i.*, e.name_en, e.name from workout_template_items i join workout_templates t on t.id=i.template_id join workout_exercises e on e.id=i.exercise_id where t.source_key=$1 order by i.position', [`fxa-bh/w${w}d${d}`]);

before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await as(null);
  await db.exec('alter table workout_templates add column if not exists goal text');
  for (const f of ['20261225180000_own_workouts', '20261227100000_workout_template_programs', '20261227110000_workout_program_import', '20261228110000_workout_program_goals', '20261229100000_advanced_programs', '20261230100000_client_programs', '20261231100000_workout_plan_details', '20261231110000_handbook_program_import', '20270116100000_staff_own_fitness']) await db.exec(read(M + f + '.sql'));
  await rows("insert into workout_exercises(name) values('Good morning')"); // As a trainer added it in production.
  const [old] = await rows("select id from workout_templates where source_key='fxa-21/16'");
  await as('ptA'); await rows("select assign_workout_template($1,$2,'pt',null)", [c.A, old.id]);
  earlier = await all();
  await as(null); await db.exec(read(LIMITS)); await db.exec(read(LIMITS)); await db.exec(read(IMPORT));
});
after(() => db.close());

test('1–6: one program, 4 weeks of 6 separate workouts, 7 main exercises each, 168 in all', async () => {
  const p = await admin("select * from workout_programs where title='Basic Hyper'");
  assert.equal(p.length, 1); assert.deepEqual([p[0].weeks, p[0].days_per_week, p[0].level, p[0].name], [4, 6, null, 'BH-01']);
  const w = await admin("select plan->>'week' w, count(*)::int n from workout_templates where program='BH-01' group by 1 order by 1");
  assert.deepEqual(w.map((x) => x.n), [6, 6, 6, 6]);
  assert.deepEqual((await admin("select title from workout_templates where program='BH-01' order by program_day")).map((x) => x.title), source.workouts.map((x) => x.title));
  const n = await admin("select t.id, count(*)::int n from workout_template_items i join workout_templates t on t.id=i.template_id where t.program='BH-01' and i.plan#>'{block,choose}' is null group by 1");
  assert.equal(n.length, 24); assert.ok(n.every((x) => x.n === 7));
});

test('7–8, 13: every row equals the source: order, exercise, sets, reps, notes, GPP progression', async () => {
  const en = Object.fromEntries(source.exercises.map((e) => [e.key, (e.existing || e.name_en).toLowerCase()]));
  let checked = 0;
  for (const w of source.workouts) {
    const [, wk, d] = /w(\d)d(\d)/.exec(w.source_key); const got = await day(wk, d);
    assert.equal(got.length, w.items.length);
    w.items.forEach((item, i) => {
      assert.deepEqual([(got[i].name_en || got[i].name).toLowerCase(), got[i].sets, got[i].reps, got[i].rest_seconds, got[i].plan], [en[item.exercise], item.sets, item.reps, item.rest_seconds, item.plan], `${w.source_key} row ${i + 1}`);
      checked++;
    });
  }
  assert.equal(checked, 432);
  const table = async (from, to) => Promise.all([1, 2, 3, 4].map(async (w) => (await day(w, 4)).slice(from, to).map((r) => prescription(r, t))));
  assert.deepEqual(await table(0, 7), [
    ['3 × 20', '1 × 6-8-10-12-10-8-6 · plan.rest:60–90s', '4 × 8', '4 × 8', '3 × 10', '3 × 10', '4 × 8'],
    ['3 × 25', '1 × 8-10-12-14-12-10-8 · plan.rest:60–90s', '4 × 10', '4 × 10', '3 × 12', '3 × 12', '4 × 10'],
    ['3 × 30', '1 × 4-6-8-10-8-6-4 · plan.rest:60–90s', '4 × 12', '4 × 12', '3 × 15', '3 × 15', '4 × 12'],
    ['2 × 30', '1 × 6RM', '3 × 8', '3 × 8', '2 × 10', '2 × 10', '3 × 8']]);
  assert.deepEqual((await table(7, 18)).map((r) => [r[0], r[6], r[9]]), [['4 × 6 · RPE 9', '3 × 90s', '4 × 8'], ['4 × 8 · RPE 9', '3 × 90s', '4 × 10'], ['4 × 10 · RPE 9', '3 × 90s', '4 × 12'], ['2 × 8 · RPE 9', '2 × 90s', '2 × 12']]);
});

test('9: week 2 keeps 2× on days 1 and 2 only, with 14 sets to fill in', async () => {
  for (let d = 1; d <= 6; d++) {
    const r = (await day(2, d))[1];
    assert.deepEqual([r.sets, r.reps, setCount(r)], [d < 3 ? 2 : 1, '8-10-12-14-12-10-8', d < 3 ? 14 : 7]);
    assert.deepEqual(repsBySet(r).slice(-7), [8, 10, 12, 14, 12, 10, 8]);
    assert.equal(/2×/.test(r.plan.guide.vi), d < 3);
  }
});

test('10: week 4 is 1×6RM without a Pyramid note, and 3×8 keeps the note about set 4', async () => {
  for (let d = 1; d <= 6; d++) {
    const r = await day(4, d);
    assert.deepEqual([r[1].sets, r[1].reps, r[1].plan.guide, setCount(r[1])], [1, '6RM', undefined, 1]);
    assert.deepEqual([r[2].sets, r[2].reps], [3, '8']); assert.match(r[2].plan.guide.vi, /set thứ 4 drop set 3 lần/); assert.match(r[2].plan.guide.en, /After completing set 4/);
  }
});

test('11–12: 5 and 6 are a superset everywhere; GPP asks for 4 of 6, 1 of 3 and both arms', async () => {
  for (let w = 1; w <= 4; w++) for (let d = 1; d <= 6; d++) {
    const r = await day(w, d);
    assert.deepEqual(toBlocks(r).map((b) => [b.block.block_type, b.rows.length]), [['straight_set', 4], ['superset', 2], ['straight_set', 1], ['straight_set', 6], ['straight_set', 3], ['superset', 2]]);
    assert.deepEqual(choices(r).map((x) => [x.count, x.rows.length, x.whole]), [[4, 6, false], [1, 3, false], [2, 2, true]]);
  }
});

test('14: 45 source names, existing exercises reused and unchanged, 25 new ones made once', async () => {
  const now = await all();
  const before = new Set(earlier.workout_exercises.map((e) => e.id));
  assert.deepEqual(now.workout_exercises.filter((e) => before.has(e.id)), earlier.workout_exercises);
  assert.equal(now.workout_exercises.length - before.size, 25);
  const used = await admin("select i.plan->>'source_name' s, count(distinct i.exercise_id)::int n from workout_template_items i join workout_templates t on t.id=i.template_id where t.program='BH-01' group by 1");
  assert.equal(used.length, 45); assert.ok(used.every((x) => x.n === 1), 'one exercise in every week and in GPP');
  const leg = (await day(1, 3))[0]; assert.deepEqual([rowNames({ ...leg, exercise_name: leg.name, exercise_name_en: leg.name_en }, 'en')], [{ title: 'Leg Curl', library: 'Seated Leg Curl' }]);
  assert.ok((await day(1, 1)).every((r) => r.plan.how.vi && r.plan.how.en));
});

test('every exercise suggests a swap, and every suggestion is in the library', async () => {
  const names = new Set((await admin('select name_en from workout_exercises')).map((e) => e.name_en));
  for (const w of source.workouts) for (const i of w.items) {
    assert.ok(i.plan.substitution_candidates_en?.length, i.exercise);
    for (const n of i.plan.substitution_candidates_en) assert.ok(names.has(n), `${i.exercise}: ${n}`);
  }
});

test('15, 17: running it again adds nothing, and nothing else changed', async () => {
  const first = await all();
  await as(null); await db.exec(read(IMPORT));
  assert.deepEqual(await all(), first);
  for (const x of ['client_workouts', 'client_workout_items', 'client_programs', 'workout_sessions', 'workout_set_logs']) assert.deepEqual(first[x], earlier[x], x);
  const old = new Set(earlier.workout_template_items.map((r) => r.id));
  assert.deepEqual(first.workout_template_items.filter((r) => old.has(r.id)), earlier.workout_template_items);
});

test('16: a client gets one day or all 24, records 7 Pyramid sets and chosen GPP, and moves on; the copy is theirs', async () => {
  const days = await admin("select id from workout_templates where program='BH-01' order by program_day");
  const single = (await one('ptA', 'select assign_workouts($1,$2,$3)', [id(), c.A, JSON.stringify([{ template_id: days[0].id, mode: 'pt' }])]))[0];
  assert.equal((await admin('select count(*)::int n from client_workout_items where client_workout_id=$1', [single]))[0].n, 18);
  await one('ptA', 'select assign_client_program($1,$2,$3,$4)', [id(), c.A, 'BH-01', JSON.stringify(days.map((d) => ({ template_id: d.id, mode: 'pt' })))]);
  const over = async () => (await one('ptA', 'select program from training_overview(array[$1::uuid])', [c.A]));
  let p = await over(); assert.deepEqual([p.total, p.done, p.days[23].title], [24, 0, 'Tuần 4 · Ngày 6']);
  const items = await admin('select * from client_workout_items where client_workout_id=$1 order by position', [p.next_id]);
  const pyramid = items[1], gpp = items.slice(7, 11);
  const sets = [...repsBySet(pyramid).map((reps, i) => ({ item_id: pyramid.id, set_no: i + 1, weight_kg: 60, reps })), ...gpp.map((g) => ({ item_id: g.id, set_no: 1, weight_kg: 20, reps: 6 }))];
  await one('ptA', 'select log_workout_session($1,$2,$3,$4)', [p.next_id, JSON.stringify(sets), 'Tốt', id()]);
  p = await over(); assert.equal(p.done, 1); assert.equal(p.days.find((d) => d.id === p.next_id).title, 'Tuần 1 · Ngày 2');
  const copy = JSON.stringify(await admin('select * from client_workout_items where client_workout_id=$1 order by position', [p.next_id]));
  await admin("update workout_template_items set reps='99' where template_id=$1", [days[1].id]);
  assert.equal(JSON.stringify(await admin('select * from client_workout_items where client_workout_id=$1 order by position', [p.next_id])), copy);
});

test('16: a trainer follows it alone, GPP included as choices', async () => {
  await one('ptB', "select start_my_program($1,'BH-01')", [id()]);
  const p = await one('ptB', 'select my_program()'); assert.deepEqual([p.total, p.days.length], [24, 24]);
  assert.equal(choices(p.days[0].items).length, 3);
  await one('ptB', 'select save_my_workout($1,$2,now(),$3,null,null,$4)', [id(), 'x', JSON.stringify([{ name: 'Face pull', sets: [{ reps: 10 }] }, { name: 'Face pull', sets: [{ reps: 12 }] }]), p.next_id]);
  assert.equal((await one('ptB', 'select my_program()')).done, 1);
});

test('swapping an exercise keeps the training note and drops the words about the earlier one', () => {
  const plan = source.workouts[0].items[2].plan; const next = forOtherExercise(plan);
  assert.equal(next.source_name, undefined); assert.equal(next.how, undefined); assert.deepEqual(next.guide, plan.guide); assert.equal(plan.substitution_candidates_en[0], 'Incline Machine Bench Press');
});

test('a client program with more than 60 workouts is refused; the undo removes the import only', async () => {
  const [d] = await admin("select id from workout_templates where program='BH-01' limit 1");
  await assert.rejects(one('ptA', 'select assign_client_program($1,$2,$3,$4)', [id(), c.A, 'BH-01', JSON.stringify(Array(61).fill({ template_id: d.id }))]), /1 to 60/);
  await as(null); await db.exec(read('supabase/rollback/20270117110000_basic_hyper_import_down.sql')); await db.exec(read('supabase/rollback/20270117100000_longer_programs_down.sql'));
  assert.equal((await admin("select count(*)::int n from workout_templates where source_key like 'fxa-bh/%'"))[0].n, 0);
  const ids = new Set((await admin('select id from workout_exercises')).map((e) => e.id)); assert.ok(earlier.workout_exercises.every((e) => ids.has(e.id)));
});

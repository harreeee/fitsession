// Goal filter for the library, and the seven advanced programs.
require('./register.cjs');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const { recommendPrograms, NO_FILTER, PROGRAM_GOALS } = require('../lib/programs.ts');
const ADVANCED = M + '20261229100000_advanced_programs.sql';
const DOWN = 'supabase/rollback/20261229100000_advanced_programs_down.sql';
let db, c, as, rows, earlier;
const root = async (q, p) => { await as(null); return rows(q, p); };
const run = async (file) => { await as(null); await db.exec(read(file)); };
const state = async () => ({ e: await root('select * from workout_exercises order by id'), t: await root('select * from workout_templates order by id'), i: await root('select * from workout_template_items order by id') });

before(async () => {
  ({ db, c, as, rows } = await withFoundation());
  await db.exec('alter table workout_templates add column if not exists goal text');
  for (const f of ['20261227100000_workout_template_programs', '20261227110000_workout_program_import', '20261228110000_workout_program_goals']) await run(M + f + '.sql');
  earlier = await state();
  await run(ADVANCED);
});
after(() => db.close());

test('the migration is what the generator writes', () => {
  const was = read(ADVANCED);
  execFileSync('python3', ['scripts/workout-import/advanced.py']);
  assert.equal(read(ADVANCED), was);
});

test('39 workouts are added, nothing earlier changes, running it again changes nothing', async () => {
  const now = await state();
  for (const k of ['e', 't', 'i']) assert.deepEqual(now[k].filter((r) => earlier[k].some((x) => x.id === r.id)), earlier[k], k);
  assert.deepEqual([now.e.length - earlier.e.length, now.t.length - earlier.t.length, now.i.length - earlier.i.length], [45, 39, 221]);
  assert.deepEqual((await root("select program, count(*)::int n from workout_templates where source_key like 'fxa-adv/%' group by 1 order by 1")).map((r) => r.n), [7, 7, 4, 5, 6, 5, 5]);
  const added = now.t.filter((t) => /^fxa-adv/.test(t.source_key || ''));
  assert.ok(added.every((t) => t.title && t.title_en && t.goal && t.goal_en && t.level === 'advanced'));
  // The names say what the workout is for, not which file it came from.
  assert.ok(!/HLO|PHUL|PPLSpi|LUB|ULR|AAWO|bulking\.xlsx|Kim Nh/i.test(read(ADVANCED)));
  await root("update workout_programs set title='Tên riêng', goals='{core}' where name='NC-01'");
  await run(ADVANCED);
  assert.deepEqual(await state(), now);
  assert.deepEqual((await root("select title, goals from workout_programs where name='NC-01'"))[0], { title: 'Tên riêng', goals: ['core'] });
  await root("update workout_programs set title='Tăng cơ toàn thân, nhiều bài máy', goals='{muscle,strength}' where name='NC-01'");
});

test('sets and reps as in the source', async () => {
  const session = async (key) => (await root('select e.name_en, i.sets, i.reps, i.rest_seconds r from workout_template_items i join workout_templates t on t.id=i.template_id join workout_exercises e on e.id=i.exercise_id where t.source_key=$1 order by i.position', [key])).map((x) => [x.name_en, x.sets, x.reps, x.r].join('|'));
  assert.deepEqual(await session('fxa-adv/NC-04/1'), ['Barbell Incline Bench Press|3|6|120', 'Dips|4|10|120', 'Pendlay Row|3|8|120', 'Pull-up|5|5|120', 'Triceps pushdown|3|12|120', 'Biceps curl|3|12|120']);
  assert.deepEqual(await session('fxa-adv/NC-05/3'), ['Barbell back squat|5|5|', 'Leg press|3|15–12|', 'Machine Lying Leg Curl|2|20|', 'Machine Seated Calf Raise|5|15–6|']);
  assert.deepEqual((await session('fxa-adv/NC-07/4'))[0], 'Sumo Deadlift|4|12|90');
});

test('a coach can give one to a client', async () => {
  const [t] = await root("select id from workout_templates where source_key='fxa-adv/NC-06/2'");
  await as('ptA');
  await rows("select assign_workout_template($1,$2,'self')", [c.A, t.id]);
  await as('clientA');
  assert.equal((await rows("select 1 from client_workout_items i join client_workouts w on w.id=i.client_workout_id where w.title like 'Buổi 2 · Thân dưới A%'")).length, 7);
});

test('recommends by goal, and says so when nothing fits everything', async () => {
  const programs = await root('select * from workout_programs');
  assert.ok(programs.every((p) => p.goals.length && p.goals.every((g) => PROGRAM_GOALS.includes(g)) && p.best_for && p.best_for_en));
  const names = (f) => { const r = recommendPrograms(programs, { ...NO_FILTER, ...f }); return [r.exact, r.programs.map((p) => p.name)]; };
  assert.equal(names({})[1].length, 12);
  assert.equal(names({ goal: 'strength' })[1][0], 'GM-03');
  assert.deepEqual(names({ goal: 'glutes' }), [true, ['Day 1–6']]);
  assert.deepEqual(names({ goal: 'general', place: 'home' }), [true, ['GM-02']]);
  // Four days: programs that need five are out; the one whose main goal is strength comes first.
  const four = names({ goal: 'strength', days: 4 });
  assert.equal(four[0], true); assert.equal(four[1][0], 'GM-03'); assert.ok(!four[1].includes('NC-06'));
  // An unknown level stays, after those known to fit.
  const level = names({ goal: 'strength', level: 'advanced' })[1];
  assert.ok(level.indexOf('NC-07') < level.indexOf('GM-03'));
  assert.deepEqual(names({ goal: 'glutes', place: 'home' }), [false, ['Day 1–6']]);
  assert.deepEqual(names({ goal: 'fat_loss' }), [false, []]);
});

test('stops when an exercise it needs has changed', async () => {
  await as(null);
  await db.exec("begin; update workout_exercises set name_en='Changed' where name='Leg press'; savepoint s");
  await assert.rejects(db.exec(read(ADVANCED)), /changed or missing: Leg press/);
  await db.exec('rollback');
});

test('rollback removes them and keeps the client copy and its exercises', async () => {
  const copies = await root('select id, exercise_id from client_workout_items order by id');
  await run(DOWN);
  const now = await state();
  assert.deepEqual([now.t, now.i], [earlier.t, earlier.i]);
  assert.deepEqual(await root('select id, exercise_id from client_workout_items order by id'), copies);
  assert.equal((await root('select 1 from workout_programs')).length, 5);
  await run(ADVANCED);
  assert.equal((await state()).t.length, earlier.t.length + 39);
});

// Clear names and goals for the 21 imported workouts, without touching the training itself.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const GOALS = M + '20261228110000_workout_program_goals.sql';
const JOINED = 'select i.*, t.source_key, t.description from workout_template_items i join workout_templates t on t.id=i.template_id order by i.id';
let db, as, rows, before_items;
const root = async (q, p) => { await as(null); return rows(q, p); };

before(async () => {
  ({ db, as, rows } = await withFoundation());
  // Production has this column from an earlier change made by hand.
  await db.exec("alter table workout_templates add column if not exists goal text");
  await db.exec(read(M + '20261227100000_workout_template_programs.sql'));
  await db.exec(read(M + '20261227110000_workout_program_import.sql'));
  await root("update workout_templates set title='Tên của PT' where source_key='fxa-21/05'");
  before_items = await root(JOINED);
  await db.exec(read(GOALS)); await db.exec(read(GOALS));
});
after(() => db.close());

test('every untouched workout gets a name, goal and original title; training is unchanged', async () => {
  const t = await root("select * from workout_templates where source_key is not null order by source_key");
  assert.equal(t.length, 21);
  for (const w of t.filter((x) => x.source_key !== 'fxa-21/05')) assert.ok(w.goal && w.goal_en && w.title_en && w.source.original_title && w.source.original_title !== w.title, w.source_key);
  const own = t.find((x) => x.source_key === 'fxa-21/05');
  assert.deepEqual([own.title, own.goal], ['Tên của PT', null]);
  assert.deepEqual(await root(JOINED), before_items);
  const programs = (await root('select name from workout_programs order by position')).map((r) => r.name);
  assert.deepEqual(programs, (await root('select distinct program from workout_templates where program is not null order by 1')).map((r) => r.program));
});

test('saving keeps what an older form does not send', async () => {
  const [w] = await root("select * from workout_templates where source_key='fxa-21/01'");
  const items = JSON.stringify((await root('select exercise_id, sets, reps, rest_seconds, notes from workout_template_items where template_id=$1 order by position', [w.id])));
  const save = async (t) => { const [{ updated_at }] = await root('select updated_at::text from workout_templates where id=$1', [w.id]); await as('ptA'); await rows('select save_workout_template($1,$2,$3,$4)', [w.id, updated_at, JSON.stringify(t), items]); return (await root('select * from workout_templates where id=$1', [w.id]))[0]; };
  let r = await save({ title: 'Tên mới' });
  assert.deepEqual([r.title, r.goal, r.program, r.minutes], ['Tên mới', w.goal, w.program, 56]);
  r = await save({ title: 'Tên mới', goal: 'Mục tiêu khác', program: '', minutes: null });
  assert.deepEqual([r.goal, r.program, r.minutes], ['Mục tiêu khác', null, null]);
});

test('only staff read or change programs', async () => {
  await as('clientA'); assert.equal((await rows('select * from workout_programs')).length, 0);
  await as('ptA'); assert.equal((await rows("update workout_programs set goal='x' where name='GM-01' returning name")).length, 1);
  await assert.rejects(rows("delete from workout_programs"), /permission denied/);
});

test('rollback brings the original titles back', async () => {
  await as(null); await db.exec(read('supabase/rollback/20261228110000_workout_program_goals_down.sql'));
  assert.equal((await rows("select title from workout_templates where source_key='fxa-21/14'"))[0].title, 'GM-03 Lower A');
  assert.equal((await rows("select to_regclass('public.workout_programs') a"))[0].a, null);
});

// The 21 PDF workouts: complete, in order, imported once, and usable like any other workout.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');

const SCHEMA = M + '20261227100000_workout_template_programs.sql';
const IMPORT = M + '20261227110000_workout_program_import.sql';
const dir = 'scripts/workout-import/';
const source = JSON.parse(read(dir + 'source.json'));
const mapping = JSON.parse(read(dir + 'exercises.json'));
let db, u, c, as, rows, seeded;
const admin = async (q, p) => { await as(null); return rows(q, p); };
const call = async (sql, p = []) => Object.values((await rows(`select ${sql} as r`, p))[0])[0];
const all = async () => ({
  exercises: await admin('select id, name, name_en, category, equipment, notes, is_active from workout_exercises order by id'),
  templates: await admin('select id, title, program, source_key, description, updated_at from workout_templates order by id'),
  items: await admin('select * from workout_template_items order by id'),
});

before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  seeded = await admin('select id, name, name_en, category, equipment, notes, is_active from workout_exercises order by id');
  await db.exec(read(SCHEMA)); await db.exec(read(SCHEMA));
  await db.exec(read(IMPORT));
});
after(() => db.close());

test('21 workouts in 5 programs, every row in its place', async () => {
  const got = await admin(`select t.source_key, t.title, t.program, i.position, e.name_en, i.sets, i.reps, i.rest_seconds from workout_templates t
    join workout_template_items i on i.template_id = t.id join workout_exercises e on e.id = i.exercise_id order by t.source_key, i.position`);
  const en = new Map(mapping.flatMap((e) => e.source_names.map((n) => [n, e.name_en])));
  const want = source.flatMap((w) => w.items.map((item, position) => [w.title, w.program, position, en.get(item.name)]));
  assert.equal(source.length, 21);
  assert.equal(want.length, 200);
  assert.deepEqual(got.map((r) => [r.title, r.program, r.position, r.name_en]), want);
  assert.deepEqual((await admin('select program, count(*)::int n from workout_templates group by 1 order by 1')).map((r) => [r.program, r.n]),
    [['Day 1–6', 5], ['GM-01', 3], ['GM-02', 4], ['GM-03', 5], ['GM-04', 4]]);
  source.flatMap((w) => w.items).forEach((item, i) => {
    const sets = item.group ? item.group.sets : Number((/^(\d+) sets?/.exec(item.prescription) || [0, 1])[1]);
    assert.equal(got[i].sets, sets, item.name);
    if (item.rest_seconds !== null && !/Rest 60 sec after each round/.test(item.prescription)) assert.equal(got[i].rest_seconds, item.rest_seconds, item.name);
  });
});

test('library: 14 reused and untouched, 90 new, no two alike', async () => {
  const now = await admin('select id, name, name_en, category, equipment, notes, is_active from workout_exercises order by id');
  assert.deepEqual(now.filter((e) => seeded.some((s) => s.id === e.id)), seeded);
  assert.equal(now.length - seeded.length, 90);
  const reused = await admin('select distinct i.exercise_id from workout_template_items i');
  assert.equal(reused.filter((r) => seeded.some((s) => s.id === r.exercise_id)).length, 14);
  const plain = (n) => n.toLowerCase().replace(/\bdb\b/g, 'dumbbell').replace(/\bbb\b/g, 'barbell').replace(/[^a-z0-9]/g, '');
  for (const field of ['name', 'name_en']) {
    const names = now.map((e) => (field === 'name' ? e.name.toLowerCase() : plain(e.name_en)));
    assert.equal(new Set(names).size, names.length, field);
  }
  assert.deepEqual(await admin('select 1 from client_workouts'), [], 'nothing assigned');
});

test('running it again changes nothing, also after a coach edited a workout', async () => {
  const first = await all();
  await as(null); await db.exec(read(IMPORT));
  assert.deepEqual(await all(), first);
  const [t] = await admin("select id, updated_at from workout_templates where source_key='fxa-21/14'");
  const [e] = seeded;
  await as('ptA');
  await call('save_workout_template($1,$2,$3,$4)', [t.id, t.updated_at, { title: 'GM-03 Lower A' }, JSON.stringify([{ exercise_id: e.id, sets: 3, reps: '8' }])]);
  const edited = await all();
  assert.equal(edited.templates.find((x) => x.id === t.id).program, 'GM-03');
  await as(null); await db.exec(read(IMPORT));
  assert.deepEqual(await all(), edited);
});

test('all or nothing: a changed library or a same-named workout stops it', async () => {
  await as(null);
  await db.exec('begin; delete from workout_templates; delete from workout_exercises where id not in (select id from workout_exercises where created_by is null and notes is null limit 0) and name_en = \'Pallof Press\'');
  await db.exec("update workout_exercises set name_en='Changed' where name='Goblet squat'");
  await db.exec('savepoint s');
  await assert.rejects(db.exec(read(IMPORT)), /changed or missing: Goblet squat/);
  await db.exec("rollback to s; update workout_exercises set name_en='Goblet squat' where name='Goblet squat'; insert into workout_templates(title) values ('day 5'); savepoint s2");
  await assert.rejects(db.exec(read(IMPORT)), /already exist: day 5/);
  await db.exec('rollback to s2; rollback');
});

test('PT assigns it, the client sees only their own copy, sets are recorded', async () => {
  const [t] = await admin("select id from workout_templates where source_key='fxa-21/16'");
  await as('ptA');
  assert.equal((await rows('select id from workout_templates')).length, 21);
  const pt = await call('assign_workout_template($1,$2)', [c.A, t.id]);
  const self = await call("assign_workout_template($1,$2,'self')", [c.A, t.id]);
  await as('ptB'); await assert.rejects(call('assign_workout_template($1,$2)', [c.A, t.id]), /not assigned/);
  await as('clientB'); assert.deepEqual(await rows('select id from client_workouts'), []);
  assert.deepEqual(await rows('select id from workout_templates'), [], 'clients do not see the library');
  await as('clientA');
  const items = await rows('select * from client_workout_items where client_workout_id=$1 order by position', [self]);
  assert.deepEqual(items.map((i) => i.exercise_name_en), source[15].items.map((i) => mapping.find((e) => e.source_names.includes(i.name)).name_en));
  assert.match(items[7].notes, /^Superset A \(2 sets\)/);
  const log = (workout, item, who) => as(who).then(() => call('log_workout_session($1,$2,null,$3)', [workout, JSON.stringify([{ item_id: item, set_no: 1, weight_kg: 40, reps: 6 }]), crypto.randomUUID()]));
  await log(self, items[3].id, 'clientA');
  const [ptItem] = await admin('select id from client_workout_items where client_workout_id=$1 and position=3', [pt]);
  await log(pt, ptItem.id, 'ptA');
  assert.equal((await admin('select 1 from workout_set_logs where weight_kg=40 and reps=6')).length, 2);
});

test('rollback removes the import, keeps the earlier library and what clients have', async () => {
  const before = await admin('select count(*)::int n from client_workout_items');
  await db.exec(read('supabase/rollback/20261227110000_workout_program_import_down.sql'));
  assert.equal((await admin("select 1 from workout_templates where source_key is not null")).length, 0);
  assert.deepEqual(await admin('select count(*)::int n from client_workout_items'), before);
  const now = await admin('select id from workout_exercises');
  assert.ok(seeded.every((e) => now.some((x) => x.id === e.id)));
});

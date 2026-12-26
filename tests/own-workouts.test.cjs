// A client's own workouts: theirs to write, change and remove; coaches read; nothing is charged.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');

const MIGRATION = M + '20261225180000_own_workouts.sql';
let db, u, c, as, rows, squat;
const id = () => crypto.randomUUID();
const ago = (days) => new Date(Date.now() - days * 86400e3).toISOString();
const save = async (who, over = {}) => {
  await as(who);
  const w = { request: id(), title: 'Leg day', at: ago(0), exercises: [{ exercise_id: squat.id, name: 'x', sets: [{ weight_kg: 60, reps: 8 }, { weight_kg: 62.5, reps: 6 }] }, { exercise_id: null, name: ' Sled push ', sets: [{ weight_kg: null, reps: 10 }] }], notes: null, session: null, ...over };
  return (await rows('select save_own_workout($1,$2,$3,$4,$5,$6) as id', [w.request, w.title, w.at, JSON.stringify(w.exercises), w.notes, w.session]))[0].id;
};
const sets = (session) => rows('select exercise_name, set_no, weight_kg::float as kg, reps from workout_set_logs where session_id=$1 order by created_at', [session]);

before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await db.exec(read(MIGRATION));
  await db.exec(read(MIGRATION));
  [squat] = await rows("select id, name, name_en from workout_exercises where name_en='Barbell back squat'");
  await rows("insert into session_packages(client_id,total_sessions,remaining_sessions) values($1,10,10)", [c.A]);
});
after(() => db.close());

test('records library and own exercises in order, and a retry does not double it', async () => {
  const request = id();
  const first = await save('clientA', { request });
  assert.equal(await save('clientA', { request }), first);
  const [s] = await rows('select title, mode, client_id, client_workout_id from workout_sessions');
  assert.deepEqual(s, { title: 'Leg day', mode: 'self', client_id: c.A, client_workout_id: null });
  assert.deepEqual(await sets(first), [
    { exercise_name: squat.name, set_no: 1, kg: 60, reps: 8 }, { exercise_name: squat.name, set_no: 2, kg: 62.5, reps: 6 }, { exercise_name: 'Sled push', set_no: 1, kg: null, reps: 10 }]);
});

test('a typed library name is the library exercise, in either language', async () => {
  const s = await save('clientA', { exercises: [{ name: 'barbell BACK squat', sets: [{ reps: 5 }] }, { name: squat.name, sets: [{ reps: 4 }] }] });
  assert.deepEqual(await rows('select distinct exercise_name, exercise_name_en from workout_set_logs where session_id=$1', [s]), [{ exercise_name: squat.name, exercise_name_en: squat.name_en }]);
  await rows('select delete_own_workout($1)', [s]);
});

test('a note alone is enough; nothing at all is not', async () => {
  await save('clientA', { title: 'Run', exercises: [], notes: '5 km easy' });
  await assert.rejects(save('clientA', { exercises: [], notes: '  ' }), /exercise or a note/);
  await assert.rejects(save('clientA', { title: ' ' }), /name/);
});

test('refuses impossible numbers and dates', async () => {
  const one = (set) => [{ name: 'Row', sets: [set] }];
  for (const [over, why] of [
    [{ exercises: one({ weight_kg: 1001, reps: 5 }) }, /Weight/], [{ exercises: one({ weight_kg: 10, reps: 201 }) }, /Reps/],
    [{ exercises: one({}) }, /kg or reps/], [{ exercises: [{ name: '', sets: [{ reps: 5 }] }] }, /name/], [{ exercises: [{ name: 'Row', sets: [] }] }, /sets/],
    [{ at: ago(33) }, /31 days/], [{ at: ago(-1) }, /31 days/], [{ at: null }, /31 days/],
  ]) await assert.rejects(save('clientA', over), why);
  await as('clientA');
  assert.equal((await rows('select id from workout_sessions')).length, 2, 'a refused one leaves nothing behind');
});

test('the client changes and removes only their own', async () => {
  const mine = await save('clientA');
  await save('clientA', { session: mine, title: 'Legs', exercises: [{ exercise_id: squat.id, sets: [{ weight_kg: 70, reps: 5 }] }], notes: 'Felt strong' });
  assert.deepEqual([await sets(mine), (await rows('select title, notes from workout_sessions where id=$1', [mine]))[0]], [[{ exercise_name: squat.name, set_no: 1, kg: 70, reps: 5 }], { title: 'Legs', notes: 'Felt strong' }]);
  await as(null);
  await rows("update workout_sessions set performed_at=now()-interval '60 days' where id=$1", [mine]);
  const [{ performed_at }] = await rows('select performed_at::text from workout_sessions where id=$1', [mine]);
  await save('clientA', { session: mine, at: performed_at }); // An old one can be corrected without moving it.
  await assert.rejects(save('clientB', { session: mine }), /not found/);
  await as('clientB');
  await assert.rejects(rows('select delete_own_workout($1)', [mine]), /not found/);
  for (const who of ['ptA', 'admin']) {
    await assert.rejects(save(who), /Access denied/);
    await assert.rejects(rows('select delete_own_workout($1)', [mine]), /Access denied/);
  }
  await as('clientA');
  await assert.rejects(rows("update workout_sessions set title='x'"), /permission denied/);
  await rows('select delete_own_workout($1)', [mine]);
  assert.equal((await rows('select id from workout_sessions where id=$1', [mine])).length + (await sets(mine)).length, 0);
});

test('a workout recorded with a coach cannot be changed as an own one', async () => {
  await as(null);
  const [w] = await rows("insert into client_workouts(client_id,title,mode) values($1,'PT plan','self') returning id", [c.A]);
  const [i] = await rows("insert into client_workout_items(client_workout_id,position,exercise_name) values($1,0,'Squat') returning id", [w.id]);
  await as('clientA');
  const [{ s }] = await rows('select log_workout_session($1,$2,null,$3) as s', [w.id, JSON.stringify([{ item_id: i.id, set_no: 1, weight_kg: 40, reps: 5 }]), id()]);
  await assert.rejects(save('clientA', { session: s }), /not found/);
  await as('clientA');
  await assert.rejects(rows('select delete_own_workout($1)', [s]), /not found/);
});

test('coaches read it, other clients do not, and no session is used', async () => {
  const mine = await save('clientA');
  const seen = async (who) => { await as(who); return [(await rows('select id from workout_sessions where id=$1', [mine])).length, (await sets(mine)).length]; };
  for (const who of ['ptA', 'ncA', 'manager']) assert.deepEqual(await seen(who), [1, 3], who);
  for (const who of ['clientB', 'gone']) assert.deepEqual(await seen(who), [0, 0], who);
  await as(null);
  assert.equal((await rows('select remaining_sessions r from session_packages'))[0].r, 10);
  assert.equal((await rows('select id from session_history')).length, 0);
});

test('the picker shows active exercises to clients only, without staff notes', async () => {
  await as(null);
  await rows("update workout_exercises set is_active=false where name='Plank'");
  await as('clientA');
  const list = await rows('select * from client_exercises()');
  assert.ok(list.length > 15 && !list.some((e) => e.name === 'Plank'));
  assert.deepEqual(Object.keys(list[0]), ['id', 'name', 'name_en', 'category']);
  assert.equal((await rows('select id from workout_exercises')).length, 0);
  await as('ptA');
  await assert.rejects(rows('select * from client_exercises()'), /Access denied/);
});

test('rollback keeps what clients recorded', async () => {
  await as(null);
  const n = (await rows('select id from workout_sessions')).length;
  await db.exec(read('supabase/rollback/20261225180000_own_workouts_down.sql'));
  assert.equal((await rows('select id from workout_sessions')).length, n);
  await db.exec(read(MIGRATION));
});

// Weight and nutrition goals with history, and the coach's notice above 10%. Synthetic data only.
require('./register.cjs');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Module = require('node:module');
const { withFoundation, read, M } = require('./with-foundation.cjs');

const MIGRATION = M + '20261226100000_client_goals_history.sql';
const DOWN = 'supabase/rollback/20261226100000_client_goals_history_down.sql';
let db, u, c, as, rows, today;
const shift = (day, n) => new Date(Date.parse(day + 'T12:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const ALL = [1, 2, 3, 4, 5, 6, 7];
const weight = async (who, over = {}) => {
  await as(who);
  const g = { client: c.A, dir: 'lose', from: 60, to: 50, mid: 56, on: today, ...over };
  return (await rows('select save_weight_goal($1,$2,$3,$4,$5,$6) as id', [g.client, g.dir, g.from, g.to, g.mid, g.on]))[0].id;
};
const nutrition = async (who, over = {}) => {
  await as(who);
  const g = { client: c.A, kcal: 1300, p: 40, c: 35, f: 25, days: ALL, on: today, ...over };
  return (await rows('select save_nutrition_goal($1,$2,$3,$4,$5,$6,$7) as id', [g.client, g.kcal, g.p, g.c, g.f, g.days, g.on]))[0].id;
};
const at = (day) => `${day} 00:00:00 America/Toronto`; // The first minute of the day: never in the future.
const meal = async (kcals, day = today, edit = null) => {
  await as('clientA');
  const items = kcals.map((kcal, i) => ({ name: `Food ${i}`, kcal }));
  return (await rows('select save_meal($1,$2,$3,$4,$5) as m', [edit?.id ?? null, crypto.randomUUID(), edit?.version ?? null, JSON.stringify({ eaten_at: at(day), meal_type: 'lunch' }), JSON.stringify(items)]))[0].m;
};
const alerts = async (who = 'ncA') => { await as(who); return rows('select id, client_name, day::text, eaten_kcal::float as eaten, goal_kcal as goal, seen_at from my_nutrition_alerts()'); };
const reset = async () => { await as(null); await db.exec('delete from meals; delete from nutrition_alerts; delete from client_nutrition_goals; delete from client_weight_goals; delete from client_goals; delete from body_weight_entries'); };

before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await db.query("insert into body_weight_entries(client_id,measured_at,weight_kg,source) values($1,now()-interval '3 days',62,'client')", [c.A]);
  await db.query("insert into client_goals(client_id,weight_direction,target_weight_kg,daily_steps) values($1,'lose',55,8000),($2,'maintain',70,null)", [c.A, c.B]);
  await db.exec(read(MIGRATION));
  await db.exec(read(MIGRATION));
  [{ today }] = await rows("select fxa_private.toronto_today()::text as today");
});
after(() => db.close());

test('goals that existed before are carried over once, with a start only when known', async () => {
  const got = await rows('select client_id, direction, start_weight_kg::float s, target_weight_kg::float t from client_weight_goals order by target_weight_kg');
  assert.deepEqual(got, [{ client_id: c.A, direction: 'lose', s: 62, t: 55 }, { client_id: c.B, direction: 'maintain', s: null, t: 70 }]);
});

test('only the assigned nutrition coach and admin set weight and nutrition goals', async () => {
  for (const who of ['ptA', 'ptB', 'ncB', 'manager', 'clientA', 'gone']) {
    await assert.rejects(weight(who), /Access denied/, who);
    await assert.rejects(nutrition(who), /Access denied/, who);
    for (const f of ['end_weight_goal', 'end_nutrition_goal']) { await as(who); await assert.rejects(rows(`select ${f}($1)`, [c.A]), /Access denied/, who); }
  }
  await reset();
  await weight('ncA'); await nutrition('ncA');
  await weight('admin', { client: c.B }); await nutrition('admin', { client: c.B });
});

test('no role writes the tables directly, or reads the notices table', async () => {
  for (const who of ['admin', 'ncA', 'ptA', 'clientA']) {
    await as(who);
    for (const t of ['client_weight_goals', 'client_nutrition_goals']) {
      await assert.rejects(rows(`update ${t} set starts_on=starts_on`), /permission denied/);
      await assert.rejects(rows(`delete from ${t}`), /permission denied/);
    }
    await assert.rejects(rows('select * from nutrition_alerts'), /permission denied/);
    await assert.rejects(rows('select fxa_private.sync_nutrition_alert($1,$2)', [c.A, today]), /permission denied/);
  }
});

test('coaches read every goal, a client only their own', async () => {
  const seen = async (who) => { await as(who); return [(await rows('select id from client_weight_goals')).length, (await rows('select id from client_nutrition_goals')).length]; };
  for (const [who, n] of Object.entries({ ptA: 2, ptB: 2, ncB: 2, manager: 2, clientA: 1, clientB: 1, gone: 0 })) assert.deepEqual(await seen(who), [n, n], who);
});

test('a PT still sets steps and cardio, but not the weight in client_goals', async () => {
  await as('ptA');
  const upsert = (cols, vals) => rows(`insert into client_goals(client_id,updated_by,${cols}) values($1,$2,${vals}) on conflict (client_id) do update set ${cols.split(',').map((x) => `${x}=excluded.${x}`).join()}, updated_by=excluded.updated_by`, [c.A, u.ptA]);
  await upsert('daily_steps,weekly_cardio_min', '8000,150');
  await upsert('weight_direction,target_weight_kg,daily_steps', "'lose',50,9000"); // The earlier app sends the whole row.
  await assert.rejects(upsert('target_weight_kg', '48'), /nutrition coach/);
  await assert.rejects(rows("update client_goals set weight_direction='gain' where client_id=$1", [c.A]), /nutrition coach/);
  const [g] = await rows('select weight_direction d, target_weight_kg::float t, daily_steps s from client_goals where client_id=$1', [c.A]);
  assert.deepEqual(g, { d: 'lose', t: 50, s: 9000 });
});

test('weight: corrections keep one goal, a new target moves the old one to the history', async () => {
  await reset();
  const first = await weight('ncA', { on: shift(today, -30) });
  assert.equal(await weight('ncA', { to: 51, on: shift(today, -30) }), first, 'same day is a correction');
  await as(null);
  await rows("update client_weight_goals set created_at=now()-interval '30 days' where id=$1", [first]);
  assert.equal(await weight('ncA', { to: 51, mid: 55, on: shift(today, -29) }), first, 'same target is a correction');
  await as(null);
  await rows("insert into body_weight_entries(client_id,measured_at,weight_kg,source) values($1,now()-interval '2 days',50.8,'client')", [c.A]);
  const second = await weight('ncA', { from: 50.8, to: 48, mid: null });
  await as('clientA');
  assert.deepEqual(await rows('select id, ended_on::text e, reached from client_weight_goals order by starts_on'), [{ id: first, e: today, reached: true }, { id: second, e: null, reached: false }]);
  await as('ncA');
  await rows('select end_weight_goal($1)', [c.A]);
  assert.deepEqual(await rows('select weight_direction d, target_weight_kg t from client_goals where client_id=$1', [c.A]), [{ d: null, t: null }]);
  assert.equal((await rows('select id from client_weight_goals where ended_on is null')).length, 0);
});

test('weight and nutrition refuse impossible goals', async () => {
  for (const [o, why] of [[{ to: 60 }, /direction/], [{ dir: 'gain' }, /direction/], [{ mid: 50 }, /milestone/], [{ mid: 61 }, /milestone/], [{ dir: 'maintain', to: 60 }, /milestone/], [{ on: shift(today, 1) }, /start date/], [{ from: 10 }, /Weights/], [{ dir: null }, /direction/]]) await assert.rejects(weight('ncA', o), why);
  for (const [o, why] of [[{ kcal: 999 }, /Calories/], [{ kcal: null }, /Calories/], [{ p: 45 }, /100%/], [{ p: 110, c: -35 }, /100%/], [{ days: [] }, /day/], [{ days: [8] }, /day/], [{ on: shift(today, -1) }, /start/], [{ on: shift(today, 91) }, /start/]]) await assert.rejects(nutrition('ncA', o), why);
});

test('nutrition: an upcoming goal ends the current one the day before, and can be replaced', async () => {
  await reset();
  const first = await nutrition('ncA');
  await as(null);
  await rows('update client_nutrition_goals set starts_on=$1', [shift(today, -20)]);
  const list = () => rows('select kcal, starts_on::text s, ended_on::text e from client_nutrition_goals order by starts_on');
  await nutrition('ncA', { kcal: 1400, on: shift(today, 3) });
  assert.deepEqual(await list(), [{ kcal: 1300, s: shift(today, -20), e: shift(today, 2) }, { kcal: 1400, s: shift(today, 3), e: null }]);
  await nutrition('ncA', { kcal: 1500, on: shift(today, 5) });
  assert.deepEqual(await list(), [{ kcal: 1300, s: shift(today, -20), e: shift(today, 4) }, { kcal: 1500, s: shift(today, 5), e: null }]);
  assert.equal(await nutrition('ncA', { on: today }), first, 'back to the same numbers keeps the goal');
  assert.deepEqual(await list(), [{ kcal: 1300, s: shift(today, -20), e: null }]);
  await rows('select end_nutrition_goal($1)', [c.A]);
  assert.deepEqual(await list(), [{ kcal: 1300, s: shift(today, -20), e: shift(today, -1) }]);
});

test('the coach is told above 10%, not at 10%, once per day', async () => {
  await reset();
  await nutrition('ncA');
  const m = await meal([800, 630]);
  assert.deepEqual(await alerts(), [], '1430 is exactly 10%');
  await meal([800, 630.1], today, m);
  const [a, ...more] = await alerts();
  assert.deepEqual([a.client_name, a.day, a.eaten, a.goal, a.seen_at, more.length], ['A', today, 1430.1, 1300, null, 0]);
  await meal([100, null]);
  const [b, ...rest] = await alerts();
  assert.deepEqual([b.id, b.eaten, rest.length], [a.id, 1530.1, 0], 'same notice, new total; unknown calories are left out');
  assert.equal((await alerts('admin')).length, 1);
  assert.equal((await alerts('ncB')).length, 0);
  for (const who of ['ptA', 'clientA', 'manager']) await assert.rejects(alerts(who), /Access denied/);
  for (const who of ['ncB', 'admin', 'ptA', 'clientA']) { await as(who); await assert.rejects(rows('select mark_nutrition_alert_seen($1)', [a.id]), /Access denied/); }
  await as('ncA');
  await rows('select mark_nutrition_alert_seen($1)', [a.id]);
  await meal([200]);
  assert.ok((await alerts())[0].seen_at, 'more food the same day does not notify again');
});

test('the notice goes away when the day is corrected, moved or deleted', async () => {
  await reset();
  await nutrition('ncA');
  await as(null);
  await rows('update client_nutrition_goals set starts_on=$1', [shift(today, -20)]);
  let m = await meal([1600]);
  assert.equal((await alerts()).length, 1);
  m = await meal([1200], today, m);
  assert.equal((await alerts()).length, 0);
  m = await meal([1600], shift(today, -2), m);
  assert.deepEqual((await alerts()).map((x) => x.day), [shift(today, -2)]);
  await as('clientA');
  await rows('delete from meals where id=$1', [m.id]);
  assert.equal((await alerts()).length, 0);
  await meal([1600], shift(today, -8));
  assert.equal((await alerts()).length, 0, 'an old day is not news');
});

test('only included weekdays count, and a goal set later the same day applies to it', async () => {
  await reset();
  const [{ d }] = await rows('select extract(isodow from $1::date)::int d', [today]);
  await meal([1600]);
  assert.equal((await alerts()).length, 0);
  await nutrition('ncA', { days: ALL.filter((x) => x !== d) });
  assert.equal((await alerts()).length, 0);
  await nutrition('ncA');
  assert.equal((await alerts()).length, 1);
  await as('ncA');
  await rows('select end_nutrition_goal($1)', [c.A]);
  assert.equal((await alerts()).length, 0);
});

test('screen rules match the database', () => {
  const load = Module._load;
  Module._load = (name, ...a) => name === '@/lib/supabaseClient' ? { supabase: {} } : load(name.startsWith('@/') ? require('node:path').resolve(name.slice(2) + '.ts') : name, ...a);
  const g = require('../lib/goals.ts');
  Module._load = load;
  const goal = { id: 'a', kcal: 1300, protein_pct: 40, carbs_pct: 35, fat_pct: 25, weekdays: [1, 2, 3, 4, 5], starts_on: '2026-12-01', ended_on: null };
  assert.deepEqual(g.macroGrams(goal), { protein_g: 130, carbs_g: 114, fat_g: 36 });
  assert.equal(g.nutritionGoalOn([goal], '2026-12-25'), goal);
  assert.equal(g.nutritionGoalOn([goal], '2026-12-26'), null); // Saturday
  assert.equal(g.nutritionGoalOn([goal], '2026-11-30'), null);
  assert.equal(g.coachIsNotified(1430, 1300, '2026-12-25', '2026-12-25'), false);
  assert.equal(g.coachIsNotified(1430.1, 1300, '2026-12-25', '2026-12-25'), true);
  assert.equal(g.coachIsNotified(2000, 1300, '2026-12-17', '2026-12-25'), false);
  const w = { id: 'w', direction: 'lose', start_weight_kg: 60, target_weight_kg: 50, milestone_kg: 56, starts_on: '2026-12-01', ended_on: null, reached: false };
  const p = g.weightProgress(w, 57.4);
  assert.deepEqual([p.done, p.milestoneAt, p.movedKg, p.next, p.leftKg].map((x) => Math.round(x * 100) / 100), [0.26, 0.4, 2.6, 56, 1.4]);
  assert.equal(g.weightProgress(w, 61).done, 0);
  assert.equal(g.weightProgress(w, 55).next, 50);
  assert.equal(g.weightProgress({ ...w, direction: 'gain', start_weight_kg: 50, target_weight_kg: 60, milestone_kg: null }, 55).done, 0.5);
  const next = { ...goal, id: 'b', starts_on: '2026-12-28' }, now = { ...goal, ended_on: '2026-12-27' }, old = { ...goal, id: 'c', starts_on: '2026-09-01', ended_on: '2026-11-30' };
  const s = g.splitGoals([old, next, now], '2026-12-25');
  assert.deepEqual([s.current.id, s.upcoming.id, s.past.map((x) => x.id)], ['a', 'b', ['c']]);
  const replaced = g.splitGoals([{ ...w, ended_on: '2026-12-25' }, { ...w, id: 'w2', starts_on: '2026-12-25' }], '2026-12-25');
  assert.deepEqual([replaced.current.id, replaced.past.map((x) => x.id)], ['w2', ['w']]);
});

test('rollback keeps the goals, reopens client_goals, and can be applied again', async () => {
  await weight('ncA'); await nutrition('ncA');
  await as(null);
  await db.exec(read(DOWN));
  await meal([3000]);
  await as('ptA');
  await rows('update client_goals set target_weight_kg=49, updated_by=$2 where client_id=$1', [c.A, u.ptA]);
  await as(null);
  assert.equal((await rows('select id from client_weight_goals where ended_on is null and client_id=$1', [c.A])).length, 1);
  await db.exec(read(MIGRATION));
});

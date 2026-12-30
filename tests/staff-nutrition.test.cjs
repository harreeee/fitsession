// A trainer's own nutrition: private, dated targets, plans, meals from a plan, copies; nothing reaches clients or their coaches. Synthetic data only.
require('./register.cjs');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const N = '20270121100000_staff_own_nutrition', TABLES = ['staff_meals', 'staff_meal_plans', 'staff_nutrition_goals', 'staff_nutrition_days'];
let db, u, c, as, rows, rice, today;
const id = () => crypto.randomUUID();
const admin = async (q, p = []) => { await as(null); return rows(q, p); };
const one = async (who, q, p = []) => { await as(who); return Object.values((await rows(q, p))[0])[0]; };
const RICE = { name: 'Cơm trắng', amount: 200, unit: 'g', food_state: 'cooked', kcal: 260, protein_g: 5.4, carbs_g: 56, fat_g: 0.6 };
const meal = (who, over = {}, items = [RICE], request = id(), mealId = null, version = null) => one(who, 'select save_my_meal($1,$2,$3,$4,$5)', [mealId, request, version, JSON.stringify({ eaten_at: new Date(Date.now() - 3600000).toISOString(), meal_type: 'lunch', ...over }), JSON.stringify(items)]);
const goal = (who, over = {}) => one(who, 'select save_my_nutrition_goal($1)', [JSON.stringify({ kcal: 2500, protein_pct: 30, carbs_pct: 40, fat_pct: 30, starts_on: today, ...over })]);
const plan = () => ({ days: [{ kind: 'training', meals: [{ time: '12:30', name: 'Trưa', items: [{ food_id: rice, amount: 200, kcal: 1 }, { name: 'Rau', quantity: '1 đĩa' }] }] }, { kind: 'rest', meals: [{ time: null, name: null, items: [{ food_id: rice, amount: 100 }] }] }] });
const savePlan = (who, over = {}) => one(who, 'select save_my_meal_plan($1,$2,$3,$4,$5,$6)', [over.id ?? null, over.request ?? id(), over.expected ?? null, over.title ?? 'Kế hoạch', JSON.stringify(over.content ?? plan()), null]);
before(async () => {
  ({ db, u, c, as, rows } = await withFoundation()); await as(null);
  for (const f of ['20261225130000_food_library', '20261226100000_client_goals_history', '20270109100000_meal_plans', '20261227100000_workout_template_programs', N, N]) await db.exec(read(M + f + '.sql'));
  today = (await rows('select fxa_private.toronto_today()::text d'))[0].d; rice = (await rows("select id from foods where name_vi='Cơm trắng'"))[0].id;
});
after(() => db.close());
beforeEach(() => admin(`delete from staff_meals; `).then(() => admin('delete from staff_meal_plans')).then(() => admin('delete from staff_nutrition_goals')).then(() => admin('delete from staff_nutrition_days')));

test('only the owner reads it; nobody writes around the functions; only trainers have it', async () => {
  await meal('ptA'); await savePlan('ptA'); await goal('ptA'); await one('ptA', "select set_my_day_kind($1,'rest')", [today]);
  for (const t of TABLES) for (const [who, n] of Object.entries({ ptA: 1, ptB: 0, admin: 0, manager: 0, ncA: 0, clientA: 0, gone: 0 })) assert.equal(await one(who, `select count(*)::int from ${t}`), n, `${t} ${who}`);
  await as('ptA'); for (const t of TABLES) await assert.rejects(rows(`delete from ${t}`), /permission denied/);
  for (const who of ['clientA', 'ncA', 'admin', 'manager', 'gone']) { await assert.rejects(meal(who), /denied|not allowed/i, who); await assert.rejects(goal(who), /denied|not allowed/i, who); await assert.rejects(savePlan(who), /denied|not allowed/i, who); }
  const [{ id: m }] = await admin('select id from staff_meals'); const [{ id: p }] = await admin('select id from staff_meal_plans');
  for (const [q, v] of [['delete_my_meal', m], ['delete_my_meal_plan', p], ['use_my_meal_plan', p]]) await assert.rejects(one('ptB', `select ${q}($1)`, [v]), /not found/i);
  await assert.rejects(one('ptB', 'select copy_my_meal_plan($1,$2,$3)', [p, id(), 'x']), /not found/i); await assert.rejects(meal('ptB', {}, [RICE], id(), m, 1), /not found/i);
  await meal('ptB', { planned: { plan_id: p, kind: 'training', index: 0 } }); assert.equal((await admin('select planned from staff_meals where owner_id=$1', [u.ptB]))[0].planned, null, 'nothing of another plan is copied');
});
test('a trainer\'s meal never becomes a client\'s: no client meal, no notice, no queue; and no new right on client nutrition', async () => {
  const count = async () => (await admin('select (select count(*) from meals) + (select count(*) from meal_items) + (select count(*) from nutrition_alerts) + (select count(*) from meal_plans) + (select count(*) from clients) n'))[0].n;
  const was = await count(); await goal('ptA', { kcal: 1000 }); await meal('ptA', {}, [{ ...RICE, kcal: 5000 }]); await savePlan('ptA'); assert.equal(await count(), was);
  await assert.rejects(one('ptA', 'select save_meal_plan_draft($1,$2,null,$3,null)', [c.A, JSON.stringify(plan()), today]), /denied|not allowed/i); await assert.rejects(one('ptA', "select save_nutrition_goal($1,2000,30,40,30,'{1}',$2)", [c.A, today]), /denied|not allowed/i);
});
test('one save for one request; an edit needs the version on screen; a late repeat does not undo an edit', async () => {
  const r = id(), a = await meal('ptA', { notes: 'x' }, [RICE], r), at = (await admin('select eaten_at from staff_meals'))[0].eaten_at.toISOString();
  const b = await meal('ptA', { notes: 'x', eaten_at: at }, [RICE], r); assert.deepEqual(a, b); assert.equal((await admin('select count(*)::int n from staff_meals'))[0].n, 1);
  assert.equal((await meal('ptA', { notes: 'y', eaten_at: at }, [RICE], id(), a.id, 1)).version, 2); await assert.rejects(meal('ptA', { notes: 'z' }, [RICE], id(), a.id, 1), /MEAL_CHANGED/); await assert.rejects(meal('ptA', { notes: 'x', eaten_at: at }, [RICE], r), /MEAL_CHANGED/);
  assert.equal((await admin('select notes from staff_meals'))[0].notes, 'y'); await one('ptA', 'select delete_my_meal($1)', [a.id]); assert.equal((await admin('select count(*)::int n from staff_meals'))[0].n, 0);
});
test('missing numbers stay unknown; a photo stays a photo; nothing in the future; only one\'s own photo', async () => {
  await meal('ptA', {}, [{ name: 'Phở', amount: null, unit: 'g', kcal: null }]); assert.deepEqual((await admin('select items from staff_meals'))[0].items[0], { name: 'Phở', amount: null, unit: null, food_state: null, kcal: null, protein_g: null, carbs_g: null, fat_g: null });
  const p = await meal('ptA', { mode: 'photo_only', photo_path: `${u.ptA}/a.jpg` }, [RICE]); assert.deepEqual((await admin('select items from staff_meals where id=$1', [p.id]))[0].items, []);
  await assert.rejects(meal('ptA', { mode: 'photo_only' }, []), /photo/i); await assert.rejects(meal('ptA', { photo_path: `${u.ptB}/a.jpg` }), /not yours/); await assert.rejects(meal('ptA', { eaten_at: new Date(Date.now() + 7200000).toISOString() }), /future/);
  await assert.rejects(meal('ptA', {}, []), /foods/); await assert.rejects(meal('ptA', {}, [{ ...RICE, kcal: -1 }]), /wrong value/); await assert.rejects(meal('ptA', {}, [{ ...RICE, unit: 'bowl' }]), /wrong value/);
});
test('targets have dates and never overlap; the past keeps its own; training and rest days', async () => {
  const all = () => admin('select kcal, rest_kcal, training_weekdays, starts_on::text s, ended_on::text e from staff_nutrition_goals order by starts_on');
  await goal('ptA'); await admin("update staff_nutrition_goals set starts_on = starts_on - 10"); await goal('ptA', { kcal: 2800, rest_kcal: 2200, rest_protein_pct: 35, rest_carbs_pct: 30, rest_fat_pct: 35, training_weekdays: [5, 1, 3, 1] });
  let g = await all(); assert.equal(g.length, 2); assert.deepEqual([g[0].kcal, g[1].kcal, g[1].rest_kcal, g[1].training_weekdays], [2500, 2800, 2200, [1, 3, 5]]); assert.ok(g[0].e < g[1].s && g[1].e === null);
  await goal('ptA', { kcal: 2700 }); g = await all(); assert.deepEqual([g.length, g[1].kcal, g[1].rest_kcal], [2, 2700, null], 'changed on the same day: corrected');
  const later = (await admin('select (fxa_private.toronto_today()+5)::text d'))[0].d; await goal('ptA', { kcal: 3000, starts_on: later }); await goal('ptA', { kcal: 3100, starts_on: later }); g = await all(); assert.deepEqual(g.map((x) => x.kcal), [2500, 2700, 3100]);
  assert.equal((await admin('select count(*)::int n from staff_nutrition_goals a join staff_nutrition_goals b on a.id<b.id and a.starts_on <= coalesce(b.ended_on, date \'9999-1-1\') and b.starts_on <= coalesce(a.ended_on, date \'9999-1-1\')'))[0].n, 0);
  for (const bad of [{ kcal: 900 }, { protein_pct: 31 }, { rest_kcal: 2000 }, { starts_on: '2020-01-01' }]) await assert.rejects(goal('ptA', bad), undefined, JSON.stringify(bad));
  await one('ptA', 'select end_my_nutrition_goal()'); g = await all(); assert.ok(g.every((x) => x.e && x.e < today)); assert.equal(g.length, 1);
});
test('plans: numbers from the library, one in use, copies keep their numbers, an old screen does not overwrite', async () => {
  const r = id(), a = await savePlan('ptA', { request: r }), again = await savePlan('ptA', { request: r }); assert.equal(a.id, again.id);
  const read1 = async (x) => (await admin('select content, in_use, title, updated_at::text t from staff_meal_plans where id=$1', [x]))[0]; let p = await read1(a.id); assert.ok(p.in_use); assert.equal(p.content.days[0].meals[0].items[0].kcal, 260);
  await admin('update foods set kcal=200 where id=$1', [rice]); const copy = await one('ptA', 'select copy_my_meal_plan($1,$2,$3)', [a.id, id(), 'Bản hai']); assert.equal((await read1(copy)).content.days[0].meals[0].items[0].kcal, 260); assert.equal((await read1(copy)).in_use, false); await admin('update foods set kcal=130 where id=$1', [rice]);
  await one('ptA', 'select use_my_meal_plan($1)', [copy]); assert.deepEqual([(await read1(a.id)).in_use, (await read1(copy)).in_use], [false, true]);
  await savePlan('ptA', { id: a.id, expected: p.t, title: 'Mới' }); await assert.rejects(savePlan('ptA', { id: a.id, expected: p.t }), /PLAN_CHANGED/); await assert.rejects(savePlan('ptA', { content: { days: [{ kind: 'every', meals: [{ items: [] }] }] } }), /EMPTY_MEAL/);
});
test('a planned meal counts only when it is logged, with what was really eaten; the plan of that day is kept beside it', async () => {
  const p = await savePlan('ptA'); assert.equal((await admin('select count(*)::int n from staff_meals'))[0].n, 0, 'a plan is not food eaten');
  const m = await meal('ptA', { planned: { plan_id: p.id, kind: 'training', index: 0, meal: 'made up' } }, [{ ...RICE, amount: 150, kcal: 195 }]); await one('ptA', 'select delete_my_meal_plan($1)', [p.id]);
  const [row] = await admin('select items, planned from staff_meals where id=$1', [m.id]); assert.deepEqual([row.items[0].kcal, row.planned.meal.items[0].kcal, row.planned.kind, row.planned.index], [195, 260, 'training', 0]);
});
test('copying a day: same foods and hours, once for a request, meals still to come are left out', async () => {
  const local = (d, h) => admin("select ((fxa_private.toronto_today() + $1::int) + $2::time) at time zone 'America/Toronto' t", [d, h]).then((r) => r[0].t.toISOString());
  for (const h of ['00:00:01', '23:59:59']) await meal('ptA', { eaten_at: await local(-3, h) }); await meal('ptA', { eaten_at: await local(-3, '10:00'), mode: 'photo_only', photo_path: `${u.ptA}/x.jpg` }, []);
  const day = async (d) => (await admin('select (fxa_private.toronto_today() + $1::int)::text d', [d]))[0].d, r = id(), go = async (to, request) => one('ptA', 'select copy_my_meal_day($1,$2,$3)', [request, await day(-3), await day(to)]);
  assert.deepEqual(await go(-1, r), { copied: 2, later: 0 }); assert.deepEqual(await go(-1, r), { copied: 0, later: 0 }); assert.deepEqual(await go(0, id()), { copied: 1, later: 1 }); await assert.rejects(go(1, id()), /another day/);
});
test('photos: a bucket of their own, open to the owner only; client photo rules unchanged', async () => {
  await as('ptA'); await rows("insert into storage.objects(bucket_id,name) values('staff-meal-photos',$1)", [`${u.ptA}/a.jpg`]); await assert.rejects(rows("insert into storage.objects(bucket_id,name) values('staff-meal-photos',$1)", [`${u.ptB}/a.jpg`]), /row-level security/); await assert.rejects(rows("insert into storage.objects(bucket_id,name) values('meal-photos',$1)", [`${c.A}/a.jpg`]), /row-level security/);
  for (const [who, n] of Object.entries({ ptA: 1, ptB: 0, admin: 0, manager: 0, ncA: 0, clientA: 0 })) assert.equal(await one(who, "select count(*)::int from storage.objects where bucket_id='staff-meal-photos'"), n, who);
  await as('clientA'); await assert.rejects(rows("insert into storage.objects(bucket_id,name) values('staff-meal-photos',$1)", [`${u.clientA}/a.jpg`]), /row-level security/); assert.equal((await admin("select public from storage.buckets where id='staff-meal-photos'"))[0].public, false);
});
test('undo removes it and leaves client nutrition alone; it can be applied again', async () => {
  await as(null); await db.exec(read(`supabase/rollback/${N}_down.sql`)); assert.equal((await rows("select to_regclass('staff_meals') t, to_regclass('meals') m"))[0].t, null); await db.exec(read(M + N + '.sql')); await meal('ptA');
});

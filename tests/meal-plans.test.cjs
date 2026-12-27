// Meal plans: who writes, sends and reads them, and what the client sees. Synthetic data only.
require('./register.cjs');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270109100000_meal_plans';
let db, u, c, as, rows, today, rice, chicken;
const admin = async (q, p = []) => { await as(null); return rows(q, p); };
const plan = (over = {}) => ({ days: [{ kind: 'every', meals: [{ time: '12:30', name: 'Trưa', note: 'Ít dầu', items: [
  { food_id: chicken, amount: 150, kcal: 1, name_vi: 'bịa', swaps: [{ food_id: rice, amount: 158 }] }, { food_id: rice, amount: 200 }, { name: 'Rau luộc', quantity: 'tùy thích', kcal: 9 }] }] }], ...over });
const draft = async (who, content = plan(), expected = null, client = c.A, on = today) => { await as(who); return (await rows('select save_meal_plan_draft($1,$2,$3,$4,$5)::text t', [client, JSON.stringify(content), 'Uống đủ nước', on, expected]))[0].t; };
const send = async (who, expected, client = c.A) => { await as(who); return (await rows('select send_meal_plan($1,$2) id', [client, expected]))[0].id; };
const seen = async (who) => { await as(who); return (await rows('select id, status from meal_plans order by status')).map((r) => r.status); };
before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await as(null);
  for (const f of ['20261225130000_food_library', '20261226100000_client_goals_history', F, F]) await db.exec(read(M + f + '.sql'));
  today = (await rows("select fxa_private.toronto_today()::text d"))[0].d;
  rice = (await rows("select id from foods where name_vi='Cơm trắng'"))[0].id; chicken = (await rows("select id from foods where name_vi='Ức gà (không da)'"))[0].id;
});
after(() => db.close());
beforeEach(() => admin('delete from meal_plans'));

test('only the client\'s nutrition coach and admins write; everyone else reads what was sent', async () => {
  for (const who of ['ptA', 'ptB', 'ncB', 'manager', 'clientA', 'gone']) await assert.rejects(draft(who), /denied|not allowed/i, who);
  const at = await draft('ncA');
  for (const [who, n] of Object.entries({ ncA: 1, admin: 1, ncB: 0, ptA: 0, manager: 0, clientA: 0, clientB: 0 })) assert.equal((await seen(who)).length, n, `draft ${who}`);
  for (const who of ['ptA', 'ncB', 'manager', 'clientA']) await assert.rejects(send(who, at), /denied|not allowed/i, who);
  await send('ncA', at);
  for (const [who, n] of Object.entries({ ncA: 1, ptA: 1, manager: 1, clientA: 1, clientB: 0, gone: 0 })) assert.equal((await seen(who)).length, n, `sent ${who}`);
  for (const who of ['ncA', 'admin', 'clientA']) {
    await as(who);
    await assert.rejects(rows("update meal_plans set note='x'"), /permission denied/); await assert.rejects(rows('delete from meal_plans'), /permission denied/);
  }
  for (const f of ['discard_meal_plan_draft', 'end_meal_plan']) for (const who of ['ptA', 'clientA', 'ncB']) { await as(who); await assert.rejects(rows(`select ${f}($1)`, [c.A]), /denied|not allowed/i); }
});
test('names and nutrients come from the library, not from the screen', async () => {
  await send('ncA', await draft('ncA'));
  await as('clientA');
  const [p] = await rows('select content, note, seen_at, sent_by from meal_plans');
  const [a, b, v] = p.content.days[0].meals[0].items;
  assert.deepEqual([a.name_vi, a.kcal, a.protein_g, a.portion_vi, a.food_state], ['Ức gà (không da)', 248, 46.5, '150 g', 'cooked']);
  assert.deepEqual([a.swaps[0].name_en, a.swaps[0].portion_vi], ['White rice', '1 chén']);
  assert.deepEqual([b.kcal, b.portion_vi], [260, null]);
  assert.deepEqual(v, { name: 'Rau luộc', quantity: 'tùy thích' });
  assert.deepEqual([p.note, p.seen_at, p.sent_by], ['Uống đủ nước', null, u.ncA]);
  await admin('update foods set kcal=200 where id=$1', [rice]);
  assert.equal((await admin('select content from meal_plans'))[0].content.days[0].meals[0].items[1].kcal, 260, 'a sent plan never changes');
  await admin('update foods set kcal=130 where id=$1', [rice]);
});
test('a new version is new for the client; the old one is kept; drafts stay private', async () => {
  const one = await send('ncA', await draft('ncA'));
  await as('clientB'); await rows('select mark_meal_plan_seen($1)', [one]); await as('ncA'); await rows('select mark_meal_plan_seen($1)', [one]);
  assert.equal((await admin('select seen_at from meal_plans'))[0].seen_at, null, 'only the client');
  await as('clientA'); await rows('select mark_meal_plan_seen($1)', [one]);
  assert.ok((await rows('select seen_at from meal_plans'))[0].seen_at);
  const at = await draft('admin', { days: [{ kind: 'training', meals: [{ time: '07:00', items: [{ name: 'Phở' }] }] }, { kind: 'rest', meals: [{ items: [{ name: 'Cháo' }] }] }] });
  assert.deepEqual(await seen('clientA'), ['current']);
  const two = await send('admin', at);
  await as('clientA');
  assert.deepEqual(await rows('select id, status, seen_at is null fresh from meal_plans order by status'), [{ id: two, status: 'current', fresh: true }, { id: one, status: 'past', fresh: false }]);
  await as('ncA'); await rows('select end_meal_plan($1)', [c.A]);
  assert.deepEqual(await seen('clientA'), ['past', 'past']);
});
test('two people editing never overwrite each other', async () => {
  const a = await draft('ncA'); await assert.rejects(draft('admin'), /PLAN_CHANGED/);
  const b = await draft('admin', plan(), a);
  await assert.rejects(draft('ncA', plan(), a), /PLAN_CHANGED/); await assert.rejects(send('ncA', a), /PLAN_CHANGED/);
  await send('ncA', b); await assert.rejects(send('ncA', b), /PLAN_CHANGED/, 'sent once');
  await draft('ncA'); await as('ncA'); await rows('select discard_meal_plan_draft($1)', [c.A]);
  assert.deepEqual(await seen('ncA'), ['current']);
});
test('impossible plans are refused; an empty meal can be saved but not sent', async () => {
  const meal = (m) => plan({ days: [{ kind: 'every', meals: [{ items: [], ...m }] }] });
  const bad = [[{ days: [] }, /Choose one/], [{ days: [{ kind: 'training', meals: [{ items: [] }] }] }, /Choose one/], [{ days: [{ kind: 'every', meals: [] }] }, /1 to 8/], [{ days: [{ kind: 'every', meals: Array(9).fill({ items: [] }) }] }, /1 to 8/],
    [meal({ time: '25:00' }), /time/], [meal({ items: [{ food_id: rice }] }), /amount/], [meal({ items: [{ food_id: rice, amount: -1 }] }), /amount/], [meal({ items: [{ food_id: u.ncA, amount: 5 }] }), /not found/], [meal({ items: [{ name: ' ' }] }), /name/], [meal({ note: 'x'.repeat(501) }), /too long/], [null, /Invalid/], [{}, /Invalid/]];
  for (const [p, why] of bad) await assert.rejects(draft('ncA', p), why, JSON.stringify(p));
  await assert.rejects(draft('ncA', plan(), null, c.A, '2099-01-01'), /START_DATE/);
  const at = await draft('ncA', meal({}), null, c.A, '2020-01-01');
  assert.equal((await admin('select starts_on::text s from meal_plans'))[0].s, today, 'never in the past');
  await assert.rejects(send('ncA', at), /EMPTY_MEAL/);
  const ok = await draft('ncA', plan(), at);
  await admin("update clients set status='inactive' where id=$1", [c.A]);
  await assert.rejects(send('ncA', ok), /CLIENT_PAUSED/);
  await admin("update clients set status='active' where id=$1", [c.A]);
});
test('totals on screen: same numbers as the database, and foods without numbers are counted apart', async () => {
  const Module = require('node:module'); const load = Module._load;
  Module._load = (name, ...a) => (name === '@/lib/supabaseClient' ? { supabase: {} } : load(name, ...a));
  const { dayTotals, fromContent, toContent, itemOf } = require('../lib/mealPlans.ts');
  Module._load = load;
  await draft('ncA');
  const { content } = (await admin('select content from meal_plans'))[0];
  assert.deepEqual(dayTotals(content.days[0].meals), { kcal: 508, protein_g: 51.9, carbs_g: 56.4, fat_g: 6, uncounted: 1 });
  const foods = await admin('select * from foods');
  const again = toContent(fromContent(content, foods), foods);
  assert.deepEqual(again, content, 'open and save without a change keeps the plan');
  assert.equal(itemOf({ ...fromContent(content, foods)[0].meals[0].items[0], amount: 'abc' }, foods), null);
});
test('rollback', async () => { await as(null); await db.exec(read(`supabase/rollback/${F}_down.sql`)); assert.equal((await rows("select to_regclass('public.meal_plans') t"))[0].t, null); });

// Nutrition in numbers: one calculation for clients and trainers.
require('./register.cjs');
const Module = require('node:module'); const path = require('node:path');
const resolve = Module._resolveFilename, load = Module._load;
Module._resolveFilename = function (name, ...rest) { return resolve.call(this, name.startsWith('@/') ? path.join(__dirname, '..', `${name.slice(2)}.ts`) : name, ...rest); };
Module._load = function (name, ...rest) { return name === '@/lib/supabaseClient' ? { supabase: {} } : name === 'react' ? { useSyncExternalStore() {} } : load.call(this, name, ...rest); };
const { test } = require('node:test'); const assert = require('node:assert/strict');
const N = require('../lib/nutritionStats.ts'), { nutritionGoalOn } = require('../lib/goals.ts'), Y = require('../lib/myNutrition.ts');
const food = (kcal, protein_g = 10, carbs_g = 10, fat_g = 10) => ({ name: 'x', amount: 1, unit: 'g', food_state: null, kcal, protein_g, carbs_g, fat_g });
const meal = (day, ...items) => ({ eaten_at: `${day}T17:00:00Z`, mode: items.length ? 'detailed' : 'photo_only', meal_items: items });
const target = { kcal: 2000, protein_pct: 30, carbs_pct: 40, fat_pct: 30 };
const sum = (meals, on = () => target, today = '2026-12-29') => N.summarise(meals, '2026-12-21', '2026-12-29', today, on);
test('averages use finished, complete days; a day without a log is not zero; a missing number spoils only its own nutrient', () => {
  const r = sum([meal('2026-12-21', food(1000), food(800)), meal('2026-12-22', food(2200)), meal('2026-12-23', food(500), food(null)), meal('2026-12-24', food(1900, null)), meal('2026-12-29', food(100))]);
  assert.deepEqual([r.logged, r.finished, r.complete, r.running], [5, 4, 2, true]); assert.deepEqual([r.nutrients.kcal.days, Math.round(r.nutrients.kcal.average)], [3, 1967]); assert.deepEqual([r.nutrients.protein_g.days, r.nutrients.protein_g.average], [3, (20 + 10 + 20) / 3]);
  assert.deepEqual(r.daily.map((d) => [d.kcal, d.complete]), [[1800, true], [2200, true], [500, false], [1900, true], [100, true]]);
});
test('a photo alone is never estimated; nothing known gives no average', () => {
  const r = sum([meal('2026-12-21'), meal('2026-12-22', food(600)), meal('2026-12-22')]); assert.deepEqual([r.nutrients.kcal.average, r.complete, r.photoOnly, r.daily[0].kcal, r.daily[1].kcal, r.daily[1].complete], [null, 0, 2, null, 600, false]);
  assert.deepEqual([sum([]).logged, sum([]).nutrients.kcal.average], [0, null]);
});
test('each day against the target it had; days without one are not compared', () => {
  const goals = [{ kcal: 2000, protein_pct: 30, carbs_pct: 40, fat_pct: 30, weekdays: [1, 2, 3, 4, 5, 6, 7], starts_on: '2026-01-01', ended_on: '2026-12-21' }, { kcal: 1500, protein_pct: 30, carbs_pct: 40, fat_pct: 30, weekdays: [2], starts_on: '2026-12-22', ended_on: null }];
  const r = sum([meal('2026-12-21', food(1900)), meal('2026-12-22', food(1600)), meal('2026-12-23', food(9000))], (d) => nutritionGoalOn(goals, d)); assert.deepEqual(r.nutrients.kcal.compared, { days: 2, average: 1750, target: 1750, diff: 0 }); assert.deepEqual(r.daily.map((d) => d.target), [2000, 1500, null]);
  assert.equal(sum([meal('2026-12-21', food(1900))], () => null).nutrients.kcal.compared, null);
});
test('days are Toronto days, also at night and when clocks change', () => {
  assert.deepEqual(N.days([{ ...meal('2026-12-22', food(1)), eaten_at: '2026-12-22T04:30:00Z' }, { ...meal('2026-03-08', food(1)), eaten_at: '2026-03-09T03:30:00Z' }]).map((d) => d.day), ['2026-03-08', '2026-12-21']);
});
test('training or rest: said by hand first, then the weekdays, otherwise asked and never guessed', () => {
  const g = (o) => ({ id: 'a', kcal: 2600, protein_pct: 30, carbs_pct: 40, fat_pct: 30, rest_kcal: 2100, rest_protein_pct: 40, rest_carbs_pct: 25, rest_fat_pct: 35, training_weekdays: [1, 3], starts_on: '2026-12-01', ended_on: null, ...o });
  const on = (goal, picked, day) => { const r = N.myTargetOn([goal], picked, day); return [r.target?.kcal ?? null, r.ask]; };
  assert.deepEqual(on(g(), [], '2026-12-21'), [2600, false]); assert.deepEqual(on(g(), [], '2026-12-22'), [2100, false]); assert.deepEqual(on(g(), [{ day: '2026-12-22', kind: 'training' }], '2026-12-22'), [2600, false]);
  assert.deepEqual(on(g({ training_weekdays: null }), [], '2026-12-21'), [null, true]); assert.deepEqual(on(g({ rest_kcal: null, training_weekdays: null }), [], '2026-12-21'), [2600, false]); assert.deepEqual(on(g(), [], '2026-11-30'), [null, false], 'before the first target');
  assert.equal(N.myTargetOn([g({ kcal: 1800, rest_kcal: null, training_weekdays: null, starts_on: '2026-01-01', ended_on: '2026-11-30' }), g()], [], '2026-11-30').target.kcal, 1800, 'the past keeps its own');
});
test('a planned meal fills the form and leaves typed foods unknown', () => {
  const plan = { id: 'p', title: 'P', content: { days: [{ kind: 'training', meals: [{ time: '12:30', name: null, note: null, items: [{ food_id: 'r', name_vi: 'Cơm', name_en: 'Rice', amount: 200, unit: 'g', food_state: 'cooked', kcal: 260, protein_g: 5.4, carbs_g: 56, fat_g: 0.6 }, { name: 'Rau', quantity: '1 đĩa' }] }] }, { kind: 'rest', meals: [] }] } };
  assert.equal(Y.planDay(plan.content, null), null); const d = Y.draftFromPlan(plan, Y.planDay(plan.content, 'training'), 0, '2026-12-01', 'vi');
  assert.deepEqual([d.eatenAt, d.mealType, d.items[0].kcal, d.items[1].name, d.items[1].kcal, d.planned], ['2026-12-01T12:30', 'lunch', 260, 'Rau · 1 đĩa', null, { plan_id: 'p', kind: 'training', index: 0 }]);
});
test('a request to the database is awaited or has a .then: without it nothing is ever sent', () => {
  const fs = require('node:fs'), bad = []; const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.tsx?$/.test(p)) fs.readFileSync(p, 'utf8').split('\n').forEach((l, i) => { if (/void supabase\.(rpc|from)\(.*\);\s*$/.test(l) && !l.includes('.then(')) bad.push(`${p}:${i + 1}`); }); } };
  for (const d of ['app', 'components', 'lib']) walk(d); assert.deepEqual(bad, []);
});

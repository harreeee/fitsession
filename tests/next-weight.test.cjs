// The weight for an exercise that comes back.
require('./register.cjs');
const Module = require('node:module'); const path = require('node:path');
const resolve = Module._resolveFilename, load = Module._load;
Module._resolveFilename = function (name, ...rest) { return resolve.call(this, name.startsWith('@/') ? path.join(__dirname, '..', `${name.slice(2)}.ts`) : name, ...rest); };
Module._load = function (name, ...rest) { return name === '@/lib/supabaseClient' ? { supabase: {} } : name === 'react' ? { useSyncExternalStore() {} } : load.call(this, name, ...rest); };
const { test } = require('node:test'); const assert = require('node:assert/strict');
const { nextWeights, nextText, goalOf, itemGoal, lastFor } = require('../lib/nextWeight.ts');
const { allLastSets } = require('../lib/workouts.ts');
const log = (kg, reps, o = {}) => ({ id: '1', created_at: '2026-12-14T00:00:00Z', item_id: null, exercise_name: 'Row', exercise_name_en: null, set_no: 1, weight_kg: kg, reps, measure: 'reps', ...o });
const next = (sets, goal, unit = 'kg', n = sets.length) => nextWeights(sets, n, goal, unit);
test('all reps reached goes up one step; missed or more reps keeps the weight', () => {
  assert.deepEqual(next([log(60, 10), log(60, 9)], goalOf('10')), { kg: [62.5, 60], up: true });
  assert.deepEqual(next([log(60, 8)], goalOf('10')), { kg: [60], up: false }, 'week 2 asks for more reps');
  assert.deepEqual(next([log(60, 8)], goalOf('8–12')).kg, [60]); assert.deepEqual(next([log(60, 12)], goalOf('8-12')).kg, [62.5]);
  assert.deepEqual([next([log(14, 8)], goalOf('8')).kg[0], next([log(5, 8)], goalOf('8')).kg[0]], [16, 6]);
  assert.deepEqual(next([log(60, 10)], goalOf('')), { kg: [60], up: false }, 'no plan, no push');
  assert.deepEqual(next([log(60, 10, { measure: null })], goalOf('10')), { kg: [60], up: false }, 'an old record that does not say reps is no reason to add weight');
});
test('pounds move in pounds', () => {
  const r = next([log(45.36, 12), log(45.36, 12)], goalOf('12'), 'lb'); assert.equal(nextText(r, 'lb'), '105 lbs ↑');
  assert.equal(nextText(next([log(7.94, 25)], goalOf('25'), 'lb'), 'lb'), '20 lbs ↑');
});
test('a pyramid is compared set by set, extra sets follow the last one, blanks give nothing', () => {
  assert.deepEqual(next([log(70, 6), log(65, 8), log(60, 9)], goalOf('6-8-10')).kg, [72.5, 67.5, 60]);
  assert.deepEqual(next([log(50, 8)], goalOf('10'), 'kg', 3).kg, [50, 50, 50]);
  assert.deepEqual([next([log(null, 10)], goalOf('10')).kg, nextWeights(undefined, 3, goalOf('10'), 'kg').kg], [[], []]);
});
test('last week counts when the program has a new row for the same exercise; a blank session does not hide it', () => {
  const s = (id, at, logs) => ({ id, client_workout_id: null, title: '', mode: 'self', performed_at: at, logged_by: null, notes: null, workout_set_logs: logs });
  const all = allLastSets([s('b', '2026-12-21', [log(null, 10, { item_id: 'w2', created_at: '2026-12-21T00:00:00Z' })]), s('a', '2026-12-14', [log(50, 10, { item_id: 'w1' })])]);
  assert.equal(lastFor(all, { id: 'w3', exercise_name: 'Row' })[0].weight_kg, 50);
  assert.equal(lastFor(all, { id: 'w1', exercise_name: 'Row' })[0].weight_kg, 50); assert.equal(lastFor(all, { id: 'x', exercise_name: 'Other' }), undefined);
});

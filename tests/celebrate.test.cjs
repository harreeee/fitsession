// When a celebration may play: only for a real, new achievement.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
require('./register.cjs');
const original = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === '@/lib/supabaseClient') return path.resolve('tests/register.cjs');
  if (request.startsWith('@/')) return path.resolve(request.slice(2) + '.ts');
  return original.call(this, request, ...rest);
};
const { reachedWeightGoal } = require('../lib/progress.ts');
const { personalBest } = require('../lib/analytics.ts');
Module._resolveFilename = original;

const w = (day, weight_kg) => ({ measured_at: `2026-12-${day}T12:00:00Z`, weight_kg });
const lose = { weight_direction: 'lose', target_weight_kg: 60 };

test('weight goal: crossing the target, measured from the highest entry', () => {
  const r = reachedWeightGoal([w('10', 61), w('01', 64), w('05', 66.2)], w('20', 60), lose);
  assert.deepEqual([r.from, r.to, Math.round(r.changeKg * 10) / 10, r.since.slice(0, 10)], [61, 60, 6.2, '2026-12-05']);
  assert.ok(reachedWeightGoal([w('10', 69)], w('20', 70.2), { weight_direction: 'gain', target_weight_kg: 70 }));
});
test('weight goal: nothing without a target, a crossing, or a believable value', () => {
  assert.equal(reachedWeightGoal([w('10', 61)], w('20', 60.1), lose), null); // not there yet
  assert.equal(reachedWeightGoal([w('10', 59.8)], w('20', 59.5), lose), null); // already there
  assert.equal(reachedWeightGoal([w('10', 61)], w('08', 60), lose), null); // an older weigh-in
  assert.equal(reachedWeightGoal([w('10', 62)], w('20', 26), lose), null); // typing slip
  assert.equal(reachedWeightGoal([], w('20', 60), lose), null); // first entry
  assert.equal(reachedWeightGoal([w('10', 61)], w('20', 60), null), null);
  assert.equal(reachedWeightGoal([w('10', 61)], w('20', 60), { weight_direction: 'maintain', target_weight_kg: 60 }), null);
  assert.equal(reachedWeightGoal([w('10', 61)], w('20', 60), { weight_direction: 'lose', target_weight_kg: null }), null);
});
test('personal best: heavier than every earlier set, never for a first time', () => {
  const set = (exercise_name, weight_kg, reps = 5) => ({ exercise_name, exercise_name_en: null, weight_kg, reps, measure: 'reps' });
  const earlier = [set('Squat', 75), set('Squat', 60), set('Press', 40)];
  assert.equal(personalBest([set('Squat', 80), set('Press', 41)], earlier).exercise_name, 'Squat');
  assert.equal(personalBest([set('Squat', 75), set('Press', null)], earlier), null);
  assert.equal(personalBest([set('Row', 50)], earlier), null);
  assert.equal(personalBest([set('Squat', 80)], []), null);
  assert.equal(personalBest([set('Squat', 80, 3)], earlier), null, 'heavier for fewer reps is not comparable');
  assert.equal(personalBest([set('Squat', 75, 6)], earlier).reps, 6, 'more reps at the same weight');
  assert.equal(personalBest([{ ...set('Squat', 80), kind: 'drop' }], earlier), null);
  assert.equal(personalBest([{ ...set('Squat', 80), load_per: 'each' }], earlier), null, 'another way of counting the weight');
});

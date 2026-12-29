// kg or lbs on the screen, kg in the records.
require('./register.cjs');
const Module = require('node:module'); const path = require('node:path');
const resolve = Module._resolveFilename, load = Module._load;
Module._resolveFilename = function (name, ...rest) { return resolve.call(this, name.startsWith('@/') ? path.join(__dirname, '..', `${name.slice(2)}.ts`) : name, ...rest); };
Module._load = function (name, ...rest) { return name === '@/lib/supabaseClient' ? { supabase: {} } : name === 'react' ? { useSyncExternalStore() {} } : load.call(this, name, ...rest); };
const { test } = require('node:test'); const assert = require('node:assert/strict');
const { typedToKg, liftNumber, setLiftUnit } = require('../lib/liftUnit.ts');
const { describeSets } = require('../lib/workouts.ts');
test('every half pound up to 1000 lbs reads back as it was typed', () => {
  for (let lb = 0.5; lb <= 1000; lb += 0.5) assert.equal(liftNumber(Number(typedToKg(String(lb), 'lb')), 'lb'), lb);
});
test('kg is never touched, and unfinished typing is kept', () => {
  assert.deepEqual([typedToKg('62.5', 'kg'), typedToKg('', 'lb'), typedToKg('abc', 'lb')], ['62.5', '', 'abc']);
});
test('the same record reads in either unit', () => {
  const logs = [{ weight_kg: 45.36, reps: 8 }, { weight_kg: null, reps: 12 }];
  setLiftUnit('lb'); assert.equal(describeSets(logs), '100lbs×8, ×12');
  setLiftUnit('kg'); assert.equal(describeSets(logs), '45.36kg×8, ×12');
});

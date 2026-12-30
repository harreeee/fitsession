// Training in numbers, supersets and drop sets.
require('./register.cjs');
const Module = require('node:module'); const path = require('node:path');
const resolve = Module._resolveFilename, load = Module._load;
Module._resolveFilename = function (name, ...rest) { return resolve.call(this, name.startsWith('@/') ? path.join(__dirname, '..', `${name.slice(2)}.ts`) : name, ...rest); };
Module._load = function (name, ...rest) { return name === '@/lib/supabaseClient' ? { supabase: {} } : name === 'react' ? { useSyncExternalStore() {} } : load.call(this, name, ...rest); };
const { test } = require('node:test'); const assert = require('node:assert/strict');
const { overview, monthReview, reviewMonth, monday, moveMonth, lastDay } = require('../lib/trainingStats.ts');
const { dropPlan, newRows, addMain, removeMain, addDrop, dropWeight, setKind } = require('../lib/setRows.ts');
const { places } = require('../lib/workoutPlan.ts');
const { nextWeights, goalOf } = require('../lib/nextWeight.ts');
const { describeSets } = require('../lib/workouts.ts');
let n = 0;
const set = (name, weight_kg, reps, kind) => ({ id: String(n++), created_at: '', item_id: null, exercise_name: name, exercise_name_en: name, set_no: 1, weight_kg, reps, kind });
const day = (d, ...sets) => ({ performed_at: `${d}T18:00:00Z`, workout_set_logs: sets });
test('weeks start on Monday and months cross years', () => {
  assert.deepEqual([monday('2026-12-27'), monday('2026-12-28'), moveMonth('2026-12', 1), lastDay('2027-02')], ['2026-12-21', '2026-12-28', '2027-01', '2027-02-28']);
  assert.deepEqual(['2026-12-28', '2026-12-29', '2027-01-01', '2027-01-05', '2027-01-06', '2027-02-26'].map(reviewMonth), [null, '2026-12', '2026-12', '2026-12', null, '2027-02']);
});
test('totals count reps × weight with drop sets, never seconds; late evening belongs to the Toronto day', () => {
  const s = [day('2026-12-28', set('Row', 50, 10), set('Row', 40, 10, 'drop'), set('Weighted Plank', 20, 60), set('Press', 10, 45, 'time'), set('Dip', null, 12)),
    { performed_at: '2026-12-28T03:00:00Z', workout_set_logs: [set('Row', 10, 10)] }, day('2026-11-20', set('Row', 30, 10))];
  const o = overview(s, '2026-12-29');
  assert.deepEqual([o.week.workouts, o.week.sets, o.week.reps, o.week.lifted], [1, 5, 32, 900]); assert.equal(o.lastWeek.lifted, 100);
  assert.deepEqual([o.month.lifted, o.lastMonth.lifted, o.all.lifted, o.all.workouts, o.streak], [1000, 300, 1300, 3, 2]);
});
test('a month is compared with the same days before, exercises with their last time before', () => {
  const s = [day('2026-11-05', set('Row', 50, 10), set('Curl', 10, 10), set('Dip', null, 8)), day('2026-11-28', set('Squat', 90, 5)),
    day('2026-12-02', set('Row', 55, 10), set('Curl', 10, 10), set('Dip', null, 12), set('Bench', 60, 8)), day('2026-12-09', set('Row', 60, 6), set('Squat', 80, 5), set('Bench', 62.5, 8)), day('2026-12-10', set('New', 5, 5))];
  const r = monthReview(s, '2026-12', '2026-12-12', [{ day: '2026-11-30', kg: 80 }, { day: '2026-12-10', kg: 79 }]);
  assert.deepEqual([r.now.workouts, r.before.workouts, r.running], [3, 1, true]); assert.equal(monthReview(s, '2026-11', '2026-12-12').now.workouts, 2);
  assert.deepEqual([r.compared, r.up.map((c) => c.name).sort(), r.same, r.down, r.records], [5, ['Bench', 'Dip', 'Row'], 1, 1, 2]);
  const row = r.up.find((c) => c.name === 'Row'); assert.deepEqual([row.from.kg, row.to.kg, row.record], [50, 60, true]); assert.equal(r.up.find((c) => c.name === 'Bench').record, false);
  assert.deepEqual(r.weight, { kg: 79, change: -1 }); assert.equal(monthReview([], '2026-12', '2026-12-12').compared, 0);
});
test('drop sets come from the program text and stay after the sets', () => {
  const plan = dropPlan({ guide: { vi: '', en: 'After completing set 4, perform three consecutive drops, reducing the weight by 5% each time.' } });
  assert.deepEqual([plan, dropPlan({ guide: { vi: '', en: 'Pause 1s.' } }), dropPlan(null)], [{ count: 3, percent: 5 }, null, null]);
  const rows = newRows(4, 3), flags = (x) => x.map((r) => (r.drop ? 'd' : 's')).join('');
  assert.deepEqual([flags(rows), flags(addMain(rows)), flags(removeMain(rows)), flags(addDrop(rows)), flags(newRows(19, 3)), addMain(newRows(19, 3)).length], ['ssssddd', 'sssssddd', 'sssddd', 'ssssdddd', 's'.repeat(19) + 'd', 20]);
  assert.deepEqual([1, 2, 3].map((i) => dropWeight(100, i, 5, 'kg')), [95, 90.5, 85.5]); assert.equal(dropWeight(27.22, 1, 5, 'lb'), 25.85);
  assert.deepEqual([setKind({ kg: '1', reps: '1', drop: true }), setKind({ kg: '1', reps: '1' }, true), setKind({ kg: '1', reps: '1' })], [{ kind: 'drop' }, { kind: 'time' }, {}]);
});
test('drop sets do not lower the next weight, and are marked in the history', () => {
  const logs = [set('Row', 60, 8), set('Row', 57, 6, 'drop'), set('Row', 54, 5, 'drop')];
  assert.deepEqual(nextWeights(logs, 3, goalOf('8'), 'kg').kg, [62.5, 62.5, 62.5]); assert.equal(describeSets(logs), '60kg×8, ↓57kg×6, ↓54kg×5');
});
test('groups are lettered; a group with one exercise left is no group', () => {
  const g = (id) => ({ id, kind: 'superset' });
  assert.deepEqual(places([null, g(1), g(1), null, g(2), g(3), g(3), g(3)]).map((p) => p && p.tag + (p.first ? '<' : '') + (p.last ? '>' : '')), [null, 'A1<', 'A2>', null, null, 'B1<', 'B2', 'B3>']);
});

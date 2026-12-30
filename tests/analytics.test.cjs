// Training in numbers: every definition the progress screens show.
require('./register.cjs');
const Module = require('node:module'); const path = require('node:path');
const resolve = Module._resolveFilename, load = Module._load;
Module._resolveFilename = function (name, ...rest) { return resolve.call(this, name.startsWith('@/') ? path.join(__dirname, '..', `${name.slice(2)}.ts`) : name, ...rest); };
Module._load = function (name, ...rest) { return name === '@/lib/supabaseClient' ? { supabase: {} } : name === 'react' ? { useSyncExternalStore() {} } : load.call(this, name, ...rest); };
const { test } = require('node:test'); const assert = require('node:assert/strict');

const A = require('../lib/analytics.ts');
let n = 0;
const set = (name, weight_kg, reps, o = {}) => ({ id: String(n++), created_at: '', item_id: null, exercise_name: name, exercise_name_en: name, set_no: 1, weight_kg, reps, measure: 'reps', ...o });
const at = (d, ...sets) => ({ id: `s${n++}`, performed_at: `${d}T18:00:00Z`, workout_set_logs: sets });
test('workouts: saved ones with a result, once each; two on one day are two', () => {
  const real = at('2026-12-28', set('Row', 50, 10)), empty = at('2026-12-28', set('Row', 50, null)), note = at('2026-12-28'), block = { ...at('2026-12-28'), results: [{ name: 'A', protocol: 'x', measure: 'rounds', amount: 5 }] };
  const t = A.totals([real, real, empty, note, block]); assert.deepEqual([t.workouts, t.days], [2, 1]);
});
test('working sets: no warm-ups, no unfinished sets; a drop set is one set with its drops apart', () => {
  const t = A.totals([at('2026-12-28', set('Row', 20, 10, { kind: 'warmup' }), set('Row', 50, 8), set('Row', 45, 6, { kind: 'drop' }), set('Row', 40, 5, { kind: 'drop' }), set('Row', 50, null), set('Row', 50, 0), set('Row', 60, 3, { kind: 'mini' }))]);
  assert.deepEqual([t.sets, t.segments, t.reps, t.volume], [1, 3, 22, 50 * 8 + 45 * 6 + 40 * 5 + 60 * 3]);
});
test('volume: conventions stated by the person, nothing guessed, never seconds or metres', () => {
  const v = (...sets) => A.totals([at('2026-12-28', ...sets)]).volume;
  assert.equal(v(set('Press', 20, 10)), 200, 'not stated: as recorded'); assert.equal(v(set('Press', 20, 10, { load_per: 'total' })), 200); assert.equal(v(set('Press', 20, 10, { load_per: 'each' })), 400);
  assert.equal(v(set('Row', 20, 10, { per_side: true })), 400); assert.equal(v(set('Lunge', 10, 8, { load_per: 'each', per_side: true })), 320);
  assert.equal(v(set('Plank', 20, null, { measure: 'seconds', amount: 60 }), set('Sled', 80, null, { measure: 'meters', amount: 20 }), set('Dip', null, 12), set('Dip', 0, 12)), 0);
  const t = A.totals([at('2026-12-28', set('Dip', null, 12), set('Weighted Plank', 20, 60, { measure: null }), set('Press', 10, 90, { measure: null }), set('Row', 50, 20, { measure: null }))]);
  assert.deepEqual([t.unweighted, t.unclassified, t.volume, t.sets, t.reps, t.workouts], [1, 3, 0, 1, 12, 1], 'old records that do not say are counted apart and used in nothing');
  const lb = A.totals([at('2026-12-28', ...Array.from({ length: 10 }, () => set('Row', 45.36, 10)))]).volume; assert.equal(Math.round(lb / 0.45359237), 10000, 'rounded after adding up');
});
test('periods: Monday to Sunday, real months, year ends, summer time, late evenings', () => {
  assert.deepEqual(A.periodAt('week', '2027-01-03'), { kind: 'week', from: '2026-12-28', to: '2027-01-03' }); assert.deepEqual(A.periodAt('month', '2028-02-10'), { kind: 'month', from: '2028-02-01', to: '2028-02-29' });
  assert.equal(A.movePeriod(A.periodAt('month', '2026-01-15'), -1).from, '2025-12-01'); assert.equal(A.movePeriod(A.periodAt('week', '2026-03-09'), -1).from, '2026-03-02', 'clocks change on 8 March');
  const late = { id: 'x', performed_at: '2027-01-01T04:30:00Z', workout_set_logs: [set('Row', 1, 1)] }; assert.equal(A.within([late], '2026-12-01', '2026-12-31').length, 1);
  assert.deepEqual(['2026-12-28', '2026-12-29', '2027-01-05', '2027-01-06'].map(A.reviewMonth), [null, '2026-12', '2026-12', null]);
});
test('a running period is compared with as many days before; unequal ones say so', () => {
  const december = A.periodAt('month', '2026-12-29'), c = A.comparison(december, '2026-12-29'); assert.deepEqual([c.running, c.days, c.before.from, c.before.to, c.beforeDays], [true, 29, '2026-11-01', '2026-11-29', 29]);
  const march = A.comparison(A.periodAt('month', '2026-03-31'), '2026-03-30'); assert.deepEqual([march.days, march.beforeDays, march.before.to], [30, 28, '2026-02-28']);
  const past = A.comparison(A.periodAt('month', '2026-11-10'), '2026-12-29'); assert.deepEqual([past.running, past.days, past.beforeDays], [false, 30, 31]);
  const s = [at('2026-11-30', set('Row', 50, 10)), at('2026-11-03', set('Row', 50, 10)), at('2026-12-03', set('Row', 50, 10))]; const r = A.review(s, december, '2026-12-29'); assert.deepEqual([r.now.workouts, r.then.workouts], [1, 1]);
});
test('percent only when there is something to divide by', () => { assert.deepEqual([A.change(15, 10), A.change(5, 0), A.change(0, 4)], [{ diff: 5, percent: 50 }, { diff: 5, percent: null }, { diff: -4, percent: -100 }]); });
test('records: heavier at equal reps or more reps at equal weight, against before the period only', () => {
  const old = at('2026-11-10', set('Row', 50, 10), set('Row', 60, 5), set('Squat', 100, 5));
  const rec = (...sessions) => A.records([old, ...sessions], '2026-12-01', '2026-12-31').map((r) => [r.name, r.from.kg, r.from.reps, r.to.kg, r.to.reps]);
  assert.deepEqual(rec(at('2026-12-02', set('Row', 55, 10))), [['Row', 50, 10, 55, 10]]); assert.deepEqual(rec(at('2026-12-02', set('Row', 60, 6))), [['Row', 60, 5, 60, 6]]);
  assert.deepEqual(rec(at('2026-12-02', set('Row', 50, 10))), [], 'a tie'); assert.deepEqual(rec(at('2026-12-02', set('Bench', 80, 5))), [], 'a first time'); assert.deepEqual(rec(at('2026-12-02', set('Row', 55, 8))), [], 'nothing equal to compare with');
  assert.deepEqual(rec(at('2026-12-02', set('Row', 50, 12)), at('2026-12-09', set('Row', 55, 10)), at('2026-12-16', set('Row', 65, 5))), [['Row', 60, 5, 65, 5]], 'one for each exercise, the heaviest');
  assert.deepEqual(rec(at('2026-12-02', set('Row', 70, 10, { load_per: 'each' }), set('Row', 70, 10, { kind: 'drop' }), set('Row', 70, 10, { kind: 'warmup' }), set('Row', null, 40))), []);
  assert.deepEqual(rec(at('2026-12-02', set('Row', 50.02, 10))), [], 'rounding of pounds is no record'); assert.equal(A.beats({ kg: 55, reps: 5 }, [{ kg: 50, reps: 5 }, { kg: 60, reps: 6 }]), null, 'something better came earlier');
});
test('performance: improved, maintained, decreased, mixed, or too little to say', () => {
  const one = (a, b) => A.performance([at('2026-12-02', ...b)], [at('2026-11-02', ...a)])[0].standing;
  assert.equal(one([set('R', 50, 10)], [set('R', 55, 10)]), 'improved'); assert.equal(one([set('R', 50, 10)], [set('R', 50, 10)]), 'maintained'); assert.equal(one([set('R', 50, 10)], [set('R', 50, 8)]), 'decreased');
  assert.equal(one([set('R', 50, 10), set('R', 60, 5)], [set('R', 55, 10), set('R', 60, 4)]), 'mixed'); assert.equal(one([set('R', 50, 10)], [set('R', 60, 5)]), 'insufficient', 'heavier for fewer reps says nothing');
  assert.equal(one([set('R', 50, 10)], [set('R', 55, 12)]), 'improved', 'ahead in both'); assert.equal(one([set('Q', 50, 10)], [set('R', 55, 12)]), 'insufficient', 'new exercise'); assert.equal(one([set('R', null, 10)], [set('R', 50, 8)]), 'insufficient', 'no weight before');
  assert.equal(one([set('R', 50, 10)], [set('R', 25, 10, { load_per: 'each' })]), 'insufficient', 'another convention');
});
test('timed blocks compare the same protocol only', () => {
  const s = (d, protocol, measure, amount, extra_reps) => ({ ...at(d), results: [{ name: protocol, protocol, measure, amount, extra_reps }] });
  const b = A.blockProgress([s('2026-11-02', 'amrap:10', 'rounds', 6, 9), s('2026-12-02', 'amrap:10', 'rounds', 7, 1), s('2026-12-03', 'amrap:12', 'rounds', 9), s('2026-11-05', 'ft', 'seconds', 300), s('2026-12-05', 'ft', 'seconds', 310)], '2026-12-01', '2026-12-31');
  assert.deepEqual(b.map((x) => [x.protocol, x.better]), [['amrap:10', true], ['ft', false], ['amrap:12', null]].sort((x, y) => b.findIndex((q) => q.protocol === x[0]) - b.findIndex((q) => q.protocol === y[0])));
});
test('time trained only from recorded time; body change from real measurements in the period', () => {
  const t = A.totals([{ ...at('2026-12-02', set('R', 1, 1)), duration_seconds: 3000 }, at('2026-12-03', set('R', 1, 1))]); assert.deepEqual([t.seconds, t.timed, t.workouts], [3000, 1, 2]);
  const w = [{ day: '2026-11-30', kg: 80 }, { day: '2026-12-02', kg: 79 }, { day: '2026-12-20', kg: 78 }]; const b = A.bodyChange(w, '2026-12-01', '2026-12-31'); assert.deepEqual([b.first.day, b.last.day, b.change], ['2026-12-02', '2026-12-20', -1]);
  assert.equal(A.bodyChange(w, '2026-11-01', '2026-11-30').change, null, 'one measurement is no change'); assert.equal(A.bodyChange(w, '2026-10-01', '2026-10-31'), null);
});
test('editing or deleting a workout changes every number; renamed exercises stay one', () => {
  const s = [at('2026-11-02', set('Row', 50, 10)), at('2026-12-02', set('Row', 60, 10))], p = A.periodAt('month', '2026-12-02');
  assert.equal(A.review(s, p, '2027-01-10').records.length, 1); assert.equal(A.review([s[0]], p, '2027-01-10').now.workouts, 0);
  const edited = [s[0], { ...s[1], workout_set_logs: [set('Row', 45, 10)] }]; assert.deepEqual([A.review(edited, p, '2027-01-10').records.length, A.review(edited, p, '2027-01-10').count.decreased], [0, 1]);
  const { canonicalNames } = require('../lib/workouts.ts'); const named = canonicalNames([at('2026-12-02', set('Barbell Row', 60, 10, { exercise_id: 'e' })), at('2026-11-02', set('Row', 50, 10, { exercise_id: 'e' }))]); assert.equal(A.records(named, '2026-12-01', '2026-12-31').length, 1);
});
test('all history counts: a record rests on every earlier workout, not the latest few', () => {
  const many = Array.from({ length: 700 }, (_, i) => ({ id: `m${i}`, performed_at: new Date(Date.parse('2024-01-01T18:00:00Z') + i * 86400000).toISOString(), workout_set_logs: [set('Row', i === 0 ? 100 : 50, 10)] }));
  assert.equal(A.records([...many, at('2026-12-02', set('Row', 90, 10))], '2026-12-01', '2026-12-31').length, 0);
});

// ---- Pre-merge QA
const review = (...s) => A.review(s, A.periodAt('month', '2026-12-10'), '2027-01-10');
test('QA: two exercises with one name are two: no record, no improvement, no celebration', () => {
  const old = at('2026-11-02', set('Chest Press', 20, 10, { exercise_id: 'dumbbell' })), now = at('2026-12-02', set('Chest Press', 60, 10, { exercise_id: 'machine' }));
  const r = review(old, now); assert.deepEqual([r.records.length, r.count.improved, r.count.insufficient], [0, 0, 1]);
  assert.equal(A.personalBest(now.workout_set_logs, old.workout_set_logs), null); assert.equal(A.strengthHistory([old, now]).length, 2);
  const W = require('../lib/workouts.ts'), { lastFor } = require('../lib/nextWeight.ts');
  assert.equal(lastFor(W.allLastSets([old]), { id: 'x', exercise_id: 'machine', exercise_name: 'Chest Press' }), undefined, 'nor is its weight suggested');
  assert.equal(W.setsByExercise(at('2026-12-02', ...old.workout_set_logs, ...now.workout_set_logs)).size, 2);
});
test('QA: an exercise renamed in the library keeps its history, records and last weights', () => {
  const old = at('2026-11-02', set('Row', 50, 10, { exercise_id: 'e' })), now = at('2026-12-02', set('Seated Cable Row', 55, 10, { exercise_id: 'e' })); const r = review(old, now);
  assert.deepEqual(r.records.map((x) => [x.name, x.from.kg, x.to.kg]), [['Seated Cable Row', 50, 55]]); assert.equal(r.count.improved, 1); assert.equal(A.personalBest(now.workout_set_logs, old.workout_set_logs).weight_kg, 55); assert.equal(A.strengthHistory([old, now]).length, 1);
  const { lastFor } = require('../lib/nextWeight.ts'), W = require('../lib/workouts.ts'); assert.equal(lastFor(W.allLastSets([old]), { id: 'x', exercise_id: 'e', exercise_name: 'Seated Cable Row' })[0].weight_kg, 50);
});
test('QA: loading variants of one exercise are never mixed', () => {
  const v = (kg, o) => set('Lunge', kg, 10, { exercise_id: 'l', ...o });
  for (const [a, b] of [[{ load_per: 'total' }, { load_per: 'each' }], [{}, { per_side: true }], [{}, { load_per: 'total' }]]) { const r = review(at('2026-11-02', v(20, a)), at('2026-12-02', v(40, b))); assert.deepEqual([r.records.length, r.count.improved], [0, 0]); assert.equal(A.personalBest([v(40, b)], [v(20, a)]), null); }
});
test('QA: an untyped 30-second weighted Wall Sit lifts nothing', () => {
  const s = at('2026-12-02', set('Wall Sit', 20, 30, { measure: null, exercise_id: 'w' })), r = review(at('2026-11-02', set('Wall Sit', 10, 30, { measure: null, exercise_id: 'w' })), s);
  assert.deepEqual([r.now.volume, r.now.reps, r.now.sets, r.now.unclassified, r.now.workouts, r.records.length, r.count.improved], [0, 0, 0, 1, 1, 0, 0]);
  assert.equal(A.personalBest(s.workout_set_logs, [set('Wall Sit', 10, 30, { measure: null, exercise_id: 'w' })]), null);
});
test('QA: unclassified old sets do not raise verified working sets, and rule out a record they may already hold', () => {
  const t = A.totals([at('2026-12-02', set('Row', 50, 10), set('Row', 50, 10, { measure: null }), set('Row', 50, 10, { measure: null }))]); assert.deepEqual([t.sets, t.unclassified, t.volume], [1, 2, 500]);
  const id = { exercise_id: 'r' }, old = at('2026-11-02', set('Row', 50, 10, id), set('Row', 70, 12, { ...id, measure: null })), now = at('2026-12-02', set('Row', 60, 10, id));
  assert.equal(review(old, now).records.length, 0, '70 kg may have been done before'); assert.equal(A.personalBest(now.workout_set_logs, old.workout_set_logs), null);
  assert.equal(review(at('2026-11-02', set('Row', 50, 10, id), set('Row', 40, 12, { ...id, measure: null })), now).records.length, 1, 'a weaker one rules out nothing');
});


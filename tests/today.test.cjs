// What "Today" shows, and how strength is compared. Synthetic data only.
require('./register.cjs');
const Module = require('node:module');
const path = require('node:path');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (name, ...rest) { return resolve.call(this, name.startsWith('@/') ? path.join(__dirname, '..', `${name.slice(2)}.ts`) : name, ...rest); };
const load = Module._load;
// No network here: only the rules are tested.
Module._load = function (name, ...rest) { return name === '@/lib/supabaseClient' ? { supabase: {} } : load.call(this, name, ...rest); };
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { planToday, hasNumbers } = require('../lib/today.ts');
const { strengthHistory } = require('../lib/analytics.ts');

const now = Date.parse('2026-12-29T22:00:00Z'); // 17:00 in Toronto
const w = (id, mode = 'self') => ({ id, title: id, title_en: null, mode, counts: true, done_at: null, skipped: false });
const program = (day, status = 'active') => ({ status, next_id: day.id, days: [day] });
const booking = (id, from, to) => ({ id, starts_at: from, ends_at: to, trainer_name: 'PT' });
const today = booking('b1', '2026-12-29T23:00:00Z', '2026-12-30T00:00:00Z');
const base = { ownDraft: false, openDraft: null, bookings: [], program: null, selfWorkouts: [], workoutsToday: 0, now };
const kinds = (o) => planToday({ ...base, ...o }).map((i) => i.kind);

test('unfinished first, then the appointment, then the next workout; nothing is dropped', () => {
  assert.deepEqual(kinds({ ownDraft: true, bookings: [today], program: program(w('p')), selfWorkouts: [w('s')] }), ['draft', 'booking', 'workout', 'workout']);
});
test('an empty day is empty, not a rest day', () => assert.deepEqual(kinds({}), []));
test('only appointments of today in Toronto that are not over', () => {
  // 21:00 tonight in Toronto is already tomorrow in UTC; the second is tomorrow in Toronto; the third is over.
  const late = booking('b2', '2026-12-30T02:00:00Z', '2026-12-30T03:00:00Z');
  assert.deepEqual(planToday({ ...base, bookings: [late, booking('b3', '2026-12-30T15:00:00Z', '2026-12-30T16:00:00Z'), booking('b4', '2026-12-29T15:00:00Z', '2026-12-29T16:00:00Z')] }).map((i) => i.booking.id), ['b2']);
  assert.deepEqual(kinds({ bookings: [booking('b5', '2026-12-29T21:30:00Z', '2026-12-29T22:30:00Z')] }), ['booking'], 'one going on now is still shown');
});
test('after a recorded workout the next one is not pushed, an appointment still is', () => {
  assert.deepEqual(kinds({ workoutsToday: 1, bookings: [today], program: program(w('p')) }), ['booking']);
});
test('a paused program is left out; a workout meant for the PT can be recorded by the client too', () => {
  assert.deepEqual(kinds({ program: program(w('p'), 'paused') }), []);
  assert.deepEqual(kinds({ program: program(w('p', 'pt')) }), ['workout']);
});
test('an open draft is not offered a second time as the next workout', () => assert.deepEqual(kinds({ openDraft: w('p'), program: program(w('p')) }), ['draft']));
test('opening a workout without typing is not a started workout', () => {
  assert.equal(hasNumbers({ rows: { a: [{ kg: '', reps: '' }] }, notes: ' ' }), false);
  assert.equal(hasNumbers({ rows: { a: [{ kg: '20', reps: '' }] }, notes: '' }), true);
  assert.equal(hasNumbers(null), false);
});

const set = (name, weight_kg, reps) => ({ exercise_name: name, exercise_name_en: null, weight_kg, reps });
const s = (performed_at, ...workout_set_logs) => ({ performed_at, workout_set_logs });
test('strength: finished sets only, same exercise only, and the first time a best was reached', () => {
  const [row, squat] = strengthHistory([
    s('2026-12-03', set('Row', 50, 8), set('Row', 90, 0), set('Row', null, 30)), s('2026-12-02', set('Row', 50, 8), set('Row', 50, 6)), s('2026-12-01', set('Row', 40, 12), set('Squat', 100, 5)),
  ]);
  assert.deepEqual([row.name, row.points.map((p) => p.kg), row.best], ['Row', [40, 50, 50], { at: '2026-12-02', kg: 50, reps: 8 }]);
  assert.equal(squat.name, 'Squat');
});
test('strength: without weights, repetitions are compared', () => {
  const [pull] = strengthHistory([s('2026-12-01', set('Pull-up', null, 6), set('Pull-up', 0, 8))]);
  assert.deepEqual([pull.byWeight, pull.best.reps, pull.best.kg], [false, 8, null]);
});

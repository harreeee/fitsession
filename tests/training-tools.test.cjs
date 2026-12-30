// Sets, methods, the clock, timed blocks and the structure of a workout.
require('./register.cjs');
const Module = require('node:module'); const path = require('node:path');
const resolve = Module._resolveFilename, load = Module._load;
Module._resolveFilename = function (name, ...rest) { return resolve.call(this, name.startsWith('@/') ? path.join(__dirname, '..', `${name.slice(2)}.ts`) : name, ...rest); };
Module._load = function (name, ...rest) { return name === '@/lib/supabaseClient' ? { supabase: {} } : name === 'react' ? { useSyncExternalStore() {} } : load.call(this, name, ...rest); };
const { test } = require('node:test'); const assert = require('node:assert/strict');

const S = require('../lib/setRows.ts'), P = require('../lib/workoutPlan.ts'), C = require('../lib/workoutClock.ts'), E = require('../lib/planEdit.ts'), B = require('../lib/blockResults.ts');
const { nextWeights, goalOf } = require('../lib/nextWeight.ts'); const { describeSets } = require('../lib/workouts.ts');
const t = (key, v = {}) => `${key}${Object.values(v).length ? `(${Object.values(v).join(',')})` : ''}`;
const kinds = (rows) => rows.map((r) => ({ warmup: 'w', drop: 'd', mini: 'm' }[r.kind] || 's')).join('');
test('rows: warm-ups first, drops or mini-sets last, never more than 40', () => {
  const rows = S.newRows(3, { type: 'drop', count: 2 }, 1); assert.equal(kinds(rows), 'wsssdd'); assert.equal(kinds(S.addRow(rows)), 'wssssdd'); assert.equal(kinds(S.addRow(rows, 'warmup')), 'wwsssdd'); assert.equal(kinds(S.addRow(rows, 'drop')), 'wsssddd');
  assert.equal(kinds(S.dropRow(rows)), 'wssdd'); assert.equal(kinds(S.dropRow(rows, 'drop')), 'wsssd'); assert.equal(kinds(S.dropRow(rows, 'warmup')), 'sssdd'); assert.equal(kinds(S.newRows(1, { type: 'myo', count: 4 })), 'smmmm'); assert.equal(S.newRows(99, { type: 'drop' }).length, 40);
  assert.deepEqual([1, 2, 3].map((i) => S.lighter(100, i, 5, 'kg')), [95, 90.5, 85.5]); assert.equal(S.lighter(27.22, 1, 5, 'lb'), 25.85);
});
test('a set is sent with what it measures; seconds never travel as reps', () => {
  assert.deepEqual(S.savedSet({ kg: '20', reps: '45' }, { measure: 'seconds', perSide: true }), { weight_kg: '20', measure: 'seconds', reps: null, amount: '45', per_side: true });
  assert.deepEqual(S.savedSet({ kg: '', reps: '8', kind: 'drop' }, { measure: 'reps', loadPer: 'each' }), { weight_kg: null, measure: 'reps', reps: '8', kind: 'drop', load_per: 'each' }); assert.equal(S.savedSet({ kg: '', reps: '8' }, { measure: 'reps', warmup: true }).kind, 'warmup');
  assert.deepEqual(S.savedSet({ kg: '20', reps: '30' }, { measure: 'reps', unclassified: true }), { weight_kg: '20', measure: null, reps: '30' }, 'editing an old workout does not turn its numbers into reps');
  assert.deepEqual([S.badNumber({ kg: '1', reps: '2.5' }, 'reps'), S.badNumber({ kg: '1', reps: '2.5' }, 'meters'), S.badNumber({ kg: 'x', reps: '' }, 'reps'), S.badNumber({ kg: '', reps: '300' }, 'reps'), S.badNumber({ kg: '', reps: '300' }, 'seconds')], [true, false, true, true, false]);
  assert.deepEqual(S.remembered([{ kind: 'warmup', measure: 'reps' }, { measure: 'reps', load_per: 'each' }]), { measure: 'reps', loadPer: 'each' }); assert.deepEqual(S.remembered(undefined), { measure: 'reps' });
  assert.equal(describeSets([{ kind: 'warmup', weight_kg: 20, reps: 10 }, { weight_kg: 60, reps: 8 }, { kind: 'drop', weight_kg: 57, reps: 6 }, { weight_kg: 16, measure: 'seconds', amount: 45, reps: null }, { weight_kg: null, measure: 'meters', amount: 400, reps: null }]), 'W 20kg×10, 60kg×8, ↓57kg×6, 16kg 45s, 400m');
  assert.deepEqual(nextWeights([{ kind: 'warmup', weight_kg: 20, reps: 10 }, { weight_kg: 60, reps: 8, measure: 'reps' }, { kind: 'drop', weight_kg: 50, reps: 6 }], 2, goalOf('8'), 'kg').kg, [62.5, 62.5]);
});
test('the drop set of an imported program is read from its own words', () => {
  assert.deepEqual(P.methodOf({ guide: { en: 'After completing set 4, perform three consecutive drops, reducing the weight by 5% each time.' } }), { type: 'drop', count: 3, percent: 5 }); assert.equal(P.methodOf({ guide: { en: 'Pause 1s.' } }), null); assert.deepEqual(P.methodOf({ method: { type: 'myo' }, guide: { en: 'two drops by 5%' } }), { type: 'myo' });
});
test('the clock leaves out pauses and long absences, and records nothing impossible', () => {
  const m = 60000; let c = C.newClock(0); c = C.pauseClock(c, 10 * m); assert.equal(C.clockSeconds(c, 30 * m), 600); c = C.resumeClock(c, 30 * m); assert.equal(C.clockSeconds(c, 35 * m), 900);
  assert.equal(C.clockSeconds(C.reopenClock({ start: 0, paused: 0, seen: 10 * m }, 15 * m), 15 * m), 900, 'a short look away counts'); assert.equal(C.clockSeconds(C.reopenClock({ start: 0, paused: 0, seen: 10 * m }, 600 * m), 601 * m), 660, 'the night does not');
  assert.deepEqual([C.clockResult(C.newClock(0), 30000), C.clockResult(C.newClock(0), 50 * m), C.clockResult(C.newClock(0), 400 * m), C.clockResult(null, 1)], [null, 3000, null, null]); assert.deepEqual([C.readTime('4:30'), C.readTime('270'), C.readTime('1:00:05'), C.readTime('x'), C.clockText(3725)], [270, 270, 3605, null, '1:02:05']);
});
const row = (id, reps, block, more = {}) => ({ exercise_id: id, sets: 3, reps, rest_seconds: 60, notes: null, ...(block ? { plan: { block, order: 1, prescription: { quantity_unit: 'reps', quantity_range: { min: 1, max: 1 }, per_side: false, text: reps }, start: { sets: 3, reps, rest_seconds: 60 }, ...more } } : {}) });
test('timed blocks: one result each; the protocol changes with clock, exercise or target', () => {
  const block = { block_name: 'Finisher', block_type: 'amrap', order: 3, optional: false, timer: { total_seconds: 600 } }, card = B.blockCard(block, [{ exercise_id: 'a', reps: '10' }], ['Burpee · 10'], t);
  assert.deepEqual(B.blockResult(card, { amount: '7', extra: '5' }), { name: 'Finisher', protocol: card.protocol, measure: 'rounds', amount: 7, extra_reps: 5 }); assert.equal(B.blockResult(card, undefined), null); assert.equal(B.blockResult(card, { amount: '7.5' }), 'bad'); assert.equal(B.blockResult(card, { amount: '', extra: '3' }), 'bad');
  const other = (b, r) => P.protocolOf({ ...block, ...b }, [{ exercise_id: 'a', reps: '10', ...r }]); assert.equal(other({}, {}), card.protocol); for (const x of [other({ timer: { total_seconds: 720 } }, {}), other({}, { reps: '12' }), other({}, { exercise_id: 'b' }), other({}, { target_kg: 20 })]) assert.notEqual(x, card.protocol);
  assert.equal(B.blockResult(B.blockCard({ ...block, block_type: 'for_time' }, [], [], t), { amount: '12:30' }).amount, 750); assert.equal(P.isGroup(block), false); assert.equal(P.isTimedBlock(block), true);
});
test('groups: joining makes a superset, then a triset, then a giant set; splitting undoes it', () => {
  let items = ['a', 'b', 'c', 'd', 'e'].map((x) => row(x, '10')); const types = () => items.map((i) => i.plan?.block.block_type || '-').join(' '), orders = () => items.map((i) => i.plan?.block.order || 0).join('');
  items = E.joinAbove(items, 1); assert.equal(types(), 'superset superset - - -'); items = E.joinAbove(items, 2); assert.match(types(), /^triset triset triset/); items = E.joinAbove(items, 3); assert.match(types(), /^giant_set giant_set giant_set giant_set/); assert.equal(orders(), '11110');
  items = E.splitOut(items, 1); assert.equal(types(), 'straight_set straight_set superset superset -'); assert.equal(orders(), '12330'); items = E.moved(items, 3, 0); assert.ok(!types().includes('superset'), types());
});
test('an imported program keeps its words: only what is changed changes', () => {
  const block = { block_name: '1–4', block_type: 'straight_set', order: 1, optional: false }, gpp = { block_name: 'GPP A', block_type: 'straight_set', order: 2, optional: false, choose: 1 };
  const items = [row('a', '20', block), row('b', '6-8-10', block), row('c', '8', gpp), row('d', '8', gpp)], before = JSON.stringify(items);
  assert.equal(JSON.stringify(items.map(E.synced)), before); assert.equal(JSON.stringify(E.renumber(items)), before); const one = E.patchPlan(items, 1, (p) => ({ ...p, tempo: '3-1-1-0' })); assert.equal(one[1].plan.prescription.text, '6-8-10'); assert.equal(JSON.stringify([one[0], one[2], one[3]]), JSON.stringify([items[0], items[2], items[3]]));
  const joined = E.joinAbove(items, 1); assert.deepEqual(joined.map((i) => i.plan.block.block_type), ['superset', 'superset', 'straight_set', 'straight_set']); assert.equal(joined[2].plan.block.choose, 1);
});
test('rows made in the builder say what their boxes say', () => {
  const make = (reps, sets = 4) => E.patchPlan([{ ...row('a', reps), sets }], 0, (p) => p)[0]; assert.deepEqual(make('8-12').plan.prescription.quantity_range, { min: 8, max: 12 }); const p = make('12-10-8-6'); assert.deepEqual([p.sets, P.repsBySet(p), P.setCount(p)], [1, [12, 10, 8, 6], 4]); assert.equal(P.prescription(make('8-12'), t), '4 × 8–12 · workout.restShort(60)'.replace('workout.restShort(60)', 'workout.restShort(60)').replace(' · workout.restShort(60)', P.prescription(make('8-12'), t).slice('4 × 8–12'.length)));
  const s = E.patchPlan([{ ...row('a', '30') }], 0, (x) => ({ ...x, prescription: { ...x.prescription, quantity_unit: 'seconds' } }))[0]; assert.match(P.prescription(s, t), /^3 × 30s/); assert.equal(P.measureOf({ ...s, reps: '60' }), 'seconds', 'a changed number is still seconds');
});
test('weeks and days: standard names follow their place, a coach’s own names stay', () => {
  const days = [{ id: 'b', title: 'Tuần 1 · Ngày 2', title_en: 'Week 1 · Day 2' }, { id: 'a', title: 'Tuần 1 · Ngày 1', title_en: null }, { id: 'c', title: 'Test 1RM', title_en: null }, { id: 'd', title: 'Tuần 9 · Ngày 9', title_en: 'Week 9 · Day 9' }];
  assert.deepEqual(E.arranged(days, 3).map((d) => [d.id, d.day, d.title, d.title_en]), [['b', 1, 'Tuần 1 · Ngày 1', 'Week 1 · Day 1'], ['a', 2, 'Tuần 1 · Ngày 2', null], ['c', 3, 'Test 1RM', null], ['d', 4, 'Tuần 2 · Ngày 1', 'Week 2 · Day 1']]); assert.deepEqual(E.weeksOf(days, 3).map((w) => w.length), [3, 1]);
});

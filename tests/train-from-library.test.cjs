// Choose from the library and train alone, for trainers and clients. Synthetic data only.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270118100000_train_from_library';
let db, u, c, as, rows;
const id = () => crypto.randomUUID();
const admin = async (q, p = []) => { await as(null); return rows(q, p); };
const one = async (who, q, p = []) => { await as(who); return Object.values((await rows(q, p))[0])[0]; };
const start = (who, program, request = id(), track = null) => one(who, 'select start_library_program($1,$2,$3)', [request, program, track]);
const overview = (who = 'clientA') => one(who, 'select program from training_overview(array[$1::uuid])', [c.A]);
before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await as(null);
  await db.exec('alter table workout_templates add column if not exists goal text');
  for (const f of ['20261225180000_own_workouts', '20261227100000_workout_template_programs', '20261227110000_workout_program_import', '20261228110000_workout_program_goals', '20261229100000_advanced_programs', '20261230100000_client_programs', '20261231100000_workout_plan_details', '20261231110000_handbook_program_import', '20270116100000_staff_own_fitness', '20270117100000_longer_programs', '20270104100000_client_status_log']) await db.exec(read(M + f + '.sql'));
  await rows("insert into workout_exercises(name) values('Good morning')");
  for (const f of ['20270117110000_basic_hyper_import', F, F]) await db.exec(read(M + f + '.sql'));
  await db.exec("update clients set status='active'");
  await rows("insert into session_packages(client_id,total_sessions,used_sessions,remaining_sessions,status) values($1,12,0,12,'active')", [c.A]);
});
after(() => db.close());
beforeEach(async () => { await as(null); await db.exec('delete from workout_sessions; delete from client_workouts; delete from client_programs'); });

test('a client and a trainer see the same approved programs; drafts and coach notes stay hidden', async () => {
  const a = await one('clientA', 'select library_to_train()'), b = await one('ptA', 'select library_to_train()');
  assert.deepEqual(a, b); assert.equal(a.mine, null);
  const bh = a.programs.find((p) => p.name === 'BH-01');
  assert.deepEqual([bh.workouts.length, bh.workouts[0].title, bh.workouts[23].title, bh.workouts[0].exercises], [24, 'Tuần 1 · Ngày 1', 'Tuần 4 · Ngày 6', 7]);
  assert.ok(!a.programs.some((p) => p.name.startsWith('HB-')), 'handbook drafts are not offered');
  const [draft] = await admin("select id from workout_templates where status='draft' limit 1");
  await assert.rejects(one('clientA', 'select library_workout($1)', [draft.id]), /not available/);
  await admin("update workout_template_items set plan=jsonb_set(plan||'{\"coach_note\":\"secret\"}','{block,coach_note}','\"secret\"') where template_id=$1", [bh.workouts[0].id]);
  const w = await one('clientA', 'select library_workout($1)', [bh.workouts[0].id]);
  assert.equal(w.items.length, 18); assert.ok(!JSON.stringify(w).includes('secret')); assert.ok(w.items[0].plan.how.vi);
  await start('clientA', 'BH-01'); assert.ok(!JSON.stringify(await admin('select plan from client_workout_items')).includes('secret'));
});

test('a client starts a program, does the first workout alone and moves on; nothing is charged', async () => {
  const before = await admin('select * from session_packages'); const request = id();
  const p = await start('clientA', 'BH-01', request);
  assert.equal(await start('clientA', 'BH-01', request), p, 'a second tap is the same program');
  let o = await overview(); assert.deepEqual([o.total, o.done, o.days.every((d) => d.mode === 'self')], [24, 0, true]);
  const [item] = await admin('select id from client_workout_items where client_workout_id=$1 order by position', [o.next_id]);
  await one('clientA', 'select log_workout_session($1,$2,null,$3)', [o.next_id, JSON.stringify([{ item_id: item.id, set_no: 1, weight_kg: 20, reps: 20 }]), id()]);
  o = await overview(); assert.deepEqual([o.done, o.days.find((d) => d.id === o.next_id).title], [1, 'Tuần 1 · Ngày 2']);
  assert.deepEqual(await admin('select * from session_packages'), before);
  assert.equal((await admin('select count(*)::int n from session_history'))[0].n, 0);
  assert.equal((await one('ptA', 'select program from training_overview(array[$1::uuid])', [c.A])).total, 24, 'the coach sees it');
});

test('their own program can be changed or stopped; one from a coach cannot', async () => {
  await start('clientA', 'GM-01'); const second = await start('clientA', 'GM-02');
  assert.deepEqual((await admin('select source_program s, status from client_programs order by assigned_at')).map((r) => r.s + r.status), ['GM-01archived', 'GM-02active']);
  assert.equal((await one('clientA', 'select library_to_train()')).mine.own, true);
  await one('clientA', 'select stop_library_program($1)', [second]); assert.equal(await overview(), null);
  const days = await admin("select id from workout_templates where program='GM-01'");
  await one('ptA', 'select assign_client_program($1,$2,$3,$4)', [id(), c.A, 'GM-01', JSON.stringify(days.map((d) => ({ template_id: d.id, mode: 'pt' })))]);
  const coach = await overview(); assert.equal((await one('clientA', 'select library_to_train()')).mine.own, false);
  await assert.rejects(start('clientA', 'BH-01'), /COACH_PROGRAM/);
  await assert.rejects(one('clientA', 'select stop_library_program($1)', [coach.id]), /not found/);
  assert.equal((await overview()).id, coach.id);
});

test('only for whom it is meant: no other client, no paused client, no visitor, no direct reading', async () => {
  const p = await start('clientA', 'GM-01');
  await assert.rejects(one('clientB', 'select stop_library_program($1)', [p]), /not found|Access/);
  for (const who of ['ptA', 'ncA', 'admin']) await assert.rejects(start(who, 'GM-01'), /Access denied/);
  await as('clientA'); assert.equal((await rows('select id from workout_templates')).length, 0);
  await admin("update clients set status='inactive' where id=$1", [c.A]);
  await assert.rejects(one('clientA', 'select library_to_train()'), /ACCOUNT_PAUSED/); await assert.rejects(start('clientA', 'GM-02'), /ACCOUNT_PAUSED/);
  await admin("update clients set status='active' where id=$1", [c.A]);
  await as(null); await db.exec('set role anon'); await assert.rejects(rows('select library_to_train()'), /permission denied/); await db.exec('reset role');
});
test('unknown and draft programs are refused', async () => { for (const p of ['nope', 'HB-01']) await assert.rejects(start('clientA', p), /not available/); });

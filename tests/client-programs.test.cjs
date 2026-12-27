// Programs assigned to a client: assignment, cycles, corrections, access. Synthetic data only.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const FILES = ['20261225180000_own_workouts', '20261227100000_workout_template_programs', '20261227110000_workout_program_import', '20261228110000_workout_program_goals', '20261229100000_advanced_programs'];
const MIGRATION = M + '20261230100000_client_programs.sql';
let db, u, c, as, rows, three, library;
const uuid = () => crypto.randomUUID();
const root = async (q, p) => { await as(null); return rows(q, p); };
const call = async (who, sql, p = []) => { await as(who); return Object.values((await rows(`select ${sql} as r`, p))[0])[0]; };
const templates = async (program) => (await root('select id, program_extra from workout_templates where program=$1 and is_active order by program_day nulls last, title', [program]));
const days = (list, over = {}) => JSON.stringify(list.map((t) => ({ template_id: t.id, mode: 'pt', counts: !t.program_extra, ...over })));
const assign = (o = {}) => call(o.who || 'ptA', 'assign_client_program($1,$2,$3,$4,$5,$6)', [o.req || uuid(), o.client || c.A, o.program || 'GM-02', o.days || days(three), o.end ?? null, o.replace ?? null]);
const overview = async (who = 'ptA', client = c.A) => { await as(who); return (await rows('select * from training_overview($1)', [[client]]))[0]; };
const program = async (who) => (await overview(who)).program;
const expected = async (id) => (await root('select updated_at::text u from client_programs where id=$1', [id]))[0].u;
const log = async (workout, o = {}) => {
  const [item] = await root('select id from client_workout_items where client_workout_id=$1 order by position limit 1', [workout]);
  return call(o.who || 'ptA', 'log_workout_session($1,$2,null,$3,$4)', [workout, JSON.stringify([{ item_id: item.id, set_no: 1, weight_kg: 20, reps: 8 }]), o.req || uuid(), o.at || null]);
};
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();
const setStatus = async (id, status, who = 'ptA') => call(who, 'set_client_program_status($1,$2,$3)', [id, await expected(id), status]);

before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await db.exec('alter table workout_templates add column if not exists goal text');
  for (const f of FILES) { await as(null); await db.exec(read(M + f + '.sql')); }
  library = await root('select * from workout_template_items order by id');
  await root("insert into client_workouts(client_id, title) values ($1,'Bài cũ')", [c.B]);
  await db.exec(read(MIGRATION)); await db.exec(read(MIGRATION));
  three = (await templates('GM-02')).filter((t) => !t.program_extra);
});
beforeEach(async () => { await as(null); await db.exec('delete from workout_sessions; delete from client_programs; delete from client_workouts where client_id=\'' + c.A + '\''); });
after(() => db.close());

test('source order and extra workouts are set; a program without an order says so', async () => {
  const get = async (p) => (await root('select title, program_day, program_extra from workout_templates where program=$1 order by program_day nulls last, title', [p]));
  assert.deepEqual((await get('GM-02')).map((t) => [t.program_day, t.program_extra]), [[1, false], [2, false], [3, false], [4, true]]);
  assert.ok((await get('GM-03')).every((t) => t.program_day === null));
  assert.equal((await root('select count(*)::int n from workout_templates where program is not null and program_day is null'))[0].n, 5);
  assert.deepEqual((await root("select program, count(*)::int n from workout_templates where program_extra group by 1 order by 1")).map((r) => r.program), ['GM-01', 'GM-02', 'GM-03', 'GM-04', 'NC-01', 'NC-02', 'NC-04']);
  assert.equal((await root("select status, client_program_id from client_workouts where title='Bài cũ'"))[0].client_program_id, null);
});

test('single workouts: one request makes one copy, a duplicate needs a yes, a batch is all or nothing', async () => {
  const [a, b] = three;
  const item = (t) => ({ template_id: t.id, mode: 'pt' });
  const req = uuid();
  const first = await call('ptA', 'assign_workouts($1,$2,$3)', [req, c.A, JSON.stringify([item(a)])]);
  assert.deepEqual(await call('ptA', 'assign_workouts($1,$2,$3)', [req, c.A, JSON.stringify([item(a)])]), first);
  await assert.rejects(call('ptA', 'assign_workouts($1,$2,$3)', [uuid(), c.A, JSON.stringify([item(b), item(a)])]), /WORKOUT_DUPLICATE/);
  await assert.rejects(call('ptA', 'assign_workout_template($1,$2)', [c.A, a.id]), /WORKOUT_DUPLICATE/);
  await assert.rejects(call('ptA', 'assign_workouts($1,$2,$3)', [uuid(), c.A, JSON.stringify([item(b), { template_id: uuid() }])]), /not found/);
  assert.equal((await root('select count(*)::int n from client_workouts where client_id=$1', [c.A]))[0].n, 1);
  assert.equal((await call('ptA', 'assign_workouts($1,$2,$3,true)', [uuid(), c.A, JSON.stringify([item(a)])])).length, 1);
  assert.ok(await call('ptA', "assign_workout_template($1,$2,'self','Tên riêng')", [c.A, b.id]));
  assert.deepEqual((await root("select title, title_en, mode from client_workouts where title='Tên riêng'"))[0], { title: 'Tên riêng', title_en: null, mode: 'self' });
  const o = await overview(); assert.equal(o.program, null); assert.equal(o.standalone, 3);
});

test('a whole program or some of its workouts; a retry makes nothing new; the library is unchanged', async () => {
  const req = uuid();
  const id = await assign({ req });
  assert.equal(await assign({ req }), id);
  let p = await program();
  assert.deepEqual([p.status, p.cycle, p.total, p.done, p.days.length, p.next_id === p.days[0].id], ['active', 1, 3, 0, 3, true]);
  assert.ok(p.days.every((d) => d.title_en));
  await assert.rejects(assign({ days: days([{ id: (await templates('GM-01'))[0].id }]) }), /not part of this program/);
  await assert.rejects(assign({ days: days(three, { counts: false }) }), /at least one main/);
  await assert.rejects(assign(), /PROGRAM_EXISTS/);
  await assert.rejects(assign({ replace: uuid() }), /PROGRAM_CHANGED/);
  const two = await assign({ days: days(three.slice(1)), replace: id });
  p = await program(); assert.deepEqual([p.id, p.total], [two, 2]);
  assert.deepEqual((await root('select status, count(*)::int n from client_workouts where client_program_id=$1 group by 1', [id])), [{ status: 'archived', n: 3 }]);
  assert.deepEqual(await root('select * from workout_template_items order by id'), library);
  const h = await call('manager', 'client_program_history($1)', [c.A]);
  assert.equal(h.programs[0].id, id); assert.deepEqual(h.events.map((e) => e.action), ['assigned', 'replaced', 'assigned']); assert.ok(h.events[0].by);
});

test('three-day cycle: 1/3, 2/3, 3/3, then day 1 of cycle 2 without new copies', async () => {
  await assign();
  let p = await program();
  const [d1, d2, d3] = p.days.map((d) => d.id);
  const step = async (id, at) => { await log(id, { at }); p = await program(); return [p.cycle, p.done, p.next_id, p.full, p.completed]; };
  assert.deepEqual(await step(d1, daysAgo(6)), [1, 1, d2, false, 1]);
  assert.deepEqual(await step(d2, daysAgo(5)), [1, 2, d3, false, 2]);
  assert.deepEqual(await step(d3, daysAgo(4)), [1, 3, d1, true, 3]);
  const before = await root('select count(*)::int n from client_workout_items');
  assert.deepEqual(await step(d1, daysAgo(3)), [2, 1, d2, false, 4]);
  assert.deepEqual(await root('select count(*)::int n from client_workout_items'), before);
  assert.equal(p.last.title, p.days[0].title);
});

test('retries, coach and client both saving, and the last day saved twice count once', async () => {
  const id = await assign({ days: days(three, { mode: 'self' }) });
  const [d1, d2, d3] = (await program()).days.map((d) => d.id);
  const req = uuid();
  assert.equal(await log(d1, { req, at: daysAgo(3) }), await log(d1, { req, at: daysAgo(3) }));
  await log(d1, { who: 'clientA', at: daysAgo(3) });
  assert.equal((await program()).done, 1);
  await log(d2, { at: daysAgo(2) }); await log(d3); await log(d3, { who: 'clientA' });
  const p = await program();
  assert.deepEqual([p.cycle, p.done, p.full, p.completed], [1, 3, true, 3]);
  assert.equal((await root('select count(*)::int n from workout_sessions where client_program_id=$1', [id]))[0].n, 5, 'every record is kept');
});

test('drafts, extra and single workouts do not move the program', async () => {
  await assign({ days: days(await templates('GM-02')) });
  let p = await program();
  const extra = p.days.find((d) => !d.counts);
  assert.equal(p.total, 3);
  await call('ptA', 'save_workout_draft($1,$2,0,$3)', [p.days[0].id, uuid(), '{"rows":{},"notes":""}']);
  await log(extra.id);
  const [single] = await call('ptA', 'assign_workouts($1,$2,$3,true)', [uuid(), c.A, JSON.stringify([{ template_id: three[0].id }])]);
  await log(single);
  p = await program();
  assert.deepEqual([p.done, p.completed, p.next_id === p.days[0].id], [0, 0, true]);
  assert.ok(p.days.find((d) => d.id === extra.id).done_at);
  assert.equal((await root('select client_program_id from workout_sessions where client_workout_id=$1', [single]))[0].client_program_id, null);
});

test('out of order and skipped: nothing is marked done by itself', async () => {
  const id = await assign();
  const [d1, d2, d3] = (await program()).days.map((d) => d.id);
  await log(d3, { at: daysAgo(3) });
  let p = await program(); assert.deepEqual([p.done, p.next_id], [1, d1]);
  const skip = (w, cycle, on = true, who = 'ptA') => call(who, 'skip_program_workout($1,$2,$3,$4)', [id, w, cycle, on]);
  await skip(d1, 1); await skip(d1, 1);
  p = await program(); assert.deepEqual([p.done, p.skipped, p.next_id], [1, 1, d2]);
  await skip(d1, 1, false); assert.equal((await program()).skipped, 0);
  await skip(d1, 1); await skip(d2, 1);
  p = await program(); assert.deepEqual([p.cycle, p.done, p.skipped, p.full, p.completed], [1, 1, 2, true, 1]);
  await skip(d2, 1); // A second tap on an old screen.
  assert.equal((await program()).cycle, 1);
  await assert.rejects(skip(d3, 1), /PROGRAM_CHANGED/);
  await skip(d1, 2); p = await program(); assert.deepEqual([p.cycle, p.skipped, p.next_id], [2, 1, d2]);
  await log(d1); p = await program(); assert.deepEqual([p.done, p.skipped], [1, 0], 'done after all');
  await assert.rejects(skip(d2, 2, true, 'manager'), /Access denied/);
});

test('ends after the set number of cycles, and can be continued', async () => {
  const id = await assign({ end: 1 });
  const [d1, d2, d3] = (await program()).days.map((d) => d.id);
  await log(d1, { at: daysAgo(3) }); await log(d2, { at: daysAgo(2) });
  const req = uuid(); const s = await log(d3, { req });
  assert.equal(await log(d3, { req }), s, 'a retry after the end is safe');
  assert.equal(await program(), null);
  const h = await call('clientA', 'client_program_history($1)', [c.A]);
  assert.deepEqual([h.programs[0].status, h.programs[0].completed, h.events.length], ['completed', 3, 0]);
  assert.equal((await root('select count(*)::int n from client_workouts where client_program_id=$1 and status=\'active\'', [id]))[0].n, 0);
  await setStatus(id, 'active');
  const p = await program(); assert.deepEqual([p.status, p.end_after, p.full, p.next_id], ['active', null, true, d1]);
  await log(d1, { at: daysAgo(1) }); assert.equal((await program()).cycle, 2);
});

test('pause, resume, archive; one open program at a time', async () => {
  const id = await assign();
  const old = await expected(id);
  await setStatus(id, 'paused'); assert.equal((await program()).status, 'paused');
  await assert.rejects(call('ptA', "set_client_program_status($1,$2,'archived')", [id, old]), /PROGRAM_CHANGED/);
  await assert.rejects(assign(), /PROGRAM_EXISTS/);
  await setStatus(id, 'active'); await setStatus(id, 'archived');
  const other = await assign();
  await assert.rejects(setStatus(id, 'active'), /PROGRAM_EXISTS/);
  await assert.rejects(root("insert into client_programs(client_id,title,request_id) values ($1,'x',$2)", [c.A, uuid()]), /client_programs_one_open/);
  await assert.rejects(setStatus(other, 'active', 'ptB'), /not assigned/);
});

test('editing: order, add, remove; recorded sessions and the library stay', async () => {
  const id = await assign();
  let p = await program(); const [d1, d2, d3] = p.days;
  await log(d1.id, { at: daysAgo(2) });
  const logs = await root('select * from workout_set_logs order by id');
  const extra = (await templates('GM-02')).find((t) => t.program_extra);
  const save = async (list, end = null, who = 'ptA') => call(who, 'save_client_program($1,$2,$3,$4)', [id, await expected(id), JSON.stringify(list), end]);
  await save([{ id: d3.id, mode: 'self', counts: true }, { id: d1.id, counts: true }, { template_id: extra.id, counts: false }], 5);
  p = await program();
  assert.deepEqual([p.total, p.done, p.next_id, p.end_after, p.days.map((d) => d.mode)], [2, 1, d3.id, 5, ['self', 'pt', 'pt']]);
  assert.deepEqual(await root('select * from workout_set_logs order by id'), logs);
  assert.equal((await root('select status from client_workouts where id=$1', [d2.id]))[0].status, 'archived');
  assert.deepEqual(await root('select * from workout_template_items order by id'), library);
  const items = await root('select * from client_workout_items where client_workout_id=$1 order by position', [d1.id]);
  await call('ptA', 'save_client_workout_items($1,(select updated_at from client_workouts where id=$1),$2)', [d1.id, JSON.stringify([{ ...items[0], sets: 9 }])]);
  assert.deepEqual(await root('select exercise_name, weight_kg, reps from workout_set_logs'), logs.map((l) => ({ exercise_name: l.exercise_name, weight_kg: l.weight_kg, reps: l.reps })));
  assert.deepEqual(await root('select * from workout_template_items order by id'), library);
  await assert.rejects(save([{ id: d2.id }]), /not part of this program/, 'removed workouts are not taken back silently');
  await assert.rejects(save([{ template_id: extra.id, counts: false }]), /at least one main/);
  await assert.rejects(save([{ id: d1.id }], null, 'manager'), /Access denied/);
  // Directly from an older screen: refused, because it would block the program.
  await as('ptA'); await assert.rejects(rows("update client_workouts set status='archived' where id=$1", [d1.id]), /in the program/);
  await assert.rejects(rows('update client_workouts set program_position=null where id=$1', [d1.id]), /in the program/);
});

test('a corrected record changes progress, keeps the record and is noted', async () => {
  await assign();
  const [d1, d2] = (await program()).days.map((d) => d.id);
  const s = await log(d1);
  const count = (on, who = 'ptA') => call(who, 'set_program_session_counted($1,$2)', [s, on]);
  await count(false); let p = await program(); assert.deepEqual([p.done, p.next_id, p.completed], [0, d1, 0]);
  assert.equal((await root('select count(*)::int n from workout_set_logs where session_id=$1', [s]))[0].n, 1);
  await count(true); p = await program(); assert.deepEqual([p.done, p.next_id], [1, d2]);
  for (const who of ['manager', 'clientA', 'ptB']) await assert.rejects(count(false, who), /Access denied|not assigned/);
  assert.deepEqual((await call('ncA', 'client_program_history($1)', [c.A])).events.map((e) => e.action), ['corrected', 'corrected', 'assigned']);
});

test('who may do what', async () => {
  for (const who of ['manager', 'clientA', 'clientB', 'ptB', 'gone']) await assert.rejects(assign({ who }), /Access denied|not assigned/, who);
  await assert.rejects(assign({ client: c.B }), /not assigned/);
  const id = await assign({ who: 'ncA' });
  assert.equal((await program('clientA')).id, id); assert.equal((await program('clientA')).assigned_by, null);
  assert.equal((await program('manager')).id, id); assert.ok((await program('manager')).assigned_by);
  assert.equal(await overview('clientB'), undefined, 'not another client');
  await assert.rejects(call('clientB', 'client_program_history($1)', [c.A]), /Access denied/);
  await assert.rejects(call('clientA', "set_client_program_status($1,now(),'archived')", [id]), /Access denied/);
  const [d1] = (await program()).days;
  await assert.rejects(log(d1.id, { who: 'clientA' }), /recorded by your trainer/);
  for (const t of ['client_programs', 'client_program_skips', 'client_program_events']) { await as('admin'); await assert.rejects(rows(`select * from ${t}`), /permission denied/, t); }
  await as('ptA'); await assert.rejects(rows('select fxa_private.end_program($1,$2,$3)', [id, 'archived', 'archived']), /permission denied/);
});

test('managers read the workout library and cannot change it; coaches can', async () => {
  const [e] = await root('select id from workout_exercises limit 1');
  await as('manager');
  assert.ok((await rows('select id from workout_templates')).length > 50);
  await assert.rejects(rows("insert into workout_exercises(name) values ('x')"), /row-level security/);
  assert.equal((await rows("update workout_exercises set name='x' where id=$1 returning id", [e.id])).length, 0);
  assert.equal((await rows('delete from workout_template_items returning id')).length, 0);
  assert.equal((await rows("update workout_programs set goal='x' returning name")).length, 0);
  const item = JSON.stringify([{ exercise_id: e.id, sets: 3, reps: '8' }]);
  await assert.rejects(call('manager', 'save_workout_template(null,null,$1,$2)', [{ title: 'M' }, item]), /Access denied/);
  assert.ok(await call('ncA', 'save_workout_template(null,null,$1,$2)', [{ title: 'NC' }, item]));
  await as('ptA'); assert.equal((await rows("update workout_programs set position=position where name='GM-01' returning name")).length, 1);
});

test('training never touches paid sessions, bookings or finance', async () => {
  const tables = (await root("select tablename t from pg_tables where schemaname='public' and tablename in ('session_packages','session_history','bookings','client_purchases','business_transactions','client_debts')")).map((r) => r.t);
  assert.ok(tables.includes('session_packages') && tables.includes('session_history'));
  const all = async () => { const o = {}; for (const t of tables) o[t] = await root(`select * from ${t}`); return o; };
  const was = await all();
  await assign({ end: 1 }); for (const d of (await program()).days) await log(d.id);
  assert.deepEqual(await all(), was);
});

test('rollback keeps workouts and records', async () => {
  await assign(); await log((await program()).days[0].id);
  const w = await root('select id, title, status from client_workouts order by id'); const s = await root('select id from workout_sessions'); const l = await root('select * from workout_set_logs');
  await as(null); await db.exec(read('supabase/rollback/20261230100000_client_programs_down.sql'));
  assert.deepEqual(await root('select id, title, status from client_workouts order by id'), w);
  assert.deepEqual([await root('select id from workout_sessions'), await root('select * from workout_set_logs')], [s, l]);
  assert.ok(await call('ptA', 'assign_workout_template($1,$2)', [c.A, three[0].id]));
  await as(null); await db.exec(read(MIGRATION)); assert.equal((await overview()).program, null);
});

require('./register.cjs');
const { openCycle, matchesOverview, inTrainingOrder } = require('../lib/programs.ts');
const { trainingProgramsVi, trainingProgramsEn } = require('../lib/i18n/trainingPrograms.ts');
test('screen helpers: cycle for the next step, manager filters, training order, both languages', () => {
  assert.deepEqual([openCycle({ cycle: 2, full: false }), openCycle({ cycle: 2, full: true })], [2, 3]);
  const row = (o) => ({ program: null, standalone: 0, last_at: null, ...o });
  const hits = (r) => ['active', 'paused', 'standalone', 'none', 'unlogged'].filter((f) => matchesOverview(r, f));
  assert.deepEqual(hits(row({ program: { status: 'active' }, standalone: 2, last_at: 'x' })), ['active']);
  assert.deepEqual(hits(row({ program: { status: 'paused' } })), ['paused', 'unlogged']);
  assert.deepEqual(hits(row({ standalone: 1, last_at: 'x' })), ['standalone']);
  assert.deepEqual(hits(row({})), ['none', 'unlogged']);
  assert.ok(matchesOverview(undefined, 'all') && !matchesOverview(undefined, 'none'));
  assert.deepEqual(inTrainingOrder([{ title: 'c', program_extra: true, program_day: 1 }, { title: 'b', program_day: 2 }, { title: 'a', program_day: 1 }, { title: 'z10' }, { title: 'z9' }]).map((x) => x.title), ['a', 'b', 'z9', 'z10', 'c']);
  assert.deepEqual(Object.keys(trainingProgramsVi).sort(), Object.keys(trainingProgramsEn).sort());
  for (const [k, v] of Object.entries(trainingProgramsVi)) assert.deepEqual((v.match(/\{\w+\}/g) || []).sort(), (trainingProgramsEn[k].match(/\{\w+\}/g) || []).sort(), k);
});

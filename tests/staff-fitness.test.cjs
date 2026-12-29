// A trainer's own training is private and touches nothing professional. Synthetic data only.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270116100000_staff_own_fitness';
const TABLES = ['staff_fitness_programs', 'staff_fitness_routines', 'staff_fitness_workouts', 'staff_fitness_measures'];
let db, u, c, as, rows, business;
const id = () => crypto.randomUUID();
const admin = async (q, p = []) => { await as(null); return rows(q, p); };
const one = async (who, q, p = []) => { await as(who); return Object.values((await rows(q, p))[0])[0]; };
const SET = [{ exercise_id: null, name: 'Row', sets: [{ weight_kg: 40, reps: 10 }] }];
const save = (who, o = {}) => one(who, 'select save_my_workout($1,$2,$3,$4,$5,$6,$7)', [o.request || id(), o.title || 'Mine', o.at || new Date().toISOString(), JSON.stringify(o.exercises || SET), o.notes || null, o.workout || null, o.routine || null]);
const start = (who, program, track = null, request = id()) => one(who, 'select start_my_program($1,$2,$3)', [request, program, track]);
const program = (who) => one(who, 'select my_program()');
// Everything in the database except the four private tables, as one fingerprint per table.
const fingerprint = async () => {
  await as(null);
  const out = {};
  for (const t of business) out[t] = (await rows(`select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from ${t} x`))[0].h;
  return out;
};

before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await as(null);
  await db.exec("alter table workout_templates add column if not exists goal text");
  for (const f of ['20261225180000_own_workouts', '20261227100000_workout_template_programs', '20261227110000_workout_program_import', '20261228110000_workout_program_goals', '20261229100000_advanced_programs', '20261230100000_client_programs', '20261231100000_workout_plan_details', F, F]) await db.exec(read(M + f + '.sql'));
  await rows("insert into session_packages(client_id,total_sessions,used_sessions,remaining_sessions,status) values($1,12,0,12,'active')", [c.A]);
  business = (await admin("select quote_ident(table_schema)||'.'||quote_ident(table_name) t from information_schema.tables where table_type='BASE TABLE' and table_schema in ('public','fxa_private') and table_name not like 'staff_fitness%'")).map((r) => r.t);
});
after(() => db.close());
beforeEach(async () => { await as(null); for (const t of TABLES) await db.exec(`delete from ${t}`); });

test('a whole personal journey changes no other table in the database', async () => {
  const before = await fingerprint();
  assert.ok(before['public.session_packages'] && before['public.workout_templates'] && Object.keys(before).length > 25);
  await start('ptA', 'GM-01');
  let p = await program('ptA');
  const w = await save('ptA', { routine: p.next_id });
  await save('ptA', { workout: w, title: 'Changed' });
  const template = (await admin("select id from workout_templates where status='ready' and is_active limit 1"))[0].id;
  const routine = await one('ptA', 'select save_my_routine($1,$2)', [id(), template]);
  await save('ptA', { routine });
  await rows("insert into staff_fitness_measures(day,metric,value) values(current_date-1,'weight',80.5)");
  await rows('select delete_my_routine($1)', [routine]);
  await rows('select end_my_program($1)', [p.id]);
  assert.deepEqual(await fingerprint(), before);
});

test('a program is a copy, moves on by finished workouts and opens the next cycle by itself', async () => {
  const templates = Number((await admin("select count(*) n from workout_templates where program='GM-01' and status='ready' and not program_extra"))[0].n);
  await start('ptA', 'GM-01');
  let p = await program('ptA');
  assert.deepEqual([p.total, p.done, p.cycle, p.full], [templates, 0, 1, false]);
  assert.ok(p.days[0].items.length && p.days[0].items[0].exercise_name);
  const first = p.next_id;
  await save('ptA', { routine: first, exercises: [], notes: 'Only a note' });
  await save('ptA', { routine: first, exercises: [{ name: 'Row', sets: [{ weight_kg: 40, reps: 0 }] }] });
  assert.equal((await program('ptA')).done, 0, 'a note or an unfinished set does not move the program');
  for (let i = 0; i < templates; i++) await save('ptA', { routine: (await program('ptA')).next_id });
  p = await program('ptA');
  assert.deepEqual([p.done, p.full, p.next_id, p.cycle], [templates, true, first, 1]);
  await save('ptA', { routine: p.next_id });
  p = await program('ptA');
  assert.deepEqual([p.cycle, p.done, p.completed], [2, 1, templates + 1]);
});

test('the same request, or the same day twice, does not move the program twice', async () => {
  await start('ptA', 'GM-01');
  const { next_id } = await program('ptA');
  const request = id();
  const a = await save('ptA', { request, routine: next_id });
  assert.equal(await save('ptA', { request, routine: next_id }), a);
  await save('ptA', { routine: next_id });
  const p = await program('ptA');
  assert.equal(p.done, 1); assert.notEqual(p.next_id, next_id);
  assert.equal((await admin('select count(*)::int n from staff_fitness_workouts'))[0].n, 2);
});

test('a retried start is one program; a new one ends the old and keeps its workouts', async () => {
  const request = id();
  const a = await start('ptA', 'GM-01', null, request);
  assert.equal(await start('ptA', 'GM-01', null, request), a);
  const w = await save('ptA', { routine: (await program('ptA')).next_id });
  const old = (await program('ptA')).next_id;
  await start('ptA', 'GM-02');
  assert.deepEqual((await admin('select source_program s, status from staff_fitness_programs order by started_at')).map((r) => r.s + r.status), ['GM-01ended', 'GM-02active']);
  await save('ptA', { routine: old });
  assert.equal((await program('ptA')).done, 0, 'a workout left open from the old program does not count for the new one');
  assert.equal((await admin('select count(*)::int n from staff_fitness_workouts where id=$1', [w]))[0].n, 1);
});

test('drafts and unknown programs are refused, and a track must be chosen', async () => {
  await assert.rejects(start('ptA', 'nope'), /not available/);
  const [t] = await admin("select id from workout_templates where program='GM-01' and status='ready' order by title limit 1");
  await admin("update workout_templates set status='draft' where id=$1", [t.id]);
  await assert.rejects(one('ptA', 'select save_my_routine($1,$2)', [id(), t.id]), /not available/);
  await admin("update workout_templates set status='ready', track_key='gm' where id=$1", [t.id]);
  await assert.rejects(start('ptA', 'GM-01'), /TRACK_REQUIRED/);
  assert.equal((await admin('select count(*)::int n from staff_fitness_programs'))[0].n, 0);
  await start('ptA', 'GM-01', 'gm');
  await admin('update workout_templates set track_key=null where id=$1', [t.id]);
});

test('a later change in the library does not change the copy', async () => {
  await start('ptA', 'GM-01');
  const before = await program('ptA');
  await admin("update workout_template_items set reps='99' where template_id in (select id from workout_templates where program='GM-01')");
  assert.deepEqual(await program('ptA'), before);
});

test('nobody else reads or changes it: trainer B, a coach, a manager, an admin, a client, a visitor', async () => {
  await start('ptA', 'GM-01');
  const p = await program('ptA');
  const w = await save('ptA', { routine: p.next_id });
  await rows("insert into staff_fitness_measures(day,metric,value) values(current_date-1,'weight',80.5)");
  const routine = await one('ptA', 'select save_my_routine($1,null,$2,$3)', [id(), 'Arms', JSON.stringify([{ name: 'Curl', sets: 3, reps: '12' }])]);
  const snap = async () => JSON.stringify(await Promise.all(TABLES.map((t) => admin(`select * from ${t} order by 1,2`))));
  const saved = await snap();
  for (const who of ['ptB', 'ncA', 'manager', 'admin', 'clientA']) {
    await as(who);
    for (const t of TABLES) assert.equal((await rows(`select * from ${t}`)).length, 0, `${who} ${t}`);
    await assert.rejects(save(who, { workout: w }), /not found|Access denied/);
    await assert.rejects(one(who, 'select delete_my_workout($1)', [w]), /not found|Access denied/);
    await assert.rejects(one(who, 'select delete_my_routine($1)', [routine]), /not found|Access denied/);
    await assert.rejects(one(who, 'select end_my_program($1)', [p.id]), /not found|Access denied/);
    await as(who);
    await rows('delete from staff_fitness_measures');
    await rows('update staff_fitness_measures set value=99');
    await assert.rejects(rows("insert into staff_fitness_measures(owner_id,day,metric,value) values($1,current_date-2,'weight',70)", [u.ptA]), /row-level security/);
  }
  for (const who of ['ncA', 'manager', 'admin', 'clientA']) {
    await assert.rejects(save(who), /Access denied/); await assert.rejects(program(who), /Access denied/); await assert.rejects(start(who, 'GM-01'), /Access denied/);
    await as(who); await assert.rejects(rows("insert into staff_fitness_measures(day,metric,value) values(current_date-2,'weight',70)"), /row-level security/);
  }
  assert.equal(await snap(), saved);
  await as(null); await db.exec('set role anon');
  for (const t of TABLES) await assert.rejects(rows(`select * from ${t}`), /permission denied/);
  await assert.rejects(rows('select my_program()'), /permission denied/);
  await db.exec('reset role');
});

test("someone else's routine moves nothing, and direct writes are closed even for the owner", async () => {
  await start('ptA', 'GM-01');
  const p = await program('ptA');
  await save('ptB', { routine: p.next_id });
  assert.deepEqual(await admin('select routine_id, program_id, counted from staff_fitness_workouts'), [{ routine_id: null, program_id: null, counted: false }]);
  assert.equal((await program('ptA')).done, 0);
  await as('ptA');
  for (const q of ["insert into staff_fitness_workouts(owner_id,request_id,title,performed_at) values(auth.uid(),gen_random_uuid(),'x',now())", "update staff_fitness_programs set title='x'", 'delete from staff_fitness_routines']) await assert.rejects(rows(q), /permission denied/);
});

test('editing keeps the place in the program; removing the workout gives the place back', async () => {
  await start('ptA', 'GM-01');
  const first = (await program('ptA')).next_id;
  const w = await save('ptA', { routine: first });
  await save('ptA', { workout: w, exercises: [{ name: 'Row', sets: [{ weight_kg: 50, reps: 5 }] }] });
  assert.equal((await program('ptA')).done, 1);
  await one('ptA', 'select delete_my_workout($1)', [w]);
  const p = await program('ptA');
  assert.deepEqual([p.done, p.next_id], [0, first]);
});

test('impossible numbers and dates are refused and leave nothing behind', async () => {
  const x = (set) => ({ exercises: [{ name: 'Row', sets: [set] }] });
  for (const [o, why] of [[x({ weight_kg: 1001, reps: 5 }), /Weight/], [x({ weight_kg: 5, reps: 201 }), /Reps/], [x({}), /kg or reps/], [{ exercises: [{ name: ' ', sets: [{ reps: 1 }] }] }, /name/], [{ at: new Date(Date.now() - 33 * 864e5).toISOString() }, /31 days/], [{ exercises: [] }, /exercise or a note/]]) await assert.rejects(save('ptA', o), why);
  assert.equal((await admin('select count(*)::int n from staff_fitness_workouts'))[0].n, 0);
  await as('ptA');
  await assert.rejects(rows("insert into staff_fitness_measures(day,metric,value) values(current_date+3,'weight',80)"), /row-level security/);
  await assert.rejects(rows("insert into staff_fitness_measures(day,metric,value) values(current_date-1,'weight',800)"), /check/);
});

test('the undo script removes it and the migration can run again', async () => {
  await as(null);
  await db.exec(read('supabase/rollback/' + F + '_down.sql'));
  assert.equal((await rows("select count(*)::int n from pg_tables where tablename like 'staff_fitness%'"))[0].n, 0);
  await db.exec(read(M + F + '.sql'));
});

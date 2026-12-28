// Package terms, lock requests for expired packages, and the required note. Synthetic data only.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270110100000_package_term_and_lock_requests';
let db, u, c, as, rows, tpl, pkg, acc;
const id = () => crypto.randomUUID();
const admin = async (q, p = []) => { await as(null); return rows(q, p); };
const day = async (n) => (await admin("select ((now() at time zone 'America/Toronto')::date + $1::int)::text d", [n]))[0].d;
const pack = async () => (await admin('select expires_at::text e, no_expiry n, remaining_sessions r from session_packages where id=$1', [pkg]))[0];
const requests = async (who = 'admin') => { await as(who); return rows('select *, expires_at::text e from package_lock_requests()'); };
const term = async (who, date, none, expected, why = 'khách đi xa') => { await as(who); return rows('select set_package_term($1,$2,$3,$4,$5)', [pkg, expected, date, none, why]); };
const decide = async (who, expected, what, until = null, why = null) => { await as(who); return rows('select decide_package_lock($1,$2,$3,$4,$5)', [c.A, expected, what, until, why]); };
const old = () => admin("update session_history set created_at=created_at-interval '31 minutes'");
before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await as(null);
  await db.exec(read(M + '20260908213400_package_expiry_admin_controls.sql'));
  await db.exec(read(M + '20261225160000_session_checkin.sql'));
  const [{ d }] = await rows("select pg_get_functiondef('public.record_staff_session(text,text,text)'::regprocedure) d");
  await db.exec(d.replace("r not in ('nutrition_coach','admin')", "v_role not in ('admin', 'nutrition_coach')").replaceAll(/\br text;/g, 'r text;v_role text;').replace('if auth.uid() is null', 'v_role:=r; if auth.uid() is null'));
  await db.exec(`alter table profiles add column if not exists can_view_revenue boolean default false, add column if not exists can_view_clients boolean default false, add column if not exists can_view_booked_calendar boolean default false, add column if not exists has_manager_access boolean default false;
    alter table finance_accounts add column if not exists is_active boolean default true, add column if not exists currency text default 'CAD';
    alter table client_purchases add column if not exists created_at timestamptz default now();
    alter table session_history add column if not exists charge_units int;
    alter table workout_templates add column if not exists goal text;`);
  for (const f of ['20261225180000_own_workouts', '20261226200000_session_mode', '20261210130000_account_on_client_payments', '20261227100000_workout_template_programs', '20261227110000_workout_program_import', '20261228110000_workout_program_goals', '20261229100000_advanced_programs', '20261230100000_client_programs', '20261231100000_workout_plan_details',
    '20270101100000_client_mode_mix', '20270105100000_client_chat', '20270106100000_online_session_without_checkin', '20270106110000_purchase_date', '20270107100000_online_list_and_mix_split', '20270108100000_teach_online_from_library', '20270104100000_client_status_log', '20270104120000_package_hold', F, F]) await db.exec(read(M + f + '.sql'));
  tpl = (await admin("select id from workout_templates where status='ready' and is_active order by title limit 1"))[0].id;
});
after(() => db.close());
beforeEach(async () => {
  await as(null);
  await db.exec("delete from package_lock_decisions; delete from fxa_package_expiry_audit; delete from workout_sessions; delete from client_workouts; delete from session_history; delete from client_purchases; delete from session_packages; update clients set status='active'");
  pkg = (await rows("insert into session_packages(client_id,total_sessions,used_sessions,remaining_sessions,status,starts_at,expires_at) values($1,12,0,12,'active',now()-interval '90 days',$2) returning id", [c.A, await day(-3)]))[0].id;
  await admin("update clients set session_mode='online' where id=$1", [c.A]);
});

test('an expired package no longer blocks a session; it becomes a request for the admin', async () => {
  const qr = (await admin('select qr_token q from clients where id=$1', [c.A]))[0].q;
  await as('ptA'); await rows("select finalize_session($1,$2,'training','success','Lower','Squat',null,null,null,'online')", [id(), qr]);
  assert.equal((await pack()).r, 11);
  const [r] = await requests();
  assert.deepEqual([r.client_id, r.days_over, r.remaining, r.sessions_after, r.kept_until], [c.A, 3, 11, 1, null]);
  assert.equal((await requests('manager')).length, 1);
  for (const who of ['ptA', 'ncA', 'clientA', 'gone']) await assert.rejects(requests(who), /denied/i, who);
  await admin('update session_packages set starts_at=now()+interval \'2 days\', expires_at=$1 where id=$2', [await day(9), pkg]); await old();
  await as('ptA'); await assert.rejects(rows("select fxa_preview_session($1,'training','success')", [qr]), /not started/, 'the other checks stay');
});
test('admin decides: keep hides it until the date, lock closes the account and says why', async () => {
  const e = await day(-3);
  for (const who of ['manager', 'ptA', 'clientA']) await assert.rejects(decide(who, e, 'lock'), /denied/i, who);
  await assert.rejects(decide('admin', await day(-4), 'lock'), /TERM_CHANGED/); await assert.rejects(decide('admin', e, 'keep'), /90 days/); await assert.rejects(decide('admin', e, 'keep', await day(91)), /90 days/);
  await decide('admin', e, 'keep', await day(7), 'sắp gia hạn'); assert.equal((await requests()).length, 0);
  await admin('update package_lock_decisions set keep_until=$1', [await day(-1)]);
  assert.equal((await requests())[0].kept_until !== null, true, 'asked again after the date');
  await decide('admin', e, 'lock', null, 'không liên lạc được');
  assert.equal((await admin('select status from clients where id=$1', [c.A]))[0].status, 'inactive');
  const [log] = await admin('select reason, changed_by from client_status_log where client_id=$1 order by changed_at desc limit 1', [c.A]);
  assert.match(log.reason, /^Gói hết hạn \d\d\/\d\d\/\d{4} · không liên lạc được$/); assert.equal(log.changed_by, u.admin);
  assert.equal((await requests()).length, 0); await assert.rejects(decide('admin', e, 'lock'), /TERM_CHANGED/);
  await admin("update clients set status='active' where id=$1", [c.A]); await admin("insert into package_holds(client_id,package_id,starts_on) values($1,$2,$3)", [c.A, pkg, e]);
  assert.equal((await requests()).length, 0, 'not while on hold'); await admin('delete from package_holds');
});
test('the term: a date, no limit, or later; every change is kept', async () => {
  const e = await day(-3), next = await day(30);
  for (const who of ['manager', 'ptA', 'clientA']) await assert.rejects(term(who, next, false, e), /denied/i, who);
  await assert.rejects(term('admin', next, false, next), /TERM_CHANGED/); await assert.rejects(term('admin', next, false, e, ' '), /REASON/); await assert.rejects(term('admin', next, true, e), /not both/); await assert.rejects(term('admin', await day(-120), false, e), /BEFORE_START/);
  await term('admin', next, false, e); assert.deepEqual(await pack(), { e: next, n: false, r: 12 }); assert.equal((await requests()).length, 0);
  await term('admin', null, true, next); assert.deepEqual(await pack(), { e: null, n: true, r: 12 }); assert.equal((await requests()).length, 0);
  await term('admin', null, false, null); assert.deepEqual(await pack(), { e: null, n: false, r: 12 });
  await term('admin', null, true, null); await admin('update session_packages set expires_at=$1 where id=$2', [next, pkg]); assert.equal((await pack()).n, false, 'a date always wins');
  await as('admin'); assert.equal((await rows('select * from fxa_package_expiry_history($1,10)', [c.A])).length, 4);
});
test('renewing: without a term the old date stays, none or later clears it', async () => {
  const renew = async (extra) => { await as('admin'); return rows('select fxa_renew_package($1,$2,$3)', [id(), c.A, JSON.stringify({ name: 'R', sessions: 5, value: 0, paid: 0, ...extra })]); };
  await renew({}); assert.deepEqual(await pack(), { e: await day(-3), n: false, r: 17 });
  await renew({ term: 'none', expires_at: '' }); assert.deepEqual(await pack(), { e: null, n: true, r: 22 });
  await renew({ term: 'later', expires_at: '' }); assert.deepEqual(await pack(), { e: null, n: false, r: 27 });
  await renew({ term: 'date', expires_at: await day(60) }); assert.equal((await pack()).e, await day(60));
  await assert.rejects(renew({ term: 'date', expires_at: '' }), /Choose an expiry/); await assert.rejects(renew({ term: 'none', expires_at: await day(5) }), /Choose an expiry/);
  assert.equal((await pack()).r, 32, 'refused renewals add nothing');
});
test('coaches: the note is required, the sets are not; part of a workout is enough', async () => {
  const start = async () => { await as('ptB'); return (await rows('select start_online_workout($1,$2) id', [c.A, tpl]))[0].id; };
  const finish = async (w, sets, note) => { await as('ptB'); return (await rows('select finish_online_workout($1,$2,$3,$4) r', [w, JSON.stringify(sets), note, id()]))[0].r; };
  let w = await start(); const items = await admin('select id from client_workout_items where client_workout_id=$1', [w]); const one = [{ item_id: items[0].id, set_no: 1, weight_kg: 20, reps: 8 }];
  for (const note of [null, '', '  ']) await assert.rejects(finish(w, one, note), /Write a note/);
  assert.equal((await pack()).r, 12);
  await finish(w, one, 'Chỉ kịp bài đầu'); await old(); w = await start();
  const r = await finish(w, [], 'Khách mệt, chỉ giãn cơ'); assert.equal((await pack()).r, 10);
  assert.equal((await admin('select session_content t from session_history where id=$1', [r.history_id]))[0].t, 'Khách mệt, chỉ giãn cơ');
  await as('ptA'); const [{ id: own }] = await rows("select assign_workout_template($1,$2,'self') id", [c.A, tpl]); const [i] = await admin('select id from client_workout_items where client_workout_id=$1 limit 1', [own]);
  await as('clientA'); await rows('select log_workout_session($1,$2,null,$3)', [own, JSON.stringify([{ item_id: i.id, set_no: 1, weight_kg: 5, reps: 5 }]), id()]);
  await assert.rejects(rows("select log_workout_session($1,'[]','x',$2)", [own, id()]), /at least one set/, 'clients still need a set');
});
test('rollback', async () => {
  await as(null); await db.exec(read(`supabase/rollback/${F}_down.sql`));
  const qr = (await admin('select qr_token q from clients where id=$1', [c.A]))[0].q;
  await as('ptA'); await assert.rejects(rows("select fxa_preview_session($1,'training','success')", [qr]), /expired on/);
});

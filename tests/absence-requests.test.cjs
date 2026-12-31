// A no-show or late cancel: the coach asks, an admin decides. Synthetic data only.
require('./register.cjs');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270113100000_scan_finishes_saved_session'; const G = '20270115100000_one_scan_finishes';
const N = '20270125100000_absence_requests';
let db, u, c, as, rows, tpl;
const admin = async (q, p = []) => { await as(null); return rows(q, p); };
const left = async () => (await admin('select remaining_sessions r from session_packages where client_id=$1', [c.A]))[0].r;
const mode = (m) => admin('update clients set session_mode=$1 where id=$2', [m, c.A]);
const code = async () => { await as('clientA'); return (await rows('select client_daily_code() r'))[0].r.token; };
const scan = async (who, t) => { const k = t || await code(); await as(who); return (await rows('select finish_saved_session($1) r', [k]))[0].r; };
let work;
const save = async (who) => {
  const [item] = await admin('select id from client_workout_items where client_workout_id=$1 order by position', [work]);
  await as(who);
  return (await rows('select log_workout_session($1,$2,$3,$4) id', [work, JSON.stringify([{ item_id: item.id, set_no: 1, weight_kg: 40, reps: 10 }, { item_id: item.id, set_no: 2, weight_kg: 42.5, reps: 8 }]), 'Gối ổn', crypto.randomUUID()]))[0].id;
};
const later = (m) => admin(`update workout_sessions set created_at=created_at-interval '${m} minutes'`).then(() => admin(`update session_history set created_at=created_at-interval '${m} minutes'`));
before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await as(null); await db.exec(read(M + '20260908213400_package_expiry_admin_controls.sql'));
  await db.exec(read(M + '20261225160000_session_checkin.sql'));
  const [{ d }] = await rows("select pg_get_functiondef('public.record_staff_session(text,text,text)'::regprocedure) d");
  await db.exec(d.replace("r not in ('nutrition_coach','admin')", "v_role not in ('admin', 'nutrition_coach')").replaceAll(/\br text;/g, 'r text;v_role text;').replace('if auth.uid() is null', 'v_role:=r; if auth.uid() is null'));
  await db.exec(`alter table profiles add column if not exists can_view_revenue boolean default false, add column if not exists can_view_clients boolean default false, add column if not exists can_view_booked_calendar boolean default false, add column if not exists has_manager_access boolean default false;
    alter table finance_accounts add column if not exists is_active boolean default true, add column if not exists currency text default 'CAD';
    alter table client_purchases add column if not exists created_at timestamptz default now();
    alter table session_history add column if not exists charge_units int;
    alter table workout_templates add column if not exists goal text;`);
  for (const f of ['20261225180000_own_workouts', '20261226200000_session_mode', '20261210130000_account_on_client_payments', '20261227100000_workout_template_programs', '20261227110000_workout_program_import', '20261228110000_workout_program_goals', '20261229100000_advanced_programs', '20261230100000_client_programs', '20261231100000_workout_plan_details',
    '20270101100000_client_mode_mix', '20270105100000_client_chat', '20270106100000_online_session_without_checkin', '20270106110000_purchase_date', '20270107100000_online_list_and_mix_split', '20270108100000_teach_online_from_library', '20270104100000_client_status_log', '20270104120000_package_hold', '20270110100000_package_term_and_lock_requests', '20270112100000_daily_client_code', F, '20270115100000_one_scan_finishes', '20270115100000_one_scan_finishes']) await db.exec(read(M + f + '.sql'));
  await db.exec("create function fxa_private.require_client() returns uuid language plpgsql stable security definer set search_path='' as $$declare v uuid; begin perform fxa_private.require_role(array['client']); select id into v from public.clients where profile_id=auth.uid(); if v is null then raise exception 'No client'; end if; return v; end;$$");
  await db.exec("update clients set status='active'");
  await db.exec('alter table session_history add column if not exists check_in_time timestamptz default now()');
  await db.exec(read(M + N + '.sql'));
  tpl = (await admin("select id from workout_templates where status='ready' and is_active order by title limit 1"))[0].id;
});
after(() => db.close());
beforeEach(async () => {
  await as(null);
  await db.exec("delete from absence_requests; delete from session_history; delete from fxa_private.operations; delete from bookings; delete from session_packages; delete from package_holds;");
  await rows("insert into session_packages(client_id,total_sessions,used_sessions,remaining_sessions,status) values($1,12,0,12,'active')", [c.A]);
  await mode('offline');
});
const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
const ask = async (who, { key = crypto.randomUUID(), kind = 'no_show', reason = 'Did not come', at = ago(1), client = c.A } = {}) => { await as(who); const [{ r }] = await rows('select request_absence($1,$2,$3,$4,$5) r', [key, client, kind, reason, at]); return { key, r }; };
const decide = async (who, key, yes, text = null) => { await as(who); return (await rows('select decide_absence($1,$2,$3) r', [key, yes, text]))[0].r; };
const hint = (h) => (e) => { assert.equal(e.hint, h, e.message); return true; };
const history = () => admin('select status, trainer_id, session_content, session_mode, created_at, check_in_time, booking_id from session_history order by created_at');

test('asking uses nothing; approving uses one session, on that day, in the name of the coach', async () => {
  const at = ago(26); const { key, r } = await ask('ptA', { at });
  assert.equal(r, 'pending'); assert.equal(await left(), 12); assert.equal((await history()).length, 0);
  assert.equal(await decide('admin', key, true, 'ok'), 'approved'); assert.equal(await left(), 11);
  const [h] = await history();
  assert.deepEqual([h.status, h.trainer_id, h.session_content, h.session_mode, new Date(h.created_at).toISOString(), new Date(h.check_in_time).toISOString()], ['no_show', u.ptA, 'Did not come', 'offline', at, at]);
  assert.equal(await decide('admin', key, true), 'approved'); assert.equal(await left(), 11, 'a second tap charges nothing');
  await assert.rejects(decide('admin', key, false), hint('absence_decided'));
});
test('declining changes nothing, and the coach can ask again', async () => {
  const { key } = await ask('ptA', { kind: 'late_cancel' }); assert.equal(await decide('admin', key, false, 'Told us in time'), 'declined'); assert.equal(await left(), 12); assert.equal((await history()).length, 0);
  await as('ptA'); assert.deepEqual((await rows('select kind, status, admin_note from my_absence_requests()')), [{ kind: 'late_cancel', status: 'declined', admin_note: 'Told us in time' }]);
  assert.equal((await ask('ptA')).r, 'pending'); await assert.rejects(decide('admin', key, true), hint('absence_decided'));
});
test('only admins decide or see all; each coach sees their own; clients see nothing', async () => {
  const { key } = await ask('ptA');
  for (const who of ['ptA', 'ptB', 'ncA', 'manager', 'clientA']) { await assert.rejects(decide(who, key, true), /denied/i, who); await as(who); await assert.rejects(rows('select * from absence_requests_to_review()'), /denied/i, who); await assert.rejects(rows('select * from absence_requests'), /permission denied/, who); }
  await as('ptB'); assert.equal((await rows('select * from my_absence_requests()')).length, 0); await assert.rejects(rows('select cancel_absence_request($1)', [key]), hint('absence_decided'));
  for (const who of ['clientA', 'manager']) await assert.rejects(ask(who), /denied/i, who);
  await as('admin'); const list = await rows('select id, remaining, recorded_that_day, status from absence_requests_to_review()'); assert.deepEqual(list, [{ id: key, remaining: 12, recorded_that_day: 0, status: 'pending' }]); assert.equal(await left(), 12);
});
test('a coach cannot go around the request', async () => {
  await as(null); const [{ q }] = await rows('select qr_token q from clients where id=$1', [c.A]);
  for (const who of ['ptA', 'ncA']) for (const s of ['no_show', 'late_cancel']) { await as(who); await assert.rejects(rows("select fxa_finalize_session($1,$2,'training',$3,'x','y',null,null,null)", [crypto.randomUUID(), q, s]), hint('needs_approval'), who); }
  assert.equal(await left(), 12);
  await as('ptA'); await rows("select fxa_finalize_session($1,$2,'training','success','x','y',null,null,null)", [crypto.randomUUID(), q]); assert.equal(await left(), 11, 'a normal session is as before');
});
test('one request a day for a client, same key once, withdrawn makes room', async () => {
  const at = ago(1); const { key } = await ask('ptA', { at }); assert.equal((await ask('ptA', { key, at })).r, 'pending'); await assert.rejects(ask('ptA', { at }), hint('absence_exists')); await assert.rejects(ask('ptB', { at }), hint('absence_exists'));
  await as('ptA'); await rows('select cancel_absence_request($1)', [key]); await assert.rejects(decide('admin', key, true), hint('absence_decided')); assert.equal((await ask('ptA', { at })).r, 'pending');
});
test('refused before it is sent: no reason, wrong time, no sessions left, on hold', async () => {
  await assert.rejects(ask('ptA', { reason: '  ' }), hint('absence_reason')); await assert.rejects(ask('ptA', { at: ago(24 * 8) }), hint('absence_time')); await assert.rejects(ask('ptA', { at: ago(-2) }), hint('absence_time')); await assert.rejects(ask('ptA', { kind: 'success' }), /Invalid/);
  await admin('update session_packages set remaining_sessions=0, used_sessions=12'); await assert.rejects(ask('ptA'), /No training sessions remaining/);
});
test('sessions used up before the decision: approval fails whole and stays open', async () => {
  const { key } = await ask('ptA'); await admin('update session_packages set remaining_sessions=0, used_sessions=12'); await assert.rejects(decide('admin', key, true), /No training sessions remaining/);
  assert.equal((await admin('select status from absence_requests where id=$1', [key]))[0].status, 'pending'); assert.equal((await history()).length, 0); assert.equal(await decide('admin', key, false), 'declined');
});
test('the booking of that day is closed with it', async () => {
  const at = ago(0.5); await admin('update session_packages set remaining_sessions=1, used_sessions=11'); const [pkg] = await admin('select id from session_packages');
  const [b] = await admin("insert into bookings(client_id,client_name,trainer_id,package_id,starts_at,ends_at,status) values($1,'A',$2,$3,$4::timestamptz,$4::timestamptz+interval '1 hour','booked') returning id", [c.A, u.ptA, pkg.id, at]);
  const { key } = await ask('ptA', { at }); await decide('admin', key, true); assert.equal(await left(), 0); assert.equal((await admin('select status from bookings where id=$1', [b.id]))[0].status, 'completed'); assert.equal((await history())[0].booking_id, b.id);
});
test('an admin who records one is done at once; a nutrition coach keeps online', async () => {
  assert.equal((await ask('admin')).r, 'approved'); assert.equal(await left(), 11);
  await admin('update clients set session_mode=null where id=$1', [c.A]); const { key } = await ask('ncA', { at: ago(30) }); await decide('admin', key, true); assert.equal((await history())[0].session_mode, 'online');
});
test('undo and apply again', async () => {
  await as(null); await db.exec(read(`supabase/rollback/${N}_down.sql`)); const [{ q }] = await rows('select qr_token q from clients where id=$1', [c.A]);
  await as('ptA'); await rows("select fxa_finalize_session($1,$2,'training','no_show','x','y',null,null,null)", [crypto.randomUUID(), q]); assert.equal(await left(), 11); await as(null); await db.exec(read(M + N + '.sql'));
});

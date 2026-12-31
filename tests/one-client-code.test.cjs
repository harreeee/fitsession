// One QR code per client that stays the same. Synthetic data only.
require('./register.cjs');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270113100000_scan_finishes_saved_session'; const G = '20270115100000_one_scan_finishes';
const N = '20270128100000_one_client_code';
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
  await db.exec('alter table workout_set_logs add column if not exists amount numeric; alter table workout_sessions add column if not exists results jsonb;');
  await db.exec(read(M + '20270127100000_checkout_without_code.sql'));
  await db.exec("update clients set qr_token=coalesce(qr_token, gen_random_uuid()::text)");
  await db.exec(read(M + N + '.sql'));
  tpl = (await admin("select id from workout_templates where status='ready' and is_active order by title limit 1"))[0].id;
});
after(() => db.close());
beforeEach(async () => {
  await as(null);
  await db.exec("delete from fxa_private.clients_without_code; delete from fxa_private.skipped_sessions; delete from fxa_private.saved_notes; delete from workout_sessions; delete from workout_drafts; delete from client_workouts; delete from session_history; delete from fxa_private.operations; delete from session_packages; update app_policies set mode='off' where feature='dual_qr'");
  await rows("insert into session_packages(client_id,total_sessions,used_sessions,remaining_sessions,status) values($1,12,0,12,'active')", [c.A]);
  await mode('offline');
  await as('ptA'); work = (await rows("select assign_workout_template($1,$2,'pt',null) id", [c.A, tpl]))[0].id;
});

const note = async (who, text = 'Tốt') => { await as(who); await rows('select save_session_note($1,$2,$3,$4)', [crypto.randomUUID(), c.A, 'Buổi tập', text]); };
const list = async (who) => { await as(who); return rows('select client_id, title, day::text from sessions_to_scan()'); };
const ago = async (days) => { await admin(`update fxa_private.saved_notes set created_at=created_at-interval '${days} days'`); await admin(`update workout_sessions set created_at=created_at-interval '${days} days'`); await admin(`update session_history set created_at=created_at-interval '${days} days'`); };

const show = async (who, id = null) => { await as(who); return (await rows('select client_daily_code($1) r', [id]))[0].r?.token; };
const look = async (who, t) => { await as(who); return (await rows('select scan_client_code($1) r', [t]))[0].r; };
const file = async (id) => (await admin('select qr_token q from clients where id=$1', [id]))[0].q;
const old = (e) => { assert.equal(e.hint, 'code_old', e.message); return true; };

test('the code stays the same on every later day, for the client and for management', async () => {
  const one = await show('clientA'); assert.match(one, /^FXAD1\./); await admin('update fxa_private.daily_codes set day=day-200');
  assert.equal(await show('clientA'), one); assert.equal(await show('admin', c.A), one); assert.equal(await look('ptA', one), await file(c.A)); await assert.rejects(look('ptA', await file(c.A)), old, 'the code on file is no second code');
  assert.equal((await admin('select count(*)::int n from fxa_private.daily_codes where client_id=$1', [c.A]))[0].n, 1);
});
test('a session is saved, days pass, the same code finishes it once', async () => {
  const one = await show('clientA'); await admin('update fxa_private.daily_codes set day=day-9'); await save('ptA'); assert.equal((await scan('ptA', one)).state, 'done'); assert.equal(await left(), 11); assert.equal((await scan('ptA', one)).state, 'already'); assert.equal(await left(), 11);
});
test('a new client without the app keeps the same code after getting it', async () => {
  const [{ id }] = await admin("insert into clients(full_name,status,qr_token) values('New','active','CARD-1') returning id"); assert.equal(await show('admin', id), 'CARD-1'); assert.equal(await look('admin', 'CARD-1'), 'CARD-1');
  await admin('update clients set profile_id=$2 where id=$1', [id, u.gone]).catch(() => {}); assert.equal(await show('admin', id), 'CARD-1'); await admin('delete from clients where id=$1', [id]);
});
test('only an admin replaces it; the old one stops at once', async () => {
  const one = await show('clientA'); for (const who of ['clientA', 'ptA', 'ncA', 'manager']) { await as(who); await assert.rejects(rows('select renew_client_code($1)', [c.A]), /denied/i, who); }
  await as('admin'); await rows('select renew_client_code($1)', [c.A]); const two = await show('clientA'); assert.notEqual(one, two); await assert.rejects(look('ptA', one), old); assert.ok(await look('ptA', two));
});
test('who may see and scan is as before', async () => {
  await assert.rejects(show('clientB', c.A), /denied/i); for (const who of ['ptA', 'ncA']) await assert.rejects(show(who, c.A), /denied/i); const one = await show('clientA');
  for (const who of ['clientA', 'manager']) await assert.rejects(look(who, one), /denied/i); await assert.rejects(look('ptA', 'x'), (e) => e.hint === 'wrong_code'); await assert.rejects(look('ptA', null), /Invalid/);
  await admin("update clients set status='inactive' where id=$1", [c.A]); assert.equal(await show('admin', c.A), undefined); await admin("update clients set status='active' where id=$1", [c.A]);
});
test('finishing without a scan never changes the code', async () => {
  const one = await show('clientA'); await admin('update fxa_private.daily_codes set day=day-3'); await as('admin'); await rows('select set_client_without_code($1,true)', [c.A]); await save('ptA'); await as('ptA');
  assert.equal((await rows('select finish_without_code($1) r', [c.A]))[0].r.state, 'done'); assert.equal(await show('clientA'), one); assert.equal(await left(), 11);
});
test('undo brings the daily code back; apply again', async () => {
  const one = await show('clientA'); await as(null); await db.exec(read(`supabase/rollback/${N}_down.sql`)); await admin('update fxa_private.daily_codes set day=day-1'); await assert.rejects(look('ptA', one), old); assert.notEqual(await show('clientA'), one); await as(null); await db.exec(read(M + N + '.sql'));
});

// Clients an admin marked: a session is finished without a scan, but only with its exercises recorded. Synthetic data only.
require('./register.cjs');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270113100000_scan_finishes_saved_session'; const G = '20270115100000_one_scan_finishes';
const N = '20270127100000_checkout_without_code';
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

const mark = async (who, on = true, client = c.A) => { await as(who); await rows('select set_client_without_code($1,$2)', [client, on]); };
const finish = async (who, client = c.A) => { await as(who); return (await rows('select finish_without_code($1) r', [client]))[0].r; };
const hint = (h) => (e) => { assert.equal(e.hint, h, e.message); return true; };

test('a marked client: the recorded workout is finished and charged once, without a code', async () => {
  await save('ptA'); await assert.rejects(finish('ptA'), hint('code_needed')); assert.equal(await left(), 12);
  await mark('admin'); const r = await finish('ptA'); assert.deepEqual([r.state, r.remaining, r.qr], ['done', 11, undefined]); assert.equal(await left(), 11);
  assert.equal((await finish('ptA')).state, 'already'); assert.equal(await left(), 11); assert.equal((await list('ptA')).length, 0);
  const [h] = await admin('select trainer_id, status, session_mode, session_content from session_history'); assert.deepEqual([h.trainer_id, h.status, h.session_mode], [u.ptA, 'success', 'offline']); assert.match(h.session_content, /40 kg × 10/);
  await as('admin'); const [m] = await rows('select client_id, finished from clients_without_code()'); assert.deepEqual(m, { client_id: c.A, finished: 1 });
});
test('a note alone, or nothing saved, charges nothing', async () => {
  await mark('admin'); assert.equal((await finish('ptA')).state, 'none');
  await note('ptA'); await assert.rejects(finish('ptA'), hint('content_needed')); assert.equal(await left(), 12); assert.equal((await list('ptA')).length, 1, 'still there to scan');
  await save('ptA'); assert.equal((await finish('ptA')).state, 'done', 'the exercises of the same day make it complete'); assert.equal(await left(), 11);
});
test('a workout saved with no set filled in is not enough', async () => {
  await mark('admin'); await as('ptA'); await rows('select log_workout_session($1,$2,$3,$4)', [work, '[]', 'x', crypto.randomUUID()]); await assert.rejects(finish('ptA'), hint('content_needed')); assert.equal(await left(), 12);
});
test('an earlier day with only a note stops it whole', async () => {
  await mark('admin'); await note('ptA'); await ago(2); await save('ptA'); await assert.rejects(finish('ptA'), hint('content_needed')); assert.equal(await left(), 12);
});
test('only an admin marks; each coach finishes only their own record; clients nothing', async () => {
  for (const who of ['ptA', 'ncA', 'manager', 'clientA']) await assert.rejects(mark(who), /denied/i, who);
  await mark('admin'); await save('ptA'); assert.equal((await finish('ptB')).state, 'none'); await assert.rejects(finish('clientA'), /denied/i); await assert.rejects(finish('manager'), /denied/i); assert.equal(await left(), 12);
  await as('clientA'); await assert.rejects(rows('select * from clients_without_code()'), /denied/i); await as('ptA'); await assert.rejects(rows('select * from fxa_private.clients_without_code'), /permission denied/);
  await mark('admin', false); await assert.rejects(finish('ptA'), hint('code_needed'));
});
test('scanning still works for a marked client, and package rules hold', async () => {
  await mark('admin'); await save('ptA'); assert.equal((await scan('ptA')).state, 'done'); assert.equal(await left(), 11); assert.equal((await finish('ptA')).state, 'already');
  await later(60 * 13); await save('ptA'); await admin('update session_packages set remaining_sessions=0, used_sessions=12'); await assert.rejects(finish('ptA'), /No training sessions remaining/);
  assert.equal((await admin('select count(*)::int n from session_history'))[0].n, 1);
});
test('undo and apply again', async () => { await as(null); await db.exec(read(`supabase/rollback/${N}_down.sql`)); await db.exec(read(M + N + '.sql')); });

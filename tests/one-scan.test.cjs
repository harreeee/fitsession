// One scan finishes every saved day; it can wait a week. Synthetic data only.
require('./register.cjs');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270113100000_scan_finishes_saved_session'; const G = '20270115100000_one_scan_finishes';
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
  tpl = (await admin("select id from workout_templates where status='ready' and is_active order by title limit 1"))[0].id;
});
after(() => db.close());
beforeEach(async () => {
  await as(null);
  await db.exec("delete from fxa_private.skipped_sessions; delete from fxa_private.saved_notes; delete from workout_sessions; delete from workout_drafts; delete from client_workouts; delete from session_history; delete from fxa_private.operations; delete from session_packages; update app_policies set mode='off' where feature='dual_qr'");
  await rows("insert into session_packages(client_id,total_sessions,used_sessions,remaining_sessions,status) values($1,12,0,12,'active')", [c.A]);
  await mode('offline');
  await as('ptA'); work = (await rows("select assign_workout_template($1,$2,'pt',null) id", [c.A, tpl]))[0].id;
});

const note = async (who, text = 'Tốt') => { await as(who); await rows('select save_session_note($1,$2,$3,$4)', [crypto.randomUUID(), c.A, 'Buổi tập', text]); };
const list = async (who) => { await as(who); return rows('select client_id, title, day::text from sessions_to_scan()'); };
const ago = async (days) => { await admin(`update fxa_private.saved_notes set created_at=created_at-interval '${days} days'`); await admin(`update workout_sessions set created_at=created_at-interval '${days} days'`); await admin(`update session_history set created_at=created_at-interval '${days} days'`); };

test('scanned days later: recorded on the day it took place, charged once', async () => {
  await note('ptA'); await ago(3); assert.equal((await list('ptA')).length, 1); const r = await scan('ptA');
  assert.deepEqual([r.state, r.days.length, r.remaining, r.waiting], ['done', 1, 11, 0]); assert.equal(await left(), 11);
  const [h] = await admin("select (now()::date - created_at::date) d from session_history"); assert.ok(Math.abs(h.d - 3) <= 1); assert.equal((await list('ptA')).length, 0);
  assert.equal((await scan('ptA')).state, 'none', 'nothing else is saved'); assert.equal(await left(), 11);
});
test('three saved days, one scan: three sessions, the oldest first', async () => {
  await note('ptA', 'một'); await ago(2); await save('ptA'); await ago(2); await note('ptA', 'ba');
  assert.equal((await list('ptA')).length, 3); const r = await scan('ptA'); assert.deepEqual([r.state, r.days.length, r.remaining], ['done', 3, 9]); assert.deepEqual([...r.days].sort(), r.days);
  assert.equal(await left(), 9); assert.equal((await list('ptA')).length, 0); assert.equal((await scan('ptA')).state, 'already'); assert.equal(await left(), 9);
  assert.equal((await admin('select count(distinct created_at::date)::int n from session_history'))[0].n, 3);
});
test('a workout and a note on the same day are one session', async () => {
  await save('ptA'); await note('ptA'); await note('ptA', 'sửa'); assert.equal((await list('ptA')).length, 1); const r = await scan('ptA'); assert.deepEqual([r.days.length, await left()], [1, 11]); assert.equal((await list('ptA')).length, 0);
});
test('not enough sessions: what fits is charged, the rest waits', async () => {
  await note('ptA'); await ago(2); await note('ptA'); await admin('update session_packages set remaining_sessions=1, used_sessions=11');
  const r = await scan('ptA'); assert.deepEqual([r.state, r.days.length, r.waiting], ['done', 1, 1]); assert.equal(await left(), 0); assert.equal((await list('ptA')).length, 1);
  await assert.rejects(scan('ptA'), /not active|no training sessions/i);
});
test('after a week it is gone; taken off the list it is never charged; each coach has their own list', async () => {
  await note('ptA'); await ago(8); assert.equal((await list('ptA')).length, 0); assert.equal((await scan('ptA')).state, 'none');
  await note('ptA'); await note('ptB'); const [row] = await list('ptA'); await as('ptA'); await rows('select skip_saved_session($1,$2)', [c.A, row.day]);
  assert.equal((await list('ptA')).length, 0); assert.equal((await list('ptB')).length, 1); assert.equal((await scan('ptA')).state, 'none'); assert.equal(await left(), 12);
  for (const who of ['clientA', 'manager', 'gone']) { await as(who); await assert.rejects(rows('select skip_saved_session($1,$2)', [c.A, row.day]), /denied/i); }
});
test('recorded with the form of an open old page: not charged again', async () => {
  await note('ptA'); await as('ptA'); await rows("select finalize_session($1,'qa','training','success','T','N',null,null,null,'offline')", [crypto.randomUUID()]);
  assert.equal((await list('ptA')).length, 0); assert.equal((await scan('ptA')).state, 'already'); assert.equal(await left(), 11);
});
test('nothing saved: says whose code it was; online clients too', async () => {
  const r = await scan('ptA'); assert.deepEqual([r.state, r.client_id, r.online], ['none', c.A, false]); await mode('online'); assert.equal((await scan('ptA')).online, true); assert.equal(await left(), 12);
});
test('the order the coach chose is the order in the record', async () => {
  const items = await admin('select id, exercise_name n from client_workout_items where client_workout_id=$1 order by position', [work]); const turned = [...items].reverse().slice(0, 3); assert.ok(turned.length > 1);
  await as('ptA'); await rows('select log_workout_session($1,$2,$3,$4)', [work, JSON.stringify(turned.flatMap((x) => [1, 2].map((n) => ({ item_id: x.id, set_no: n, weight_kg: 10, reps: 5 })))), 'ok', crypto.randomUUID()]);
  await scan('ptA'); const [h] = await admin('select session_content t from session_history'); assert.deepEqual(h.t.split('\n').map((l) => l.slice(2).split(':')[0]), turned.map((x) => x.n));
});
test('rollback', async () => { await as(null); await db.exec(read(`supabase/rollback/${G}_down.sql`)); await save('ptA'); assert.equal((await scan('ptA')).state, 'done'); assert.equal(await left(), 11); });

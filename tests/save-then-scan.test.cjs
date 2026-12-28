// The workout is saved first, the scan at the end records and charges it. Synthetic data only.
require('./register.cjs');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270113100000_scan_finishes_saved_session';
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
  await db.exec(read(M + '20261225160000_session_checkin.sql'));
  const [{ d }] = await rows("select pg_get_functiondef('public.record_staff_session(text,text,text)'::regprocedure) d");
  await db.exec(d.replace("r not in ('nutrition_coach','admin')", "v_role not in ('admin', 'nutrition_coach')").replaceAll(/\br text;/g, 'r text;v_role text;').replace('if auth.uid() is null', 'v_role:=r; if auth.uid() is null'));
  await db.exec(`alter table profiles add column if not exists can_view_revenue boolean default false, add column if not exists can_view_clients boolean default false, add column if not exists can_view_booked_calendar boolean default false, add column if not exists has_manager_access boolean default false;
    alter table finance_accounts add column if not exists is_active boolean default true, add column if not exists currency text default 'CAD';
    alter table client_purchases add column if not exists created_at timestamptz default now();
    alter table session_history add column if not exists charge_units int;
    alter table workout_templates add column if not exists goal text;`);
  for (const f of ['20261225180000_own_workouts', '20261226200000_session_mode', '20261210130000_account_on_client_payments', '20261227100000_workout_template_programs', '20261227110000_workout_program_import', '20261228110000_workout_program_goals', '20261229100000_advanced_programs', '20261230100000_client_programs', '20261231100000_workout_plan_details',
    '20270101100000_client_mode_mix', '20270105100000_client_chat', '20270106100000_online_session_without_checkin', '20270106110000_purchase_date', '20270107100000_online_list_and_mix_split', '20270108100000_teach_online_from_library', '20270112100000_daily_client_code', F, F]) await db.exec(read(M + f + '.sql'));
  await db.exec("create function fxa_private.require_client() returns uuid language plpgsql stable security definer set search_path='' as $$declare v uuid; begin perform fxa_private.require_role(array['client']); select id into v from public.clients where profile_id=auth.uid(); if v is null then raise exception 'No client'; end if; return v; end;$$");
  await db.exec("update clients set status='active'");
  tpl = (await admin("select id from workout_templates where status='ready' and is_active order by title limit 1"))[0].id;
});
after(() => db.close());
beforeEach(async () => {
  await as(null);
  await db.exec("delete from workout_sessions; delete from workout_drafts; delete from client_workouts; delete from session_history; delete from fxa_private.operations; delete from session_packages; update app_policies set mode='off' where feature='dual_qr'");
  await rows("insert into session_packages(client_id,total_sessions,used_sessions,remaining_sessions,status) values($1,12,0,12,'active')", [c.A]);
  await mode('offline');
  await as('ptA'); work = (await rows("select assign_workout_template($1,$2,'pt',null) id", [c.A, tpl]))[0].id;
});

test('saved first: nothing charged until the scan, then exactly one session', async () => {
  const s = await save('ptA'); assert.equal(await left(), 12);
  const t = await code(); const r = await scan('ptA', t);
  assert.deepEqual([r.state, r.remaining, r.client_id], ['done', 11, c.A]); assert.equal(await left(), 11);
  const [h] = await admin('select h.* from session_history h join workout_sessions s on s.session_history_id=h.id where s.id=$1', [s]);
  assert.deepEqual([h.id, h.session_mode, h.trainer_id, h.trainer_note], [r.history_id, 'offline', u.ptA, 'Gối ổn']); assert.match(h.session_content, /^- .+: 40 kg × 10, 42\.5 kg × 8$/);
  assert.equal((await scan('ptA', t)).state, 'already'); await later(60); assert.equal((await scan('ptA', t)).state, 'already');
  assert.equal(await left(), 11, 'scanned three times, charged once');
  await save('ptA'); assert.equal((await scan('ptA', t)).state, 'done'); assert.equal(await left(), 10, 'a new saved workout is a new session');
});
test('no saved workout, one of somebody else, or an old one: the form opens and nothing is charged', async () => {
  const t = await code();
  assert.deepEqual(await scan('ptA', t), { state: 'none', qr: 'qa' });
  await save('ptA'); assert.equal((await scan('admin', t)).state, 'none', 'only what this person saved');
  await later(13 * 60); assert.equal((await scan('ptA', t)).state, 'none'); assert.equal(await left(), 12);
});
test('already recorded with the form after saving: not charged twice', async () => {
  await save('ptA'); await as('ptA');
  await rows("select finalize_session($1,'qa','training','success','T','N',null,null,null,'offline')", [crypto.randomUUID()]);
  assert.equal((await scan('ptA')).state, 'already'); assert.equal(await left(), 11);
});
test('a refused scan keeps the saved workout for the next try', async () => {
  const s = await save('ptA'); await admin('update session_packages set remaining_sessions=0');
  await assert.rejects(scan('ptA'), /no training sessions/i);
  assert.equal((await admin('select session_history_id h from workout_sessions where id=$1', [s]))[0].h, null);
  await admin('update session_packages set remaining_sessions=5'); assert.equal((await scan('ptA')).state, 'done'); assert.equal(await left(), 4);
});
test('online clients are not charged by this scan; yesterday\'s code and other roles are refused', async () => {
  await save('ptA'); const t = await code(); await mode('online'); assert.equal((await scan('ptA', t)).state, 'none'); await mode('mix'); 
  for (const who of ['clientA', 'manager', 'gone']) await assert.rejects(scan(who, t), /denied/i);
  await admin('update fxa_private.daily_codes set day=day-1'); await assert.rejects(scan('ptA', t), /not today/); assert.equal(await left(), 12);
});
test('sessions left: staff see the clients they may see, clients nothing', async () => {
  const get = async (who) => { await as(who); return rows('select * from client_sessions_left($1)', [[c.A, c.B]]); };
  assert.deepEqual((await get('ptA')).find((r) => r.id === c.A), { id: c.A, remaining: 12 });
  assert.equal((await get('admin')).find((r) => r.id === c.B).remaining, 0);
  await assert.rejects(get('clientA'), /denied/i);
});
test('rollback', async () => { await as(null); await db.exec(read(`supabase/rollback/${F}_down.sql`)); assert.equal((await rows("select to_regprocedure('public.finish_saved_session(text,uuid)') t"))[0].t, null); });

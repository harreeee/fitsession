// Clients follow what their PT or coach chose: they record it themselves, and never see the library. Synthetic data only.
require('./register.cjs');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const N = '20270122100000_client_follows_coach_program';
let db, u, c, as, rows;
const id = () => crypto.randomUUID();
const admin = async (q, p = []) => { await as(null); return rows(q, p); };
const one = async (who, q, p = []) => { await as(who); return Object.values((await rows(q, p))[0])[0]; };
const F = '20270113100000_scan_finishes_saved_session', G = '20270115100000_one_scan_finishes', T = '20270120100000_typed_training_records';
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
    '20270101100000_client_mode_mix', '20270105100000_client_chat', '20270106100000_online_session_without_checkin', '20270106110000_purchase_date', '20270107100000_online_list_and_mix_split', '20270108100000_teach_online_from_library', '20270104100000_client_status_log', '20270104120000_package_hold', '20270110100000_package_term_and_lock_requests', '20270112100000_daily_client_code', F, G]) await db.exec(read(M + f + '.sql'));
  await db.exec("create function fxa_private.require_client() returns uuid language plpgsql stable security definer set search_path='' as $$declare v uuid; begin perform fxa_private.require_role(array['client']); select id into v from public.clients where profile_id=auth.uid(); if v is null then raise exception 'No client'; end if; return v; end;$$");
  await db.exec("update clients set status='active'");
  await rows("insert into workout_exercises(name) values('Good morning')");
  for (const f of ['20261231110000_handbook_program_import', '20270116100000_staff_own_fitness', '20270117100000_longer_programs', '20270117110000_basic_hyper_import', '20270118100000_train_from_library', '20270119100000_edit_program_exercise', T]) await db.exec(read(M + f + '.sql'));
  await as(null); await db.exec(read(M + N + '.sql'));
});
after(() => db.close());
beforeEach(async () => { await admin('delete from workout_sessions'); await admin('delete from client_workouts'); await admin('delete from client_programs'); await admin('delete from session_packages'); await admin("insert into session_packages(client_id,total_sessions,used_sessions,remaining_sessions,status) values($1,12,0,12,'active')", [c.A]); });
test('the library is closed to clients, open to trainers', async () => {
  for (const q of ['select library_to_train()', "select start_library_program(gen_random_uuid(),'GM-01',null)", "select library_workout((select id from workout_templates limit 1))"]) await assert.rejects(one('clientA', q), /denied|not allowed/i, q);
  assert.ok((await one('ptA', 'select library_to_train()')).programs.length > 0);
});
test('a client records a workout their PT assigned: self-training, the program moves on, nothing is charged; the PT still can too', async () => {
  const days = await admin("select id from workout_templates where program='GM-01' and is_active order by program_day");
  await one('ptA', 'select assign_client_program($1,$2,$3,$4)', [id(), c.A, 'GM-01', JSON.stringify(days.map((d) => ({ template_id: d.id, mode: 'pt' })))]);
  const program = async () => one('clientA', 'select program from training_overview(array[$1::uuid])', [c.A]); const first = (await program()).next_id;
  const [item] = await admin('select id from client_workout_items where client_workout_id=$1 order by position', [first]), r = id();
  const save = (who, note = null, request = id()) => one(who, 'select log_workout_session($1,$2,$3,$4)', [first, JSON.stringify([{ item_id: item.id, set_no: 1, weight_kg: 20, reps: 10, measure: 'reps' }]), note, request]);
  const s = await save('clientA', null, r); assert.equal(await save('clientA', null, r), s, 'twice is once');
  assert.deepEqual((await admin('select mode, program_counted p, session_history_id h from workout_sessions'))[0], { mode: 'self', p: true, h: null }); const after1 = await program(); assert.equal(after1.done, 1); assert.notEqual(after1.next_id, first);
  assert.equal((await admin('select remaining_sessions r from session_packages where client_id=$1', [c.A]))[0].r, 12);
  await save('ptA', 'good'); assert.deepEqual((await admin('select mode from workout_sessions order by created_at')).map((x) => x.mode), ['self', 'pt']);
  await assert.rejects(save('clientB'), /not found/); await assert.rejects(save('ptA'), /note/i, 'staff still write a note');
});
test('undo and apply again', async () => {
  const body = () => admin("select string_agg(md5(pg_get_functiondef(p.oid)) || coalesce(proacl::text,''), '' order by proname) b from pg_proc p where proname in ('library_to_train','library_workout','start_library_program','require_workout_recorder','log_workout_session')").then((r) => r[0].b);
  const now = await body(); await as(null); await db.exec(read(`supabase/rollback/${N}_down.sql`)); assert.equal((await one('clientA', 'select library_to_train()')).programs.length > 0, true); await as(null); await db.exec(read(M + N + '.sql')); assert.equal(await body(), now);
});

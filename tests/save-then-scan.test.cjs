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
    '20270101100000_client_mode_mix', '20270105100000_client_chat', '20270106100000_online_session_without_checkin', '20270106110000_purchase_date', '20270107100000_online_list_and_mix_split', '20270108100000_teach_online_from_library', '20270104100000_client_status_log', '20270104120000_package_hold', '20270110100000_package_term_and_lock_requests', '20270112100000_daily_client_code', F, F]) await db.exec(read(M + f + '.sql'));
  await db.exec("create function fxa_private.require_client() returns uuid language plpgsql stable security definer set search_path='' as $$declare v uuid; begin perform fxa_private.require_role(array['client']); select id into v from public.clients where profile_id=auth.uid(); if v is null then raise exception 'No client'; end if; return v; end;$$");
  await db.exec("update clients set status='active'");
  tpl = (await admin("select id from workout_templates where status='ready' and is_active order by title limit 1"))[0].id;
});
after(() => db.close());
beforeEach(async () => {
  await as(null);
  await db.exec("delete from fxa_private.saved_notes; delete from workout_sessions; delete from workout_drafts; delete from client_workouts; delete from session_history; delete from fxa_private.operations; delete from session_packages; update app_policies set mode='off' where feature='dual_qr'");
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
test('only a note: saved for any client, one session however often it is saved, charged by the scan', async () => {
  const note = async (who, text, id = crypto.randomUUID()) => { await as(who); return rows('select save_session_note($1,$2,$3,$4)', [id, c.A, 'Buổi tập', text]); };
  const waiting = async (who) => { await as(who); return rows('select * from sessions_to_scan()'); };
  await assert.rejects(note('ptB', '  '), /note/i);
  await note('ptB', 'Tập tốt'); await note('ptB', 'Tập tốt, giảm tạ squat'); assert.equal(await left(), 12);
  assert.deepEqual((await waiting('ptB')).map((r) => [r.client_id, r.title]), [[c.A, 'Buổi tập']]); assert.equal((await waiting('ptA')).length, 0);
  assert.equal((await scan('ptA')).state, 'none', 'somebody else saved it');
  const r = await scan('ptB'); assert.deepEqual([r.state, r.remaining], ['done', 11]);
  const h = await admin('select session_content, trainer_id, session_mode from session_history'); assert.deepEqual(h, [{ session_content: 'Tập tốt, giảm tạ squat', trainer_id: u.ptB, session_mode: 'offline' }]);
  assert.equal((await waiting('ptB')).length, 0); assert.equal((await scan('ptB')).state, 'already'); assert.equal(await left(), 11);
  await later(40); await admin("update fxa_private.saved_notes set created_at=created_at-interval '40 minutes'");
  await note('ptB', 'Buổi hai'); assert.equal((await scan('ptB')).state, 'done'); assert.equal(await left(), 10);
  for (const who of ['clientA', 'manager', 'gone']) { await assert.rejects(note(who, 'x'), /denied/i); await assert.rejects(waiting(who), /denied/i); }
  await mode('online'); await assert.rejects(note('ptB', 'x'), /studio/);
});
test('a coach who is not assigned: any library workout for the session, swapped and added exercises, the program untouched', async () => {
  const before = await admin('select * from client_workout_items where client_workout_id=$1 order by position', [work]);
  await as('ptB'); const w = (await rows('select start_session_workout($1,$2) id', [c.A, tpl]))[0].id; assert.notEqual(w, work);
  const [item] = await admin('select id from client_workout_items where client_workout_id=$1 order by position', [w]);
  const [ex] = await admin('select id, name from workout_exercises order by name desc limit 1');
  const sets = [{ item_id: item.id, set_no: 1, weight_kg: 20, reps: 10 }, { exercise_id: ex.id, set_no: 1, weight_kg: 15, reps: 12 }];
  await as('ptB'); await rows('select log_workout_session($1,$2,$3,$4)', [w, JSON.stringify(sets), 'Đổi bài', crypto.randomUUID()]);
  const r = await scan('ptB'); assert.equal(r.state, 'done');
  const [h] = await admin('select session_content t from session_history'); assert.equal(h.t.split('\n').length, 2); assert.equal(h.t.split('\n')[1], `- ${ex.name}: 15 kg × 12`);
  assert.deepEqual(await admin('select * from client_workout_items where client_workout_id=$1 order by position', [work]), before);
  await as('ptB'); await assert.rejects(rows('select log_workout_session($1,$2,$3,$4)', [work, JSON.stringify([{ exercise_id: crypto.randomUUID(), set_no: 1, reps: 1 }]), 'n', crypto.randomUUID()]), /does not belong/);
});
test('a client without a workout: start empty, add exercises, keep it for the next sessions', async () => {
  await admin('delete from client_workouts where client_id=$1', [c.A]); await as('ptB');
  const w = (await rows("select start_session_workout($1,null,'Buổi tập') id", [c.A]))[0].id; assert.equal((await rows("select start_session_workout($1,null,'x') id", [c.A]))[0].id, w, 'opened twice');
  const [ex] = await admin('select id, name from workout_exercises order by name limit 1'); await as('ptB');
  await rows('select log_workout_session($1,$2,$3,$4)', [w, JSON.stringify([{ exercise_id: ex.id, set_no: 1, weight_kg: 30, reps: 8 }]), 'ok', crypto.randomUUID()]);
  assert.equal((await scan('ptB')).state, 'done');
  const kept = crypto.randomUUID(); const items = JSON.stringify([{ id: null, exercise_id: ex.id, exercise_name: ex.name, sets: 3, reps: '8', target_kg: 30 }]);
  await as('ptB'); for (let i = 0; i < 2; i += 1) await rows('select keep_client_workout($1,$2,$3,$4)', [kept, c.A, 'Thân dưới', items]);
  const list = await admin("select w.title, w.one_off, count(i.id)::int n from client_workouts w left join client_workout_items i on i.client_workout_id=w.id where w.client_id=$1 and w.status='active' group by w.id", [c.A]);
  assert.deepEqual(list, [{ title: 'Thân dưới', one_off: false, n: 1 }]);
  for (const who of ['clientA', 'manager', 'gone']) { await as(who); await assert.rejects(rows('select keep_client_workout(gen_random_uuid(),$1,$2,$3)', [c.A, 'x', items]), /denied/i); }
});
test('every coach edits and assigns workouts for every client, unless an admin limited them', async () => {
  const edit = async (who) => { await as(who); return (await db.query("update client_workout_items set reps='7' where client_workout_id=$1", [work])).affectedRows; };
  for (const who of ['ptB', 'ncB', 'admin']) assert.ok(await edit(who) > 0, who);
  await as('ptB'); assert.ok((await rows("select assign_workouts(gen_random_uuid(),$1,jsonb_build_array(jsonb_build_object('template_id',$2::uuid,'mode','pt')),true) id", [c.A, tpl]))[0].id.length);
  for (const who of ['manager', 'clientA', 'gone']) assert.equal(await edit(who), 0, who);
  await admin('update profiles set all_clients_access=false where id=$1', [u.ptB]);
  assert.equal(await edit('ptB'), 0); await as('ptB'); await assert.rejects(rows('select start_session_workout($1,$2)', [c.A, tpl]), /limited/); await assert.rejects(rows("select save_session_note(gen_random_uuid(),$1,'t','n')", [c.A]), /limited/);
  await admin('update profiles set all_clients_access=true where id=$1', [u.ptB]);
});
test('rollback', async () => { await as(null); await db.exec(read(`supabase/rollback/${F}_down.sql`)); assert.equal((await rows("select to_regprocedure('public.finish_saved_session(text,uuid)') t"))[0].t, null); });

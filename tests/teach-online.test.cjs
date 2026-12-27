// Teaching online from the library, and a PT's reply to a meal. Synthetic data only.
require('./register.cjs');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270108100000_teach_online_from_library';
let db, u, c, as, rows, tpl;
const admin = async (q, p = []) => { await as(null); return rows(q, p); };
const left = async () => (await admin('select remaining_sessions r from session_packages where client_id=$1', [c.A]))[0].r;
const mode = (m) => admin('update clients set session_mode=$1 where id=$2', [m, c.A]);
const start = async (who, t = tpl) => { await as(who); return (await rows('select start_online_workout($1,$2) id', [c.A, t]))[0].id; };
const items = (w) => admin('select id from client_workout_items where client_workout_id=$1 order by position', [w]);
const finish = async (who, w, req = crypto.randomUUID(), sets) => {
  const list = await items(w);
  await as(who);
  return (await rows('select finish_online_workout($1,$2,$3,$4) r', [w, JSON.stringify(sets || [{ item_id: list[0].id, set_no: 1, weight_kg: 20, reps: 10 }, { item_id: list[0].id, set_no: 2, weight_kg: 22.5, reps: 8 }]), 'Gối ổn', req]))[0].r;
};
const status = async (w) => (await admin('select status from client_workouts where id=$1', [w]))[0].status;
const old = () => admin("update session_history set created_at=created_at-interval '31 minutes'");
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
    '20270101100000_client_mode_mix', '20270105100000_client_chat', '20270106100000_online_session_without_checkin', '20270106110000_purchase_date', '20270107100000_online_list_and_mix_split', F, F]) await db.exec(read(M + f + '.sql'));
  tpl = (await admin("select id from workout_templates where status='ready' and is_active order by title limit 1"))[0].id;
});
after(() => db.close());
beforeEach(async () => {
  await as(null);
  await db.exec("delete from workout_sessions; delete from workout_drafts; delete from client_workouts; delete from session_history; delete from fxa_private.operations; delete from session_packages; update app_policies set mode='all' where feature='dual_qr'");
  await rows("insert into session_packages(client_id,total_sessions,used_sessions,remaining_sessions,status) values($1,12,0,12,'active')", [c.A]);
  await mode('online');
});

test('PT and nutrition coach, assigned or not, teach an online client: sets saved, one session used', async () => {
  for (const who of ['ptA', 'ptB', 'ncA', 'ncB', 'admin']) {
    const was = await left();
    const w = await start(who);
    const r = await finish(who, w);
    assert.equal(await left(), was - 1, who); assert.equal(r.remaining, was - 1);
    const [h] = await admin('select h.*, s.logged_by from session_history h join workout_sessions s on s.session_history_id=h.id where h.id=$1', [r.history_id]);
    assert.deepEqual([h.session_mode, h.trainer_id, h.logged_by, h.trainer_note], ['online', u[who], u[who], 'Gối ổn']);
    assert.match(h.session_content, /^- .+: 20 kg × 10, 22\.5 kg × 8$/);
    assert.equal(await status(w), 'archived', 'only for this session');
    await old();
  }
  assert.equal((await admin('select 1 from client_workouts')).length, 1, 'the same copy each time');
});
test('the same request counts once; a refused session saves nothing', async () => {
  const w = await start('ptB'); const req = crypto.randomUUID();
  const a = await finish('ptB', w, req); const b = await finish('ptB', w, req);
  assert.equal(a.history_id, b.history_id); assert.equal(await left(), 11);
  await start('ptB');
  await assert.rejects(finish('ptB', w), /Duplicate scan/);
  assert.equal((await admin('select 1 from workout_sessions')).length, 1); assert.equal(await status(w), 'active');
  await old(); await admin("update session_packages set remaining_sessions=0");
  await assert.rejects(finish('ptB', w), /no training sessions/i);
  assert.equal((await admin('select 1 from workout_sessions')).length, 1);
});
test('offline clients still need the scan; a mix client uses the online count', async () => {
  const w = await start('ptA');
  for (const m of ['offline', null]) {
    await mode(m);
    await assert.rejects(start('ptA'), /not set to online/); await assert.rejects(finish('ptA', w), /not set to online/);
  }
  assert.equal(await left(), 12);
  await mode('mix'); await as('admin'); await rows('select set_package_split($1,1)', [c.A]);
  const r = await finish('ptB', await start('ptB')); assert.deepEqual([r.remaining, r.online_left, r.offline_left], [11, 0, 11]);
  await old(); await admin("update session_packages set split_from=split_from-interval '31 minutes'");
  await assert.rejects(finish('ptB', await start('ptB')), /No online sessions left/); assert.equal(await left(), 11);
  for (const who of ['clientA', 'clientB', 'manager', 'gone']) await assert.rejects(start(who), /denied/i, who);
});
test('the program is left alone; an assigned workout can be finished online too', async () => {
  await as('ptA');
  const [{ id }] = await rows("select assign_workout_template($1,$2,'pt') id", [c.A, tpl]);
  const one = await start('ptB'); assert.notEqual(one, id);
  await finish('ptB', one); assert.equal(await status(id), 'active');
  await old(); await finish('ptB', id); assert.equal(await status(id), 'active');
  await as('ptB'); await assert.rejects(rows("select assign_workout_template($1,$2,'pt')", [c.A, tpl]), /assigned|denied/i);
  await as('admin'); const [r] = await rows('select * from online_session_report()');
  assert.deepEqual([r.staff_name, r.sessions, r.with_workout, r.copied], ['ptB', 2, 2, 0]);
});
test('the client\'s PT replies to a meal and joins the chat; reviewing stays with the nutrition coach', async () => {
  const [{ id }] = await admin("insert into meals(client_id,eaten_at,meal_type,mode,photo_path,notes,source) values($1,now(),'lunch','photo_only','x/y.jpg','cơm gà','client') returning id", [c.A]);
  const reply = async (who, body = 'Thêm đạm nhé') => { await as(who); return rows('select reply_to_meal($1,$2,$3)', [crypto.randomUUID(), id, body]); };
  for (const who of ['ptB', 'ncB', 'manager', 'clientA']) await assert.rejects(reply(who), /denied/i, who);
  await assert.rejects(reply('ptA', '  '), /Write a reply/);
  assert.equal((await admin('select 1 from chat_joined')).length, 0);
  await reply('ptA'); await reply('ncA');
  await as('clientA'); const { t } = (await rows('select chat_thread($1) t', [c.A]))[0];
  assert.deepEqual(t.items.filter((i) => i.type === 'message').map((i) => [i.sender_name, i.reply.id]), [['ncA', id], ['ptA', id]]);
  assert.equal((await admin('select review_status s from meals where id=$1', [id]))[0].s, 'pending');
  await as('ptA'); await assert.rejects(rows("select review_meal($1,'reviewed',null)", [id]), /denied|allowed|exist/i);
});
test('rollback', async () => {
  await as(null); await db.exec(read(`supabase/rollback/${F}_down.sql`));
  assert.equal((await rows("select 1 from information_schema.columns where column_name in('one_off','session_history_id') and table_name in('client_workouts','workout_sessions')")).length, 0);
});
test('planned reps: one number per set, or nothing', () => {
  const { plannedReps } = require('../lib/onlineTeaching.ts');
  for (const [reps, index, timed, want] of [['10', 0, false, '10'], ['8–12', 1, false, '8'], ['12–8', 0, false, '8'], ['8 reps per side', 0, false, '8'], ['12-10-10-8', 3, false, '8'], ['12-12-10', 5, false, '10'],
    ['30–40 sec per side', 0, true, '30'], ['45', 0, true, '45'], ['30 sec', 0, false, ''], ['3 min', 0, true, ''], ['max', 0, false, ''], ['—', 0, false, ''], ['30 m', 0, false, ''], ['7.000–9.000 bước', 0, false, '']])
    assert.equal(plannedReps(reps, index, timed), want, reps);
});

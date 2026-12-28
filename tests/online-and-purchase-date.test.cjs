// Online sessions without a scan back, and the purchase date typed in the forms. Synthetic data only.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
let db, u, c, as, rows;
const admin = async (q, p = []) => { await as(null); return rows(q, p); };
const save = async (who, mode, status = 'success') => { await as(who); return rows('select finalize_session($1,$2,$3,$4,$5,$6,null,null,null,$7)', [crypto.randomUUID(), 'qa', 'training', status, 'T', 'C', mode]); };
const left = async () => (await admin('select remaining_sessions r from session_packages where client_id=$1', [c.A]))[0].r;
before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await db.exec(read(M + '20261225160000_session_checkin.sql'));
  const [{ d }] = await rows("select pg_get_functiondef('public.record_staff_session(text,text,text)'::regprocedure) d");
  await db.exec(d.replace("r not in ('nutrition_coach','admin')", "v_role not in ('admin', 'nutrition_coach')").replaceAll(/\br text;/g, 'r text;v_role text;').replace('if auth.uid() is null', 'v_role:=r; if auth.uid() is null'));
  await db.exec('alter table profiles add column if not exists can_view_revenue boolean default false, add column if not exists can_view_clients boolean default false, add column if not exists can_view_booked_calendar boolean default false');
  await db.exec(`alter table finance_accounts add column if not exists is_active boolean default true, add column if not exists currency text default 'CAD';
    alter table client_purchases add column if not exists created_at timestamptz default now();`);
  await db.exec(read(M + '20261226200000_session_mode.sql'));
  await db.exec(read(M + '20261210130000_account_on_client_payments.sql'));
  for (const f of ['20270101100000_client_mode_mix', '20270106100000_online_session_without_checkin', '20270106110000_purchase_date']) { await db.exec(read(M + f + '.sql')); await db.exec(read(M + f + '.sql')); }
});
after(() => db.close());
beforeEach(async () => {
  await as(null);
  await db.exec("delete from session_history; delete from fxa_private.operations; delete from session_packages; update clients set session_mode=null; update app_policies set mode='all' where feature='dual_qr'");
  await rows("insert into session_packages(client_id,total_sessions,used_sessions,remaining_sessions,status) values($1,12,0,12,'active')", [c.A]);
});
test('online: the own coach records without a scan back, one session is used', async () => {
  for (const [who, mode, client] of [['ptA', 'online', null], ['ncA', null, null], ['ptA', null, 'online'], ['admin', 'online', 'mix']]) {
    await admin('delete from session_history'); await admin('update clients set session_mode=$1 where id=$2', [client, c.A]);
    const was = await left();
    await save(who, mode);
    assert.equal(await left(), was - 1, `${who} ${mode} ${client}`);
    assert.equal((await admin('select session_mode m from session_history'))[0].m, 'online');
  }
});
test('studio sessions still need it; "online" is no way around it', async () => {
  await assert.rejects(save('ptA', 'offline'), /checks in with the app/);
  await assert.rejects(save('ptA', null), /checks in with the app/);
  await assert.rejects(save('ptB', 'online'), /checks in with the app|limited/, 'not their client');
  await admin("update clients set session_mode='offline' where id=$1", [c.A]);
  await assert.rejects(save('ptA', 'online'), /checks in with the app/, 'management set offline');
  assert.equal(await left(), 12);
  const names = async (who) => { await as(who); return (await rows('select id from my_online_clients()')).length; };
  assert.equal(await names('ptA'), 0);
  await admin('update clients set session_mode=null');
  assert.equal(await names('ptA'), 1);
  await assert.rejects(names('clientA'), /Access denied/);
});
test('purchase date: dates the purchase and the payment; refused in the future', async () => {
  const [d] = await admin("select to_char((now() at time zone 'America/Toronto')::date-40,'YYYY-MM-DD') past, to_char((now() at time zone 'America/Toronto')::date,'YYYY-MM-DD') today, to_char((now() at time zone 'America/Toronto')::date+1,'YYYY-MM-DD') future");
  const pack = { sessions: 8, value: 323, paid: 323, name: 'Online training' };
  const renew = async (extra) => { await as('admin'); return (await rows('select fxa_renew_package($1,$2,$3) id', [crypto.randomUUID(), c.A, { ...pack, ...extra }]))[0].id; };
  const seen = async (id) => (await admin("select to_char(p.created_at at time zone 'America/Toronto','YYYY-MM-DD') bought, to_char(t.transaction_date,'YYYY-MM-DD') paid, to_char(t.accounting_month,'YYYY-MM-DD') m from client_purchases p join business_transactions t on t.purchase_id=p.id where p.id=$1", [id]))[0];
  assert.deepEqual(await seen(await renew({ purchased_on: d.past })), { bought: d.past, paid: d.past, m: d.past.slice(0, 8) + '01' });
  for (const extra of [{}, { purchased_on: '' }, { purchased_on: d.today }]) assert.deepEqual(await seen(await renew(extra)), { bought: d.today, paid: d.today, m: d.today.slice(0, 8) + '01' });
  await assert.rejects(renew({ purchased_on: d.future }), /purchase date/);
  await as('admin');
  const [{ id }] = await rows('select fxa_create_client($1,$2,$3) id', [crypto.randomUUID(), { full_name: 'New' }, { ...pack, purchased_on: d.past }]);
  assert.equal((await admin("select to_char(created_at at time zone 'America/Toronto','YYYY-MM-DD') b from client_purchases where client_id=$1", [id]))[0].b, d.past);
});
test('online list and mix split', async () => {
  await as(null);
  await db.exec('alter table session_history add column if not exists charge_units int;');
  const F = '20270107100000_online_list_and_mix_split'; await db.exec(read(M + F + '.sql')); await db.exec(read(M + F + '.sql'));
  const mode = (m) => admin('update clients set session_mode=$1 where id=$2', [m, c.A]);
  const split = async (who = 'admin') => { await as(who); return (await rows('select * from package_split($1)', [c.A]))[0]; };
  const fresh = async () => { await admin('delete from session_history'); };
  { // any coach records alone for online and mix clients; the rest must be scanned
    await mode('online');
    await save('ptB', 'online'); assert.equal(await left(), 11);
    await fresh(); await save('ptB', 'online', 'no_show'); assert.equal(await left(), 10);
    await as('ptB'); const list = await rows('select * from online_session_clients()');
    assert.deepEqual([list.length, list[0].remaining, list[0].online_left, list[0].pt], [1, 10, null, 'ptA']);
    for (const m of [null, 'offline']) {
      await mode(m); await fresh();
      for (const who of ['ptA', 'ptB', 'ncA', 'admin']) await assert.rejects(save(who, 'online'), /checks in with the app/, `${m} ${who}`);
      await as('ptB'); assert.equal((await rows('select * from online_session_clients()')).length, 0);
    }
    await mode('online'); await assert.rejects(save('ptB', 'offline'), /checks in with the app/);
  }
  { // mix: each session uses its own kind; a used-up kind is refused
    await mode('mix'); await fresh();
    await admin("update app_policies set mode='off' where feature='dual_qr'");
    await as('admin'); await assert.rejects(rows('select set_package_split($1,13)', [c.A]), /between 0 and 10/);
    await as('ptA'); await assert.rejects(rows('select set_package_split($1,1)', [c.A]), /Access denied/);
    await as('admin'); await rows('select set_package_split($1,9)', [c.A]);
    assert.deepEqual(await split(), { remaining: 10, online_left: 9, offline_left: 1 });
    await save('ptA', 'offline'); assert.deepEqual(await split('clientA'), { remaining: 9, online_left: 9, offline_left: 0 });
    await admin("update session_history set created_at=now()-interval '31 minutes'");
    await assert.rejects(save('ptA', 'offline'), /No offline sessions left/); assert.equal(await left(), 9);
    await save('ptB', 'online'); assert.deepEqual(await split(), { remaining: 8, online_left: 8, offline_left: 0 });
    await as('admin'); await rows('select set_package_split($1,0)', [c.A]);
    await admin("update session_history set created_at=now()-interval '31 minutes'");
    await assert.rejects(save('ptA', 'online'), /No online sessions left/);
    await as('clientB'); await assert.rejects(rows('select * from package_split($1)', [c.A]), /Access denied/);
  }
  { // admin types x online + y offline when selling a mix package
    const renew = async (pack) => { await as('admin'); return rows('select fxa_renew_package($1,$2,$3)', [crypto.randomUUID(), c.A, { value: 100, paid: 40, ...pack }]); };
    await assert.rejects(renew({ sessions: 10 }), /mix/i);
    await assert.rejects(renew({ sessions: 10, online_sessions: 11 }), /mix/i);
    await renew({ sessions: 10, online_sessions: 7 });
    assert.deepEqual(await split(), { remaining: 18, online_left: 7, offline_left: 11 });
    await admin('update session_packages set online_base=null, split_from=null');
    await assert.rejects(renew({ sessions: 10, online_sessions: 7 }), /current sessions first/);
    await as('admin');
    const [{ id }] = await rows('select fxa_create_client($1,$2,$3) id', [crypto.randomUUID(), { full_name: 'Mix', session_mode: 'mix' }, { sessions: 36, online_sessions: 30, value: 0, paid: 0 }]);
    const [n] = await rows('select * from package_split($1)', [id]);
    assert.deepEqual([n.online_left, n.offline_left], [30, 6]);
    await rows('select fxa_create_client($1,$2,$3) id', [crypto.randomUUID(), { full_name: 'On', session_mode: 'online' }, { sessions: 5, value: 0, paid: 0 }]);
  }
  { // the client is told the kind, what is left, the expiry and the balance; staff get a start and a report
    await admin("update app_policies set mode='all', effective_from=now()-interval '1 day'"); await fresh();
    await admin("update session_packages set expires_at='2099-01-30' where client_id=$1", [c.A]);
    await as('admin'); await rows('select set_package_split($1,5)', [c.A]);
    await save('ptB', 'online');
    await as('clientA'); const [n] = await rows('select session_mode, online_left, offline_left, expires_at::text e, balance_due::float b from my_session_notices()');
    assert.equal(n.session_mode, 'online'); assert.equal(n.online_left, 4); assert.equal(n.e, '2099-01-30'); assert.ok(n.b >= 60);
    await admin("update session_history set session_topic='Chân', session_content='Squat 3x10'");
    await as('ptA'); assert.equal((await rows('select * from online_prefill($1)', [c.A]))[0].content, 'Squat 3x10');
    await assert.rejects(rows('select * from online_session_report()'), /Access denied/);
    await as('admin'); const [r] = await rows('select * from online_session_report()');
    assert.deepEqual([r.staff_name, r.sessions, r.clients, r.without_app], ['ptB', 1, 1, 0]);
  }
  await as(null); await db.exec(read(`supabase/rollback/${F}_down.sql`));
  assert.equal((await rows("select 1 from information_schema.columns where column_name='online_base'")).length, 0);
});
test('rollback puts both back', async () => {
  await as(null);
  await db.exec(read('supabase/rollback/20270106110000_purchase_date_down.sql'));
  await db.exec(read('supabase/rollback/20270106100000_online_session_without_checkin_down.sql'));
  await assert.rejects(save('ptA', 'online'), /checks in with the app/);
});

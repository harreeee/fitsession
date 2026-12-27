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
test('rollback puts both back', async () => {
  await as(null);
  await db.exec(read('supabase/rollback/20270106110000_purchase_date_down.sql'));
  await db.exec(read('supabase/rollback/20270106100000_online_session_without_checkin_down.sql'));
  await assert.rejects(save('ptA', 'online'), /checks in with the app/);
});

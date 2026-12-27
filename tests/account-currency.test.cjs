// Changing a finance account between CAD, VND and USD without rewriting its history. Synthetic data only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { withFoundation, read, M } = require('./with-foundation.cjs');

let db, u, as, rows, vn;
const admin = async (q, p = []) => { await as(null); return rows(q, p); };
const change = async (who, id, to, amount, expected = 0) => { await as(who); return (await rows('select change_finance_account_currency($1,$2,$3,$4) id', [id, to, amount, expected]))[0].id; };
const account = async (id) => (await admin('select name, currency, is_active, opening_balance::float opening, allow_negative from finance_accounts where id=$1', [id]))[0];
const balance = async (id) => { await as('admin'); return Number((await rows('select get_finance_account_balance($1) b', [id]))[0].b); };
const add = async (name, over = {}) => (await admin('insert into finance_accounts(name,currency,allow_negative) values($1,$2,$3) returning id', [name, over.currency || 'CAD', over.neg || false]))[0].id;
const record = (id, type, amount, source = 'other') => admin("insert into business_transactions(transaction_type,source,title,amount,account_id) values($1,$2,'x',$3,$4)", [type, source, amount, id]);

before(async () => {
  ({ db, u, as, rows } = await withFoundation());
  await as(null);
  // The finance tables and helpers as production has them.
  await db.exec(`
    alter table finance_accounts alter column name set not null, add column if not exists account_type text not null default 'bank', add column if not exists currency text not null default 'CAD',
      add column if not exists allow_negative boolean not null default false, add column if not exists is_active boolean not null default true, add column if not exists notes text, add column if not exists created_by uuid;
    create unique index if not exists finance_accounts_name_unique_idx on finance_accounts (lower(name));
    create table if not exists finance_transfers(id uuid primary key default gen_random_uuid(), from_account_id uuid, to_account_id uuid, amount numeric);
    alter table business_transactions add column if not exists notes text, add column if not exists payable_id uuid;
    create table if not exists finance_edit_audit(id uuid primary key default gen_random_uuid(), table_name text, record_id uuid, field_name text, old_value numeric, new_value numeric, reason text not null, edited_by uuid, old_text_value text, new_text_value text);
    create or replace function fxa_require_admin() returns uuid language plpgsql security definer set search_path=public as $f$ begin
      if not exists (select 1 from profiles where id=auth.uid() and role='admin') then raise exception 'Admin access required.'; end if; return auth.uid(); end $f$;
    create or replace function get_finance_account_balance(p_account_id uuid) returns numeric language sql stable security definer set search_path=public as $f$
      select a.opening_balance + coalesce(sum(case t.transaction_type when 'income' then abs(t.amount) when 'expense' then -abs(t.amount) else t.amount end),0) from finance_accounts a left join business_transactions t on t.account_id=a.id where a.id=p_account_id group by a.id $f$;
  `);
  await db.exec(read(M + '20261207090000_finance_account_currency.sql'));
  const FILE = read(M + '20270102100000_change_account_currency.sql');
  await db.exec(FILE); await db.exec(FILE);
  await add('CIBC');
  vn = await add('TK VIỆT NAM', { neg: true });
  await record(vn, 'income', 1591.84); await record(vn, 'income', 454.64, 'debt_payment'); await record(vn, 'expense', 165.23);
});
after(() => db.close());

test('only an admin; valid currency and amount; nothing changes when refused', async () => {
  for (const who of ['manager', 'ptA', 'clientA']) await assert.rejects(change(who, vn, 'VND', 1, 1881.25), /Admin access|permission/);
  await assert.rejects(change('admin', vn, 'EUR', 1, 1881.25), /CAD, VND or USD/);
  await assert.rejects(change('admin', vn, 'VND', 10.5, 1881.25), /no decimals/);
  await assert.rejects(change('admin', vn, 'CAD', 1, 1881.25), /already uses/);
  await assert.rejects(change('admin', vn, 'VND', 1, 1000), /BALANCE_CHANGED/);
  assert.deepEqual(await account(vn), { name: 'TK VIỆT NAM', currency: 'CAD', is_active: true, opening: 0, allow_negative: true });
});

test('with history: old amounts stay in CAD, a new VND account takes the name', async () => {
  const history = await admin('select id, amount, title, source from business_transactions where account_id=$1 order by id', [vn]);
  const id = await change('admin', vn, 'VND', 35000000, 1881.25);
  assert.notEqual(id, vn);
  assert.deepEqual(await account(id), { name: 'TK VIỆT NAM', currency: 'VND', is_active: true, opening: 35000000, allow_negative: true });
  const old = await account(vn);
  assert.deepEqual([old.name, old.currency, old.is_active], ['TK VIỆT NAM · CAD', 'CAD', false]);
  assert.deepEqual([await balance(vn), await balance(id)], [0, 35000000]);
  const now = await admin('select id, amount, title, source from business_transactions where account_id=$1 order by id', [vn]);
  assert.deepEqual(now.filter((r) => history.some((h) => h.id === r.id)), history);
  assert.deepEqual((await admin("select transaction_type t, report_group g, amount::float a from business_transactions where source='balance_adjustment'")), [{ t: 'cash_adjustment', g: 'cash_only', a: -1881.25 }]);
  assert.deepEqual((await admin('select old_text_value o, new_text_value n, old_value::float ov, new_value::float nv from finance_edit_audit')), [{ o: 'CAD', n: 'VND', ov: 1881.25, nv: 35000000 }]);
  await assert.rejects(change('admin', vn, 'USD', 1), /no longer in use/, 'a second tap does nothing');
  // And back again, after use: the names never clash.
  await record(id, 'income', 1000000);
  const cad = await change('admin', id, 'CAD', 1900, 36000000);
  assert.equal((await account(cad)).name, 'TK VIỆT NAM');
  const again = (await record(cad, 'income', 1), await change('admin', cad, 'USD', 1400.5, 1901));
  assert.equal((await account(again)).currency, 'USD');
  assert.match((await account(cad)).name, /^TK VIỆT NAM · CAD 20/);
});

test('without history it changes directly; the last CAD account stays', async () => {
  const id = await add('Mới');
  assert.equal(await change('admin', id, 'USD', 12.5), id);
  assert.deepEqual(await account(id), { name: 'Mới', currency: 'USD', is_active: true, opening: 12.5, allow_negative: false });
  await assert.rejects(change('admin', id, 'VND', -5, 12.5), /negative/);
  const [cibc] = await admin("select id from finance_accounts where name='CIBC'");
  await admin("update finance_accounts set is_active=false where currency='CAD' and id<>$1", [cibc.id]);
  await assert.rejects(change('admin', cibc.id, 'VND', 0), /at least one CAD/);
});

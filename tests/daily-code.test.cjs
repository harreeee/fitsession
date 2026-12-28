// One QR code per client per day. Synthetic data only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270112100000_daily_client_code';
let db, u, c, as, rows;
const admin = async (q, p = []) => { await as(null); return rows(q, p); };
const code = async (who, id = null) => { await as(who); return (await rows('select client_daily_code($1) r', [id]))[0].r; };
const scan = async (who, t) => { await as(who); return (await rows('select scan_client_code($1) r', [t]))[0].r; };
const fixed = async (id) => (await admin('select qr_token q from clients where id=$1', [id]))[0].q;
before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await as(null);
  await db.exec("create or replace function fxa_private.require_scan(p_client_id uuid, p_type text) returns void language plpgsql stable security definer set search_path='' as $$begin if not public.fxa_can_conduct_session(p_client_id) then raise exception 'limited' using hint='client_limited'; end if; end;$$; create or replace function fxa_private.new_code(p_prefix text) returns text language sql set search_path='' as $$select p_prefix||upper(replace(gen_random_uuid()::text,'-',''))$$;");
  if (!(await rows("select 1 from pg_proc where proname='require_client'")).length) await db.exec("create function fxa_private.require_client() returns uuid language plpgsql stable security definer set search_path='' as $$declare v uuid; begin perform fxa_private.require_role(array['client']); select id into v from public.clients where profile_id=auth.uid(); if v is null then raise exception 'No client'; end if; return v; end;$$");
  await db.exec(read(M + F + '.sql')); await db.exec(read(M + F + '.sql'));
  await db.exec("update clients set status='active', qr_token=coalesce(qr_token, gen_random_uuid()::text)");
});
after(() => db.close());

test('the code stays the same all day and changes the next day', async () => {
  const one = await code('clientA'); assert.match(one.token, /^FXAD1\.[0-9A-F]{32}$/); assert.deepEqual(await code('clientA'), one);
  assert.deepEqual((await code('admin', c.A)).token, one.token, 'management opens the same one');
  assert.equal(await scan('ptA', one.token), await fixed(c.A)); assert.equal(await scan('ptA', ` ${one.token} `), await fixed(c.A), 'scanned as often as needed');
  await admin("update fxa_private.daily_codes set day=day-1 where client_id=$1", [c.A]);
  await assert.rejects(scan('ptA', one.token), (e) => /not today/.test(e.message) && e.hint === 'code_old');
  const two = await code('clientA'); assert.notEqual(two.token, one.token); assert.equal(await scan('ptA', two.token), await fixed(c.A));
  await assert.rejects(scan('ptA', one.token), /not today/, 'the old one stays dead');
});
test('the permanent code works only for clients without an app login', async () => {
  await assert.rejects(scan('ptA', await fixed(c.A)), /not today/);
  const [{ p }] = await admin('select profile_id p from clients where id=$1', [c.A]); const old = await fixed(c.A);
  await admin('update clients set profile_id=null where id=$1', [c.A]);
  assert.equal(await scan('ptA', old), old); assert.equal(await code('admin', c.A), null);
  await admin('update clients set profile_id=$2 where id=$1', [c.A, p]);
});
test('roles: clients only their own, coaches cannot open codes, strangers nothing', async () => {
  await assert.rejects(code('clientB', c.A), /denied/i); for (const who of ['ptA', 'ncA']) { await assert.rejects(code(who), /denied/i); await assert.rejects(code(who, c.A), /denied/i); }
  const { token } = await code('clientA');
  for (const who of ['clientA', 'manager', 'gone']) await assert.rejects(scan(who, token), /denied/i, who);
  await assert.rejects(scan('ptB', token), /limited/); await assert.rejects(scan('ptA', 'x'), /Invalid/); await assert.rejects(scan('ptA', null), /Invalid/);
  await as('ptA'); await assert.rejects(rows('select * from fxa_private.daily_codes'), /permission denied/);
  await admin("update clients set status='inactive' where id=$1", [c.A]); assert.equal(await code('admin', c.A), null);
});
test('rollback', async () => { await as(null); await db.exec(read(`supabase/rollback/${F}_down.sql`)); assert.equal((await rows("select to_regclass('fxa_private.daily_codes') t"))[0].t, null); });

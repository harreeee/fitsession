// A QR code that does not change every day, for the clients an admin chooses. Synthetic data only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270112100000_daily_client_code', X = '20270119200000_fixed_client_code';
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
  await db.exec(read(M + X + '.sql')); await db.exec(read(M + X + '.sql'));
  await db.exec("update clients set status='active', qr_token=coalesce(qr_token, gen_random_uuid()::text)");
});
after(() => db.close());

const set = async (who, id, on, renew = false) => { await as(who); return (await rows('select set_client_fixed_code($1,$2,$3) r', [id, on, renew]))[0].r; };
const tomorrow = () => admin('update fxa_private.daily_codes set day=day-1');

test('only the chosen client keeps one code; the day changes nothing for it, everyone else stays daily', async () => {
  const daily = await code('clientA'), other = await code('clientB'); assert.equal(daily.fixed, false);
  assert.equal(await set('admin', c.A, true), true);
  const one = await code('clientA'); assert.match(one.token, /^FXAF1\.[0-9A-F]{32}$/); assert.equal(one.fixed, true); assert.equal((await code('manager', c.A)).token, one.token);
  assert.equal(await scan('ptA', one.token), await fixed(c.A)); await tomorrow();
  assert.equal((await code('clientA')).token, one.token); assert.equal(await scan('ptA', one.token), await fixed(c.A));
  await assert.rejects(scan('ptA', daily.token), /not today/); const next = await code('clientB'); assert.notEqual(next.token, other.token); assert.match(next.token, /^FXAD1/);
  assert.notEqual(one.token, await fixed(c.A), 'the internal token is never shown'); await assert.rejects(scan('ptA', await fixed(c.A)), /not today/);
  await set('admin', c.A, true); assert.equal((await code('clientA')).token, one.token, 'turning it on twice keeps the code');
});
test('a new code kills the old one; turning it off goes back to the daily code', async () => {
  const old = (await code('clientA')).token; await set('admin', c.A, true, true); const now = (await code('clientA')).token;
  assert.notEqual(now, old); await assert.rejects(scan('ptA', old), /not today/); assert.equal(await scan('ptA', now), await fixed(c.A));
  assert.equal(await set('admin', c.A, false), false); await assert.rejects(scan('ptA', now), /not today/); assert.match((await code('clientA')).token, /^FXAD1/);
});
test('only an admin decides; scanning rules stay the same; a paused client has no code', async () => {
  for (const who of ['manager', 'ptA', 'ncA', 'clientA', 'gone']) await assert.rejects(set(who, c.A, true), /denied/i, who);
  await as('ptA'); await assert.rejects(rows('select * from fxa_private.fixed_codes'), /permission denied/); await assert.rejects(set('admin', '00000000-0000-0000-0000-000000000000', true), /not found/);
  await set('admin', c.A, true); const { token } = await code('clientA'); await assert.rejects(scan('ptB', token), /limited/); await assert.rejects(scan('clientA', token), /denied/i); await assert.rejects(scan('ptA', token.slice(0, -1)), /not today/);
  await admin("update clients set status='inactive' where id=$1", [c.A]); await assert.rejects(scan('ptA', token), /not today/); assert.equal(await code('admin', c.A), null); await admin("update clients set status='active' where id=$1", [c.A]);
});
test('rollback', async () => { const { token } = await code('clientA'); await as(null); await db.exec(read(`supabase/rollback/${X}_down.sql`)); assert.match((await code('clientA')).token, /^FXAD1/); await assert.rejects(scan('ptA', token), /Invalid/); });

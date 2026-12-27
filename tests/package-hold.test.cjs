// Holding a training package: nothing is used or booked, and the expiry moves by the days held. Synthetic data only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { withFoundation, read, M } = require('./with-foundation.cjs');
let db, u, c, as, rows, pkg;
const one = async (q, p) => (await rows(q, p))[0];
const day = async (n) => (await one("select ((now() at time zone 'America/Toronto')::date + $1::int)::text d", [n])).d;
const start = async (who, from = null, until = null, why = null) => { await as(who); return rows('select start_package_hold($1,$2,$3,$4)', [c.A, from, until, why]); };
const end = async (who, on = null) => { await as(who); return (await one('select end_package_hold($1,$2) r', [c.A, on])).r; };
const expiry = async () => { await as(null); return (await one('select expires_at::text e from session_packages where id=$1', [pkg])).e; };
before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await as(null);
  await db.exec(read(M + '20260908213400_package_expiry_admin_controls.sql'));
  await db.exec('create or replace function fxa_private.require_scan(uuid, text) returns void language sql as $$select$$; alter table clients add column if not exists session_mode text;');
  const live = read(M + '20261226200000_session_mode.sql');
  const at = live.indexOf('create or replace function public.fxa_preview_session');
  await db.exec('drop function if exists public.fxa_preview_session(text,text,text);' + live.slice(at, live.indexOf('$$;', at) + 3));
  for (const f of ['20270104100000_client_status_log', '20270104120000_package_hold']) { await db.exec(read(M + f + '.sql')); await db.exec(read(M + f + '.sql')); }
  await db.query("update clients set status='active'");
  pkg = (await one("insert into session_packages(client_id,package_name,total_sessions,used_sessions,remaining_sessions,status,starts_at,expires_at) values($1,'PT',20,5,15,'active',now()-interval '60 days',(now() at time zone 'America/Toronto')::date+30) returning id", [c.A])).id;
});
after(() => db.close());
test('only admin; dates must make sense; future bookings come first', async () => {
  for (const who of ['manager', 'ptA', 'clientA']) await assert.rejects(start(who), /Access denied/, who);
  await assert.rejects(start('admin', await day(1)), /HOLD_DATES/);
  await assert.rejects(start('admin', await day(-90)), /HOLD_DATES/);
  await assert.rejects(start('admin', null, await day(0)), /HOLD_DATES/);
  await assert.rejects(end('admin'), /HOLD_NONE/);
  await as(null);
  const b = (await one("insert into bookings(client_id,trainer_id,package_id,client_name,starts_at,ends_at,status) values($1,$2,$3,'A',now()+interval '1 day',now()+interval '25 hours','booked') returning id", [c.A, u.ptA, pkg])).id;
  await assert.rejects(start('admin'), /HOLD_BOOKED:1/);
  await as(null); await rows('delete from bookings where id=$1', [b]);
});
test('while held: no session used, no booking, scanning says why; renewing still works', async () => {
  const was = await expiry();
  await start('admin', await day(-10), await day(20), 'Du lịch');
  await assert.rejects(start('admin'), /HOLD_ALREADY/);
  await as(null);
  await assert.rejects(rows('update session_packages set remaining_sessions=remaining_sessions-1 where id=$1', [pkg]), /on hold/);
  await assert.rejects(rows("insert into bookings(client_id,trainer_id,client_name,starts_at,ends_at,status) values($1,$2,'A',now(),now()+interval '1 hour','booked')", [c.A, u.ptA]), /on hold/);
  await as('ptA'); await assert.rejects(rows("select fxa_preview_session('qa','training','success')"), /on hold/);
  await as(null); await rows('update session_packages set total_sessions=30, remaining_sessions=25 where id=$1', [pkg]);
  for (const [who, n] of [['clientA', 1], ['ptA', 1], ['clientB', 0]]) { await as(who); assert.equal((await rows('select * from package_holds')).length, n, who); }
  await as('admin'); await assert.rejects(rows('delete from package_holds'), /permission denied/);
  const r = await end('admin');
  assert.equal(r.days, 10);
  assert.equal(await expiry(), (await one('select ($1::date+10)::text d', [was])).d);
  const a = await one('select reason, changed_by from fxa_package_expiry_audit order by changed_at desc limit 1');
  assert.match(a.reason, /^Bảo lưu 10 ngày/); assert.equal(a.changed_by, u.admin);
  await rows('update session_packages set remaining_sessions=remaining_sessions-1 where id=$1', [pkg]);
});
test('the same days are not given twice; ending on the start day adds nothing', async () => {
  await assert.rejects(start('admin', await day(-5)), /HOLD_USED/);
  const was = await expiry();
  await start('admin');
  assert.equal((await end('admin')).days, 0);
  assert.equal(await expiry(), was);
});
test('rollback restores the scan check', async () => {
  await as(null);
  await db.exec(read('supabase/rollback/20270104120000_package_hold_down.sql'));
  assert.doesNotMatch((await one("select pg_get_functiondef('public.fxa_preview_session'::regproc) d")).d, /package_holds/);
});

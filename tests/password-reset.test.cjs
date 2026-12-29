// Forgotten password: codes by email or from staff. Synthetic data only.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const F = '20270114100000_password_reset';
let db, u, c, as, rows;
const q = async (sql, p = []) => { await as(null); return rows(sql, p); };
const one = async (sql, p) => (await q(sql, p))[0].r;
const MAIL = 'client.a@test.example';
const ask = (hash, { email = MAIL, ip = '1.1.1.1', can = true } = {}) => one('select password_ask($1,$2,$3,$4) r', [email, hash, ip, can]);
const take = (hash, { email = MAIL, ip = '1.1.1.1' } = {}) => one('select password_take_code($1,$2,$3) r', [email, hash, ip]);
const help = async (who) => { await as(who); return rows('select client_id from password_help_list()'); };
before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await as(null);
  await db.exec('create table if not exists auth.users(id uuid primary key, email text); insert into auth.users(id) select id from public.profiles on conflict do nothing; create table if not exists auth.sessions(id uuid default gen_random_uuid(), user_id uuid); alter table public.profiles add column if not exists deactivated_at timestamptz; alter table public.clients add column if not exists activation_code text;');
  await rows('update auth.users set email=$2 where id=$1', [u.clientA, 'Client.A@test.example']); await rows('update auth.users set email=$2 where id=$1', [u.ptA, 'pt@test.example']);
  await db.exec("update public.clients set status='active', activation_code='OLD'");
  await db.exec(read(M + F + '.sql')); await db.exec(read(M + F + '.sql'));
});
after(() => db.close());
beforeEach(() => q('delete from fxa_private.password_codes').then(() => q('delete from fxa_private.password_requests')).then(() => q('delete from fxa_private.password_log')));

test('old activation codes are gone only for clients who have an account', async () => {
  assert.equal(await one("select count(*)::int r from clients where profile_id is not null and activation_code is not null"), 0);
});
test('by email: right code once, then signed out everywhere', async () => {
  const sent = await ask('h1'); assert.equal(sent.email, 'Client.A@test.example'); await one('select password_emailed($1) r', [c.A]); assert.equal((await help('admin')).length, 0);
  await q('insert into auth.sessions(user_id) values($1),($2)', [u.clientA, u.ptA]);
  assert.equal((await take('bad')).state, 'wrong'); const ok = await take('h1'); assert.deepEqual([ok.state, ok.profile_id], ['ok', u.clientA]);
  assert.equal((await take('h1')).state, 'wrong', 'once');
  await one('select password_finish($1,true) r', [ok.id]);
  assert.deepEqual((await q('select user_id from auth.sessions')).map((r) => r.user_id), [u.ptA]);
});
test('a refused change gives the code back; a new email closes the earlier code; codes expire', async () => {
  await ask('h1'); let ok = await take('h1'); await one('select password_finish($1,false) r', [ok.id]); ok = await take('h1'); assert.equal(ok.state, 'ok');
  await ask('h2'); await ask('h3'); assert.equal((await take('h2')).state, 'wrong');
  await q("update fxa_private.password_codes set expires_at=now()-interval '1 second'"); assert.equal((await take('h3')).state, 'wrong');
});
test('five wrong tries close the code; one address cannot keep guessing or asking', async () => {
  await ask('h1'); for (let i = 0; i < 5; i += 1) await take('bad'); assert.equal((await take('h1')).state, 'wrong');
  for (let i = 0; i < 20; i += 1) await take('bad', { email: `x${i}@test.example`, ip: '2.2.2.2' });
  assert.equal((await take('h1', { ip: '2.2.2.2' })).state, 'locked');
  assert.ok(await ask('h2')); assert.ok(await ask('h3')); assert.equal(await ask('h4'), null, 'three emails an hour'); assert.equal((await take('h3')).state, 'ok', 'the last email still works');
});
test('unknown, staff and paused accounts: nothing is created', async () => {
  assert.equal(await ask('h', { email: 'nobody@test.example' }), null); assert.equal(await ask('h', { email: 'pt@test.example' }), null);
  await q("update clients set status='inactive' where id=$1", [c.A]); assert.equal(await ask('h'), null); await assert.rejects(one('select password_staff_code($1,$2,$3) r', [u.admin, c.A, 'h']), /no active app account/);
  await q("update clients set status='active' where id=$1", [c.A]); assert.equal(await one('select count(*)::int r from fxa_private.password_codes'), 0);
});
test('without email the request waits for staff; their code works and clears it', async () => {
  assert.equal(await ask('h', { can: false }), null); assert.deepEqual((await help('manager')).map((r) => r.client_id), [c.A]);
  for (const who of ['ptA', 'ncA', 'clientA']) await assert.rejects(help(who), /denied/i);
  for (const who of ['ptA', 'ncA', 'clientA']) await assert.rejects(one('select password_staff_code($1,$2,$3) r', [u[who], c.A, 's']), /denied/i);
  const made = await one('select password_staff_code($1,$2,$3) r', [u.admin, c.A, 's1']); assert.equal(made.email, 'Client.A@test.example'); assert.equal((await help('admin')).length, 0);
  await ask('e1'); assert.equal((await take('s1')).state, 'ok', 'asking again does not break the code from staff');
  assert.deepEqual(await q("select staff_id from fxa_private.password_log where event='staff_code'"), [{ staff_id: u.admin }]);
});
test('signed-in people cannot call the server functions or read the codes', async () => {
  for (const who of ['admin', 'ptA', 'clientA']) {
    await as(who);
    await assert.rejects(rows("select password_take_code('a','b','c')"), /permission denied/); await assert.rejects(rows("select password_ask('a','b','c',true)"), /permission denied/); await assert.rejects(rows('select password_finish(gen_random_uuid(),true)'), /permission denied/); await assert.rejects(rows('select * from fxa_private.password_codes'), /permission denied/);
  }
});
test('rollback', async () => { await as(null); await db.exec(read(`supabase/rollback/${F}_down.sql`)); assert.equal(await one("select to_regclass('fxa_private.password_codes') r"), null); });

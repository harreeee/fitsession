// The code on the studio wall: clients send, only admins read. Synthetic data only.
require('./register.cjs');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const { studioLink, studioToken } = require('../lib/studioCode.ts');
const N = '20270123100000_studio_feedback';
let db, c, as, rows, code;
const id = () => crypto.randomUUID();
const one = async (who, q, p = []) => { await as(who); return Object.values((await rows(q, p))[0] || {})[0]; };
const send = (who, { key = id(), token = code, kind = 'compliment', stars = null, text = 'Great coach' } = {}) => one(who, 'select send_studio_feedback($1,$2,$3,$4,$5)', [key, token, kind, stars, text]);
const count = async (who) => Number(await one(who, 'select count(*) from studio_feedback'));
before(async () => {
  ({ db, c, as, rows } = await withFoundation());
  await as(null);
  await db.exec("create or replace function fxa_private.require_client() returns uuid language plpgsql stable security definer set search_path='' as $$declare v uuid; begin perform fxa_private.require_role(array['client']); select id into v from public.clients where profile_id=auth.uid(); if v is null then raise exception 'No client'; end if; return v; end;$$");
  await db.exec(read(M + N + '.sql'));
});
after(() => db.close());

test('only an admin makes the code, and a new one ends the old one', async () => {
  for (const who of ['clientA', 'ptA', 'ncA', 'manager']) await assert.rejects(one(who, 'select new_studio_code()'), /denied/i, who);
  const old = await one('admin', 'select new_studio_code()'); code = await one('admin', 'select new_studio_code()');
  assert.notEqual(old, code); assert.equal(await one('clientA', 'select studio_code_works($1)', [old]), false); assert.equal(await one('clientA', 'select studio_code_works($1)', [code]), true);
  await assert.rejects(send('clientA', { token: old }), /CODE_OLD/); await assert.rejects(send('clientA', { token: null }), /CODE_OLD/);
});
test('a client sends each kind once; the client is taken from the login', async () => {
  const key = id(); await send('clientA', { key }); await send('clientA', { key });
  await send('clientA', { kind: 'review', stars: 4, text: null }); await send('clientB', { kind: 'complaint', stars: 5, text: 'Too loud' }); await send('clientB', { kind: 'report', text: 'Broken cable' });
  assert.equal(await count('admin'), 4);
  await as('admin'); const got = await rows('select client_id, kind, rating from studio_feedback order by kind');
  assert.deepEqual(got, [{ client_id: c.B, kind: 'complaint', rating: null }, { client_id: c.A, kind: 'compliment', rating: null }, { client_id: c.B, kind: 'report', rating: null }, { client_id: c.A, kind: 'review', rating: 4 }]);
  await assert.rejects(send('clientA', { kind: 'review', stars: null }), /RATING_NEEDED/); await assert.rejects(send('clientA', { kind: 'review', stars: 6 }), /RATING_NEEDED/);
  await assert.rejects(send('clientA', { text: '  ' }), /MESSAGE_NEEDED/); await assert.rejects(send('clientA', { kind: 'other' }), /KIND_INVALID/); await assert.rejects(send('clientA', { text: 'x'.repeat(2001) }), /MESSAGE_LONG/);
  for (const who of ['ptA', 'admin']) await assert.rejects(send(who), /denied/i);
});
test('nobody but admins reads or changes it', async () => {
  for (const who of ['clientA', 'clientB', 'ptA', 'ncA', 'manager']) {
    assert.equal(await count(who), 0, who); assert.equal(Number(await one(who, 'select count(*) from studio_codes')), 0, who);
    await assert.rejects(one(who, 'select handle_studio_feedback((select gen_random_uuid()), true, null)'), /denied/i, who);
  }
  await as('clientA'); await assert.rejects(rows("insert into studio_feedback(id,client_id,kind,message) values(gen_random_uuid(),$1,'report','x')", [c.B]), /permission denied/);
  await as('admin'); await assert.rejects(rows('delete from studio_feedback'), /permission denied/);
  const [{ id: first }] = await rows('select id from studio_feedback limit 1');
  await one('admin', 'select handle_studio_feedback($1,true,$2)', [first, 'Called']); await as('admin');
  assert.deepEqual(await rows('select status, admin_note, handled_at is not null t from studio_feedback where id=$1', [first]), [{ status: 'handled', admin_note: 'Called', t: true }]);
  await one('admin', 'select handle_studio_feedback($1,false,null)', [first]); assert.equal(await one('admin', 'select status from studio_feedback where id=$1', [first]), 'new');
});
test('ten a day at most', async () => {
  for (let i = 0; i < 8; i++) await send('clientA'); await assert.rejects(send('clientA'), /TOO_MANY/); await send('clientB');
});
test('only our own address counts as the wall code', () => {
  const t = 'a'.repeat(32); assert.equal(studioToken(studioLink(t)), t); assert.equal(studioToken(`https://fxafitness.app/client/feedback?code=${t}`), t);
  for (const bad of [`https://evil.app/client/feedback?code=${t}`, `https://fxafitness.app.evil.com/client/feedback?code=${t}`, `https://www.fxafitness.app/client?code=${t}`, 'FXA:123', studioLink('../admin')]) assert.equal(studioToken(bad), null, bad);
});
test('undo and apply again', async () => { await as(null); await db.exec(read(`supabase/rollback/${N}_down.sql`)); await db.exec(read(M + N + '.sql')); assert.equal(await count('admin'), 0); });

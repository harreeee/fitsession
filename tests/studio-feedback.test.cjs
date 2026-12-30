// The code on the studio wall: anyone who scans it can write, without a login; only admins read. Synthetic data only.
require('./register.cjs');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
const { studioLink, isStudioToken, sendFeedback, sendError } = require('../lib/studioCode.ts');
const FIRST = '20270123100000_studio_feedback', N = '20270124100000_public_studio_feedback';
let db, as, rows, code;
const id = () => crypto.randomUUID();
const one = async (who, q, p = []) => { await as(who); return Object.values((await rows(q, p))[0] || {})[0]; };
const visitor = async () => { await as(null); await db.exec("select set_config('request.jwt.claim.sub','',false); set role anon"); };
const send = async ({ key = id(), token = code, kind = 'compliment', stars = null, text = 'Great coach', contact = null } = {}) => { await visitor(); return rows('select send_studio_feedback($1,$2,$3,$4,$5,$6)', [key, token, kind, stars, text, contact]); };
const count = async (who) => Number(await one(who, 'select count(*) from studio_feedback'));
before(async () => {
  ({ db, as, rows } = await withFoundation());
  await as(null);
  await db.exec("create or replace function fxa_private.require_client() returns uuid language plpgsql stable security definer set search_path='' as $$begin return fxa_private.require_role(array['client']); end;$$");
  await db.exec(read(M + FIRST + '.sql')); await db.exec(read(M + N + '.sql'));
});
after(async () => { await as(null); await db.close(); });

test('only an admin makes the code, and a new one ends the old one', async () => {
  for (const who of ['clientA', 'ptA', 'ncA', 'manager']) await assert.rejects(one(who, 'select new_studio_code()'), /denied/i, who);
  await visitor(); await assert.rejects(rows('select new_studio_code()'), /permission denied/);
  const old = await one('admin', 'select new_studio_code()'); code = await one('admin', 'select new_studio_code()');
  assert.notEqual(old, code); await assert.rejects(send({ token: old }), /CODE_OLD/); await assert.rejects(send({ token: null }), /CODE_OLD/);
});
test('anyone with the code sends without a login, once per key, and only what they wrote is kept', async () => {
  const key = id(); await send({ key }); await send({ key });
  await send({ kind: 'review', stars: 4, text: null, contact: '  An 416-555-0100 ' }); await send({ kind: 'complaint', stars: 5, text: 'Too loud' }); await send({ kind: 'report', text: 'Broken cable' });
  await as('admin');
  assert.deepEqual(await rows('select kind, rating, contact from studio_feedback order by kind'), [{ kind: 'complaint', rating: null, contact: null }, { kind: 'compliment', rating: null, contact: null }, { kind: 'report', rating: null, contact: null }, { kind: 'review', rating: 4, contact: 'An 416-555-0100' }]);
  await as(null); assert.deepEqual((await rows("select column_name c from information_schema.columns where table_name='studio_feedback' order by 1")).map((r) => r.c), ['admin_note', 'contact', 'created_at', 'handled_at', 'handled_by', 'id', 'kind', 'message', 'rating', 'status'], 'nothing that names a sender');
  await assert.rejects(send({ kind: 'review' }), /RATING_NEEDED/); await assert.rejects(send({ kind: 'review', stars: 6 }), /RATING_NEEDED/); await assert.rejects(send({ text: '  ' }), /MESSAGE_NEEDED/);
  await assert.rejects(send({ kind: 'other' }), /KIND_INVALID/); await assert.rejects(send({ text: 'x'.repeat(2001) }), /MESSAGE_LONG/); await assert.rejects(send({ contact: 'x'.repeat(201) }), /MESSAGE_LONG/);
});
test('nobody but admins reads or changes it', async () => {
  for (const who of ['clientA', 'clientB', 'ptA', 'ncA', 'manager']) {
    assert.equal(await count(who), 0, who); assert.equal(Number(await one(who, 'select count(*) from studio_codes')), 0, who);
    await assert.rejects(one(who, 'select handle_studio_feedback(gen_random_uuid(), true, null)'), /denied/i, who);
  }
  await visitor();
  for (const q of ['select * from studio_feedback', 'select * from studio_codes', "insert into studio_feedback(id,kind,message) values(gen_random_uuid(),'report','x')", 'select handle_studio_feedback(gen_random_uuid(), true, null)']) await assert.rejects(rows(q), /permission denied/, q);
  await as('admin'); const [{ id: first }] = await rows('select id from studio_feedback limit 1');
  await one('admin', 'select handle_studio_feedback($1,true,$2)', [first, 'Fixed']); assert.equal(await one('admin', 'select status from studio_feedback where id=$1', [first]), 'handled');
});
test('a flood stops at 40 an hour', async () => {
  for (let i = 0; i < 36; i++) await send(); await assert.rejects(send(), /TOO_MANY/); assert.equal(await count('admin'), 40);
});
test('the page sends without the login of the phone', async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://db'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
  const seen = []; const real = global.fetch;
  global.fetch = async (url, init) => { seen.push([url, init]); return { ok: true, text: async () => '' }; };
  assert.equal(await sendFeedback({ id: 'a', code: 'b', kind: 'report', rating: null, message: 'x', contact: null }), null);
  assert.equal(seen[0][1].headers.Authorization, 'Bearer anon-key'); assert.equal(seen[0][1].credentials, 'omit');
  global.fetch = async () => { throw new Error('offline'); }; assert.equal(await sendFeedback({}), 'voice.failed'); global.fetch = real;
  assert.equal(sendError('{"message":"CODE_OLD"}'), 'voice.codeOld'); const t = 'a'.repeat(32); assert.equal(studioLink(t), `https://www.fxafitness.app/feedback?code=${t}`); assert.equal(isStudioToken(t), true); assert.equal(isStudioToken('../x'), false);
});
test('undo and apply again only while empty', async () => {
  await as(null); await assert.rejects(db.exec(read(`supabase/rollback/${N}_down.sql`)), /not empty/); await db.exec('rollback'); await db.exec('delete from studio_feedback');
  await db.exec(read(`supabase/rollback/${N}_down.sql`)); await db.exec(read(M + N + '.sql')); await send(); assert.equal(await count('admin'), 1);
});

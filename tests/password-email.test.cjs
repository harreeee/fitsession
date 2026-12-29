// The code email and the keyed hash. No network: fetch is replaced.
require('./register.cjs');
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { sendCodeEmail, hashCode, newResetCode, newActivationCode } = require('../lib/passwordReset.ts');
const realFetch = global.fetch;
afterEach(() => { global.fetch = realFetch; delete process.env.RESEND_API_KEY; });

test('codes: six digits, readable activation codes, a hash that needs the server key', () => {
  for (let i = 0; i < 50; i += 1) { assert.match(newResetCode(), /^\d{6}$/); assert.match(newActivationCode(), /^[A-HJKMNP-Z2-9]{8}$/); }
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'a'; const one = hashCode('123456'); assert.equal(one, hashCode('123456')); assert.notEqual(one, hashCode('123457'));
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'b'; assert.notEqual(one, hashCode('123456'));
});
test('email: not set up, sent, refused, unreachable', async () => {
  let calls = []; global.fetch = async (url, init) => { calls.push([url, JSON.parse(init.body)]); return { ok: true, status: 200 }; };
  const input = { to: 'a@test.example', code: '012345', kind: 'reset' };
  assert.equal(await sendCodeEmail(input), false); assert.equal(calls.length, 0);
  process.env.RESEND_API_KEY = 'k'; assert.equal(await sendCodeEmail(input), true);
  const [url, mail] = calls[0]; assert.equal(url, 'https://api.resend.com/emails'); assert.equal(mail.to, 'a@test.example');
  for (const body of [mail.text, mail.html]) { assert.match(body, /012345/); assert.match(body, /\/client\/forgot\?code=1/); assert.match(body, /15 phút/); assert.doesNotMatch(body, /undefined/); }
  assert.doesNotMatch(mail.subject, /012345/);
  await sendCodeEmail({ ...input, kind: 'activate', code: 'ABCD2345' }); assert.match(calls[1][1].text, /\/client\/activate/); assert.doesNotMatch(calls[1][1].text, /15 phút/);
  const quiet = console.error; console.error = () => {};
  global.fetch = async () => ({ ok: false, status: 403 }); assert.equal(await sendCodeEmail(input), false);
  global.fetch = async () => { throw new Error('offline'); }; assert.equal(await sendCodeEmail(input), false); console.error = quiet;
});

// Session feedback and surveys sent by management. Synthetic data only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');

const FILES = ['20261207120000_client_surveys.sql', '20261222130000_survey_checkin_cycle.sql', '20261228100000_feedback_and_surveys.sql'];
let db, u, c, as, rows, s1, sB, sOld, sMissed;
const root = async (q, p) => { await as(null); return rows(q, p); };
const call = async (sql, p = []) => Object.values((await rows(`select ${sql} as r`, p))[0])[0];
const session = async (client, staff, status, days) => (await root("insert into session_history(client_id,trainer_id,session_type,status,created_at) values($1,$2,'training',$3,now()-make_interval(days=>$4)) returning id", [client, staff, status, days]))[0].id;
const Q = [
  { type: 'stars', text: 'Buổi tập thế nào?', required: true },
  { type: 'score', text: 'Giới thiệu FxA?' },
  { type: 'choice', text: 'Giờ nào?', options: ['Sáng', 'Tối'] },
  { type: 'text', text: 'Góp ý' },
];
const send = (id, survey = {}, everyone = true, ids = []) => call('send_survey($1,$2,$3,$4)', [id, JSON.stringify({ title: 'Khảo sát', questions: Q, ...survey }), everyone, ids]);
const answer = (id, a, contact = false) => call('submit_survey($1,$2,$3)', [id, JSON.stringify(a), contact]);

before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  for (const f of FILES) await db.exec(read(M + f));
  await db.exec(read(M + FILES[2])); // Running it twice changes nothing.
  await root("update clients set status='active'");
  s1 = await session(c.A, u.ptA, 'success', 1);
  sB = await session(c.B, u.ptB, 'success', 1);
  sOld = await session(c.A, u.ptA, 'success', 20);
  sMissed = await session(c.A, u.ptA, 'no_show', 2);
});
after(() => db.close());

test('client sees only their own recent sessions and rates them; feedback can be changed', async () => {
  await as('clientA');
  assert.deepEqual((await call('my_feedback()')).sessions.map((s) => s.id), [s1]);
  await call('submit_session_feedback($1,5,$2,$3)', [s1, ['guidance'], 'Rất tốt']);
  await call('submit_session_feedback($1,4)', [s1]);
  assert.equal((await call('my_feedback()')).sessions[0].rating, 4);
  assert.equal((await root('select * from session_feedback')).length, 1);
  assert.equal((await root('select * from survey_red_flags')).length, 0);
});

test('other people\'s, old and missed sessions are refused, as are wrong values and other roles', async () => {
  await as('clientA');
  for (const id of [sB, sMissed]) await assert.rejects(call('submit_session_feedback($1,5)', [id]), /not found/);
  await assert.rejects(call('submit_session_feedback($1,5)', [sOld]), /14 days/);
  await assert.rejects(call('submit_session_feedback($1,6)', [s1]), /1 to 5/);
  await assert.rejects(call('submit_session_feedback($1,5,$2)', [s1, ['nonsense']]), /check constraint/);
  for (const who of ['ptA', 'admin']) { await as(who); await assert.rejects(call('submit_session_feedback($1,5)', [s1]), /Access denied/); }
});

test('low rating, pain or a contact request opens one case, and changes nothing else', async () => {
  const before = await root('select count(*)::int n from session_history');
  await as('clientA');
  await call('submit_session_feedback($1,2,$2,$3,true)', [s1, ['pain'], 'Đau gối']);
  await call('submit_session_feedback($1,1,$2,$3,true)', [s1, ['pain'], 'Đau gối trái']);
  const flags = await root('select * from survey_red_flags');
  assert.equal(flags.length, 1);
  assert.deepEqual([flags[0].reasons, flags[0].detail, flags[0].trainer_id], [['feedback_low', 'safety_concern', 'contact_request'], 'Đau gối trái', u.ptA]);
  await as('manager'); await call('resolve_survey_red_flag($1,$2)', [flags[0].id, 'Đã gọi']);
  await as('clientA'); await call('submit_session_feedback($1,1,$2,$3,true)', [s1, ['pain'], 'Đau gối trái']);
  assert.equal((await root("select * from survey_red_flags where status <> 'resolved'")).length, 0);
  assert.deepEqual(await root('select count(*)::int n from session_history'), before);
});

test('coach sees the average and approved comments only; a changed comment needs approval again', async () => {
  await as('ptA');
  assert.equal((await rows('select * from session_feedback')).length, 0);
  let card = await call('get_my_trainer_feedback()');
  assert.deepEqual([card.reviews, Number(card.session_rating_avg), card.approved_comments.length], [1, 1, 0]);
  await assert.rejects(call('set_feedback_visibility($1,true)', [s1]), /Access denied/);
  await as('admin'); await call('set_feedback_visibility($1,true)', [s1]);
  assert.equal((await rows('select * from session_feedback')).length, 1);
  await as('ptA'); assert.equal((await call('get_my_trainer_feedback()')).approved_comments[0].text, 'Đau gối trái');
  await as('clientA'); await call('submit_session_feedback($1,3,$2,$3)', [s1, [], 'Chữ khác']);
  await as('ptA'); assert.equal((await call('get_my_trainer_feedback()')).approved_comments.length, 0);
});

const all = crypto.randomUUID(), one = crypto.randomUUID(), anon = crypto.randomUUID();
test('send to everyone or to chosen clients; pressing twice sends once', async () => {
  for (const who of ['ptA', 'ncA', 'clientA']) { await as(who); await assert.rejects(send(crypto.randomUUID()), /Access denied/); }
  await as('manager');
  assert.equal((await send(all)).sent, 2);
  assert.equal((await send(all)).sent, 2);
  assert.equal((await send(one, {}, false, [c.A])).sent, 1);
  assert.equal((await rows('select * from survey_list()')).length, 2);
  await assert.rejects(send(crypto.randomUUID(), {}, false, []), /at least one/);
  await as('clientB'); assert.deepEqual((await call('my_feedback()')).surveys.map((s) => s.id), [all]);
  await assert.rejects(answer(one, [5, null, null, null]), /closed or already/);
});

test('inactive clients and clients without a login get nothing', async () => {
  await root("update clients set status='inactive' where id=$1", [c.B]);
  await as('admin');
  await assert.rejects(send(crypto.randomUUID(), {}, false, [c.B]), /at least one/);
  await root("update clients set status='active', profile_id=null where id=$1", [c.B]);
  await as('admin'); assert.equal((await send(crypto.randomUUID(), { title: 'Chỉ A' })).sent, 1);
  await root('update clients set profile_id=$2 where id=$1', [c.B, u.clientB]);
});

test('badly formed questions are refused', async () => {
  await as('admin');
  for (const questions of [null, [], {}, [{ type: 'x', text: 'a' }], [{ type: 'stars' }], [{ type: 'choice', text: 'a' }], [{ type: 'choice', text: 'a', options: ['1'] }],
    [{ type: 'choice', text: 'a', options: ['1', '2'], options_en: ['1'] }], Array(16).fill(Q[0])]) {
    await assert.rejects(send(crypto.randomUUID(), { questions }), /question|options|survey needs/i, JSON.stringify(questions));
  }
  await assert.rejects(send(crypto.randomUUID(), { title: ' ' }), /check constraint/);
  await assert.rejects(send(crypto.randomUUID(), { closes_on: '2020-01-01' }), /past/);
});

test('answers are checked, count once, earn a point and open a case when low', async () => {
  await as('clientA');
  for (const bad of [null, [], [5], [6, null, null, null], [0, null, null, null], [null, 5, null, null], ['5', null, null, null], [5, 11, null, null], [5, null, 2, null], [5, null, null, 'x'.repeat(1001)], [5, null, null, 7], [4.5, null, null, null]]) {
    await assert.rejects(answer(all, bad), /answer/i, JSON.stringify(bad));
  }
  const r = await answer(all, [2, 9, 1, 'ổn'], true);
  assert.deepEqual([r.has_case, Number(r.points)], [true, 1]);
  await assert.rejects(answer(all, [5, null, null, null]), /already answered/);
  const flag = (await root('select * from survey_red_flags where sent_survey_id=$1', [all]))[0];
  assert.deepEqual([flag.reasons, flag.client_id], [['survey_low', 'contact_request'], c.A]);
  await as('admin');
  const res = await call('survey_results($1)', [all]);
  assert.deepEqual([res.answered, res.responses[0].client_name, res.responses[0].answers, res.waiting], [1, 'A', [2, 9, 1, 'ổn'], ['B']]);
  await as('ptA'); await assert.rejects(call('survey_results($1)', [all]), /Access denied/);
});

test('an anonymous survey never shows who answered, and holds back the first two answers', async () => {
  const more = [];
  for (let i = 0; i < 2; i++) {
    const [p, k] = [crypto.randomUUID(), crypto.randomUUID()];
    u['extra' + i] = p; more.push('extra' + i);
    await root("insert into profiles(id,role,full_name) values($1,'client','x')", [p]);
    await root("insert into clients(id,profile_id,full_name,qr_token,status) values($1,$2,$3,$3,'active')", [k, p, 'x' + i]);
  }
  await as('admin'); await send(anon, { anonymous: true });
  for (const who of ['clientA', 'clientB']) { await as(who); assert.equal((await answer(anon, [1, 0, null, 'bí mật'], true)).has_case, false); }
  await as('admin');
  let res = await call('survey_results($1)', [anon]);
  assert.deepEqual([res.held_back, res.responses, res.waiting], [true, [], []]);
  await as(more[0]); await answer(anon, [5, null, null, null]);
  await as('admin'); res = await call('survey_results($1)', [anon]);
  assert.equal(res.responses.length, 3);
  assert.ok(res.responses.every((r) => Object.keys(r).join() === 'answers'));
  assert.ok((await root('select client_id, wants_contact from survey_responses where survey_id=$1', [anon])).every((r) => r.client_id === null && !r.wants_contact));
  for (const table of ['surveys', 'survey_invites', 'survey_responses']) { await as('admin'); await assert.rejects(rows(`select * from ${table}`), /permission denied/); }
});

test('a closed or ended survey disappears for clients and takes no answers', async () => {
  await as('admin'); await call('close_survey($1)', [one]);
  await as('clientA');
  assert.ok(!(await call('my_feedback()')).surveys.some((s) => s.id === one));
  await assert.rejects(answer(one, [5, null, null, null]), /closed/);
  await root("update surveys set closes_on = current_date - 3 where id=$1", [all]);
  await as('clientB'); await assert.rejects(answer(all, [5, null, null, null]), /closed/);
});

test('only management reads ratings: coaches get no average and no comment', async () => {
  const f = '20270111100000_ratings_for_management_only';
  await as(null); await db.exec(read(M + f + '.sql')); await db.exec(read(M + f + '.sql'));
  for (const who of ['ptA', 'ncA', 'clientA', 'admin']) {
    await as(who);
    await assert.rejects(call('get_my_trainer_feedback()'), /permission denied/, who);
    await assert.rejects(call('set_feedback_visibility($1,true)', [s1]), /permission denied/, who);
  }
  await as('ptA'); assert.equal((await rows('select * from session_feedback')).length, 0);
  await as('admin'); assert.ok((await rows('select * from session_feedback')).length > 0);
  await as('clientA'); await call('submit_session_feedback($1,5,$2,$3)', [s1, [], 'Tốt']); assert.equal((await call('my_feedback()')).sessions.find((x) => x.id === s1).rating, 5);
  await as(null); await db.exec(read(`supabase/rollback/${f}_down.sql`));
  await as('ptA'); assert.ok(await call('get_my_trainer_feedback()'));
});
test('rollback removes everything and the old card works again', async () => {
  await as(null); await db.exec(read('supabase/rollback/20261228100000_feedback_and_surveys_down.sql'));
  assert.equal((await rows("select to_regclass('public.session_feedback') a"))[0].a, null);
  await as('ptA'); assert.equal((await call('get_my_trainer_feedback()')).reviews, 0);
});

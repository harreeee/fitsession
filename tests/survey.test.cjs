// Isolated tests for the 2-week client check-in (spec H), synthetic data only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');

let db;
const u = {
  admin: crypto.randomUUID(),
  manager: crypto.randomUUID(),
  pt: crypto.randomUUID(),
  coach: crypto.randomUUID(),
  client: crypto.randomUUID(),
  client2: crypto.randomUUID(),
};
const c1 = crypto.randomUUID();
const c2 = crypto.randomUUID();

async function root() {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub','',false)");
}
async function actor(id) {
  await root();
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  await db.exec('set role authenticated');
}
async function scalar(q, p = []) {
  return (await db.query(q, p)).rows[0]?.v;
}
async function rpc(name, args = {}) {
  const keys = Object.keys(args);
  const sql = `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(',')}) as v`;
  return scalar(sql, keys.map((k) => (args[k] !== null && typeof args[k] === 'object' && !Array.isArray(args[k]) ? JSON.stringify(args[k]) : args[k])));
}
async function addSessions(clientId, staffId, count, daysAgo, type = 'training') {
  await root();
  for (let i = 0; i < count; i++) {
    await db.query(
      "insert into session_history(client_id,trainer_id,session_type,status,created_at) values($1,$2,$3,'success',now()-make_interval(days=>$4) + make_interval(mins=>$5))",
      [clientId, staffId, type, daysAgo, i],
    );
  }
}
const good = {
  p_anonymous: false, p_q1_rating: 5, p_q1_options: ['clear_goals'], p_q2_rating: 5, p_q2_options: [],
  p_q3_rating: 5, p_q3_options: [], p_q4_score: 9, p_q4_options: [], p_q5_text: 'Great sessions', p_language: 'vi',
};

before(async () => {
  db = new PGlite();
  await db.exec(fs.readFileSync('tests/base-schema.sql', 'utf8'));
  await db.exec("create or replace function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;");
  await db.exec(fs.readFileSync('supabase/migrations/20260907202306_core_booking_repair.sql', 'utf8'));
  await db.exec("create or replace function public.current_user_role() returns text language sql stable security definer set search_path='' as $$select role from public.profiles where id=auth.uid()$$;");
  await db.exec(fs.readFileSync('supabase/migrations/20261207120000_client_surveys.sql', 'utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/20261222130000_survey_checkin_cycle.sql', 'utf8'));
  const roles = { admin: 'admin', manager: 'manager', pt: 'trainer', coach: 'nutrition_coach', client: 'client', client2: 'client' };
  for (const [k, id] of Object.entries(u)) await db.query('insert into profiles(id,role,full_name)values($1,$2,$3)', [id, roles[k], k]);
  await db.query("insert into clients(id,profile_id,full_name,qr_token,assigned_trainer_id,assigned_nutrition_coach_id)values($1,$2,'Client A','qr-a',$3,$4),($5,$6,'Client B','qr-b',$3,null)", [c1, u.client, u.pt, u.coach, c2, u.client2]);
});
after(async () => { await db?.close(); });

test('not due with fewer than 6 sessions in 14 days', async () => {
  await addSessions(c1, u.pt, 5, 15);
  await actor(u.client);
  const s = await rpc('get_client_survey_status');
  assert.equal(s.eligible, false);
  assert.equal(s.reason, 'not_due_yet');
  await assert.rejects(rpc('submit_client_survey', good), /not due/);
});

test('due after 14 days and 6 sessions (training + nutrition count)', async () => {
  await addSessions(c1, u.coach, 1, 3, 'nutrition_follow_up');
  await actor(u.client);
  const s = await rpc('get_client_survey_status');
  assert.equal(s.eligible, true);
  assert.equal(s.sessions_in_period, 6);
});

test('sparse client is due after 21 days with 3 sessions', async () => {
  await addSessions(c2, u.coach, 3, 22);
  await actor(u.client2);
  assert.equal((await rpc('get_client_survey_status')).eligible, true);
});

test('invalid rating is rejected', async () => {
  await actor(u.client);
  await assert.rejects(rpc('submit_client_survey', { ...good, p_q1_rating: 6 }), /questions 1 to 4/);
});

let surveyId;
test('client submits check-in linked to period, staff and last session; no balance change', async () => {
  await root();
  const balanceBefore = await scalar('select count(*)::int as v from session_history');
  await actor(u.client);
  const r = await rpc('submit_client_survey', { ...good, p_wants_contact: true });
  surveyId = r.survey_id;
  assert.ok(surveyId);
  await root();
  const row = (await db.query('select * from client_surveys where id=$1', [surveyId])).rows[0];
  assert.equal(row.trainer_id, u.pt);
  assert.equal(row.nutrition_coach_id, u.coach);
  assert.equal(row.sessions_in_period, 6);
  assert.ok(row.last_session_id);
  assert.equal(await scalar('select count(*)::int as v from session_history'), balanceBefore);
});

test('second submission for the same period is rejected', async () => {
  await actor(u.client);
  await assert.rejects(rpc('submit_client_survey', good), /not due/);
  await root();
  await assert.rejects(
    db.query("insert into client_surveys(client_id,q2_rating,q4_score,q1_rating,q3_rating,last_session_id) select client_id,5,9,5,5,last_session_id from client_surveys where id=$1", [surveyId]),
    /unique|duplicate/i,
  );
});

test('contact request creates a new case', async () => {
  await root();
  const flag = (await db.query('select * from survey_red_flags where survey_id=$1', [surveyId])).rows[0];
  assert.equal(flag.status, 'new');
  assert.ok(flag.reasons.includes('contact_request'));
});

test('client reads only their own history', async () => {
  await actor(u.client);
  const mine = await rpc('get_my_survey_history');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].wants_contact, true);
  await actor(u.client2);
  assert.equal((await rpc('get_my_survey_history')).length, 0);
  await assert.rejects(db.query('select * from client_surveys'), /permission|denied/i).catch(async () => {
    assert.equal((await db.query('select * from client_surveys')).rows.length, 0);
  });
});

test('low rating with safety concern creates a case for the coach who trained online', async () => {
  await actor(u.client2);
  const r = await rpc('submit_client_survey', { ...good, p_q1_rating: 1, p_q1_options: ['trainer_not_focused'], p_safety_concern: true });
  await root();
  const row = (await db.query('select trainer_id from client_surveys where id=$1', [r.survey_id])).rows[0];
  assert.equal(row.trainer_id, u.pt, 'assigned trainer wins over older coach sessions');
  const flag = (await db.query('select reasons from survey_red_flags where survey_id=$1', [r.survey_id])).rows[0];
  assert.ok(flag.reasons.includes('q1_low'));
  assert.ok(flag.reasons.includes('safety_concern'));
});

let caseId;
test('case moves new -> assigned -> in_progress -> resolved; trainer cannot manage cases', async () => {
  await root();
  caseId = await scalar("select id as v from survey_red_flags where 'safety_concern' = any(reasons) limit 1");
  await actor(u.pt);
  await assert.rejects(rpc('assign_survey_red_flag', { p_flag_id: caseId, p_assignee: u.pt }), /Access denied/);
  await actor(u.manager);
  await rpc('assign_survey_red_flag', { p_flag_id: caseId, p_assignee: u.manager });
  await root();
  assert.equal(await scalar('select status as v from survey_red_flags where id=$1', [caseId]), 'assigned');
  await actor(u.manager);
  await rpc('start_survey_red_flag', { p_flag_id: caseId });
  await assert.rejects(rpc('resolve_survey_red_flag', { p_flag_id: caseId, p_note: '' }), /note/);
  await rpc('resolve_survey_red_flag', { p_flag_id: caseId, p_note: 'Called client, adjusted program' });
  await root();
  const row = (await db.query('select status,resolved_by,resolution_note from survey_red_flags where id=$1', [caseId])).rows[0];
  assert.equal(row.status, 'resolved');
  assert.equal(row.resolved_by, u.manager);
});

test('trainer sees aggregates and only approved comments', async () => {
  await actor(u.pt);
  let fb = await rpc('get_my_trainer_feedback');
  assert.equal(fb.reviews, 2);
  assert.equal(fb.approved_comments.length, 0);
  await assert.rejects(rpc('set_survey_trainer_visibility', { p_survey_id: surveyId, p_visible: true }), /Access denied/);
  await actor(u.admin);
  await rpc('set_survey_trainer_visibility', { p_survey_id: surveyId, p_visible: true });
  await actor(u.pt);
  fb = await rpc('get_my_trainer_feedback');
  assert.equal(fb.approved_comments.length, 1);
});

test('nutrition coach sees nutrition rating for their clients', async () => {
  await actor(u.coach);
  const fb = await rpc('get_my_trainer_feedback');
  assert.equal(fb.nutrition_reviews, 1);
});

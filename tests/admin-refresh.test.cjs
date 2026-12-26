// Pure rules behind the refreshed admin pages.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
require('./register.cjs');
// These rules never reach the database: a stand-in client is enough.
const resolve = Module._resolveFilename;
Module._resolveFilename = function (name, ...rest) { return resolve.call(this, name.startsWith('@/') ? path.join(__dirname, '..', name.slice(2)) + '.ts' : name, ...rest); };
const load = Module._load;
Module._load = function (name, ...rest) { return name === '@/lib/supabaseClient' ? { supabase: {} } : load.call(this, name, ...rest); };
const { leadStage, leadMonth } = require('../lib/leads.ts');
const { nutritionOf, matchesFilter } = require('../lib/nutritionOverview.ts');
const { questionsAreReady, SURVEY_TEMPLATES, summarizeAnswers, splitLines, GOOD_TAGS, BAD_TAGS } = require('../lib/feedback.ts');
const { getPeriodRange, isHeld, isMissed, getDaysUntil, buildSessionReportHtml } = require('../lib/reportExports.ts');
const { adminRefreshVi, adminRefreshEn } = require('../lib/i18n/adminRefresh.ts');
const { getHomePathForRole } = require('../lib/roleHomePath.ts');
const { businessDate, addDays } = require('../lib/businessTime.ts');

const now = Date.parse('2026-12-26T18:00:00Z');
const past = '2026-12-20T18:00:00Z', ahead = '2026-12-28T18:00:00Z';

test('a lead sits at the step that needs work next', () => {
  for (const [status, demo_at, want] of [
    ['new', null, 'contact'], ['contacted', null, 'contact'], ['demo_booked', null, 'contact'], ['demo_booked', ahead, 'demo'], ['demo_booked', past, 'result'], ['contacted', past, 'result'],
    ['no_show', past, 'follow'], ['no_show', ahead, 'demo'], ['demo_completed', past, 'follow'], ['interested', null, 'follow'], ['follow_up', past, 'follow'], ['converted', ahead, 'won'], ['lost', ahead, 'lost'],
  ]) assert.equal(leadStage({ status, demo_at }, now), want, `${status} ${demo_at}`);
});

test('the show rate counts only demos with a known result', () => {
  const lead = (status, demo_at, converted_at = null) => ({ status, demo_at, converted_at, created_at: past });
  const m = (leads) => leadMonth(leads, '2026-12-01T05:00:00Z', '2027-01-01T05:00:00Z', now);
  assert.deepEqual(m([lead('demo_completed', past), lead('no_show', past), lead('demo_booked', past), lead('demo_booked', ahead), lead('converted', past, past)]), { added: 5, demos: 5, showRate: 67, won: 1 });
  assert.equal(m([]).showRate, null);
});

test('nutrition: goal, meals, follow-up and coach of one client', () => {
  const today = '2026-12-26';
  const goals = [{ client_id: 'a', kcal: 1800, starts_on: '2026-12-01', ended_on: null }, { client_id: 'b', kcal: 1500, starts_on: '2026-11-01', ended_on: '2026-11-30' }];
  const meals = [{ id: '1', client_id: 'a', eaten_at: '2026-12-26T03:00:00Z', review_status: 'pending' }, { id: '2', client_id: 'a', eaten_at: '2026-12-01T15:00:00Z', review_status: 'pending' }];
  const a = nutritionOf('a', 'nc', { follow_requirement: 'monitor', next_follow_at: today }, goals, meals, today);
  assert.deepEqual([a.kcal, a.week, a.waiting, a.followDue, a.noGoal, a.noLog, a.noCoach], [1800, 1, 2, true, false, false, false]);
  const b = nutritionOf('b', null, { follow_requirement: 'no_follow', next_follow_at: '2026-01-01' }, goals, meals, today);
  assert.deepEqual([b.kcal, b.followDue, b.noGoal, b.noLog, b.noCoach], [null, false, true, false, true]);
  assert.equal(nutritionOf('a', 'nc', undefined, goals, [], today).noLog, true);
  // Unreadable goals or meals never look like missing ones.
  const unknown = nutritionOf('a', 'nc', undefined, null, null, today);
  assert.deepEqual([unknown.noGoal, unknown.noLog], [false, false]);
  assert.ok(matchesFilter(a, 'toReview') && matchesFilter(b, 'noCoach') && !matchesFilter(b, 'toReview') && matchesFilter(b, 'all'));
});

test('survey templates are ready to send, tags match the database', () => {
  for (const s of SURVEY_TEMPLATES.filter((x) => x.id !== 'blank')) assert.ok(s.title && s.title_en && questionsAreReady(s.questions) && s.questions.every((q) => q.text_en), s.id);
  assert.equal(questionsAreReady([]), false);
  assert.equal(questionsAreReady([{ type: 'choice', text: 'a', options: ['1', '2'], options_en: ['1'] }]), false);
  assert.deepEqual(splitLines(' a \n\n b'), ['a', 'b']);
  assert.deepEqual(summarizeAnswers({ type: 'choice', text: 'x', options: ['a', 'b'] }, [0, 1, 1, null]).options, [1, 2]);
  assert.equal(summarizeAnswers({ type: 'stars', text: 'x' }, [5, 4, null]).average, 4.5);
  const sql = fs.readFileSync('supabase/migrations/20261228100000_feedback_and_surveys.sql', 'utf8');
  const inSql = /tags <@ array\[([^\]]+)\]/.exec(sql)[1].match(/\w+/g);
  assert.deepEqual([...GOOD_TAGS, ...BAD_TAGS].sort(), inSql.sort());
});

test('report periods and session kinds', () => {
  const december = getPeriodRange('month', 2026, 12, '', '').range;
  assert.deepEqual([december.startIso, december.endIso], ['2026-12-01T05:00:00.000Z', '2027-01-01T05:00:00.000Z']);
  assert.equal(getPeriodRange('custom', 2026, 1, '2026-02-02', '2026-02-01').range, null);
  assert.equal(getPeriodRange('custom', 2026, 1, '2026-02-02', '2026-02-02').range.endDateExclusive, '2026-02-03');
  assert.deepEqual(['success', 'completed', 'no_show', 'late_cancel', 'manual_subtract', 'failed'].map((status) => [isHeld({ status }), isMissed({ status })]),
    [[true, false], [true, false], [false, true], [false, true], [false, false], [false, false]]);
  assert.deepEqual([getDaysUntil(businessDate()), getDaysUntil(addDays(businessDate(), -3)), getDaysUntil(null)], [0, -3, null]);
  const row = (status, session_type) => ({ id: status + session_type, client_id: 'c', trainer_id: 't', status, session_type, session_mode: null, message: '<b>x</b>', trainer_note: null, remaining_after: 1, created_at: '2026-12-05T15:00:00Z' });
  const html = buildSessionReportHtml({ range: december, generatedAt: 'now', sessions: [row('success', 'training'), row('success', 'nutrition_follow_up'), row('no_show', 'training')], clients: [], profiles: [], selectedStaffName: 'All' });
  assert.ok(html.includes('1 training, 1 nutrition') && html.includes('66.7%') && !html.includes('<b>x</b>'));
});

test('removed pages have no links left, and marketing staff land on leads', () => {
  assert.equal(getHomePathForRole('marketing_manager'), '/admin/leads');
  const files = fs.readdirSync('app', { recursive: true }).concat(fs.readdirSync('components', { recursive: true }).map((f) => '../components/' + f)).filter((f) => /\.tsx?$/.test(f));
  for (const f of files) assert.ok(!/admin\/(marketing|import-clients|check-in)/.test(fs.readFileSync('app/' + f, 'utf8')), f);
  assert.deepEqual(Object.keys(adminRefreshVi).sort(), Object.keys(adminRefreshEn).sort());
  for (const [key, vi] of Object.entries(adminRefreshVi)) assert.deepEqual((vi.match(/\{\w+\}/g) || []).sort(), (adminRefreshEn[key].match(/\{\w+\}/g) || []).sort(), key);
});

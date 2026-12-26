// Two-way check-in: the same session, charged once, with the same effect on the balance as before.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');

const FILES = [M + '20261225160000_session_checkin.sql', M + '20261225170000_session_evaluations.sql'];
let db, u, c, as, rows;
const call = async (sql, p = []) => Object.values((await rows(`select ${sql} as r`, p))[0])[0];
const admin = async (sql, p = []) => { await as(null); return rows(sql, p); };
const mode = async (feature, m) => { await as('admin'); await rows('update app_policies set mode=$2 where feature=$1', [feature, m]); };
const pack = async (client = 'A') => (await admin("select used_sessions u, remaining_sessions r, status s from session_packages where client_id=$1 order by (status='active') desc, created_at desc limit 1", [c[client]]))[0];
const history = async (client = 'A') => (await admin('select status, session_type, remaining_after, charge_units, trainer_id, booking_id, session_topic, session_content from session_history where client_id=$1 order by created_at', [c[client]]));
const reset = async (remaining = 10, client = 'A') => {
  await as(null);
  await db.exec('delete from session_checkins; delete from session_history; delete from client_notice_reads; delete from bookings; delete from fxa_private.operations; delete from fxa_private.client_codes; delete from session_packages; delete from app_policy_clients;');
  await rows("insert into session_packages(client_id,total_sessions,used_sessions,remaining_sessions,status) values($1,$2,0,$2,'active')", [c[client], remaining]);
};
const code = async (who = 'clientA') => { await as(who); return call('issue_client_code()'); };
const start = async (token, who = 'ptA') => { await as(who); return call('start_checkin($1)', [token]); };
const confirm = async (token, who = 'clientA') => { await as(who); return call('confirm_checkin($1)', [token]); };
const finish = async (id, who = 'ptA', topic = 'Legs', content = 'Squat 3x5') => { await as(who); return call('finalize_checkin($1,$2,$3)', [id, topic, content]); };
const checkIn = async () => { const s = await start((await code()).token); await confirm(s.token); return s; };
const old = async (who = 'ptA', status = 'success', type = 'training', qr = 'qa') => { await as(who); return call('fxa_finalize_session($1,$2,$3,$4,$5,$6)', [crypto.randomUUID(), qr, type, status, 'Legs', 'Squat 3x5']); };
const hint = (h) => (e) => { assert.equal(e.hint, h, e.message); return true; };
const later = (id, minutes) => admin("update session_checkins set code_expires_at=code_expires_at-make_interval(mins=>$2), verified_at=verified_at-make_interval(mins=>$2), record_due_at=record_due_at-make_interval(mins=>$2), created_at=created_at-make_interval(mins=>$2) where id=$1", [id, minutes]);

before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  for (const f of [...FILES, ...FILES]) await db.exec(read(f));
});
after(() => db.close());

test('switched off: old scan works, new functions stay out of the way', async () => {
  await reset();
  assert.deepEqual(await code(), { dual: false });
  await old();
  assert.deepEqual(await pack(), { u: 1, r: 9, s: 'active' });
  await as('clientA');
  assert.deepEqual(await rows('select * from my_session_notices()'), []);
});

test('two scans and a record have exactly the effect of the old scan', async () => {
  await mode('dual_qr', 'off'); await reset();
  await old();
  const before = { pack: await pack(), history: await history() };
  await mode('dual_qr', 'all'); await reset();
  const mine = await code();
  assert.ok(Math.abs(Date.parse(mine.expires_at) - Date.now() - 3600e3) < 60e3, 'client code lasts 1 hour');
  const s = await start(mine.token);
  assert.equal(s.status, 'pending');
  assert.deepEqual(await pack(), { u: 0, r: 10, s: 'active' }, 'nothing charged by the first scan');
  await as('ptA');
  await assert.rejects(call('finalize_checkin($1,$2,$3)', [s.id, 'a', 'b']), hint('not_verified'));
  assert.equal((await confirm(s.token)).status, 'verified');
  assert.deepEqual(await pack(), { u: 0, r: 10, s: 'active' }, 'nor by the second');
  const [row] = await admin('select record_due_at - verified_at as gap from session_checkins where id=$1', [s.id]);
  assert.equal(row.gap.hours ?? row.gap, row.gap.hours === undefined ? '03:00:00' : 3);
  await finish(s.id);
  assert.deepEqual({ pack: await pack(), history: await history() }, before);
  const [k] = await admin('select status, session_history_id is not null linked from session_checkins where id=$1', [s.id]);
  assert.deepEqual(k, { status: 'recorded', linked: true });
});

test('sent again, after a lost answer or with other words: one charge, first result', async () => {
  await reset();
  const s = await checkIn();
  const first = await finish(s.id);
  const again = await finish(s.id, 'ptA', 'Other', 'Other');
  assert.deepEqual(again, first);
  assert.equal((await history()).length, 1);
  assert.equal((await pack()).r, 9);
});

test('no record in 3 hours: not charged, not counted, a clear answer', async () => {
  await reset();
  const s = await checkIn();
  await as('ptA');
  await call('save_checkin_draft($1,$2,$3,$4)', [s.id, 'Legs', '', '']);
  await later(s.id, 179);
  assert.equal((await rows("select draft->>'topic' t from session_checkins where id=$1", [s.id]))[0].t, 'Legs');
  await later(s.id, 2);
  await assert.rejects(finish(s.id), hint('record_late'));
  await as('ptA');
  await assert.rejects(call('save_checkin_draft($1,$2,$3,$4)', [s.id, 'x', '', '']), hint('record_late'));
  assert.deepEqual([await pack(), (await history()).length], [{ u: 0, r: 10, s: 'active' }, 0]);
});

test('finished at 2 h 59: counted once; the record itself is required', async () => {
  await reset();
  const s = await checkIn();
  await later(s.id, 179);
  await assert.rejects(finish(s.id, 'ptA', '', ''), /Topic and Content/);
  await assert.rejects(finish(s.id, 'ptA', 'Legs', '  '), /Topic and Content/);
  await finish(s.id);
  assert.equal((await pack()).r, 9);
});

test('codes: one hour, one use, only for the right people', async () => {
  await reset();
  const a = await code();
  await admin("update fxa_private.client_codes set expires_at=now()-interval '1 second'");
  await assert.rejects(start(a.token), hint('code_expired'));
  await assert.rejects(start('FXAC1.made-up'), hint('code_expired'));
  const b = await code();
  const s = await start(b.token);
  await assert.rejects(start(b.token, 'ptB'), hint('code_used'));
  const again = await start(b.token);
  assert.equal(again.id, s.id, 'the same coach continues');
  await assert.rejects(confirm(s.token), hint('wrong_code'), 'the earlier staff code stopped');
  await assert.rejects(confirm(again.token, 'clientB'), hint('wrong_code'));
  await as('ptA');
  await assert.rejects(call('confirm_checkin($1)', [again.token]), /Access denied/);
  await later(s.id, 61);
  await assert.rejects(confirm(again.token), hint('code_expired'));
  for (const who of ['manager', 'clientA', 'gone']) await assert.rejects(start(b.token, who), /Access denied/);
  // Raw codes are never stored, and the hash is not readable.
  await as('admin');
  await assert.rejects(rows('select staff_token_hash from session_checkins'), /permission denied/);
  await assert.rejects(rows('select * from fxa_private.client_codes'), /permission denied/);
});

test('another coach cannot finish someone else\'s check-in', async () => {
  await reset();
  const s = await checkIn();
  for (const who of ['ptB', 'admin']) await assert.rejects(finish(s.id, who), /Access denied/);
  assert.equal((await pack()).r, 10);
});

test('no way around it: old scan, spoofed setting, direct insert', async () => {
  await reset();
  await assert.rejects(old(), hint('needs_checkin'));
  await assert.rejects(old('admin'), hint('needs_checkin'));
  assert.deepEqual([await pack(), (await history()).length], [{ u: 0, r: 10, s: 'active' }, 0], 'the refused charge is undone');
  const s = await start((await code()).token); // never scanned back
  await as('ptA');
  await rows("select set_config('fxa.checkin',$1,false)", [s.id]);
  await assert.rejects(old(), hint('closed'));
  await as(null); await rows("select set_config('fxa.checkin','',false)");
  await as('ptA');
  await assert.rejects(rows("update session_checkins set status='verified'"), /permission denied/);
  await assert.rejects(rows('insert into session_checkins(client_id,code_expires_at) values($1,now())', [c.A]), /permission denied/);
  assert.equal((await pack()).r, 10);
});

test('group: only the chosen clients; clients without a login keep the old scan', async () => {
  await reset(); await mode('dual_qr', 'off'); await mode('dual_qr', 'group');
  await old(); // not chosen yet
  await reset();
  await as('admin');
  await rows('insert into app_policy_clients(client_id) values($1)', [c.A]);
  await assert.rejects(old(), hint('needs_checkin'));
  await admin('update clients set profile_id=null where id=$1', [c.A]);
  await old();
  assert.equal((await pack()).r, 9);
  await admin('update clients set profile_id=$2 where id=$1', [c.A, u.clientA]);
  await mode('dual_qr', 'all');
  for (const who of ['manager', 'ptA', 'clientA']) {
    await as(who);
    await rows("update app_policies set mode='off'").catch(() => {});
    await assert.rejects(rows('insert into app_policy_clients(client_id) values($1)', [c.B]));
  }
  assert.equal((await admin("select mode from app_policies where feature='dual_qr'"))[0].mode, 'all');
});

test('switched off while a client is checked in: both ways still charge once', async () => {
  await reset();
  const s = await checkIn();
  await mode('dual_qr', 'off');
  await finish(s.id);
  assert.equal((await pack()).r, 9);
  await mode('dual_qr', 'all');
});

test('no-show and late cancel: no scan, own coach only, charge 1 as before', async () => {
  await reset();
  await assert.rejects(old('ptB', 'no_show'), hint('not_assigned'));
  assert.equal((await pack()).r, 10);
  await as('ptB'); assert.equal((await rows('select * from my_checkin_clients()')).length, 0);
  await as('ptA'); assert.deepEqual((await rows('select id from my_checkin_clients()')).map((r) => r.id), [c.A]);
  await old('ptA', 'no_show');
  assert.equal((await pack()).r, 9);
  await admin("update session_history set created_at=now()-interval '1 hour'");
  await old('ncA', 'late_cancel');
  assert.deepEqual([(await pack()).r, (await history()).map((h) => h.status)], [8, ['no_show', 'late_cancel']]);
});

test('nutrition follow-up keeps its own flow and charges no training session', async () => {
  await reset(12);
  await as('ncA');
  const mine = await code();
  await as('ncA');
  const qr = await call('resolve_client_code($1)', [mine.token]);
  await old('ncA', 'success', 'nutrition_follow_up', qr);
  assert.deepEqual([(await pack()).r, (await history())[0].session_type], [12, 'nutrition_follow_up']);
  await as('ptA');
  await assert.rejects(call('resolve_client_code($1)', [mine.token]), /Access denied/);
});

test('package is checked again when charging', async () => {
  await reset(1);
  const s = await checkIn();
  await admin("update session_packages set expires_at=current_date-2");
  await assert.rejects(finish(s.id), /expired|No active/);
  await admin('update session_packages set expires_at=null');
  await finish(s.id); // still open: can be saved once the package is right
  assert.deepEqual(await pack(), { u: 1, r: 0, s: 'completed' });
  await admin("update session_history set created_at=now()-interval '2 hours'");
  await assert.rejects(start((await code()).token), /training package|training sessions/i);
});

test('renewed while waiting: charges the package the old function picks', async () => {
  await reset(1);
  const s = await checkIn();
  await admin("update session_packages set total_sessions=11, remaining_sessions=11");
  await finish(s.id);
  assert.deepEqual(await pack(), { u: 1, r: 10, s: 'active' });
});

test('booking of the visit is kept even when the record comes 2.5 hours later', async () => {
  await reset(1); // the only session is reserved by this booking
  const [b] = await admin("insert into bookings(client_id,trainer_id,client_name,starts_at,ends_at,package_id) select $1,$2,'A',now(),now()+interval '1 hour',id from session_packages returning id", [c.A, u.ptA]);
  const s = await checkIn();
  await later(s.id, 150);
  await admin("update bookings set starts_at=starts_at-interval '150 minutes', ends_at=ends_at-interval '150 minutes'");
  await finish(s.id);
  assert.equal((await admin('select status from bookings where id=$1', [b.id]))[0].status, 'completed');
  assert.equal((await history())[0].booking_id, b.id);
});

test('admin exception: admin only, a reason, not twice, same engine', async () => {
  await reset();
  const open = (who, reason = 'Phone battery empty', even = false) => as(who).then(() => call('open_checkin_exception($1,$2,$3,$4)', [c.A, u.ptA, reason, even]));
  for (const who of ['manager', 'ptA', 'clientA']) await assert.rejects(open(who), /Access denied/);
  await assert.rejects(open('admin', ' '), /reason/);
  const id = await open('admin');
  await assert.rejects(open('admin'), hint('already_open'));
  await finish(id);
  assert.equal((await pack()).r, 9);
  await assert.rejects(open('admin'), hint('already_recorded'));
  await open('admin', 'Second session today', true);
  const [k] = await admin('select exception_by, exception_reason from session_checkins where id=$1', [id]);
  assert.deepEqual(k, { exception_by: u.admin, exception_reason: 'Phone battery empty' });
});

test('a coach who is not assigned may check in, and management sees it', async () => {
  await reset();
  const s = await start((await code()).token, 'ptB');
  assert.equal(s.staff_assigned, false);
  await confirm(s.token);
  await finish(s.id, 'ptB');
  await as('manager');
  assert.equal((await rows('select staff_assigned from session_checkins'))[0].staff_assigned, false);
  await as('ptA');
  assert.equal((await rows('select id from session_checkins')).length, 0, 'other staff do not');
  await as('clientA');
  assert.equal((await rows('select id from session_checkins')).length, 0);
});

test('client screen follows the check-in and a cancelled one frees the way', async () => {
  await reset();
  const mine = await code();
  const see = () => as('clientA').then(() => call('client_checkin($1)', [mine.token]));
  assert.deepEqual([(await see()).code_ok, (await see()).checkin], [true, null]);
  const s = await start(mine.token);
  assert.deepEqual([(await see()).code_ok, (await see()).checkin.status, (await see()).checkin.coach], [false, 'pending', 'ptA']);
  await as('ptA'); await rows('select cancel_checkin($1)', [s.id]);
  assert.equal((await see()).checkin, null);
  await assert.rejects(confirm(s.token), hint('wrong_code'));
  const t = await start((await code()).token);
  await confirm(t.token); await confirm(t.token).then((r) => assert.equal(r.status, 'verified'));
  assert.equal((await see()).checkin.status, 'verified');
});

test('notices: committed numbers, own only, unread until seen, nothing from before', async () => {
  await mode('dual_qr', 'off');
  await mode('session_notices', 'off'); await reset();
  await admin("insert into session_history(client_id,trainer_id,session_type,status,remaining_after,created_at) values($1,$2,'training','success',11,now()-interval '1 day')", [c.A, u.ptA]);
  await mode('session_notices', 'all'); await mode('dual_qr', 'all');
  const s = await checkIn();
  const list = () => as('clientA').then(() => rows('select * from my_session_notices()'));
  assert.equal((await list()).length, 0, 'a check-in alone is not a recorded session');
  await finish(s.id);
  const [n, ...rest] = await list();
  assert.deepEqual([rest.length, n.coach, n.charged, n.remaining, n.unread, n.status], [0, 'ptA', 1, 9, true, 'success']);
  await as('clientB');
  assert.equal((await rows('select * from my_session_notices()')).length, 0);
  await as('clientA');
  await rows('select mark_session_notices_seen($1)', [n.recorded_at]);
  // Milliseconds in JavaScript, microseconds in the database: pass the text the API returns.
  await rows('select mark_session_notices_seen((select max(recorded_at) from my_session_notices()))');
  assert.equal((await list())[0].unread, false);
  assert.equal((await pack()).r, 9);
});

test('evaluation: ratings, reasons, own session, edits kept, balance untouched', async () => {
  await mode('dual_qr', 'off');
  await mode('session_evaluations', 'off'); await reset();
  await admin("insert into session_history(client_id,trainer_id,session_type,status,created_at) values($1,$2,'training','success',now()-interval '1 day')", [c.A, u.ptA]);
  await mode('session_evaluations', 'all'); await mode('dual_qr', 'all');
  await finish((await checkIn()).id);
  await as('ptA');
  const missing = await rows('select * from missing_evaluations()');
  assert.equal(missing.length, 1, 'only the session after the switch');
  const id = missing[0].id;
  const save = (who, rating, reasons = [], why = null, next = null) => as(who).then(() => rows('select save_session_evaluation($1,$2,$3,$4,$5)', [id, rating, reasons, why, next]));
  for (const bad of [0, 6, null]) await assert.rejects(save('ptA', bad), /rating/);
  await assert.rejects(save('ptA', 3), /reason/);
  await assert.rejects(save('ptA', 3, ['fatigue']), /reason/);
  await assert.rejects(save('ptA', 3, [], 'Tired'), /reason/);
  await assert.rejects(save('ptA', 3, ['bored'], 'x'), /check constraint/);
  for (const who of ['ptB', 'manager', 'admin', 'clientA']) await assert.rejects(save(who, 5));
  const before = JSON.stringify([await pack(), await history()]);
  for (const r of [1, 2, 3]) await save('ptA', r, ['fatigue'], 'Slept 4 hours', 'Lighter squats');
  await save('ptA', 4); await save('ptA', 5); await save('ptA', 5);
  assert.equal(JSON.stringify([await pack(), await history()]), before);
  await as('ptA');
  assert.equal((await rows('select * from missing_evaluations()')).length, 0);
  await as('manager');
  assert.deepEqual([(await rows('select rating from session_evaluations'))[0].rating, (await rows('select id from session_evaluation_edits')).length], [5, 4]);
  await assert.rejects(rows('update session_evaluations set rating=1'), /permission denied/);
  for (const who of ['clientA', 'ptB']) { await as(who); assert.equal((await rows('select * from session_evaluations')).length, 0); }
});

test('admin corrections and renewals work the same with the switch on', async () => {
  await reset();
  await finish((await checkIn()).id);
  const [h] = await admin('select id, created_at from session_history');
  await as('admin');
  await rows("select fxa_edit_session_history($1,$2,$3,'cancelled',$4,null,null)", [h.id, c.A, u.ptA, h.created_at]);
  assert.equal((await pack()).r, 10);
  await as('admin');
  await rows("select fxa_edit_session_history($1,$2,$3,'success',$4,null,null)", [h.id, c.A, u.ptA, h.created_at]);
  assert.equal((await pack()).r, 9);
});

test('rollback: gate and functions go, records and balances stay', async () => {
  const kept = JSON.stringify([await pack(), (await history()).length, (await admin('select count(*)::int n from session_checkins'))[0].n]);
  await as(null);
  await db.exec(read('supabase/rollback/20261225170000_session_evaluations_down.sql'));
  await db.exec(read('supabase/rollback/20261225160000_session_checkin_down.sql'));
  assert.equal(JSON.stringify([await pack(), (await history()).length, (await admin('select count(*)::int n from session_checkins'))[0].n]), kept);
  await admin("update session_history set created_at=now()-interval '1 hour'");
  await old();
  assert.equal((await pack()).r, 8);
  await as(null);
  for (const f of FILES) await db.exec(read(f)); // and forward again
});

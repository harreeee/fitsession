// Online or offline on every training session, and nutrition follow-ups scanned by PTs.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');

const FILE = M + '20261226200000_session_mode.sql';
let db, u, c, as, rows;
const call = async (sql, p = []) => Object.values((await rows(`select ${sql} as r`, p))[0])[0];
const admin = async (sql, p = []) => { await as(null); return rows(sql, p); };
const last = async () => (await admin('select session_type t, session_mode m, status s, remaining_after r from session_history'))[0];
const save = async (who, { type = 'training', status = 'success', mode = null, qr = 'qa', id = crypto.randomUUID() } = {}) => {
  await as(who);
  return call('finalize_session($1,$2,$3,$4,$5,$6,null,null,null,$7)', [id, qr, type, status, 'Topic', 'Content', mode]);
};
const setClient = (mode) => admin('update clients set session_mode=$1 where id=$2', [mode, c.A]);
const checkIn = async (who) => {
  await as('clientA'); const code = await call('issue_client_code()');
  await as(who); const s = await call('start_checkin($1)', [code.token]);
  await as('clientA'); await call('confirm_checkin($1)', [s.token]);
  return s;
};
const finish = async (who, id) => { await as(who); return call('finalize_checkin($1,$2,$3)', [id, 'Topic', 'Content']); };

before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await db.exec(read(M + '20261225160000_session_checkin.sql'));
  // The short stand-in for record_staff_session, with the role check worded as in production.
  const [{ d }] = await rows("select pg_get_functiondef('public.record_staff_session(text,text,text)'::regprocedure) d");
  assert.ok(d.includes("r not in ('nutrition_coach','admin')"));
  await db.exec(d.replace("r not in ('nutrition_coach','admin')", "v_role not in ('admin', 'nutrition_coach')").replaceAll(/\br text;/g, 'r text;v_role text;').replace('if auth.uid() is null', 'v_role:=r; if auth.uid() is null'));
  await admin("insert into session_history(client_id,trainer_id,session_type,status) values($1,$2,'training','success')", [c.A, u.ptA]);
  await db.exec('alter table profiles add column if not exists can_view_revenue boolean default false, add column if not exists can_view_clients boolean default false, add column if not exists can_view_booked_calendar boolean default false');
  await db.exec(read(FILE)); await db.exec(read(FILE));
  await db.exec('create trigger profiles_guard_access_fields before update on profiles for each row execute function fxa_guard_profile_access_fields()');
  assert.equal((await last()).m, null, 'older sessions are not guessed');
});
after(() => db.close());
beforeEach(async () => {
  await as(null);
  await db.exec("delete from session_checkins; delete from session_history; delete from fxa_private.operations; delete from fxa_private.client_codes; delete from session_packages; update app_policies set mode='off'; update clients set session_mode=null");
  await rows("insert into session_packages(client_id,total_sessions,used_sessions,remaining_sessions,status) values($1,12,0,12,'active')", [c.A]);
});

test('role default, then the client setting, then the staff choice; each costs one session', async () => {
  for (const [client, who, mode, want] of [
    [null, 'ptA', null, 'offline'], [null, 'ncA', null, 'online'], [null, 'admin', null, 'offline'],
    ['online', 'ptA', null, 'online'], ['offline', 'ncA', null, 'offline'],
    ['online', 'ptA', 'offline', 'offline'], [null, 'ptA', 'online', 'online'],
  ]) {
    await admin('delete from session_history');
    await setClient(client);
    const before = (await admin('select remaining_sessions r from session_packages'))[0].r;
    await save(who, { mode });
    assert.deepEqual(await last(), { t: 'training', m: want, s: 'success', r: before - 1 }, `${client} ${who} ${mode}`);
  }
  await as('ptA');
  await assert.rejects(save('ptA', { mode: 'phone' }), /online or offline/);
});

test('no-show keeps the mode; an old app version still gets one', async () => {
  await save('ptA', { status: 'no_show', mode: 'online' });
  assert.equal((await last()).m, 'online');
  await admin('delete from session_history');
  await as('ncA');
  await call('fxa_finalize_session($1,$2,$3,$4,$5,$6)', [crypto.randomUUID(), 'qa', 'training', 'success', 'a', 'b']);
  assert.equal((await last()).m, 'online');
});

test('check-in: the choice is kept until the record, only by its own staff', async () => {
  await admin("update app_policies set mode='all' where feature='dual_qr'");
  await setClient('offline');
  const s = await checkIn('ptA');
  assert.deepEqual([s.session_mode, s.client_mode], [null, 'offline']);
  await as('ptB'); await call('set_checkin_mode($1,$2)', [s.id, 'online']);
  await as('ptA'); assert.equal((await call('show_checkin_code($1)', [s.id])).session_mode, null);
  await call('set_checkin_mode($1,$2)', [s.id, 'online']);
  assert.equal((await call('show_checkin_code($1)', [s.id])).session_mode, 'online');
  const first = await finish('ptA', s.id);
  assert.equal((await last()).m, 'online');
  // A retry after a lost answer changes and charges nothing.
  await as('ptA'); await call('set_checkin_mode($1,$2)', [s.id, 'offline']);
  assert.deepEqual(await finish('ptA', s.id), first);
  assert.deepEqual(await last(), { t: 'training', m: 'online', s: 'success', r: 11 });
  await as('clientA');
  await assert.rejects(call('set_checkin_mode($1,$2)', [s.id, 'online']));
});

test('a PT scans every client, for training and nutrition; a nutrition follow uses no session', async () => {
  for (const who of ['ptA', 'ptB', 'ncB']) {
    await admin('delete from session_history');
    await save(who, { type: 'nutrition_follow_up' });
    assert.deepEqual(await last(), { t: 'nutrition_follow_up', m: null, s: 'success', r: 12 });
  }
  await save('ptB');
  await admin("update app_policies set mode='all' where feature='dual_qr'");
  await as('clientA'); const { token } = await call('issue_client_code()');
  await as('ptB'); assert.equal(await call('resolve_client_code($1)', [token]), 'qa');
});

const limit = (who, all) => admin('update profiles set all_clients_access=$2 where id=$1', [u[who], all]);
const programme = async () => {
  await admin('delete from client_workouts');
  return (await admin("insert into client_workouts(client_id,title,mode,status) values($1,'Legs','pt','active') returning id", [c.A]))[0].id;
};
const seen = async (who) => { await as(who); return [await rows('select id from clients'), await rows('select id from client_workouts'), await rows('select id from session_packages'), await rows('select * from fxa_my_clients()')].map((r) => r.length); };

test('a PT sees every programme and may record it, but not edit it', async () => {
  const id = await programme();
  assert.deepEqual(await seen('ptB'), [2, 1, 1, 2]);
  assert.deepEqual((await rows('select relation from fxa_my_clients()')).map((r) => r.relation), ['other', 'other']);
  await rows("update client_workouts set title='x' where id=$1", [id]);
  assert.equal((await admin('select title from client_workouts'))[0].title, 'Legs');
  await as('ptB');
  assert.equal(await call('save_workout_draft($1,$2,0,$3)', [id, crypto.randomUUID(), { sets: [] }]), 1);
});

test('an admin limits a coach: no scan, no programme, no history of others; covering opens it', async () => {
  const id = await programme();
  await save('ptA');
  await limit('ptB', false);
  try {
    assert.deepEqual(await seen('ptB'), [0, 0, 0, 0]);
    assert.equal((await rows('select id from session_history')).length, 0);
    for (const type of ['training', 'nutrition_follow_up']) await assert.rejects(save('ptB', { type }), (e) => e.hint === 'client_limited');
    await assert.rejects(call('save_workout_draft($1,$2,0,$3)', [id, crypto.randomUUID(), {}]));
    // Nobody lifts their own limit; other people are untouched by it.
    await assert.rejects(rows('update profiles set all_clients_access=true where id=$1', [u.ptB]), /administrator/);
    assert.deepEqual(await seen('ptA'), [2, 1, 1, 2]);
    assert.deepEqual(await seen('admin'), [2, 1, 1, 2]);
    await as('clientA'); assert.equal((await rows('select id from clients')).length, 1);
    await as('admin'); await call("fxa_grant_session_access($1,$2,now()-interval '1 minute',now()+interval '1 hour')", [c.A, u.ptB]);
    assert.deepEqual(await seen('ptB'), [1, 1, 1, 1]);
    await admin('delete from session_history');
    await save('ptB');
  } finally { await limit('ptB', true); await admin('delete from session_access_grants'); }
});

test('a limit set after the check-in does not lose the session', async () => {
  await admin("update app_policies set mode='all' where feature='dual_qr'");
  const s = await checkIn('ptB');
  await limit('ptB', false);
  try { await finish('ptB', s.id); } finally { await limit('ptB', true); }
  assert.equal((await last()).r, 11);
});

test('only management sets the client mode, also when adding a client', async () => {
  await as('ptA');
  await assert.rejects(rows("update clients set session_mode='online' where id=$1", [c.A]));
  await as('admin');
  for (const mode of ['online', '']) {
    const id = await call('fxa_create_client($1,$2,$3)', [crypto.randomUUID(), { full_name: 'New', session_mode: mode }, {}]);
    assert.equal((await admin('select session_mode m from clients where id=$1', [id]))[0].m, mode || null);
    await as('admin');
  }
});

test('a mixed client: set by management, every session still offline or online', async () => {
  const MIX = '20270101100000_client_mode_mix';
  await as(null);
  await assert.rejects(rows("update clients set session_mode='mix' where id=$1", [c.A]));
  await db.exec(read(M + MIX + '.sql')); await db.exec(read(M + MIX + '.sql'));
  await as('admin');
  const id = await call('fxa_create_client($1,$2,$3)', [crypto.randomUUID(), { full_name: 'Mixed', session_mode: 'mix' }, {}]);
  assert.equal((await admin('select session_mode m from clients where id=$1', [id]))[0].m, 'mix');
  await assert.rejects(admin("update clients set session_mode='other' where id=$1", [c.A]));
  await setClient('mix');
  for (const [who, mode, want] of [['ptA', null, 'offline'], ['ncA', null, 'online'], ['ptA', 'online', 'online'], ['ncA', 'offline', 'offline']]) {
    await admin('delete from session_history'); await save(who, { mode }); assert.equal((await last()).m, want, `${who} ${mode}`);
  }
  await as('ptA'); assert.equal((await call('fxa_preview_session($1)', ['qa'])).client_mode, 'mix');
  for (const [client, want] of [['online', 'online'], ['offline', 'offline']]) { await admin('delete from session_history'); await setClient(client); await save('ptA'); assert.equal((await last()).m, want); }
  await setClient('mix');
  await as(null); await db.exec(read('supabase/rollback/' + MIX + '_down.sql'));
  assert.equal((await admin("select count(*)::int n from clients where session_mode='mix'"))[0].n, 0);
  await admin('delete from session_history'); await save('ptA'); assert.equal((await last()).m, 'offline');
});

test('rollback takes nutrition follows from PTs, ends limits and leaves training working', async () => {
  await limit('ptB', false);
  await db.exec(read('supabase/rollback/20261226200000_session_mode_down.sql'));
  const old = (who, type) => as(who).then(() => call('fxa_finalize_session($1,$2,$3,$4,$5,$6)', [crypto.randomUUID(), 'qa', type, 'success', 'a', 'b']));
  await assert.rejects(old('ptA', 'nutrition_follow_up'));
  await old('ncA', 'nutrition_follow_up');
  await old('ptB', 'training');
  assert.equal((await seen('ptB'))[0], (await admin('select id from clients')).length);
});

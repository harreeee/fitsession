// A nutrition coach as a client's PT: workouts, hours and bookings, without the other coach's nutrition work.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');

const NAME = '20270101110000_nutrition_coach_as_pt';
let db, u, c, as, rows, before_;
const call = async (sql, p = []) => Object.values((await rows(`select ${sql} as r`, p))[0])[0];
const admin = async (q, p = []) => { await as(null); return rows(q, p); };
const names = ['fxa_can_coach_client', 'fxa_my_client_ids', 'fxa_reserve_booking', 'fxa_block_time', 'fxa_save_availability', 'fxa_cancel_booking', 'require_goal_setter', 'review_meal'];
const texts = async () => (await admin('select proname, prosrc from pg_proc where proname = any($1) order by proname, prosrc', [names]));
const goal = (who) => as(who).then(() => call("save_weight_goal($1,'lose',60,50,55,(now() at time zone 'America/Toronto')::date)", [c.A]));

before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await db.exec(read(M + '20261226100000_client_goals_history.sql'));
  before_ = await texts();
  await db.exec(read(M + NAME + '.sql')); await db.exec(read(M + NAME + '.sql'));
});
after(() => db.close());

test('nothing changes for a nutrition coach who is not a PT', async () => {
  for (const [who, client, want] of [['ncA', c.A, true], ['ncB', c.A, false], ['ptA', c.A, true], ['ptB', c.A, false], ['ncB', c.B, false]]) {
    await as(who); assert.equal(await call('fxa_can_coach_client($1)', [client]), want, who);
  }
  assert.ok(await goal('ncA'));
  await assert.rejects(goal('ncB'), /Access denied/);
});

test('as PT: coaches the client, but nutrition stays with the client’s own nutrition coach', async () => {
  await admin('update clients set assigned_trainer_id=$1 where id=$2', [u.ncB, c.A]);
  await as('ncB');
  assert.equal(await call('fxa_can_coach_client($1)', [c.A]), true);
  assert.deepEqual((await rows('select fxa_my_client_ids() id')).map((r) => r.id), [c.A]);
  assert.equal(await call('fxa_coaches_nutrition($1)', [c.A]), false);
  await assert.rejects(goal('ncB'), /Access denied/);
  assert.ok(await goal('ncA'));
  await as('ptA'); assert.equal(await call('fxa_can_coach_client($1)', [c.A]), false, 'the earlier PT no longer coaches');
  // Both roles for one client.
  await admin('update clients set assigned_nutrition_coach_id=$1 where id=$2', [u.ncB, c.A]);
  assert.ok(await goal('ncB'));
  await admin('update clients set assigned_nutrition_coach_id=$1 where id=$2', [u.ncA, c.A]);
});

test('own hours, a booking, seen and cancelled by that coach only', async () => {
  await admin("insert into session_packages(client_id,total_sessions,used_sessions,remaining_sessions,status) values($1,5,0,5,'active')", [c.A]);
  const windows = JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start_minute: 540, end_minute: 1080 })));
  await as('ncB'); await call('fxa_save_availability($1)', [windows]);
  await as('manager'); await assert.rejects(call('fxa_save_availability($1)', [windows]));
  const [{ at }] = await admin("select (((now() at time zone 'America/Toronto')::date + 3) + time '10:00') at time zone 'America/Toronto' at");
  await as('clientA');
  await admin('select 1');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [u.clientA]);
  const booked = (await rows('select fxa_private.fxa_reserve_booking($1,$2,$3) r', [u.ncB, at, crypto.randomUUID()]))[0].r;
  assert.equal(booked.status, 'booked');
  const seen = async (who) => { await as(who); return (await rows('select id from bookings where id=$1', [booked.id])).length; };
  assert.deepEqual([await seen('ncB'), await seen('ncA'), await seen('ptA'), await seen('clientA')], [1, 0, 0, 1]);
  await as('ncA'); await assert.rejects(call('fxa_cancel_booking($1,$2)', [booked.id, 'x']), /Access denied/);
  await as('ncB'); await assert.rejects(call('fxa_cancel_booking($1)', [booked.id]), /reason required/);
  assert.equal((await call('fxa_cancel_booking($1,$2)', [booked.id, 'Sick'])).status, 'cancelled');
});

test('rollback puts every function back word for word', async () => {
  await as(null); await db.exec(read(`supabase/rollback/${NAME}_down.sql`));
  assert.deepEqual(await texts(), before_);
  await as('ncB'); assert.equal(await call('fxa_can_coach_client($1)', [c.A]), false);
});

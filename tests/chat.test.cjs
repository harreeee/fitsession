// Group chat per client, pause log and own contact details. Synthetic data only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');
let db, u, c, as, rows, meal;
const id = () => crypto.randomUUID();
const send = async (who, over = {}) => { const m = { id: id(), client: c.A, body: 'hi', path: null, kind: null, reply: null, meal: null, ...over }; await as(who); await rows('select chat_send($1,$2,$3,$4,$5,$6,$7)', [m.id, m.client, m.body, m.path, m.kind, m.reply, m.meal]); return m.id; };
const thread = async (who, client = c.A, before = null, kind = null) => { await as(who); return (await rows('select chat_thread($1,$2,$3) t', [client, before, kind]))[0].t; };
const unread = async (who) => { await as(who); return (await rows('select chat_unread() n'))[0].n; };
before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await as(null);
  await db.exec(`alter table clients add column if not exists email text; alter table clients add column if not exists phone text; alter table clients add column if not exists created_at timestamptz default now();
    alter table profiles add column if not exists has_manager_access boolean default false;
    create table if not exists meals(id uuid primary key default gen_random_uuid(), client_id uuid, eaten_at timestamptz default now(), created_at timestamptz default now(), meal_type text, photo_path text, notes text);`);
  for (const f of ['20270104100000_client_status_log', '20270104110000_client_own_contact', '20270105100000_client_chat']) { await db.exec(read(M + f + '.sql')); await db.exec(read(M + f + '.sql')); }
  await db.query("update clients set status='active'");
  await db.exec('delete from client_status_log');
  meal = (await rows("insert into meals(client_id,eaten_at,meal_type,mode,photo_path,notes,source) values($1,now(),'lunch','photo_only','x/y.jpg','cơm gà','client') returning id", [c.A]))[0].id;
});
after(() => db.close());

test('client, nutrition coach and admin talk; the PT and strangers are outside', async () => {
  const first = await send('clientA', { body: 'Chào coach' });
  await send('ncA', { body: 'Bữa này ổn', meal });
  await send('admin');
  for (const who of ['ptA', 'ptB', 'ncB', 'manager', 'clientB', 'gone']) {
    await assert.rejects(send(who), /CHAT_CLOSED/, who);
    await assert.rejects(thread(who), /CHAT_CLOSED/, who);
  }
  const t = await thread('clientA');
  assert.deepEqual(t.coaches.map((x) => [x.full_name, x.part]), [['ncA', 'coach']]);
  assert.ok(t.items.some((i) => i.type === 'meal' && i.id === meal), 'logged meal photo shows by itself');
  const reply = t.items.find((i) => i.body === 'Bữa này ổn');
  assert.deepEqual([reply.reply.type, reply.reply.meal_type, reply.reply.photo_path], ['meal', 'lunch', 'x/y.jpg']);
  await as('clientA');
  await assert.rejects(rows('select * from chat_messages'), /permission denied/);
  await assert.rejects(rows('select * from chat_joined'), /permission denied/);
  assert.ok(first);
});
test('a PT joins only by choice, only for their own client, and can leave', async () => {
  await as('ptB');
  await assert.rejects(rows('select chat_set_joined($1,true)', [c.A]), /own PT/);
  await as('ptA');
  const inbox = await rows('select * from chat_inbox()');
  assert.deepEqual(inbox.map((r) => [r.joined, r.last_body]), [[false, null]], 'no preview before joining');
  assert.equal(await unread('ptA'), 0);
  await rows('select chat_set_joined($1,true)', [c.A]);
  await send('ptA', { body: 'PT đây' });
  assert.equal((await thread('clientA')).coaches.length, 2);
  await as('ptA'); await rows('select chat_set_joined($1,false)', [c.A]);
  await assert.rejects(thread('ptA'), /CHAT_CLOSED/);
});
test('transform photos: sent into the own folder, listed apart, replied to', async () => {
  const path = `${c.A}/${u.clientA}/${id()}.jpg`;
  await assert.rejects(send('clientA', { path: `${c.B}/${u.clientA}/${id()}.jpg`, kind: 'transform' }), /Invalid photo/);
  await assert.rejects(send('clientA', { path: `${c.A}/${u.ncA}/${id()}.jpg`, kind: 'transform' }), /Invalid photo/);
  await assert.rejects(send('clientA', { path }), /check constraint/);
  const photo = await send('clientA', { body: '', path, kind: 'transform' });
  await send('ncA', { body: 'Vai lên rõ', reply: photo });
  assert.deepEqual((await thread('ncA', c.A, null, 'transform')).items.map((i) => i.id), [photo]);
  assert.deepEqual((await thread('ncA', c.A, null, 'meal')).items.map((i) => i.id), [meal]);
  const can = async (who, p) => { await as(who); return (await rows('select chat_photo_allowed($1) a, chat_photo_allowed($1,true) o', [p]))[0]; };
  assert.deepEqual(await can('ncA', path), { a: true, o: false });
  assert.deepEqual(await can('clientA', path), { a: true, o: true });
  for (const who of ['ptA', 'clientB', 'ncB']) assert.deepEqual(await can(who, path), { a: false, o: false }, who);
  assert.deepEqual(await can('admin', '../x.jpg'), { a: false, o: false });
  await as('ncA'); await assert.rejects(rows('select chat_delete($1)', [photo]), /not found/);
  await as('clientA'); assert.equal((await rows('select chat_delete($1) p', [photo]))[0].p, path);
  const t = await thread('ncA');
  assert.equal(t.items.find((i) => i.body === 'Vai lên rõ').reply.deleted, true);
  assert.equal(t.items.find((i) => i.id === photo).photo_path, null);
});
test('unread, retry, no cross-client replies, and nobody to answer', async () => {
  await as('ncA'); await rows('select chat_mark_read($1)', [c.A]);
  assert.equal(await unread('ncA'), 0);
  const m = id(); await send('clientA', { id: m }); await send('clientA', { id: m });
  assert.equal(await unread('ncA'), 1);
  assert.equal(await unread('admin'), 0, 'admin is not notified while a coach takes part');
  await assert.rejects(send('clientB', { client: c.B }), /CHAT_NO_COACH/);
  const other = await send('admin', { client: c.B });
  await assert.rejects(send('ncA', { reply: other }), /not found/);
});
test('pause and resume are logged with time, person and reason; a paused chat takes no messages', async () => {
  const status = async (who, s, why = null) => { await as(who); return rows('select set_client_status($1,$2,$3)', [c.A, s, why]); };
  for (const who of ['ptA', 'ncA', 'clientA']) await assert.rejects(status(who, 'inactive'), /permission/, who);
  await status('admin', 'inactive', 'Đi du lịch'); await status('admin', 'inactive');
  await assert.rejects(send('ncA'), /CHAT_PAUSED/);
  // Locked out at once, even with a session that is still open.
  await as('clientA');
  await assert.rejects(rows('select chat_unread() n, chat_thread($1)', [c.A]), /CHAT_CLOSED/);
  assert.equal((await rows('select * from clients')).length, 0);
  assert.equal((await rows('select fxa_is_own_client($1) x', [c.A]))[0].x, false);
  await assert.rejects(rows("select set_own_contact('q@example.test', null)"), /ACCOUNT_PAUSED/);
  const mine = (await rows('select * from my_account_status()'))[0];
  assert.equal(mine.paused, true); assert.ok(mine.since);
  await as('ptA'); assert.equal((await rows('select id from clients where id=$1', [c.A])).length, 1, 'staff still see the client');
  await status('manager', 'active');
  await as(null); await rows("update clients set status='inactive' where id=$1", [c.A]); await rows("update clients set status='active' where id=$1", [c.A]);
  await as('admin');
  const log = await rows('select old_status o,new_status n,reason r,changed_by b,changed_at from client_status_log order by changed_at');
  assert.deepEqual(log.map((x) => [x.o, x.n, x.r, x.b]), [['active', 'inactive', 'Đi du lịch', u.admin], ['inactive', 'active', null, u.manager], ['active', 'inactive', null, null], ['inactive', 'active', null, null]]);
  await as('clientA'); assert.equal((await rows('select * from client_status_log')).length, 0);
  assert.equal((await rows('select * from clients')).length, 1, 'everything is back after resuming');
  assert.equal((await rows('select * from my_account_status()'))[0].paused, false);
  await as('admin'); await assert.rejects(rows('delete from client_status_log'), /permission denied/);
});
test('a client edits only their own email and phone', async () => {
  const set = async (who, e, p) => { await as(who); return rows('select set_own_contact($1,$2)', [e, p]); };
  await assert.rejects(set('ncA', 'x@example.test', null), /Access denied/);
  await assert.rejects(set('clientA', 'nope', null), /EMAIL_INVALID/);
  await assert.rejects(set('clientA', 'new@example.test', 'abc'), /PHONE_INVALID/);
  await assert.rejects(set('clientA', 'clientB@example.test', null), /EMAIL_TAKEN/);
  await set('clientA', ' New@example.test ', '+1 (416) 555-0101');
  await as(null);
  assert.deepEqual((await rows('select email, phone from clients order by full_name')).map((r) => [r.email, r.phone]), [['new@example.test', '+1 (416) 555-0101'], [null, null]]);
  assert.equal((await rows('select email from profiles where id=$1', [u.clientA]))[0].email, 'clientA@example.test');
});

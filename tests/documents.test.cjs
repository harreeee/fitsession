// Document centre: who can read, publish, send and take back, and who can open the files.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');

const MIGRATION = M + '20261225140000_document_center.sql';
const ids = {};
let db, u, c, as, rows;
const make = async (key, over = {}) => {
  const d = { title: key, topic: 'meal_prep', body: 'Text', audience: 'shared', file_path: null, ...over };
  const [row] = await rows('insert into documents(title,topic,body,audience,file_path,file_name) values($1,$2,$3,$4,$5,$6) returning *', [d.title, d.topic, d.body, d.audience, d.file_path, d.file_path ? 'a.pdf' : null]);
  ids[key] = row.id;
  return row;
};
const send = (doc, clients, message = null) => rows('select send_document($1,$2,$3) as n', [doc, clients, message]).then((r) => r[0].n);
const titles = async () => (await rows('select title from documents order by title')).map((r) => r.title);
const file = (who) => `${u[who]}/${crypto.randomUUID()}.pdf`;
const upload = (name) => rows("insert into storage.objects(bucket_id,name) values('documents',$1)", [name]);
const canOpen = async (name) => (await rows("select id from storage.objects where bucket_id='documents' and name=$1", [name])).length === 1;

before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await db.exec(read(MIGRATION));
  await db.exec(read(MIGRATION));
});
after(() => db.close());

test('starter articles are for staff until a nutrition coach publishes them', async () => {
  await as('clientA');
  assert.deepEqual(await titles(), []);
  await as('ncA');
  assert.equal((await titles()).length, 4);
  await rows("update documents set audience='library' where title='Same-calorie food swaps'");
  await as('clientB');
  assert.deepEqual(await titles(), ['Same-calorie food swaps']);
  await as('gone');
  assert.deepEqual(await titles(), []);
});

test('PTs add and send, but do not publish to everyone or edit others', async () => {
  await as('ptA');
  assert.equal((await make('Prep guide')).created_by, u.ptA);
  await assert.rejects(() => make('Public by PT', { audience: 'library' }), /row-level security/);
  await assert.rejects(() => rows("update documents set audience='library' where id=$1", [ids['Prep guide']]), /row-level security/);
  await as('ptB');
  assert.equal((await rows("update documents set title='x' where id=$1 returning id", [ids['Prep guide']])).length, 0);
  for (const who of ['clientA', 'manager', 'gone']) {
    await as(who);
    await assert.rejects(() => make('No'), /row-level security/, who);
  }
});

test('sending: own clients only, all or nothing', async () => {
  await as('ptA');
  await assert.rejects(() => send(ids['Prep guide'], [c.A, c.B]), /not assigned/);
  await assert.rejects(() => send(ids['Prep guide'], []), /between 1 and 200/);
  assert.equal(await send(ids['Prep guide'], [c.A, c.A], ' For Sunday '), 1);
  for (const who of ['ptB', 'manager', 'clientA', 'gone']) {
    await as(who);
    await assert.rejects(() => send(ids['Prep guide'], [c.A]), /Access denied|not assigned|permission/i, who);
  }
  await as('clientA');
  assert.deepEqual(await titles(), ['Prep guide', 'Same-calorie food swaps']);
  assert.equal((await rows('select message from document_shares'))[0].message, 'For Sunday');
  await assert.rejects(() => rows("insert into document_shares(document_id,client_id) values($1,$2)", [ids['Prep guide'], c.A]), /permission denied/);
  await as('clientB');
  assert.deepEqual(await titles(), ['Same-calorie food swaps']);
  assert.equal((await rows('select id from document_shares')).length, 0);
});

test('opened is recorded for the client who opened it; sending again marks it new', async () => {
  await as('admin');
  await send(ids['Prep guide'], [c.B]);
  await as('clientA');
  await rows('select mark_document_opened($1)', [ids['Prep guide']]);
  await as('ptA');
  const seen = await rows('select client_id, opened_at from document_shares where document_id=$1', [ids['Prep guide']]);
  assert.ok(seen.find((s) => s.client_id === c.A).opened_at);
  assert.equal(seen.find((s) => s.client_id === c.B).opened_at, null);
  await send(ids['Prep guide'], [c.A]);
  assert.equal((await rows('select opened_at from document_shares where client_id=$1', [c.A]))[0].opened_at, null);
});

test('PDF files open only for people who may read the document', async () => {
  const path = file('ptA');
  await as('ptA');
  await upload(path);
  await assert.rejects(() => upload(file('ptB')), /row-level security/);
  await make('PDF', { body: null, file_path: path });
  await assert.rejects(() => make('Empty', { body: ' ' }), /check constraint/);
  await assert.rejects(() => make('Path', { file_path: '../x.pdf' }), /check constraint|Upload the file again/);
  await as('ptB');
  await assert.rejects(() => make('Stolen file', { file_path: file('ptA') }), /Upload the file again/);
  assert.equal(await canOpen(path), true); // staff may view everything
  await as('clientA');
  assert.equal(await canOpen(path), false);
  await assert.rejects(() => upload(file('clientA')), /row-level security/);
  await as('ptA');
  await send(ids.PDF, [c.A]);
  assert.equal((await rows('delete from storage.objects where name=$1 returning id', [path])).length, 0); // in use
  await as('clientA');
  assert.equal(await canOpen(path), true);
  await as('clientB');
  assert.equal(await canOpen(path), false);
  await as('gone');
  assert.equal(await canOpen(path), false);
});

test('taking back a wrong send and archiving close the access', async () => {
  const [{ file_path: path }] = await as('ptB').then(() => rows('select file_path from documents where id=$1', [ids.PDF]));
  assert.equal((await rows('delete from document_shares where document_id=$1 returning id', [ids.PDF])).length, 0); // not the sender
  await as('ptA');
  assert.equal((await rows('delete from document_shares where document_id=$1 returning id', [ids.PDF])).length, 1);
  await as('clientA');
  assert.equal(await canOpen(path), false);
  await as('ncA');
  await rows("update documents set status='archived' where id=$1", [ids['Prep guide']]);
  await assert.rejects(() => send(ids['Prep guide'], [c.A]), /not available/);
  await assert.rejects(() => rows('delete from documents'), /permission denied/);
  await as('clientA');
  assert.deepEqual(await titles(), ['Same-calorie food swaps']);
});

test('signed out: nothing; rollback removes it all', async () => {
  await db.exec('reset role; set role anon');
  await assert.rejects(() => rows('select id from documents'), /permission denied/);
  await assert.rejects(() => rows('select mark_document_opened($1)', [ids.PDF]), /permission denied/);
  await as(null);
  await db.exec('begin');
  await db.exec(read('supabase/rollback/20261225140000_document_center_down.sql'));
  assert.equal((await rows("select to_regclass('public.documents') as t"))[0].t, null);
  assert.equal((await rows("select count(*)::int as n from pg_policies where schemaname='storage' and policyname ilike '%documents%'"))[0].n, 0);
  await db.exec('rollback');
});

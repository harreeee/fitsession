// Emails and photos beside client names: only for those who may already read the name or photo. Synthetic data only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { withFoundation, read, M } = require('./with-foundation.cjs');
let db, u, c, as, rows;
before(async () => {
  ({ db, u, c, as, rows } = await withFoundation());
  await as(null);
  await db.exec('alter table profiles add column if not exists profile_photo_path text; alter table clients add column if not exists email text;');
  await db.exec(read(M + '20270103100000_client_cards.sql'));
  await db.query("update clients set email='a@example.test' where id=$1", [c.A]);
  await db.query('update profiles set profile_photo_path=$2 where id=$1', [u.clientA, `${u.clientA}/avatar.jpg`]);
});
after(() => db.close());
const cards = async (who) => { await as(who); return rows('select * from fxa_client_cards($1)', [[c.A, c.B]]); };
test('admin and the client\'s own coach see email and photo', async () => {
  for (const who of ['admin', 'ptA']) {
    const a = (await cards(who)).find((r) => r.id === c.A);
    assert.deepEqual([a.email, a.photo_path], ['a@example.test', `${u.clientA}/avatar.jpg`], who);
  }
});
test('nobody gets more clients than the names they may read; a photo needs the photo right', async () => {
  for (const who of ['admin', 'ptA', 'ptB', 'ncA'].filter((w) => u[w])) {
    const got = (await cards(who)).map((r) => r.id).sort();
    const names = (await rows('select id from fxa_client_names($1)', [[c.A, c.B]])).map((r) => r.id).sort();
    assert.deepEqual(got, names, who);
    for (const r of await rows('select * from fxa_client_cards($1)', [[c.A]])) {
      const [{ ok }] = await rows('select fxa_can_view_profile_photo($1) ok', [`${u.clientA}/avatar.jpg`]);
      assert.equal(Boolean(r.photo_path), ok, who);
    }
  }
});
test('clients cannot call it', async () => { await assert.rejects(cards('clientA'), /Access denied|permission/); });

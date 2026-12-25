// Food library: who can read and change it, what the numbers must satisfy, and the client-side maths.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');

const read = (f) => fs.readFileSync(f, 'utf8');
const MIGRATION = 'supabase/migrations/20261225130000_food_library.sql';
const u = Object.fromEntries(['admin', 'manager', 'trainer', 'nutrition_coach', 'client', 'deactivated'].map((r) => [r, crypto.randomUUID()]));
let db;

async function as(role) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [role ? u[role] : '']);
  if (role) await db.exec('set role authenticated');
}
const rows = async (q, p = []) => (await db.query(q, p)).rows;
const add = (over = {}) => {
  const f = { name_vi: 'Món thử', name_en: 'Test dish', category: 'meals', kcal: 100, protein_g: 5, carbs_g: 10, fat_g: 4, portions: '[]', ...over };
  return rows('insert into foods(name_vi,name_en,category,kcal,protein_g,carbs_g,fat_g,portions,source) values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9) returning *', [f.name_vi, f.name_en, f.category, f.kcal, f.protein_g, f.carbs_g, f.fat_g, f.portions, f.source ?? 'usda']);
};

before(async () => {
  db = new PGlite();
  await db.exec(read('tests/base-schema.sql'));
  await db.exec("create or replace function public.current_user_role() returns text language sql stable security definer set search_path='' as $$select role from public.profiles where id=auth.uid()$$; create schema if not exists fxa_private;");
  for (const [role, id] of Object.entries(u)) await db.query('insert into profiles(id,role,full_name) values($1,$2,$2)', [id, role]);
  await db.exec(read(MIGRATION));
  await db.exec(read(MIGRATION)); // running it twice changes nothing
});
after(() => db.close());

test('seed: plausible numbers, both languages, dishes wait for review', async () => {
  await as(null);
  const all = await rows('select * from foods');
  assert.ok(all.length > 200);
  assert.equal(new Set(all.map((f) => f.name_vi.toLowerCase())).size, all.length);
  for (const f of all) {
    assert.equal(f.status, f.source === 'estimate' ? 'review' : 'active', f.name_vi);
    assert.ok(f.portions.length && f.source_ref, f.name_vi);
    // Alcohol carries energy that is not protein, carbs or fat.
    if (/^(Bia|Rượu)/.test(f.name_vi)) continue;
    const fromMacros = 4 * f.protein_g + 4 * f.carbs_g + 9 * f.fat_g;
    assert.ok(Math.abs(f.kcal - fromMacros) <= Math.max(12, 0.17 * f.kcal), `${f.name_vi}: ${f.kcal} vs ${fromMacros}`);
  }
});

test('clients see active foods only; deactivated and signed-out see none', async () => {
  await as('client');
  assert.deepEqual((await rows('select distinct status from foods')).map((r) => r.status), ['active']);
  await as('deactivated');
  assert.equal((await rows('select id from foods')).length, 0);
  await db.exec('reset role; set role anon');
  await assert.rejects(() => rows('select id from foods'), /permission denied/);
});

test('only nutrition coaches and admins change the library; nobody deletes', async () => {
  for (const role of ['client', 'trainer', 'manager', 'deactivated']) {
    await as(role);
    await assert.rejects(() => add(), /row-level security/, role);
    assert.equal((await rows("update foods set kcal = 1 where name_vi = 'Cơm trắng' returning id")).length, 0, role);
  }
  await as('nutrition_coach');
  const [mine] = await add();
  assert.equal(mine.source, 'studio'); // cannot claim to be USDA
  assert.equal(mine.updated_by, u.nutrition_coach);
  await assert.rejects(() => rows('delete from foods'), /permission denied/);
  await as('admin');
  assert.equal((await add({ name_vi: 'Món admin' })).length, 1);
});

test('approving keeps the source; changing numbers marks the food as studio data', async () => {
  await as('nutrition_coach');
  const [ok] = await rows("update foods set status = 'active' where name_vi = 'Phở bò' returning *");
  assert.equal(ok.source, 'estimate');
  const [changed] = await rows("update foods set kcal = 70 where name_vi = 'Phở bò' returning *");
  assert.equal(changed.source, 'studio');
  await as('client');
  assert.equal((await rows("select id from foods where name_vi = 'Phở bò'")).length, 1);
});

test('impossible values are refused', async () => {
  await as('nutrition_coach');
  for (const bad of [
    { kcal: 951 }, { kcal: -1 }, { protein_g: 60, carbs_g: 60 }, { name_vi: '  ' }, { category: 'x' }, { name_vi: 'CƠM TRẮNG' },
    { portions: '[{"vi":"1 tô","en":"1 bowl","amount":0}]' }, { portions: '[{"vi":"","en":"1 bowl","amount":5}]' }, { portions: '{"a":1}' }, { portions: '[{"vi":"a","en":"b"}]' },
  ]) await assert.rejects(() => add({ name_vi: 'Món sai', ...bad }), undefined, JSON.stringify(bad));
});

test('rollback removes the library only', async () => {
  await as(null);
  await db.exec('begin');
  await db.exec(read('supabase/rollback/20261225130000_food_library_down.sql'));
  assert.equal((await rows("select to_regclass('public.foods') as t"))[0].t, null);
  await db.exec('rollback');
});

const lib = (name) => {
  require('./register.cjs');
  const Module = require('node:module');
  const path = require('node:path');
  const original = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    if (request === '@/lib/supabaseClient') return path.resolve('tests/register.cjs'); // no network in unit tests
    if (request.startsWith('@/')) return path.resolve(request.slice(2) + '.ts');
    return original.call(this, request, ...rest);
  };
  try { return require(`../lib/${name}.ts`); } finally { Module._resolveFilename = original; }
};

test('search works without Vietnamese marks and in English', async () => {
  await as(null);
  const f = lib('foods');
  const all = await rows('select * from foods order by name_vi');
  const top = (q) => f.searchFoods(all, q).map((x) => x.name_vi);
  assert.equal(top('cơm')[0].startsWith('Cơm'), true);
  assert.ok(top('com trang').includes('Cơm trắng'));
  assert.equal(top('com trang')[0], 'Cơm trắng');
  assert.ok(top('white rice').includes('Cơm trắng'));
  assert.ok(top('rice').slice(0, 2).includes('Cơm trắng'));
  assert.equal(top('dau hu chien')[0], 'Đậu hũ chiên');
  assert.equal(top('Dứa')[0], 'Thơm (dứa)');
  assert.deepEqual(top('zzz'), []);
  assert.deepEqual(top('   '), []);
});

test('nutrients follow the amount; unknown stays unknown', () => {
  const f = lib('foods');
  const rice = f.pickFromFood({ id: '1', name_vi: 'Cơm', name_en: 'Rice', category: 'grains', food_state: 'cooked', base_unit: 'g', kcal: 130, protein_g: 2.7, carbs_g: 28.2, fat_g: 0.3, portions: [{ vi: '1 chén', en: '1 cup', amount: 158 }], source: 'usda' }, 'vi');
  assert.equal(rice.amount, 158);
  assert.deepEqual(f.nutrientsFor(rice, 200, 'g'), { kcal: 260, protein_g: 5.4, carbs_g: 56.4, fat_g: 0.6 });
  assert.equal(f.nutrientsFor(rice, 4, 'oz').kcal, 147);
  assert.equal(f.nutrientsFor(rice, 1, 'cup'), null);
  assert.equal(f.nutrientsFor(rice, NaN, 'g'), null);
  const item = (over) => ({ name: 'Cơm nhà', amount: 200, unit: 'g', food_state: null, kcal: 260, protein_g: null, carbs_g: 0, fat_g: null, ...over });
  const recent = f.recentPicks([item(), item({ name: 'com nha' }), item({ name: 'X', amount: null }), item({ name: 'Trứng', amount: 2, unit: 'piece', kcal: 156 })]);
  assert.deepEqual(recent.map((r) => r.name), ['Cơm nhà', 'Trứng']);
  assert.deepEqual(f.nutrientsFor(recent[0], 100, 'g'), { kcal: 130, protein_g: null, carbs_g: 0, fat_g: null });
  assert.equal(f.nutrientsFor(recent[1], 3, 'piece').kcal, 234);
});

test('a nutrient nobody entered is unknown, not zero', () => {
  const { totals } = lib('meals');
  const total = totals([{ entry_mode: 'detailed', meal_items: [{ kcal: 100, protein_g: null, carbs_g: 0, fat_g: null }] }]);
  assert.equal(total.known.kcal, 1);
  assert.equal(total.known.protein_g, 0);
  assert.equal(total.known.carbs_g, 1);
  assert.equal(total.allComplete, false);
});

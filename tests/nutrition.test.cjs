// Isolated tests for meal logging and coach review (V2 Phase 1 nutrition), synthetic data only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');

let db;
const u = { admin: crypto.randomUUID(), manager: crypto.randomUUID(), pt: crypto.randomUUID(), coach: crypto.randomUUID(), otherCoach: crypto.randomUUID(), client: crypto.randomUUID(), client2: crypto.randomUUID() };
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
const one = async (q, p = []) => (await db.query(q, p)).rows[0];
const addMeal = (clientId, by, extra = '') =>
  db.query(`insert into meals(client_id,eaten_at,meal_type,source,recorded_by${extra ? ',' + extra.split('=')[0] : ''}) values($1,now(),'lunch','client',$2${extra ? ",'" + extra.split('=')[1] + "'" : ''}) returning id`, [clientId, by]);

before(async () => {
  db = new PGlite();
  await db.exec(fs.readFileSync('tests/base-schema.sql', 'utf8'));
  await db.exec("create or replace function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;");
  await db.exec(fs.readFileSync('supabase/migrations/20260907202306_core_booking_repair.sql', 'utf8'));
  await db.exec("create or replace function public.current_user_role() returns text language sql stable security definer set search_path='' as $$select role from public.profiles where id=auth.uid()$$;");
  await db.exec(fs.readFileSync('supabase/migrations/20261223140000_progress_tracking.sql', 'utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/20261223160000_meal_logging.sql', 'utf8'));
  const roles = { admin: 'admin', manager: 'manager', pt: 'trainer', coach: 'nutrition_coach', otherCoach: 'nutrition_coach', client: 'client', client2: 'client' };
  for (const [k, id] of Object.entries(u)) await db.query('insert into profiles(id,role,full_name)values($1,$2,$3)', [id, roles[k], k]);
  await db.query("insert into clients(id,profile_id,full_name,qr_token,assigned_trainer_id,assigned_nutrition_coach_id)values($1,$2,'Client A','qr-a',$3,$4),($5,$6,'Client B','qr-b',null,null)", [c1, u.client, u.pt, u.coach, c2, u.client2]);
});
after(async () => { await db?.close(); });

let mealId;

test('client logs a detailed meal; unknown nutrients stay null', async () => {
  await actor(u.client);
  mealId = (await addMeal(c1, u.client)).rows[0].id;
  await db.query("insert into meal_items(meal_id,position,name,amount,unit,food_state,kcal,protein_g) values($1,0,'Cơm trắng',150,'g','cooked',195,4),($1,1,'Chicken breast',120,'g','cooked',null,null)", [mealId]);
  const m = await one('select version, review_status from meals where id=$1', [mealId]);
  assert.equal(m.version, 1);
  assert.equal(m.review_status, 'pending');
  const totals = await one('select sum(kcal) as kcal, count(*) filter (where kcal is null)::int as unknown from meal_items where meal_id=$1', [mealId]);
  assert.equal(Number(totals.kcal), 195);
  assert.equal(totals.unknown, 1);
});

test('photo-only meal needs a photo; client cannot pre-review or pose as coach', async () => {
  await actor(u.client);
  await assert.rejects(addMeal(c1, u.client, 'mode=photo_only'), /check constraint/);
  await addMeal(c1, u.client, 'photo_path=' + c1 + '/a.jpg');
  await assert.rejects(addMeal(c1, u.client, 'review_status=reviewed'), /row-level security/);
  await assert.rejects(db.query("insert into meals(client_id,eaten_at,meal_type,source,recorded_by) values($1,now(),'lunch','coach',$2)", [c1, u.client]), /row-level security/);
  await assert.rejects(addMeal(c2, u.client), /row-level security/);
});

test('assigned coach reviews; client cannot change the review', async () => {
  await actor(u.coach);
  await db.query("update meals set review_status='reviewed', coach_feedback='Good protein' where id=$1", [mealId]);
  let m = await one('select review_status, reviewed_by, reviewed_version from meals where id=$1', [mealId]);
  assert.equal(m.review_status, 'reviewed');
  assert.equal(m.reviewed_by, u.coach);
  assert.equal(m.reviewed_version, 1);
  await assert.rejects(db.query("update meals set notes='changed' where id=$1", [mealId]), /review a meal but not change it/);
  await assert.rejects(db.query("insert into meal_items(meal_id,name) values($1,'x')", [mealId]), /row-level security/);

  await actor(u.client);
  await db.query("update meals set coach_feedback='fake', review_status='needs_changes' where id=$1", [mealId]);
  m = await one('select review_status, coach_feedback from meals where id=$1', [mealId]);
  assert.equal(m.review_status, 'reviewed');
  assert.equal(m.coach_feedback, 'Good protein');
});

test('editing a reviewed meal reopens the review and raises the version', async () => {
  await actor(u.client);
  await db.query("update meal_items set amount=200 where meal_id=$1 and position=0", [mealId]);
  let m = await one('select version, review_status, coach_feedback from meals where id=$1', [mealId]);
  assert.equal(m.version, 2);
  assert.equal(m.review_status, 'pending');
  assert.equal(m.coach_feedback, 'Good protein');
  await db.query("insert into meal_items(meal_id,position,name) values($1,2,'Rau')", [mealId]);
  m = await one('select version from meals where id=$1', [mealId]);
  assert.equal(m.version, 2, 'still pending: no extra bump');
  await db.query("update meals set notes='after gym' where id=$1", [mealId]);
  m = await one('select version from meals where id=$1', [mealId]);
  assert.equal(m.version, 3);
});

test('isolation: other clients, unassigned coach and managers', async () => {
  await actor(u.client2);
  assert.equal((await one('select count(*)::int as n from meals')).n, 0);
  assert.equal((await one('select count(*)::int as n from meal_items')).n, 0);
  await actor(u.otherCoach);
  assert.equal((await one('select count(*)::int as n from meals')).n, 0);
  await db.query("update meals set review_status='reviewed' where id=$1", [mealId]);
  await actor(u.manager);
  assert.ok((await one('select count(*)::int as n from meals')).n >= 1);
  await db.query("update meals set review_status='reviewed' where id=$1", [mealId]);
  await root();
  assert.equal((await one('select review_status from meals where id=$1', [mealId])).review_status, 'pending');
});

test('PT of the client reads; client deletes own meal with its items', async () => {
  await actor(u.pt);
  assert.ok((await one('select count(*)::int as n from meal_items')).n >= 3);
  await actor(u.client);
  await db.query('delete from meals where id=$1', [mealId]);
  await root();
  assert.equal((await one('select count(*)::int as n from meal_items where meal_id=$1', [mealId])).n, 0);
});

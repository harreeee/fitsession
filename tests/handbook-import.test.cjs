// Handbook V2: five programs, imported whole as drafts, once, and usable after approval.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { withFoundation, read, M } = require('./with-foundation.cjs');

const SCHEMA = M + '20261231100000_workout_plan_details.sql';
const IMPORT = M + '20261231110000_handbook_program_import.sql';
const down = (f) => read('supabase/rollback/' + f.replace(M, '').replace('.sql', '_down.sql'));
const json = JSON.parse(read('scripts/handbook-import/FxA_Handbook_Workout_Templates_V2.json'));
const mapping = JSON.parse(read('scripts/handbook-import/mapping.json'));
const sessions = json.programs.flatMap((p) => p.workouts.map((w) => ({ ...w, program: p })));
let db, c, as, rows, earlier;
const admin = async (q, p) => { await as(null); return rows(q, p); };
const call = async (sql, p = []) => Object.values((await rows(`select ${sql} as r`, p))[0])[0];
const all = async () => {
  const out = {};
  for (const t of ['workout_exercises', 'workout_programs', 'workout_templates', 'workout_template_items', 'client_workouts', 'client_workout_items']) out[t] = await admin(`select * from ${t} order by 1`);
  return out;
};
const tpl = async (key) => (await admin('select * from workout_templates where source_key=$1', ['fxa-hb/' + key]))[0];
const approve = async (key) => { await as('admin'); await rows("update workout_templates set status='ready' where source_key=$1", ['fxa-hb/' + key]); return (await tpl(key)).id; };
const pick = (row, keys) => Object.fromEntries(keys.map((k) => [k, row[k]]));

before(async () => {
  ({ db, c, as, rows } = await withFoundation());
  for (const f of ['20261225180000_own_workouts', '20261227100000_workout_template_programs', '20261227110000_workout_program_import', '20261228110000_workout_program_goals', '20261229100000_advanced_programs', '20261230100000_client_programs']) await db.exec(read(M + f + '.sql'));
  // A client already has a workout from the earlier library.
  const [t] = await admin("select id from workout_templates where source_key='fxa-21/16'");
  await as('ptA'); await call('assign_workout_template($1,$2)', [c.A, t.id]);
  earlier = { items: await admin('select * from workout_template_items order by id'), copies: await admin('select * from client_workout_items order by id'), exercises: await admin('select * from workout_exercises order by id'), templates: await admin('select * from workout_templates order by id') };
  await db.exec(read(SCHEMA)); await db.exec(read(SCHEMA));
  await db.exec(read(IMPORT));
});
after(() => db.close());

test('5 programs and 20 workouts, texts in both languages, all drafts', async () => {
  const programs = await admin('select * from workout_programs where program_key is not null order by position');
  assert.equal(programs.length, 5);
  json.programs.forEach((p, i) => {
    const got = programs[i];
    assert.deepEqual([got.program_key, got.title, got.title_en, got.how_to, got.how_to_en, got.goal, got.goal_en, got.details.phase, got.weeks, got.revision, got.best_for],
      [p.program_key, p.name_vi, p.name_en, p.description_vi, p.description_en, p.general_goal_vi, p.general_goal_en, p.phase, p.duration_weeks, p.template_revision, p.target_profile]);
    for (const k of ['schedule', 'variants', 'target_profile', 'entry_criteria', 'review_or_exit_criteria', 'source_alignment', 'coach_notes', 'sources']) assert.deepEqual(got.details[k], p[k], k);
    assert.deepEqual(got.details.general_notes, json.general_notes);
  });
  const got = await admin("select t.*, p.program_key from workout_templates t join workout_programs p on p.name=t.program where p.program_key is not null order by p.position, (t.plan->>'order')::int");
  assert.equal(got.length, 20);
  assert.equal(sessions.length, 20);
  sessions.forEach((w, i) => {
    assert.deepEqual([got[i].source_key, got[i].program_key, got[i].title, got[i].title_en, got[i].description, got[i].description_en, got[i].status], ['fxa-hb/' + w.session_key, w.program.program_key, w.name_vi, w.name_en, w.description_vi, w.description_en, 'draft']);
    for (const k of ['coach_notes', 'assessment_checklist', 'sources']) assert.deepEqual(got[i].plan[k], w[k]?.length ? w[k] : undefined, k);
  });
});

test('all 190 rows equal the JSON: order, block, sets or rounds, ranges, units, RIR, rest', async () => {
  const en = Object.fromEntries(json.exercise_catalog.map((e) => [e.exercise_key, mapping.reuse[e.exercise_key] || e.name_en.replace('’', "'")]));
  let checked = 0;
  for (const w of sessions) {
    const got = await admin('select i.*, e.name_en from workout_template_items i join workout_templates t on t.id=i.template_id join workout_exercises e on e.id=i.exercise_id where t.source_key=$1 order by i.position', ['fxa-hb/' + w.session_key]);
    const want = w.blocks.flatMap(({ exercises, ...block }) => exercises.map((row) => ({ block, row, last: row === exercises.at(-1) })));
    assert.equal(got.length, want.length, w.session_key);
    want.forEach(({ block, row, last }, i) => {
      const { block: gotBlock, start, ...gotRow } = got[i].plan;
      assert.deepEqual(gotBlock, block); assert.deepEqual(gotRow, row);
      assert.equal(got[i].position, i); assert.equal(got[i].name_en, en[row.exercise_key]);
      assert.deepEqual(pick(got[i], ['sets', 'reps', 'rest_seconds']), start);
      const rx = row.prescription, q = rx.quantity_range;
      const group = block.block_type !== 'straight_set';
      assert.equal(got[i].sets, group ? block.rounds_range.min : rx.set_count);
      assert.deepEqual(got[i].reps.match(/\d+/g).map(Number), q.min === q.max ? [q.min] : [q.min, q.max]);
      assert.equal(/sec/.test(got[i].reps), rx.quantity_unit === 'seconds'); assert.equal(/per side/.test(got[i].reps), rx.per_side);
      assert.equal(got[i].rest_seconds, (group ? (last ? block.rest_after_round_seconds_range : block.rest_between_exercises_seconds_range) : rx.rest_after_set_seconds_range).max);
      checked += 1;
    });
  }
  assert.equal(checked, 190);
});

test('library: 30 reused and untouched, 19 new, no doubles, no near-copy of an earlier workout', async () => {
  const now = await admin('select * from workout_exercises order by id');
  assert.deepEqual(now.filter((e) => earlier.exercises.some((x) => x.id === e.id)), earlier.exercises);
  assert.equal(now.length - earlier.exercises.length, 19);
  const plain = (n) => n.toLowerCase().replace(/\bdb\b/g, 'dumbbell').replace(/\bbb\b/g, 'barbell').replace(/[^a-z0-9]/g, '');
  for (const names of [now.map((e) => e.name.toLowerCase()), now.map((e) => plain(e.name_en))]) assert.equal(new Set(names).size, names.length);
  assert.equal((await admin("select count(distinct i.exercise_id)::int n from workout_template_items i join workout_templates t on t.id=i.template_id where t.source_key like 'fxa-hb/%'"))[0].n, 49);
  const sets = await admin("select t.title, t.source_key like 'fxa-hb/%' hb, array_agg(distinct i.exercise_id::text) ids from workout_templates t join workout_template_items i on i.template_id=t.id group by t.id");
  let most = 0;
  for (const a of sets.filter((s) => s.hb)) for (const b of sets.filter((s) => !s.hb)) { const both = a.ids.filter((x) => b.ids.includes(x)).length; most = Math.max(most, both / (a.ids.length + b.ids.length - both)); }
  assert.ok(most < 0.5, `overlap ${most}`);
  console.log('largest overlap with an earlier workout', most.toFixed(2));
});

test('earlier templates and client copies are unchanged; nothing new is assigned', async () => {
  const same = (got, want) => assert.deepEqual(got.map((r, i) => pick(r, Object.keys(want[i]))), want);
  same(await admin("select i.* from workout_template_items i join workout_templates t on t.id=i.template_id where t.source_key not like 'fxa-hb/%' order by i.id"), earlier.items);
  same(await admin('select * from client_workout_items order by id'), earlier.copies);
  same(await admin('select * from workout_templates where source_key not like \'fxa-hb/%\' order by id'), earlier.templates);
  assert.equal((await admin("select 1 from workout_templates where source_key not like 'fxa-hb/%' and status<>'ready'")).length, 0);
  assert.equal((await admin('select 1 from client_workouts')).length, 1);
});

test('running it again changes nothing, also after a coach edited a workout and kept the plan', async () => {
  const first = await all();
  await as(null); await db.exec(read(IMPORT)); assert.deepEqual(await all(), first);
  const t = await tpl('p3-gm-lower');
  const items = (await admin('select exercise_id, sets, reps, rest_seconds, notes, plan from workout_template_items where template_id=$1 order by position', [t.id]));
  await as('ptA');
  await assert.rejects(call('save_workout_template($1,$2,$3,$4)', [t.id, t.updated_at, { title: t.title }, JSON.stringify(items.map(({ plan, ...i }) => i))]), /WORKOUT_CHANGED/, 'an old page cannot drop the plan');
  items[1].sets = 4;
  await call('save_workout_template($1,$2,$3,$4)', [t.id, t.updated_at, { title: t.title, title_en: t.title_en, description: t.description, description_en: t.description_en }, JSON.stringify(items)]);
  const edited = await all();
  const after = edited.workout_template_items.filter((i) => i.template_id === t.id).sort((a, b) => a.position - b.position);
  assert.deepEqual(after.map((i) => i.plan), items.map((i) => i.plan)); assert.equal(after[1].sets, 4);
  assert.equal(edited.workout_templates.find((x) => x.id === t.id).status, 'draft');
  await as(null); await db.exec(read(IMPORT)); assert.deepEqual(await all(), edited);
});

test('a changed library, a double or a same-named workout stops the whole import', async () => {
  await as(null);
  for (const [change, error] of [
    ["update workout_exercises set name_en='Changed' where name_en='Goblet squat'", /missing or doubled: Goblet squat/],
    ["insert into workout_exercises(name,name_en) values ('Khác','Rack Pull')", /already has these exercises: Khác/],
    ["insert into workout_templates(title) values ('Hinge + Đẩy')", /already exist: Hinge/],
  ]) {
    await db.exec("begin; delete from workout_templates where source_key like 'fxa-hb/%'; delete from workout_programs where program_key is not null; delete from workout_exercises where name_en='Rack Pull'");
    await db.exec(change + '; savepoint s');
    await assert.rejects(db.exec(read(IMPORT)), error);
    await db.exec('rollback to s');
    assert.equal((await rows('select 1 from workout_programs where program_key is not null')).length, 0);
    await db.exec('rollback');
  }
});

test('drafts cannot be given out, and only an admin approves them', async () => {
  const t = await tpl('foundation-anterior');
  await as('ptA');
  assert.equal((await rows('select 1 from workout_programs where program_key is not null')).length, 5);
  await assert.rejects(call('assign_workout_template($1,$2)', [c.A, t.id]), /TEMPLATE_DRAFT/);
  await assert.rejects(rows("update workout_templates set status='ready' where id=$1", [t.id]), /Only an admin/);
  await assert.rejects(rows("update workout_templates set track_key='gm' where id=$1", [t.id]), /Only an admin/);
  await as('clientA');
  assert.deepEqual(await rows('select 1 from workout_programs'), []); assert.deepEqual(await rows('select 1 from workout_templates'), []);
  await as('manager'); await rows("update workout_templates set status='ready' where id=$1", [t.id]);
  assert.equal((await tpl('foundation-anterior')).status, 'draft', 'managers read the library only');
  await as('admin'); await rows("update workout_templates set status='ready' where id=$1", [t.id]);
  assert.equal((await tpl('foundation-anterior')).status, 'ready');
});

test('assigning: optional blocks stay out unless chosen; the client copy keeps the plan', async () => {
  const id = await approve('foundation-anterior');
  const blocks = sessions.find((w) => w.session_key === 'foundation-anterior').blocks;
  await as('ptA');
  const give = async (mode, optional_blocks) => (await call('assign_workouts($1,$2,$3,true)', [crypto.randomUUID(), c.A, JSON.stringify([{ template_id: id, mode, optional_blocks }])]))[0];
  const plain = await give('pt'), withD = await give('self', [6]);
  await assert.rejects(give('pt', [1]), /Optional block not found/);
  const items = (w) => admin('select * from client_workout_items where client_workout_id=$1 order by position', [w]);
  const count = (orders) => blocks.filter((b) => orders(b)).reduce((n, b) => n + b.exercises.length, 0);
  const a = await items(plain), b = await items(withD);
  assert.equal(a.length, count((x) => !x.optional)); assert.equal(b.length, count((x) => !x.optional || x.order === 6));
  assert.deepEqual(a.map((i) => i.position), a.map((_, i) => i));
  const [w] = await admin('select * from client_workouts where id=$1', [plain]);
  assert.deepEqual([w.title, w.title_en, w.notes_en], ['Kỹ thuật mặt trước', 'Anterior technique', sessions.find((x) => x.session_key === 'foundation-anterior').description_en]);

  // The coach changes numbers and swaps one exercise: the plan stays, notes about the old exercise go.
  const [other] = await admin("select id from workout_exercises where name_en='Plank'");
  const edited = a.map((i) => ({ ...i, target_kg: null })); edited[4].sets = 3; edited[0].exercise_id = other.id; edited[0].exercise_name = 'Plank';
  await as('ptA'); await call('save_client_workout_items($1,$2,$3)', [plain, w.updated_at, JSON.stringify(edited)]);
  const now = await items(plain);
  assert.equal(now[4].sets, 3); assert.deepEqual(now[4].plan, a[4].plan);
  assert.deepEqual(now[0].plan.block, a[0].plan.block); assert.equal(now[0].plan.coach_note, undefined); assert.ok(a[0].plan.coach_note);

  await as('clientA');
  assert.equal((await rows('select id from client_workout_items where client_workout_id=$1', [withD])).length, b.length);
  await call('log_workout_session($1,$2,null,$3)', [withD, JSON.stringify([{ item_id: b[4].id, set_no: 1, weight_kg: 20, reps: 10 }]), crypto.randomUUID()]);
  assert.equal((await admin('select 1 from workout_set_logs where weight_kg=20')).length, 1);
  await as('ptB'); await assert.rejects(call('assign_workout_template($1,$2)', [c.A, id]), /not assigned/);
});

test('GM and GM+ stay apart: own workouts, no shared session, never both for one client', async () => {
  const track = async (k) => (await admin("select * from workout_templates where track_key=$1", [k]));
  const p = json.programs.find((x) => x.variants);
  for (const t of p.schedule.tracks) assert.deepEqual((await track(t.track_key)).map((x) => x.plan.session_key).sort(), [...t.repeat_week].sort());
  assert.equal((await admin('select 1 from workout_templates where track_key is not null')).length, 6);
  const text = JSON.stringify(sessions.filter((w) => w.session_key.startsWith('p3-gmp')).flatMap((w) => w.blocks));
  assert.ok(!/alactic|sprint|drop_set/i.test(text));
  const gm = await approve('p3-gm-upper'), plus = await approve('p3-gmp-upper');
  await as('ptA');
  const first = await call('assign_workout_template($1,$2)', [c.A, gm]);
  await assert.rejects(call('assign_workout_template($1,$2)', [c.A, plus]), /TRACK_CONFLICT/);
  await rows("update client_workouts set status='archived' where id=$1", [first]);
  await call('assign_workout_template($1,$2)', [c.A, plus]);
  await assert.rejects(rows("update client_workouts set status='active' where id=$1", [first]), /TRACK_CONFLICT/, 'restoring the other track is refused too');
});

test('a whole program: one track, its optional parts, and its cycle', async () => {
  await as('admin'); await rows("update workout_templates set status='ready' where program='HB-04'");
  await admin("update client_workouts set status='archived' where client_id=$1 and program_position is null", [c.A]);
  const all = await admin("select id, track_key, program_day from workout_templates where program='HB-04' order by track_key, program_day");
  const day = (t, o) => ({ template_id: t.id, mode: 'pt', counts: true, ...o });
  const give = (list) => call('assign_client_program($1,$2,$3,$4,$5,null)', [crypto.randomUUID(), c.A, 'HB-04', JSON.stringify(list), 4]);
  await as('ptA');
  await assert.rejects(give(all.map((t) => day(t))), /TRACK_CONFLICT/, 'both tracks at once');
  const plus = all.filter((t) => t.track_key === 'gm-plus');
  const id = await give(plus.map((t, i) => day(t, i === 0 ? { optional_blocks: [6] } : {})));
  const w = await admin('select w.program_position, w.plan, count(*) filter (where (i.plan#>>\'{block,optional}\')::boolean)::int extra from client_workouts w join client_workout_items i on i.client_workout_id=w.id where client_program_id=$1 group by w.id order by 1', [id]);
  assert.deepEqual(w.map((x) => [x.plan.session_key, x.extra]), [['p3-gmp-lower', 1], ['p3-gmp-upper', 0], ['p3-gmp-circuit', 0]]);
  await as('ptA');
  const [o] = await rows('select program from training_overview($1)', [[c.A]]);
  assert.deepEqual([o.program.total, o.program.end_after, o.program.title_en], [3, 4, 'GM / GM+ — Phase 3']);
  await admin('delete from client_programs'); await admin("update client_workouts set status='archived' where client_id=$1", [c.A]);
});

test('rollback removes the import and the new columns, keeps client copies and records', async () => {
  const n = (await admin('select count(*)::int n from client_workout_items'))[0].n;
  await assert.rejects(db.exec(down(SCHEMA)), /handbook import first/); await db.exec('rollback');
  await db.exec(down(IMPORT));
  const left = await admin('select id from workout_exercises');
  assert.ok(earlier.exercises.every((e) => left.some((x) => x.id === e.id)));
  assert.equal((await admin('select 1 from workout_templates')).length, earlier.templates.length);
  await db.exec(down(SCHEMA));
  assert.deepEqual(await admin('select * from workout_template_items order by id'), earlier.items);
  assert.equal((await admin('select count(*)::int n from client_workout_items'))[0].n, n);
  const [t] = await admin("select id from workout_templates where source_key='fxa-21/16'");
  await as('ptA'); await call('assign_workouts($1,$2,$3,true)', [crypto.randomUUID(), c.A, JSON.stringify([{ template_id: t.id, mode: 'pt' }])]);
});

-- A trainer's own nutrition: private targets, meal plans, meals and meal photos.
-- Additive. Needs the food library (20261225130000), meal plans (20270109100000) and a trainer's own training (20270116100000).
-- Nothing here refers to a client: no review queue, notice, chat, KPI or report reads these tables, and nobody but the
-- owner has access, not even admins. Trainers get no new right on any client's nutrition.
begin;

-- Targets with history, one at a time. A rest day may have its own; the training weekdays say which day is which, and
-- without them the day is picked by hand (staff_nutrition_days). Macros are shares of the calories, as for clients.
create table if not exists public.staff_nutrition_goals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  kcal integer not null check (kcal between 1000 and 8000),
  protein_pct smallint not null check (protein_pct between 0 and 100),
  carbs_pct smallint not null check (carbs_pct between 0 and 100),
  fat_pct smallint not null check (fat_pct between 0 and 100),
  rest_kcal integer check (rest_kcal between 1000 and 8000),
  rest_protein_pct smallint check (rest_protein_pct between 0 and 100),
  rest_carbs_pct smallint check (rest_carbs_pct between 0 and 100),
  rest_fat_pct smallint check (rest_fat_pct between 0 and 100),
  -- ISO weekdays that are training days; null: picked by hand each day.
  training_weekdays smallint[] check (cardinality(training_weekdays) between 1 and 7 and training_weekdays <@ '{1,2,3,4,5,6,7}'::smallint[]),
  starts_on date not null,
  ended_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (protein_pct + carbs_pct + fat_pct = 100),
  check (num_nonnulls(rest_kcal, rest_protein_pct, rest_carbs_pct, rest_fat_pct) in (0, 4)),
  check (rest_kcal is null or rest_protein_pct + rest_carbs_pct + rest_fat_pct = 100),
  check (rest_kcal is not null or training_weekdays is null),
  check (ended_on is null or ended_on >= starts_on)
);
create unique index if not exists staff_nutrition_goals_one_open on public.staff_nutrition_goals (owner_id) where ended_on is null;
create index if not exists staff_nutrition_goals_owner on public.staff_nutrition_goals (owner_id, starts_on desc);

-- Said by the person for one day; it goes before the weekdays of the target.
create table if not exists public.staff_nutrition_days (
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('training', 'rest')),
  updated_at timestamptz not null default now(),
  primary key (owner_id, day)
);

-- Content as in public.meal_plans: names and nutrients are copied from the library when it is saved.
create table if not exists public.staff_meal_plans (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  content jsonb not null,
  note text check (char_length(note) <= 2000),
  in_use boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (owner_id, request_id)
);
create unique index if not exists staff_meal_plans_one_in_use on public.staff_meal_plans (owner_id) where in_use;

-- What was eaten. The foods and their nutrients are in the row, so a later change of the library or the plan changes nothing here.
create table if not exists public.staff_meals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  eaten_at timestamptz not null,
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'dinner', 'snack', 'other')),
  mode text not null default 'detailed' check (mode in ('detailed', 'photo_only')),
  photo_path text,
  notes text check (char_length(notes) <= 1000),
  -- [{name, amount, unit, food_state, kcal, protein_g, carbs_g, fat_g}]; a missing number is unknown, not zero.
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array'),
  -- The planned meal it was logged from, as it was then: {plan_id, title, kind, index, meal}. Never counted as eaten.
  planned jsonb,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, request_id),
  check (mode = 'photo_only' or jsonb_array_length(items) > 0),
  check (mode = 'detailed' or (photo_path is not null and jsonb_array_length(items) = 0))
);
create index if not exists staff_meals_owner on public.staff_meals (owner_id, eaten_at desc);

do $$
declare v text;
begin
  foreach v in array array['staff_nutrition_goals', 'staff_nutrition_days', 'staff_meal_plans', 'staff_meals'] loop
    execute format('alter table public.%I enable row level security', v);
    execute format('revoke all on public.%I from public, anon, authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
    execute format('drop policy if exists %I on public.%I', v || '_own_read', v);
    execute format('create policy %I on public.%I for select to authenticated using (owner_id = (select auth.uid()) and (select public.current_user_role()) = ''trainer'')', v || '_own_read', v);
  end loop;
end $$;

-- One food as it was eaten.
create or replace function fxa_private.staff_meal_items(p_items jsonb) returns jsonb language plpgsql immutable set search_path = '' as $$
declare v jsonb;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50 then raise exception 'Add 1 to 50 foods.'; end if;
  select jsonb_agg(jsonb_build_object('name', btrim(i.name), 'amount', i.amount, 'unit', case when i.amount is null then null else i.unit end, 'food_state', i.food_state,
    'kcal', i.kcal, 'protein_g', i.protein_g, 'carbs_g', i.carbs_g, 'fat_g', i.fat_g) order by i.ord) into v
  from rows from (jsonb_to_recordset(p_items) as (name text, amount numeric(7, 1), unit text, food_state text, kcal numeric(6, 1), protein_g numeric(6, 1), carbs_g numeric(6, 1), fat_g numeric(6, 1)))
    with ordinality as i(name, amount, unit, food_state, kcal, protein_g, carbs_g, fat_g, ord);
  if exists (select 1 from jsonb_array_elements(v) x where char_length(coalesce(x ->> 'name', '')) not between 1 and 120
    or coalesce(x ->> 'unit', 'g') not in ('g', 'ml', 'oz', 'serving', 'piece', 'cup', 'tbsp') or coalesce(x ->> 'food_state', 'raw') not in ('raw', 'cooked')
    or coalesce((x ->> 'amount')::numeric, 0) not between 0 and 10000 or coalesce((x ->> 'kcal')::numeric, 0) not between 0 and 10000
    or greatest(coalesce((x ->> 'protein_g')::numeric, 0), coalesce((x ->> 'carbs_g')::numeric, 0), coalesce((x ->> 'fat_g')::numeric, 0)) > 1000
    or least(coalesce((x ->> 'protein_g')::numeric, 0), coalesce((x ->> 'carbs_g')::numeric, 0), coalesce((x ->> 'fat_g')::numeric, 0)) < 0) then
    raise exception 'A food has a wrong value.';
  end if;
  return v;
end $$;

-- p_meal: {eaten_at, meal_type, mode, photo_path, notes, planned: {plan_id, kind, index}}. The same request saves one meal, however often it is sent.
create or replace function public.save_my_meal(p_meal_id uuid, p_request_id uuid, p_expected_version integer, p_meal jsonb, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['trainer']);
  v_eaten timestamptz := (p_meal ->> 'eaten_at')::timestamptz;
  v_mode text := coalesce(p_meal ->> 'mode', 'detailed');
  v_photo text := nullif(p_meal ->> 'photo_path', '');
  v_notes text := nullif(btrim(p_meal ->> 'notes'), '');
  v_items jsonb := case when coalesce(p_meal ->> 'mode', 'detailed') = 'photo_only' then '[]' else fxa_private.staff_meal_items(p_items) end;
  v_ref jsonb := nullif(p_meal -> 'planned', 'null');
  v_planned jsonb; v_plan public.staff_meal_plans%rowtype; v_old public.staff_meals%rowtype;
begin
  if v_eaten is null or v_eaten > now() + interval '10 minutes' then raise exception 'The meal time must not be in the future.'; end if;
  if v_photo is not null and split_part(v_photo, '/', 1) <> v_uid::text then raise exception 'The photo is not yours.' using errcode = '42501'; end if;
  if v_mode = 'photo_only' and v_photo is null then raise exception 'Add a photo.'; end if;
  if p_meal_id is not null then
    select * into v_old from public.staff_meals where id = p_meal_id and owner_id = v_uid for update;
    if v_old.id is null then raise exception 'Meal not found.' using errcode = '42501'; end if;
    if p_expected_version is distinct from v_old.version then raise exception 'MEAL_CHANGED' using errcode = 'P0001'; end if;
  else
    if p_request_id is null then raise exception 'Request id required.'; end if;
    perform pg_advisory_xact_lock(hashtextextended('fxa-my-meal/' || v_uid || p_request_id, 0));
    select * into v_old from public.staff_meals where owner_id = v_uid and request_id = p_request_id for update;
  end if;
  if v_old.id is not null then
    if (v_old.eaten_at, v_old.meal_type, v_old.mode, v_old.items) = (v_eaten, p_meal ->> 'meal_type', v_mode, v_items)
      and v_old.photo_path is not distinct from v_photo and v_old.notes is not distinct from v_notes then
      return jsonb_build_object('id', v_old.id, 'version', v_old.version);
    end if;
    -- A late repeat of the first save must not undo an edit made since.
    if p_meal_id is null and v_old.version > 1 then raise exception 'MEAL_CHANGED' using errcode = 'P0001'; end if;
    update public.staff_meals set eaten_at = v_eaten, meal_type = p_meal ->> 'meal_type', mode = v_mode, photo_path = v_photo, notes = v_notes, items = v_items,
      version = version + 1, updated_at = now() where id = v_old.id returning * into v_old;
    return jsonb_build_object('id', v_old.id, 'version', v_old.version);
  end if;
  -- What was planned is read from the person's own plan, not from the screen.
  if v_ref is not null then
    select * into v_plan from public.staff_meal_plans where id = (v_ref ->> 'plan_id')::uuid and owner_id = v_uid;
    select jsonb_build_object('plan_id', v_plan.id, 'title', v_plan.title, 'kind', d ->> 'kind', 'index', (v_ref ->> 'index')::integer, 'meal', d -> 'meals' -> (v_ref ->> 'index')::integer) into v_planned
    from jsonb_array_elements(v_plan.content -> 'days') d where d ->> 'kind' = v_ref ->> 'kind' and d -> 'meals' -> (v_ref ->> 'index')::integer is not null;
  end if;
  insert into public.staff_meals (owner_id, request_id, eaten_at, meal_type, mode, photo_path, notes, items, planned)
  values (v_uid, p_request_id, v_eaten, p_meal ->> 'meal_type', v_mode, v_photo, v_notes, v_items, v_planned) returning * into v_old;
  return jsonb_build_object('id', v_old.id, 'version', v_old.version);
end $$;

create or replace function public.delete_my_meal(p_meal_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer']);
begin
  delete from public.staff_meals where id = p_meal_id and owner_id = v_uid;
  if not found then raise exception 'Meal not found.'; end if;
end $$;

-- The meals with foods of one day, eaten again at the same hours of another. Meals whose hour has not come are left out.
-- Repeating the request adds nothing.
create or replace function public.copy_my_meal_day(p_request_id uuid, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer']); m record; v_at timestamptz; v_copied integer := 0; v_later integer := 0;
begin
  if p_request_id is null or p_from is null or p_to is null or p_from = p_to or p_to > fxa_private.toronto_today() then raise exception 'Choose another day.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fxa-my-meal/' || v_uid || p_request_id, 0));
  for m in select * from public.staff_meals where owner_id = v_uid and mode = 'detailed'
      and eaten_at >= (p_from::timestamp at time zone 'America/Toronto') and eaten_at < ((p_from + 1)::timestamp at time zone 'America/Toronto') order by eaten_at, id loop
    v_at := (p_to + (m.eaten_at at time zone 'America/Toronto')::time) at time zone 'America/Toronto';
    if v_at > now() then v_later := v_later + 1; continue; end if;
    insert into public.staff_meals (owner_id, request_id, eaten_at, meal_type, notes, items) values (v_uid, md5(p_request_id::text || m.id::text)::uuid, v_at, m.meal_type, m.notes, m.items)
    on conflict (owner_id, request_id) do nothing;
    if found then v_copied := v_copied + 1; end if;
  end loop;
  return jsonb_build_object('copied', v_copied, 'later', v_later);
end $$;

-- Targets start today or later, so a past day keeps the target it had. One that has not started is replaced.
create or replace function public.save_my_nutrition_goal(p_goal jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['trainer']); v_today date := fxa_private.toronto_today(); v_id uuid; v_old public.staff_nutrition_goals%rowtype; g public.staff_nutrition_goals%rowtype;
begin
  select * into g from jsonb_populate_record(null::public.staff_nutrition_goals, p_goal - array['id', 'owner_id', 'ended_on', 'created_at', 'updated_at']);
  if g.kcal is null or g.kcal not between 1000 and 8000 or (g.rest_kcal is not null and g.rest_kcal not between 1000 and 8000) then raise exception 'Calories must be between 1000 and 8000.'; end if;
  if g.protein_pct + g.carbs_pct + g.fat_pct is distinct from 100 or (g.rest_kcal is not null and g.rest_protein_pct + g.rest_carbs_pct + g.rest_fat_pct is distinct from 100) then raise exception 'Protein, carbs and fat must add up to 100%%.'; end if;
  if g.starts_on is null or g.starts_on < v_today or g.starts_on > v_today + 90 then raise exception 'The goal must start within the next 90 days.'; end if;
  select array_agg(distinct d order by d) into g.training_weekdays from unnest(g.training_weekdays) d where g.rest_kcal is not null;
  perform pg_advisory_xact_lock(hashtextextended('fxa-my-goal/' || v_uid, 0));
  delete from public.staff_nutrition_goals where owner_id = v_uid and starts_on > v_today;
  update public.staff_nutrition_goals set ended_on = null where id = (select id from public.staff_nutrition_goals where owner_id = v_uid order by starts_on desc limit 1) and ended_on >= v_today;
  select * into v_old from public.staff_nutrition_goals where owner_id = v_uid and ended_on is null for update;
  if v_old.id is not null and v_old.starts_on = g.starts_on then delete from public.staff_nutrition_goals where id = v_old.id;
  elsif v_old.id is not null then update public.staff_nutrition_goals set ended_on = g.starts_on - 1, updated_at = now() where id = v_old.id; end if;
  insert into public.staff_nutrition_goals (owner_id, kcal, protein_pct, carbs_pct, fat_pct, rest_kcal, rest_protein_pct, rest_carbs_pct, rest_fat_pct, training_weekdays, starts_on)
  values (v_uid, g.kcal, g.protein_pct, g.carbs_pct, g.fat_pct, g.rest_kcal, case when g.rest_kcal is not null then g.rest_protein_pct end, case when g.rest_kcal is not null then g.rest_carbs_pct end, case when g.rest_kcal is not null then g.rest_fat_pct end, g.training_weekdays, g.starts_on)
  returning id into v_id;
  return v_id;
end $$;
create or replace function public.end_my_nutrition_goal() returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer']); v_today date := fxa_private.toronto_today();
begin
  perform pg_advisory_xact_lock(hashtextextended('fxa-my-goal/' || v_uid, 0));
  delete from public.staff_nutrition_goals where owner_id = v_uid and starts_on >= v_today;
  update public.staff_nutrition_goals set ended_on = v_today - 1, updated_at = now() where owner_id = v_uid and (ended_on is null or ended_on >= v_today);
end $$;
create or replace function public.set_my_day_kind(p_day date, p_kind text) returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer']);
begin
  if p_day is null or p_day > fxa_private.toronto_today() + 90 then raise exception 'Choose another day.'; end if;
  if p_kind is null then delete from public.staff_nutrition_days where owner_id = v_uid and day = p_day; return; end if;
  insert into public.staff_nutrition_days (owner_id, day, kind) values (v_uid, p_day, p_kind) on conflict (owner_id, day) do update set kind = excluded.kind, updated_at = now();
end $$;

-- p_expected: updated_at of the plan on screen; an edit made elsewhere is never overwritten.
create or replace function public.save_my_meal_plan(p_plan_id uuid, p_request_id uuid, p_expected timestamptz, p_title text, p_content jsonb, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer']); v_old public.staff_meal_plans%rowtype; v_content jsonb := fxa_private.meal_plan_content(p_content, true);
begin
  perform pg_advisory_xact_lock(hashtextextended('fxa-my-plan/' || v_uid, 0));
  if p_plan_id is null then
    if p_request_id is null then raise exception 'Request id required.'; end if;
    if (select count(*) from public.staff_meal_plans where owner_id = v_uid) >= 50 then raise exception 'You can keep 50 meal plans.'; end if;
    -- The first plan is the one in use.
    insert into public.staff_meal_plans (owner_id, request_id, title, content, note, in_use)
    values (v_uid, p_request_id, btrim(p_title), v_content, nullif(btrim(p_note), ''), not exists (select 1 from public.staff_meal_plans where owner_id = v_uid and in_use))
    on conflict (owner_id, request_id) do nothing;
    select * into v_old from public.staff_meal_plans where owner_id = v_uid and request_id = p_request_id;
  else
    select * into v_old from public.staff_meal_plans where id = p_plan_id and owner_id = v_uid for update;
    if v_old.id is null then raise exception 'Meal plan not found.' using errcode = '42501'; end if;
    if v_old.updated_at is distinct from p_expected then raise exception 'PLAN_CHANGED' using errcode = 'P0001'; end if;
    update public.staff_meal_plans set title = btrim(p_title), content = v_content, note = nullif(btrim(p_note), ''), updated_at = clock_timestamp() where id = v_old.id returning * into v_old;
  end if;
  return jsonb_build_object('id', v_old.id, 'updated_at', v_old.updated_at);
end $$;
-- A copy with the same nutrients, even where the library has changed since.
create or replace function public.copy_my_meal_plan(p_plan_id uuid, p_request_id uuid, p_title text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer']); v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('fxa-my-plan/' || v_uid, 0));
  if (select count(*) from public.staff_meal_plans where owner_id = v_uid) >= 50 then raise exception 'You can keep 50 meal plans.'; end if;
  insert into public.staff_meal_plans (owner_id, request_id, title, content, note) select v_uid, p_request_id, btrim(p_title), content, note from public.staff_meal_plans where id = p_plan_id and owner_id = v_uid
  on conflict (owner_id, request_id) do nothing;
  select id into v_id from public.staff_meal_plans where owner_id = v_uid and request_id = p_request_id;
  if v_id is null then raise exception 'Meal plan not found.' using errcode = '42501'; end if;
  return v_id;
end $$;
-- Null: no plan in use.
create or replace function public.use_my_meal_plan(p_plan_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer']);
begin
  perform pg_advisory_xact_lock(hashtextextended('fxa-my-plan/' || v_uid, 0));
  if p_plan_id is not null and not exists (select 1 from public.staff_meal_plans where id = p_plan_id and owner_id = v_uid) then raise exception 'Meal plan not found.' using errcode = '42501'; end if;
  update public.staff_meal_plans set in_use = false where owner_id = v_uid and in_use and id is distinct from p_plan_id;
  update public.staff_meal_plans set in_use = true where owner_id = v_uid and id = p_plan_id;
end $$;
create or replace function public.delete_my_meal_plan(p_plan_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer']);
begin
  delete from public.staff_meal_plans where id = p_plan_id and owner_id = v_uid;
  if not found then raise exception 'Meal plan not found.'; end if;
end $$;

do $$
declare f text;
begin
  revoke all on function fxa_private.staff_meal_items(jsonb) from public, anon, authenticated;
  foreach f in array array['save_my_meal(uuid, uuid, integer, jsonb, jsonb)', 'delete_my_meal(uuid)', 'copy_my_meal_day(uuid, date, date)', 'save_my_nutrition_goal(jsonb)', 'end_my_nutrition_goal()', 'set_my_day_kind(date, text)',
    'save_my_meal_plan(uuid, uuid, timestamptz, text, jsonb, text)', 'copy_my_meal_plan(uuid, uuid, text)', 'use_my_meal_plan(uuid)', 'delete_my_meal_plan(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- A bucket of its own: <owner id>/<file>. The rules of the clients' meal photos do not reach it, and these do not reach theirs.
do $do$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('staff-meal-photos', 'staff-meal-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']) on conflict (id) do nothing;
  execute $p$drop policy if exists "Trainers read own meal photos" on storage.objects$p$;
  execute $p$create policy "Trainers read own meal photos" on storage.objects for select to authenticated
    using (bucket_id = 'staff-meal-photos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.current_user_role()) = 'trainer')$p$;
  execute $p$drop policy if exists "Trainers upload own meal photos" on storage.objects$p$;
  execute $p$create policy "Trainers upload own meal photos" on storage.objects for insert to authenticated
    with check (bucket_id = 'staff-meal-photos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.current_user_role()) = 'trainer')$p$;
  execute $p$drop policy if exists "Trainers delete own meal photos" on storage.objects$p$;
  execute $p$create policy "Trainers delete own meal photos" on storage.objects for delete to authenticated
    using (bucket_id = 'staff-meal-photos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.current_user_role()) = 'trainer')$p$;
end $do$;

commit;
notify pgrst, 'reload schema';

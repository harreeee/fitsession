-- Meal plans: the client's nutrition coach (or an admin) writes the meals of the day, sends them,
-- and the client sees exactly the version that was sent. Additive; needs the food library
-- (20261225130000) and the goals (20261226100000).
--   draft   : being written; only the client's nutrition coach and admins see it
--   current : the one sent last; past: earlier ones, kept as they were sent
-- content = {"days": [{"kind": "every" | "training" | "rest", "meals": [{"time", "name", "note", "items": [...]}]}]}
-- Names and nutrients of library foods are copied from the library by the database, so a later
-- correction there never changes a plan that was sent.
begin;
create table if not exists public.meal_plans (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'current', 'past')),
  content jsonb not null,
  note text check (char_length(note) <= 2000),
  starts_on date not null,
  created_by uuid references public.profiles(id) on delete set null,
  sent_by uuid references public.profiles(id) on delete set null,
  sent_at timestamptz,
  seen_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default clock_timestamp(),
  check ((status = 'draft') = (sent_at is null))
);
create unique index if not exists meal_plans_one_draft on public.meal_plans (client_id) where status = 'draft';
create unique index if not exists meal_plans_one_current on public.meal_plans (client_id) where status = 'current';
create index if not exists meal_plans_client_idx on public.meal_plans (client_id, sent_at desc);
alter table public.meal_plans enable row level security;
drop policy if exists meal_plans_select on public.meal_plans;
create policy meal_plans_select on public.meal_plans for select to authenticated using (
  case when status = 'draft' then (select public.current_user_role()) = 'admin'
      or ((select public.current_user_role()) = 'nutrition_coach' and exists (select 1 from public.clients c where c.id = client_id and c.assigned_nutrition_coach_id = (select auth.uid())))
    else public.fxa_is_own_client(client_id) or client_id in (select public.fxa_viewable_client_ids()) end);
revoke all on public.meal_plans from public, anon, authenticated;
grant select on public.meal_plans to authenticated;
grant all on public.meal_plans to service_role;

-- One food of a meal: from the library with an amount, or typed by hand without nutrients.
create or replace function fxa_private.meal_plan_item(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f public.foods%rowtype;
  v_amount numeric;
  v_name text := nullif(btrim(p ->> 'name'), '');
  v_portion jsonb;
begin
  if nullif(p ->> 'food_id', '') is null then
    if v_name is null then raise exception 'Every food needs a name.'; end if;
    return jsonb_build_object('name', left(v_name, 120), 'quantity', left(coalesce(btrim(p ->> 'quantity'), ''), 60));
  end if;
  select * into f from public.foods where id = (p ->> 'food_id')::uuid;
  if f.id is null then raise exception 'Food not found.'; end if;
  v_amount := round((p ->> 'amount')::numeric, 1);
  if v_amount is null or v_amount <= 0 or v_amount > 5000 then raise exception 'Enter an amount for %.', f.name_vi; end if;
  select x into v_portion from jsonb_array_elements(f.portions) x where (x ->> 'amount')::numeric = v_amount limit 1;
  return jsonb_build_object('food_id', f.id, 'name_vi', f.name_vi, 'name_en', f.name_en, 'amount', v_amount, 'unit', f.base_unit, 'food_state', f.food_state,
    'portion_vi', v_portion ->> 'vi', 'portion_en', v_portion ->> 'en', 'estimate', f.source = 'estimate',
    'kcal', round(f.kcal * v_amount / 100), 'protein_g', round(f.protein_g * v_amount / 100, 1), 'carbs_g', round(f.carbs_g * v_amount / 100, 1), 'fat_g', round(f.fat_g * v_amount / 100, 1));
end;
$$;
-- The whole plan, rebuilt from known fields only. p_complete: every meal must hold food.
create or replace function fxa_private.meal_plan_content(p jsonb, p_complete boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  d jsonb; m jsonb; i jsonb;
  v_days jsonb := '[]'; v_meals jsonb; v_items jsonb; v_item jsonb; v_swaps jsonb;
  v_kinds text;
begin
  if p is null or jsonb_typeof(p -> 'days') is distinct from 'array' or pg_column_size(p) > 200000 then raise exception 'Invalid meal plan.'; end if;
  select string_agg(x ->> 'kind', ',' order by n) into v_kinds from jsonb_array_elements(p -> 'days') with ordinality e(x, n);
  if v_kinds is null or v_kinds not in ('every', 'training,rest') then raise exception 'Choose one plan for every day, or a training day and a rest day.'; end if;
  for d in select x from jsonb_array_elements(p -> 'days') with ordinality e(x, n) order by n loop
    if jsonb_typeof(d -> 'meals') is distinct from 'array' or jsonb_array_length(d -> 'meals') not between 1 and 8 then raise exception 'A day has 1 to 8 meals.'; end if;
    v_meals := '[]';
    for m in select x from jsonb_array_elements(d -> 'meals') with ordinality e(x, n) order by n loop
      if nullif(m ->> 'time', '') is not null and (m ->> 'time') !~ '^([01]\d|2[0-3]):[0-5]\d$' then raise exception 'Invalid time.'; end if;
      if coalesce(jsonb_typeof(m -> 'items'), '') <> 'array' or jsonb_array_length(m -> 'items') > 15 then raise exception 'A meal has up to 15 foods.'; end if;
      if p_complete and jsonb_array_length(m -> 'items') = 0 then raise exception 'EMPTY_MEAL' using errcode = 'P0001'; end if;
      if char_length(m ->> 'note') > 500 then raise exception 'Notes are too long.'; end if;
      v_items := '[]';
      for i in select x from jsonb_array_elements(m -> 'items') with ordinality e(x, n) order by n loop
        v_item := fxa_private.meal_plan_item(i);
        if jsonb_typeof(i -> 'swaps') = 'array' and jsonb_array_length(i -> 'swaps') > 0 then
          if jsonb_array_length(i -> 'swaps') > 4 then raise exception 'Up to 4 swaps for a food.'; end if;
          select jsonb_agg(fxa_private.meal_plan_item(x) order by n) into v_swaps from jsonb_array_elements(i -> 'swaps') with ordinality e(x, n);
          v_item := v_item || jsonb_build_object('swaps', v_swaps);
        end if;
        v_items := v_items || jsonb_build_array(v_item);
      end loop;
      v_meals := v_meals || jsonb_build_array(jsonb_build_object('time', nullif(m ->> 'time', ''), 'name', nullif(left(btrim(m ->> 'name'), 60), ''), 'note', nullif(btrim(m ->> 'note'), ''), 'items', v_items));
    end loop;
    v_days := v_days || jsonb_build_array(jsonb_build_object('kind', d ->> 'kind', 'meals', v_meals));
  end loop;
  return jsonb_build_object('days', v_days);
end;
$$;
revoke all on function fxa_private.meal_plan_item(jsonb), fxa_private.meal_plan_content(jsonb, boolean) from public, anon, authenticated;

-- p_expected: updated_at of the draft on screen, null when there was none. Another person's change is never overwritten.
create or replace function public.save_meal_plan_draft(p_client_id uuid, p_content jsonb, p_note text, p_starts_on date, p_expected timestamptz) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_goal_setter(p_client_id);
  v_today date := fxa_private.toronto_today();
  v_old timestamptz;
  v_new timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('fxa-meal-plan/' || p_client_id, 0));
  select updated_at into v_old from public.meal_plans where client_id = p_client_id and status = 'draft';
  if v_old is distinct from p_expected then raise exception 'PLAN_CHANGED' using errcode = 'P0001'; end if;
  if p_starts_on is null or p_starts_on > v_today + 90 then raise exception 'START_DATE' using errcode = 'P0001'; end if;
  insert into public.meal_plans as p (client_id, content, note, starts_on, created_by)
  values (p_client_id, fxa_private.meal_plan_content(p_content, false), nullif(btrim(p_note), ''), greatest(p_starts_on, v_today), v_uid)
  on conflict (client_id) where status = 'draft' do update
    set content = excluded.content, note = excluded.note, starts_on = excluded.starts_on, updated_at = clock_timestamp()
  returning updated_at into v_new;
  return v_new;
end;
$$;
create or replace function public.send_meal_plan(p_client_id uuid, p_expected timestamptz) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_goal_setter(p_client_id);
  d public.meal_plans%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('fxa-meal-plan/' || p_client_id, 0));
  if exists (select 1 from public.clients where id = p_client_id and status = 'inactive') then raise exception 'CLIENT_PAUSED' using errcode = 'P0001'; end if;
  select * into d from public.meal_plans where client_id = p_client_id and status = 'draft' for update;
  if d.id is null or d.updated_at is distinct from p_expected then raise exception 'PLAN_CHANGED' using errcode = 'P0001'; end if;
  perform fxa_private.meal_plan_content(d.content, true);
  update public.meal_plans set status = 'past', ended_at = now(), updated_at = clock_timestamp() where client_id = p_client_id and status = 'current';
  -- The nutrients stay as they were when the coach last looked at the draft.
  update public.meal_plans set status = 'current', sent_by = v_uid, sent_at = now(), starts_on = greatest(starts_on, fxa_private.toronto_today()), updated_at = clock_timestamp() where id = d.id;
  return d.id;
end;
$$;
create or replace function public.discard_meal_plan_draft(p_client_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fxa_private.require_goal_setter(p_client_id);
  delete from public.meal_plans where client_id = p_client_id and status = 'draft';
end;
$$;
create or replace function public.end_meal_plan(p_client_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fxa_private.require_goal_setter(p_client_id);
  update public.meal_plans set status = 'past', ended_at = now(), updated_at = clock_timestamp() where client_id = p_client_id and status = 'current';
end;
$$;
-- The client opened the plan.
create or replace function public.mark_meal_plan_seen(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.meal_plans set seen_at = now() where id = p_id and status = 'current' and seen_at is null and public.fxa_is_own_client(client_id);
$$;
do $do$
declare f text;
begin
  foreach f in array array['save_meal_plan_draft(uuid, jsonb, text, date, timestamptz)', 'send_meal_plan(uuid, timestamptz)', 'discard_meal_plan_draft(uuid)', 'end_meal_plan(uuid)', 'mark_meal_plan_seen(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end
$do$;
commit;

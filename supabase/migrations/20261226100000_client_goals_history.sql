-- Goals with history: body weight and daily nutrition, plus a notice to the nutrition coach
-- when a client eats more than 10% above the daily calorie goal.
--
-- Additive; needs 20261225100000_v32_m1_foundation. Owner decisions, 2026-12-25:
-- * The client's nutrition coach (and admin) sets weight and nutrition goals; PTs only read them.
--   Step and cardio goals stay in client_goals under the rules they already have.
-- * Clients see their earlier goals.
-- * client_goals keeps the current weight goal, so screens that read it stay correct.
-- Apply before the app version that uses it goes live. Until then the old app cannot change a
-- weight goal; it still saves step and cardio goals.
--
-- Rollback: supabase/rollback/20261226100000_client_goals_history_down.sql

create table if not exists public.client_weight_goals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  direction text not null check (direction in ('lose', 'gain', 'maintain')),
  -- Unknown only for goals copied from client_goals below.
  start_weight_kg numeric(5, 2) check (start_weight_kg between 20 and 400),
  target_weight_kg numeric(5, 2) not null check (target_weight_kg between 20 and 400),
  milestone_kg numeric(5, 2) check (milestone_kg between 20 and 400),
  starts_on date not null,
  ended_on date,
  reached boolean not null default false,
  set_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ended_on is null or ended_on >= starts_on),
  check (direction <> 'lose' or start_weight_kg is null or start_weight_kg > target_weight_kg),
  check (direction <> 'gain' or start_weight_kg is null or start_weight_kg < target_weight_kg),
  check (milestone_kg is null or (direction <> 'maintain' and start_weight_kg is not null
    and milestone_kg > least(start_weight_kg, target_weight_kg) and milestone_kg < greatest(start_weight_kg, target_weight_kg)))
);
create unique index if not exists client_weight_goals_one_current on public.client_weight_goals (client_id) where ended_on is null;
create index if not exists client_weight_goals_client_idx on public.client_weight_goals (client_id, starts_on desc);

create table if not exists public.client_nutrition_goals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  kcal integer not null check (kcal between 1000 and 8000),
  protein_pct smallint not null check (protein_pct between 0 and 100),
  carbs_pct smallint not null check (carbs_pct between 0 and 100),
  fat_pct smallint not null check (fat_pct between 0 and 100),
  -- ISO weekdays: 1 = Monday ... 7 = Sunday. Other days have no goal.
  weekdays smallint[] not null default '{1,2,3,4,5,6,7}'
    check (cardinality(weekdays) between 1 and 7 and weekdays <@ '{1,2,3,4,5,6,7}'::smallint[]),
  starts_on date not null,
  ended_on date,
  set_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (protein_pct + carbs_pct + fat_pct = 100),
  check (ended_on is null or ended_on >= starts_on)
);
create unique index if not exists client_nutrition_goals_one_open on public.client_nutrition_goals (client_id) where ended_on is null;
create index if not exists client_nutrition_goals_client_idx on public.client_nutrition_goals (client_id, starts_on desc);

-- One notice per client and day. It follows later edits of that day's meals; `cleared_at` hides
-- it while the day is back within 10% of the goal.
create table if not exists public.nutrition_alerts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  day date not null,
  eaten_kcal numeric(8, 1) not null,
  goal_kcal integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  cleared_at timestamptz,
  seen_at timestamptz,
  seen_by uuid references public.profiles(id) on delete set null,
  unique (client_id, day)
);

alter table public.client_weight_goals enable row level security;
alter table public.client_nutrition_goals enable row level security;
alter table public.nutrition_alerts enable row level security;
drop policy if exists client_weight_goals_select on public.client_weight_goals;
create policy client_weight_goals_select on public.client_weight_goals for select to authenticated
  using (public.fxa_is_own_client(client_id) or client_id in (select public.fxa_viewable_client_ids()));
drop policy if exists client_nutrition_goals_select on public.client_nutrition_goals;
create policy client_nutrition_goals_select on public.client_nutrition_goals for select to authenticated
  using (public.fxa_is_own_client(client_id) or client_id in (select public.fxa_viewable_client_ids()));
-- Everything is written through the functions below; notices are also read through one.
revoke all on public.client_weight_goals, public.client_nutrition_goals, public.nutrition_alerts from public, anon, authenticated;
grant select on public.client_weight_goals, public.client_nutrition_goals to authenticated;

create or replace function fxa_private.toronto_today()
returns date language sql stable set search_path = '' as $$ select (now() at time zone 'America/Toronto')::date $$;

-- The caller's id when they may set this client's weight and nutrition goals.
create or replace function fxa_private.require_goal_setter(p_client_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'nutrition_coach']);
begin
  if not public.fxa_can_coach_client(p_client_id) or not exists (select 1 from public.clients where id = p_client_id) then
    raise exception 'Access denied.' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

-- Notices ------------------------------------------------------------------------------------

-- Foods without a calorie value are left out, so the total is never higher than what was eaten.
create or replace function fxa_private.sync_nutrition_alert(p_client_id uuid, p_day date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := fxa_private.toronto_today();
  v_goal integer;
  v_eaten numeric;
begin
  -- Meals logged long after the day are history, not news.
  if p_day is null or p_day > v_today or p_day < v_today - 7 then
    return;
  end if;
  -- Two meals of one day saved at the same moment must both be counted.
  perform pg_advisory_xact_lock(hashtextextended(p_client_id::text || p_day::text, 43));
  select g.kcal into v_goal from public.client_nutrition_goals g
   where g.client_id = p_client_id and g.starts_on <= p_day and (g.ended_on is null or g.ended_on >= p_day)
     and extract(isodow from p_day)::smallint = any (g.weekdays)
   order by g.starts_on desc limit 1;
  select coalesce(sum(i.kcal), 0) into v_eaten
    from public.meals m join public.meal_items i on i.meal_id = m.id
   where m.client_id = p_client_id and m.mode <> 'photo_only'
     and m.eaten_at >= (p_day::timestamp at time zone 'America/Toronto')
     and m.eaten_at < ((p_day + 1)::timestamp at time zone 'America/Toronto');

  if v_goal is not null and v_eaten > v_goal * 1.1 then
    insert into public.nutrition_alerts as a (client_id, day, eaten_kcal, goal_kcal)
    values (p_client_id, p_day, v_eaten, v_goal)
    on conflict (client_id, day) do update
      set eaten_kcal = excluded.eaten_kcal, goal_kcal = excluded.goal_kcal, cleared_at = null, updated_at = now()
      where a.cleared_at is not null or (a.eaten_kcal, a.goal_kcal) is distinct from (excluded.eaten_kcal, excluded.goal_kcal);
  else
    update public.nutrition_alerts set cleared_at = now(), updated_at = now()
     where client_id = p_client_id and day = p_day and cleared_at is null;
  end if;
end;
$$;

create or replace function fxa_private.meal_items_alert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in
    select distinct m.client_id, (m.eaten_at at time zone 'America/Toronto')::date as day
      from changed c join public.meals m on m.id = c.meal_id order by 1, 2
  loop
    perform fxa_private.sync_nutrition_alert(r.client_id, r.day);
  end loop;
  return null;
end;
$$;

create or replace function fxa_private.meals_alert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform fxa_private.sync_nutrition_alert(old.client_id, (old.eaten_at at time zone 'America/Toronto')::date);
  if tg_op = 'UPDATE' then
    perform fxa_private.sync_nutrition_alert(new.client_id, (new.eaten_at at time zone 'America/Toronto')::date);
  end if;
  return null;
end;
$$;

drop trigger if exists meal_items_alert_insert on public.meal_items;
create trigger meal_items_alert_insert after insert on public.meal_items
  referencing new table as changed for each statement execute function fxa_private.meal_items_alert();
drop trigger if exists meal_items_alert_update on public.meal_items;
create trigger meal_items_alert_update after update on public.meal_items
  referencing new table as changed for each statement execute function fxa_private.meal_items_alert();
drop trigger if exists meal_items_alert_delete on public.meal_items;
create trigger meal_items_alert_delete after delete on public.meal_items
  referencing old table as changed for each statement execute function fxa_private.meal_items_alert();
drop trigger if exists meals_alert_delete on public.meals;
create trigger meals_alert_delete after delete on public.meals
  for each row execute function fxa_private.meals_alert();
drop trigger if exists meals_alert_update on public.meals;
create trigger meals_alert_update after update on public.meals
  for each row when (old.eaten_at is distinct from new.eaten_at or old.mode is distinct from new.mode)
  execute function fxa_private.meals_alert();

-- Notices of the last 30 days: a nutrition coach sees those of their clients, an admin all.
create or replace function public.my_nutrition_alerts()
returns table (id uuid, client_id uuid, client_name text, day date, eaten_kcal numeric, goal_kcal integer, created_at timestamptz, seen_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'nutrition_coach']);
  return query
    select a.id, a.client_id, c.full_name, a.day, a.eaten_kcal, a.goal_kcal, a.created_at, a.seen_at
      from public.nutrition_alerts a join public.clients c on c.id = a.client_id
     where a.cleared_at is null and a.day >= fxa_private.toronto_today() - 30 and public.fxa_can_coach_client(a.client_id)
     order by a.day desc, a.created_at desc
     limit 100;
end;
$$;

-- Only the client's own nutrition coach marks a notice as seen; an admin reading it does not.
create or replace function public.mark_nutrition_alert_seen(p_alert_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_role(array['nutrition_coach']);
begin
  if not exists (select 1 from public.nutrition_alerts a where a.id = p_alert_id and public.fxa_can_coach_client(a.client_id)) then
    raise exception 'Access denied.' using errcode = '42501';
  end if;
  update public.nutrition_alerts set seen_at = now(), seen_by = v_uid where id = p_alert_id and seen_at is null;
end;
$$;

-- Weight goals ---------------------------------------------------------------------------------

create or replace function fxa_private.close_weight_goal(p_client_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.client_weight_goals g
     set ended_on = greatest(g.starts_on, fxa_private.toronto_today()), updated_at = now(),
         reached = g.direction <> 'maintain' and exists (
           select 1 from public.body_weight_entries w
            where w.client_id = g.client_id and (w.measured_at at time zone 'America/Toronto')::date >= g.starts_on
              and case g.direction when 'lose' then w.weight_kg <= g.target_weight_kg else w.weight_kg >= g.target_weight_kg end)
   where g.client_id = p_client_id and g.ended_on is null;
$$;

-- The same direction and target corrects the current goal, and so does any change on the day it
-- was set. Otherwise the current goal moves to the history and a new one starts.
create or replace function public.save_weight_goal(
  p_client_id uuid, p_direction text, p_start_kg numeric, p_target_kg numeric, p_milestone_kg numeric, p_starts_on date
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_goal_setter(p_client_id);
  v_today date := fxa_private.toronto_today();
  v_old public.client_weight_goals%rowtype;
  v_id uuid;
begin
  if p_direction is null or p_direction not in ('lose', 'gain', 'maintain') then raise exception 'Choose a direction.'; end if;
  if p_start_kg is null or p_target_kg is null or p_start_kg not between 20 and 400 or p_target_kg not between 20 and 400 then
    raise exception 'Weights must be between 20 and 400 kg.';
  end if;
  if (p_direction = 'lose' and p_target_kg >= p_start_kg) or (p_direction = 'gain' and p_target_kg <= p_start_kg) then
    raise exception 'The target does not match the direction.';
  end if;
  if p_milestone_kg is not null and (p_direction = 'maintain'
     or p_milestone_kg <= least(p_start_kg, p_target_kg) or p_milestone_kg >= greatest(p_start_kg, p_target_kg)) then
    raise exception 'The milestone must lie between the start and the target.';
  end if;
  if p_starts_on is null or p_starts_on > v_today or p_starts_on < v_today - 730 then
    raise exception 'The start date must be within the last two years.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_client_id::text, 44));
  select * into v_old from public.client_weight_goals where client_id = p_client_id and ended_on is null for update;
  if v_old.id is not null and ((v_old.direction = p_direction and v_old.target_weight_kg = p_target_kg)
     or (v_old.created_at at time zone 'America/Toronto')::date = v_today) then
    update public.client_weight_goals
       set direction = p_direction, start_weight_kg = p_start_kg, target_weight_kg = p_target_kg, milestone_kg = p_milestone_kg,
           starts_on = p_starts_on, set_by = v_uid, updated_at = now()
     where id = v_old.id returning id into v_id;
  else
    perform fxa_private.close_weight_goal(p_client_id);
    insert into public.client_weight_goals (client_id, direction, start_weight_kg, target_weight_kg, milestone_kg, starts_on, set_by)
    values (p_client_id, p_direction, p_start_kg, p_target_kg, p_milestone_kg, p_starts_on, v_uid) returning id into v_id;
  end if;

  insert into public.client_goals (client_id, weight_direction, target_weight_kg, updated_by, updated_at)
  values (p_client_id, p_direction, p_target_kg, v_uid, now())
  on conflict (client_id) do update set weight_direction = excluded.weight_direction, target_weight_kg = excluded.target_weight_kg,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  return v_id;
end;
$$;

create or replace function public.end_weight_goal(p_client_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_goal_setter(p_client_id);
begin
  perform pg_advisory_xact_lock(hashtextextended(p_client_id::text, 44));
  perform fxa_private.close_weight_goal(p_client_id);
  update public.client_goals set weight_direction = null, target_weight_kg = null, updated_by = v_uid, updated_at = now() where client_id = p_client_id;
end;
$$;

-- client_goals stays writable for steps and cardio. Its weight columns only follow the functions
-- above, which run as the owner.
create or replace function fxa_private.client_goals_weight_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated' and (
    (tg_op = 'INSERT' and (new.weight_direction is not null or new.target_weight_kg is not null)
      and not exists (select 1 from public.client_goals g where g.client_id = new.client_id
        and g.weight_direction is not distinct from new.weight_direction and g.target_weight_kg is not distinct from new.target_weight_kg))
    or (tg_op = 'UPDATE' and (new.weight_direction, new.target_weight_kg) is distinct from (old.weight_direction, old.target_weight_kg))
  ) then
    raise exception 'The nutrition coach sets the weight goal.' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists client_goals_weight_guard on public.client_goals;
create trigger client_goals_weight_guard before insert or update on public.client_goals
  for each row execute function fxa_private.client_goals_weight_guard();

-- Nutrition goals --------------------------------------------------------------------------------

-- Starts today or later. A goal that has not started yet is replaced and leaves no history.
create or replace function public.save_nutrition_goal(
  p_client_id uuid, p_kcal integer, p_protein_pct integer, p_carbs_pct integer, p_fat_pct integer, p_weekdays integer[], p_starts_on date
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_goal_setter(p_client_id);
  v_today date := fxa_private.toronto_today();
  v_days smallint[] := (select array_agg(distinct d::smallint order by d::smallint) from unnest(p_weekdays) d);
  v_old public.client_nutrition_goals%rowtype;
  v_id uuid;
begin
  if p_kcal is null or p_kcal not between 1000 and 8000 then raise exception 'Calories must be between 1000 and 8000.'; end if;
  if p_protein_pct is null or p_carbs_pct is null or p_fat_pct is null or least(p_protein_pct, p_carbs_pct, p_fat_pct) < 0
     or p_protein_pct + p_carbs_pct + p_fat_pct <> 100 then
    raise exception 'Protein, carbs and fat must add up to 100%%.';
  end if;
  if v_days is null or not v_days <@ '{1,2,3,4,5,6,7}'::smallint[] then raise exception 'Choose at least one day.'; end if;
  if p_starts_on is null or p_starts_on < v_today or p_starts_on > v_today + 90 then
    raise exception 'The goal must start within the next 90 days.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_client_id::text, 45));
  delete from public.client_nutrition_goals where client_id = p_client_id and starts_on > v_today;
  update public.client_nutrition_goals set ended_on = null where client_id = p_client_id and ended_on >= v_today;
  select * into v_old from public.client_nutrition_goals where client_id = p_client_id and ended_on is null for update;

  if v_old.id is not null and v_old.starts_on = p_starts_on then
    update public.client_nutrition_goals
       set kcal = p_kcal, protein_pct = p_protein_pct, carbs_pct = p_carbs_pct, fat_pct = p_fat_pct, weekdays = v_days, set_by = v_uid, updated_at = now()
     where id = v_old.id returning id into v_id;
  elsif v_old.id is not null and (v_old.kcal, v_old.protein_pct, v_old.carbs_pct, v_old.fat_pct, v_old.weekdays)
        is not distinct from (p_kcal, p_protein_pct::smallint, p_carbs_pct::smallint, p_fat_pct::smallint, v_days) then
    v_id := v_old.id;
  else
    update public.client_nutrition_goals set ended_on = p_starts_on - 1, updated_at = now() where id = v_old.id;
    insert into public.client_nutrition_goals (client_id, kcal, protein_pct, carbs_pct, fat_pct, weekdays, starts_on, set_by)
    values (p_client_id, p_kcal, p_protein_pct, p_carbs_pct, p_fat_pct, v_days, p_starts_on, v_uid) returning id into v_id;
  end if;
  perform fxa_private.sync_nutrition_alert(p_client_id, v_today);
  return v_id;
end;
$$;

-- No nutrition goal from today on.
create or replace function public.end_nutrition_goal(p_client_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := fxa_private.toronto_today();
begin
  perform fxa_private.require_goal_setter(p_client_id);
  perform pg_advisory_xact_lock(hashtextextended(p_client_id::text, 45));
  delete from public.client_nutrition_goals where client_id = p_client_id and starts_on >= v_today;
  update public.client_nutrition_goals set ended_on = v_today - 1, updated_at = now()
   where client_id = p_client_id and (ended_on is null or ended_on >= v_today);
  perform fxa_private.sync_nutrition_alert(p_client_id, v_today);
end;
$$;

-- Weight goals already set. The start is the last weigh-in before the goal was saved, when that
-- fits the direction; otherwise it stays unknown until the coach fills it in.
insert into public.client_weight_goals (client_id, direction, start_weight_kg, target_weight_kg, starts_on, set_by, created_at)
select g.client_id, g.weight_direction,
       case when g.weight_direction = 'maintain' or (g.weight_direction = 'lose' and w.weight_kg > g.target_weight_kg)
                 or (g.weight_direction = 'gain' and w.weight_kg < g.target_weight_kg) then w.weight_kg end,
       g.target_weight_kg, (g.updated_at at time zone 'America/Toronto')::date, g.updated_by, g.updated_at
  from public.client_goals g
  left join lateral (select e.weight_kg from public.body_weight_entries e
    where e.client_id = g.client_id and e.measured_at <= g.updated_at order by e.measured_at desc limit 1) w on true
 where g.weight_direction is not null and g.target_weight_kg is not null
   and not exists (select 1 from public.client_weight_goals x where x.client_id = g.client_id);

do $do$
declare
  f text;
begin
  foreach f in array array[
    'public.my_nutrition_alerts()', 'public.mark_nutrition_alert_seen(uuid)', 'public.end_weight_goal(uuid)', 'public.end_nutrition_goal(uuid)',
    'public.save_weight_goal(uuid, text, numeric, numeric, numeric, date)',
    'public.save_nutrition_goal(uuid, integer, integer, integer, integer, integer[], date)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  foreach f in array array[
    'fxa_private.require_goal_setter(uuid)', 'fxa_private.sync_nutrition_alert(uuid, date)', 'fxa_private.meal_items_alert()',
    'fxa_private.meals_alert()', 'fxa_private.close_weight_goal(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end
$do$;

-- V2 Phase 1, nutrition: meal logging (detailed or photo-only) and coach review.
--
-- * Clients log, edit, copy and delete their own meals. Unknown nutrients stay null,
--   never zero. Photos go to the private "meal-photos" bucket under <client_id>/.
-- * Assigned coaching staff (fxa_can_coach_client) read meals and write the review
--   (status + feedback) only; they cannot change what the client ate.
-- * Any client change to a meal or its items sends the review back to "pending"
--   and raises the meal version, so a review never silently covers edited content.
-- Depends on 20261223140000_progress_tracking (fxa_is_own_client, fxa_can_coach_client).

create table if not exists public.meals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  eaten_at timestamptz not null,
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'dinner', 'snack', 'other')),
  mode text not null default 'detailed' check (mode in ('detailed', 'photo_only')),
  photo_path text check (photo_path is null or char_length(photo_path) <= 300),
  notes text check (notes is null or char_length(notes) <= 1000),
  source text not null default 'client' check (source in ('client', 'coach', 'ai')),
  recorded_by uuid references public.profiles(id) on delete set null,
  review_status text not null default 'pending' check (review_status in ('pending', 'reviewed', 'needs_changes')),
  coach_feedback text check (coach_feedback is null or char_length(coach_feedback) <= 2000),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  reviewed_version integer,
  version integer not null default 1,
  copied_from uuid references public.meals(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (eaten_at <= created_at + interval '1 day'),
  check (mode <> 'photo_only' or photo_path is not null)
);
create index if not exists meals_client_idx on public.meals (client_id, eaten_at desc);
create index if not exists meals_review_idx on public.meals (review_status, eaten_at desc);

create table if not exists public.meal_items (
  id uuid primary key default gen_random_uuid(),
  meal_id uuid not null references public.meals(id) on delete cascade,
  position smallint not null default 0 check (position between 0 and 99),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  amount numeric(7, 1) check (amount is null or amount between 0 and 10000),
  unit text check (unit is null or unit in ('g', 'ml', 'oz', 'serving', 'piece', 'cup', 'tbsp')),
  food_state text check (food_state is null or food_state in ('raw', 'cooked')),
  kcal numeric(6, 1) check (kcal is null or kcal between 0 and 10000),
  protein_g numeric(6, 1) check (protein_g is null or protein_g between 0 and 1000),
  carbs_g numeric(6, 1) check (carbs_g is null or carbs_g between 0 and 1000),
  fat_g numeric(6, 1) check (fat_g is null or fat_g between 0 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists meal_items_meal_idx on public.meal_items (meal_id, position);

alter table public.meals enable row level security;
alter table public.meal_items enable row level security;

create policy meals_select on public.meals for select to authenticated
  using (public.fxa_is_own_client(client_id) or public.fxa_can_coach_client(client_id));
create policy meals_client_insert on public.meals for insert to authenticated
  with check (public.fxa_is_own_client(client_id) and source = 'client' and recorded_by = auth.uid()
    and review_status = 'pending' and reviewed_by is null and coach_feedback is null);
create policy meals_client_update on public.meals for update to authenticated
  using (public.fxa_is_own_client(client_id))
  with check (public.fxa_is_own_client(client_id));
create policy meals_client_delete on public.meals for delete to authenticated
  using (public.fxa_is_own_client(client_id));
create policy meals_coach_review on public.meals for update to authenticated
  using (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id))
  with check (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id));

create policy meal_items_select on public.meal_items for select to authenticated
  using (exists (select 1 from public.meals m where m.id = meal_id
    and (public.fxa_is_own_client(m.client_id) or public.fxa_can_coach_client(m.client_id))));
create policy meal_items_client_write on public.meal_items for all to authenticated
  using (exists (select 1 from public.meals m where m.id = meal_id and public.fxa_is_own_client(m.client_id)))
  with check (exists (select 1 from public.meals m where m.id = meal_id and public.fxa_is_own_client(m.client_id)));

revoke all on public.meals, public.meal_items from anon;
grant select, insert, update, delete on public.meals, public.meal_items to authenticated;

-- Who may change which columns. Clients change content; coaches change the review.
create or replace function fxa_private.meal_update_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_client boolean := public.fxa_is_own_client(old.client_id);
  v_content_changed boolean :=
    new.eaten_at is distinct from old.eaten_at or new.meal_type is distinct from old.meal_type
    or new.mode is distinct from old.mode or new.photo_path is distinct from old.photo_path
    or new.notes is distinct from old.notes;
begin
  -- Updates made by meal_items_touch (nested trigger) carry the reopen already.
  if pg_trigger_depth() > 1 then
    new.updated_at := now();
    return new;
  end if;

  if new.client_id <> old.client_id or new.source <> old.source or new.recorded_by is distinct from old.recorded_by
     or new.created_at <> old.created_at or new.copied_from is distinct from old.copied_from then
    raise exception 'Client, source and author of a meal cannot change.';
  end if;

  if v_is_client then
    -- Clients never write the review; any content change reopens it.
    new.review_status := old.review_status;
    new.coach_feedback := old.coach_feedback;
    new.reviewed_by := old.reviewed_by;
    new.reviewed_at := old.reviewed_at;
    new.reviewed_version := old.reviewed_version;
    if v_content_changed then
      new.version := old.version + 1;
      new.review_status := 'pending';
    else
      new.version := old.version;
    end if;
  elsif auth.uid() is not null then
    -- Coaching staff: review fields only, stamped with who and which version.
    if v_content_changed or new.version <> old.version then
      raise exception 'Coaching staff can review a meal but not change it.';
    end if;
    if new.review_status is distinct from old.review_status or new.coach_feedback is distinct from old.coach_feedback then
      new.reviewed_by := auth.uid();
      new.reviewed_at := now();
      new.reviewed_version := old.version;
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists meals_update_guard on public.meals;
create trigger meals_update_guard before update on public.meals
  for each row execute function fxa_private.meal_update_guard();

-- Item changes count as content changes of the meal.
create or replace function fxa_private.meal_items_touch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_meal uuid := coalesce(new.meal_id, old.meal_id);
begin
  if tg_op = 'UPDATE' and new.meal_id <> old.meal_id then
    raise exception 'An item cannot move to another meal.';
  end if;
  -- Only a meal that has been reviewed needs reopening; the first log of items does not.
  update public.meals
     set version = version + 1, review_status = 'pending', updated_at = now()
   where id = v_meal and reviewed_at is not null
     and (review_status <> 'pending' or reviewed_version = version);
  return null;
end;
$$;
revoke execute on function fxa_private.meal_items_touch() from public, anon, authenticated;

drop trigger if exists meal_items_touch on public.meal_items;
create trigger meal_items_touch after insert or update or delete on public.meal_items
  for each row execute function fxa_private.meal_items_touch();

-- Private photo bucket: <client_id>/<file>. Skipped where the storage schema is absent (tests).
do $do$
begin
  if to_regclass('storage.buckets') is null then
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('meal-photos', 'meal-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do nothing;

  execute $p$drop policy if exists "Clients upload own meal photos" on storage.objects$p$;
  execute $p$create policy "Clients upload own meal photos" on storage.objects for insert to authenticated
    with check (bucket_id = 'meal-photos' and public.fxa_is_own_client(nullif((storage.foldername(name))[1], '')::uuid))$p$;
  execute $p$drop policy if exists "Clients delete own meal photos" on storage.objects$p$;
  execute $p$create policy "Clients delete own meal photos" on storage.objects for delete to authenticated
    using (bucket_id = 'meal-photos' and public.fxa_is_own_client(nullif((storage.foldername(name))[1], '')::uuid))$p$;
  execute $p$drop policy if exists "Clients and coaches read meal photos" on storage.objects$p$;
  execute $p$create policy "Clients and coaches read meal photos" on storage.objects for select to authenticated
    using (bucket_id = 'meal-photos' and (
      public.fxa_is_own_client(nullif((storage.foldername(name))[1], '')::uuid)
      or public.fxa_can_coach_client(nullif((storage.foldername(name))[1], '')::uuid)))$p$;
end
$do$;

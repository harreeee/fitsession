-- Coach self-evaluation after a training session.
--
-- Additive; needs 20261225160000_session_checkin (the switch). Never read by clients, never
-- touches sessions, balances or payroll. Sessions from before the switch are not asked for one.

create table if not exists public.session_evaluations (
  session_history_id uuid primary key references public.session_history(id) on delete cascade,
  staff_id uuid references public.profiles(id) on delete set null,
  rating smallint not null check (rating between 1 and 5),
  reasons text[] not null default '{}' check (reasons <@ array['fatigue', 'recovery', 'technique', 'motivation', 'pain', 'incomplete', 'program', 'time', 'coach', 'other']),
  explanation text check (explanation is null or char_length(explanation) <= 2000),
  next_adjustment text check (next_adjustment is null or char_length(next_adjustment) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Below 4 stars needs a reason and an explanation.
  check (rating >= 4 or (cardinality(reasons) > 0 and char_length(btrim(coalesce(explanation, ''))) > 0))
);
create table if not exists public.session_evaluation_edits (
  id bigint generated always as identity primary key,
  session_history_id uuid not null references public.session_evaluations(session_history_id) on delete cascade,
  before jsonb not null,
  edited_by uuid references public.profiles(id) on delete set null,
  edited_at timestamptz not null default now()
);
create index if not exists session_evaluation_edits_idx on public.session_evaluation_edits (session_history_id, edited_at desc);

alter table public.session_evaluations enable row level security;
alter table public.session_evaluation_edits enable row level security;
revoke all on public.session_evaluations, public.session_evaluation_edits from public, anon, authenticated;
drop policy if exists session_evaluations_read on public.session_evaluations;
drop policy if exists session_evaluation_edits_read on public.session_evaluation_edits;
create policy session_evaluations_read on public.session_evaluations for select to authenticated
  using ((select public.current_user_role()) in ('admin', 'manager')
    or (staff_id = auth.uid() and (select public.current_user_role()) in ('trainer', 'nutrition_coach')));
create policy session_evaluation_edits_read on public.session_evaluation_edits for select to authenticated
  using ((select public.current_user_role()) in ('admin', 'manager'));
grant select on public.session_evaluations, public.session_evaluation_edits to authenticated;
grant all on public.session_evaluations, public.session_evaluation_edits to service_role;

-- Saves or changes the evaluation of one's own session. Sending the same thing twice is harmless.
create or replace function public.save_session_evaluation(p_session_id uuid, p_rating integer, p_reasons text[] default '{}', p_explanation text default null, p_next text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  h public.session_history%rowtype;
  v_old public.session_evaluations%rowtype;
  v_reasons text[] := array(select distinct x from unnest(coalesce(p_reasons, '{}')) x where x is not null order by x);
begin
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'Choose a rating from 1 to 5.'; end if;
  if p_rating < 4 and (cardinality(v_reasons) = 0 or btrim(coalesce(p_explanation, '')) = '') then raise exception 'Below 4 stars needs a reason and an explanation.'; end if;
  select * into h from public.session_history where id = p_session_id;
  if h.id is null or h.trainer_id is distinct from v_uid then raise exception 'Only the coach of this session can evaluate it.' using errcode = '42501'; end if;
  if coalesce(h.session_type, 'training') <> 'training' or h.status not in ('success', 'completed') then raise exception 'This session has no evaluation.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_session_id::text, 41));
  select * into v_old from public.session_evaluations where session_history_id = p_session_id for update;
  if v_old.session_history_id is null then
    if not fxa_private.feature_on('session_evaluations', h.client_id) then raise exception 'Evaluations are off for this client.'; end if;
    insert into public.session_evaluations (session_history_id, staff_id, rating, reasons, explanation, next_adjustment)
      values (p_session_id, v_uid, p_rating, v_reasons, nullif(btrim(p_explanation), ''), nullif(btrim(p_next), ''));
  elsif (v_old.rating, v_old.reasons, v_old.explanation, v_old.next_adjustment) is distinct from (p_rating::smallint, v_reasons, nullif(btrim(p_explanation), ''), nullif(btrim(p_next), '')) then
    insert into public.session_evaluation_edits (session_history_id, before, edited_by) values (p_session_id, to_jsonb(v_old), v_uid);
    update public.session_evaluations set rating = p_rating, reasons = v_reasons, explanation = nullif(btrim(p_explanation), ''), next_adjustment = nullif(btrim(p_next), ''), updated_at = now()
      where session_history_id = p_session_id;
  end if;
end;
$$;

-- Sessions that still need an evaluation: one's own, or everyone's for management.
create or replace function public.missing_evaluations()
returns table (id uuid, client_id uuid, client_name text, staff_id uuid, session_topic text, recorded_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'manager', 'trainer', 'nutrition_coach']);
  v_all boolean := public.current_user_role() in ('admin', 'manager');
begin
  return query
    select h.id, h.client_id, c.full_name, h.trainer_id, h.session_topic, h.created_at
    from public.app_policies a
    join public.session_history h on h.created_at >= a.effective_from
    join public.clients c on c.id = h.client_id
    where a.feature = 'session_evaluations' and coalesce(h.session_type, 'training') = 'training' and h.status in ('success', 'completed')
      and (v_all or h.trainer_id = v_uid) and fxa_private.feature_on('session_evaluations', h.client_id)
      and not exists (select 1 from public.session_evaluations e where e.session_history_id = h.id)
    order by h.created_at desc limit 200;
end;
$$;
revoke all on function public.save_session_evaluation(uuid, integer, text[], text, text), public.missing_evaluations() from public, anon;
grant execute on function public.save_session_evaluation(uuid, integer, text[], text, text), public.missing_evaluations() to authenticated, service_role;

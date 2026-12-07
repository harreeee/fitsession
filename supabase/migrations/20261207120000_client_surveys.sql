-- Periodic 5-question client survey (Bộ Survey 5 Câu Định Kỳ FxA).
--
--   * client_surveys            one row per submission (Q2, Q4, Q5, and Q1/Q3 when not anonymous)
--   * client_survey_anonymous   Q1/Q3 sent anonymously: trainer + week only, no client, no link
--   * client_points_ledger      FxA points (+1 per submitted survey)
--   * survey_red_flags          follow-up queue for low scores and sensitive answers
--
-- Clients write only through submit_client_survey(); they cannot read answers back.
-- Admins and managers read everything; trainers read nothing directly.

create table if not exists public.client_surveys (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  trainer_id uuid references public.profiles(id) on delete set null,
  nutrition_coach_id uuid references public.profiles(id) on delete set null,
  q1q3_anonymous boolean not null default false,
  q1_rating smallint check (q1_rating between 1 and 5),
  q1_options text[] not null default '{}',
  q2_rating smallint not null check (q2_rating between 1 and 5),
  q2_options text[] not null default '{}',
  q3_rating smallint check (q3_rating between 1 and 5),
  q3_options text[] not null default '{}',
  q4_score smallint not null check (q4_score between 0 and 10),
  q4_options text[] not null default '{}',
  q5_text text check (q5_text is null or char_length(q5_text) <= 500),
  language text not null default 'vi' check (language in ('vi', 'en')),
  submitted_at timestamptz not null default now(),
  check (
    (q1q3_anonymous and q1_rating is null and q3_rating is null)
    or (not q1q3_anonymous and q1_rating is not null and q3_rating is not null)
  )
);

create index if not exists client_surveys_client_idx on public.client_surveys (client_id, submitted_at desc);
create index if not exists client_surveys_trainer_idx on public.client_surveys (trainer_id, submitted_at desc);

create table if not exists public.client_survey_anonymous (
  id uuid primary key default gen_random_uuid(),
  trainer_id uuid references public.profiles(id) on delete set null,
  week_start date not null,
  q1_rating smallint not null check (q1_rating between 1 and 5),
  q1_options text[] not null default '{}',
  q3_rating smallint not null check (q3_rating between 1 and 5),
  q3_options text[] not null default '{}'
);

create index if not exists client_survey_anonymous_trainer_idx on public.client_survey_anonymous (trainer_id, week_start desc);

create table if not exists public.client_points_ledger (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  points integer not null,
  reason text not null,
  survey_id uuid references public.client_surveys(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists client_points_ledger_client_idx on public.client_points_ledger (client_id, created_at desc);

create table if not exists public.survey_red_flags (
  id uuid primary key default gen_random_uuid(),
  -- survey_id / client_id stay null for flags raised from anonymous answers.
  survey_id uuid references public.client_surveys(id) on delete cascade,
  client_id uuid references public.clients(id) on delete cascade,
  trainer_id uuid references public.profiles(id) on delete set null,
  is_anonymous boolean not null default false,
  reasons text[] not null,
  status text not null default 'open' check (status in ('open', 'resolved')),
  resolution_note text,
  resolved_by uuid references public.profiles(id) on delete set null,
  resolved_at timestamptz,
  notified_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists survey_red_flags_open_idx on public.survey_red_flags (status, created_at desc);

alter table public.client_surveys enable row level security;
alter table public.client_survey_anonymous enable row level security;
alter table public.client_points_ledger enable row level security;
alter table public.survey_red_flags enable row level security;


drop policy if exists client_surveys_staff_read on public.client_surveys;
create policy client_surveys_staff_read on public.client_surveys
  for select to authenticated using (public.current_user_role() in ('admin', 'manager'));

drop policy if exists client_survey_anonymous_staff_read on public.client_survey_anonymous;
create policy client_survey_anonymous_staff_read on public.client_survey_anonymous
  for select to authenticated using (public.current_user_role() in ('admin', 'manager'));

drop policy if exists survey_red_flags_staff_read on public.survey_red_flags;
create policy survey_red_flags_staff_read on public.survey_red_flags
  for select to authenticated using (public.current_user_role() in ('admin', 'manager'));

drop policy if exists client_points_ledger_read on public.client_points_ledger;
create policy client_points_ledger_read on public.client_points_ledger
  for select to authenticated using (
    public.current_user_role() in ('admin', 'manager')
    or client_id in (select id from public.clients where profile_id = auth.uid())
  );

-- The client row for the signed-in user (same match the client portal uses).
create or replace function fxa_private.current_client_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id
  from public.clients c
  where c.profile_id = auth.uid()
     or (
       c.email is not null
       and lower(c.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
     )
  order by (c.profile_id = auth.uid()) desc nulls last
  limit 1;
$$;

-- Trainer who trained the client most recently (14 days), else the assigned trainer.
create or replace function fxa_private.survey_trainer_for_client(p_client_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select sh.trainer_id
      from public.session_history sh
      where sh.client_id = p_client_id
        and sh.status = 'success'
        and coalesce(sh.session_type, 'training') = 'training'
        and sh.trainer_id is not null
        and sh.created_at >= now() - interval '14 days'
      order by sh.created_at desc
      limit 1
    ),
    (select assigned_trainer_id from public.clients where id = p_client_id)
  );
$$;

create or replace function public.get_client_survey_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_client_id uuid;
  v_month_start timestamptz;
  v_month_count integer;
  v_last_submitted timestamptz;
  v_recent_session boolean;
  v_trainer_id uuid;
  v_trainer_name text;
  v_points integer;
  v_eligible boolean;
  v_reason text;
begin
  perform fxa_private.require_role(array['client']);
  v_client_id := fxa_private.current_client_id();
  if v_client_id is null then
    raise exception 'No client account is linked to this login.';
  end if;

  v_month_start := (date_trunc('month', now() at time zone 'America/Toronto')) at time zone 'America/Toronto';

  select count(*)
    into v_month_count
  from public.client_surveys
  where client_id = v_client_id and submitted_at >= v_month_start;

  select max(submitted_at) into v_last_submitted
  from public.client_surveys where client_id = v_client_id;

  select exists (
    select 1 from public.session_history
    where client_id = v_client_id
      and status = 'success'
      and created_at >= now() - interval '7 days'
  ) into v_recent_session;

  v_trainer_id := fxa_private.survey_trainer_for_client(v_client_id);
  select full_name into v_trainer_name from public.profiles where id = v_trainer_id;

  select coalesce(sum(points), 0) into v_points
  from public.client_points_ledger where client_id = v_client_id;

  if v_month_count >= 2 then
    v_eligible := false; v_reason := 'monthly_limit';
  elsif v_last_submitted is not null and v_last_submitted > now() - interval '14 days' then
    v_eligible := false; v_reason := 'recently_submitted';
  elsif not v_recent_session then
    v_eligible := false; v_reason := 'no_recent_session';
  elsif v_trainer_id is null then
    v_eligible := false; v_reason := 'no_trainer';
  else
    v_eligible := true; v_reason := null;
  end if;

  return jsonb_build_object(
    'eligible', v_eligible,
    'reason', v_reason,
    'trainer_name', v_trainer_name,
    'surveys_this_month', v_month_count,
    'points_balance', v_points
  );
end;
$$;

create or replace function public.submit_client_survey(
  p_anonymous boolean,
  p_q1_rating integer,
  p_q1_options text[],
  p_q2_rating integer,
  p_q2_options text[],
  p_q3_rating integer,
  p_q3_options text[],
  p_q4_score integer,
  p_q4_options text[],
  p_q5_text text,
  p_language text default 'vi'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client_id uuid;
  v_trainer_id uuid;
  v_coach_id uuid;
  v_month_start timestamptz;
  v_month_count integer;
  v_last timestamptz;
  v_survey_id uuid;
  v_q5 text := nullif(btrim(coalesce(p_q5_text, '')), '');
  v_q5_lower text;
  v_named_reasons text[] := '{}';
  v_anon_reasons text[] := '{}';
  v_trainer_reasons text[] := '{}';
  v_points integer;
  v_q1_opts text[] := coalesce(p_q1_options, '{}');
  v_q2_opts text[] := coalesce(p_q2_options, '{}');
  v_q3_opts text[] := coalesce(p_q3_options, '{}');
  v_q4_opts text[] := coalesce(p_q4_options, '{}');
begin
  perform fxa_private.require_role(array['client']);
  v_client_id := fxa_private.current_client_id();
  if v_client_id is null then
    raise exception 'No client account is linked to this login.';
  end if;

  -- Serialize submissions per client so the monthly limit cannot be raced.
  perform 1 from public.clients where id = v_client_id for update;

  v_month_start := (date_trunc('month', now() at time zone 'America/Toronto')) at time zone 'America/Toronto';
  select count(*) into v_month_count
  from public.client_surveys
  where client_id = v_client_id and submitted_at >= v_month_start;
  if v_month_count >= 2 then
    raise exception 'You have already completed 2 surveys this month.';
  end if;

  select max(submitted_at) into v_last from public.client_surveys where client_id = v_client_id;
  if v_last is not null and v_last > now() - interval '14 days' then
    raise exception 'You completed a survey recently. Please try again later.';
  end if;

  -- Ratings.
  if p_q1_rating is null or p_q1_rating not between 1 and 5
     or p_q2_rating is null or p_q2_rating not between 1 and 5
     or p_q3_rating is null or p_q3_rating not between 1 and 5
     or p_q4_score is null or p_q4_score not between 0 and 10 then
    raise exception 'Please answer questions 1 to 4.';
  end if;
  if v_q5 is not null and char_length(v_q5) > 500 then
    raise exception 'Question 5 must be 500 characters or fewer.';
  end if;
  if coalesce(p_language, 'vi') not in ('vi', 'en') then
    raise exception 'Unsupported language.';
  end if;

  -- Quick-pick options must match the score band that shows them.
  if not (v_q1_opts <@ (case when p_q1_rating <= 3
            then array['form_not_careful', 'no_progression', 'trainer_not_focused', 'other']
            else array['clear_goals', 'precise_form', 'progressive'] end)) then
    raise exception 'Invalid options for question 1.';
  end if;
  if not (v_q2_opts <@ (case when p_q2_rating <= 3
            then array['no_feedback', 'hard_to_apply', 'unclear_what_to_eat']
            else array['clear_change', 'easy_to_apply'] end)) then
    raise exception 'Invalid options for question 2.';
  end if;
  if not (v_q3_opts <@ (case when p_q3_rating <= 4
            then array['late', 'untidy_attire', 'personal_phone', 'no_plan', 'impolite']
            else array[]::text[] end)) then
    raise exception 'Invalid options for question 3.';
  end if;
  if not (v_q4_opts <@ (case when p_q4_score <= 6
            then array['slower_results', 'no_clear_results', 'other']
            else array[]::text[] end)) then
    raise exception 'Invalid options for question 4.';
  end if;

  v_trainer_id := fxa_private.survey_trainer_for_client(v_client_id);
  select assigned_nutrition_coach_id into v_coach_id from public.clients where id = v_client_id;

  insert into public.client_surveys (
    client_id, trainer_id, nutrition_coach_id, q1q3_anonymous,
    q1_rating, q1_options, q2_rating, q2_options, q3_rating, q3_options,
    q4_score, q4_options, q5_text, language
  ) values (
    v_client_id, v_trainer_id, v_coach_id, coalesce(p_anonymous, false),
    case when coalesce(p_anonymous, false) then null else p_q1_rating end,
    case when coalesce(p_anonymous, false) then '{}' else v_q1_opts end,
    p_q2_rating, v_q2_opts,
    case when coalesce(p_anonymous, false) then null else p_q3_rating end,
    case when coalesce(p_anonymous, false) then '{}' else v_q3_opts end,
    p_q4_score, v_q4_opts, v_q5, coalesce(p_language, 'vi')
  )
  returning id into v_survey_id;

  if coalesce(p_anonymous, false) then
    insert into public.client_survey_anonymous (
      trainer_id, week_start, q1_rating, q1_options, q3_rating, q3_options
    ) values (
      v_trainer_id,
      date_trunc('week', now() at time zone 'America/Toronto')::date,
      p_q1_rating, v_q1_opts, p_q3_rating, v_q3_opts
    );
  end if;

  -- Red flags (reported within 24 hours).
  if p_q1_rating <= 2 then v_trainer_reasons := v_trainer_reasons || 'q1_low'; end if;
  if p_q3_rating <= 2 then v_trainer_reasons := v_trainer_reasons || 'q3_low'; end if;
  if 'trainer_not_focused' = any(v_q1_opts) then v_trainer_reasons := v_trainer_reasons || 'trainer_not_focused'; end if;
  if 'personal_phone' = any(v_q3_opts) then v_trainer_reasons := v_trainer_reasons || 'personal_phone'; end if;
  if 'impolite' = any(v_q3_opts) then v_trainer_reasons := v_trainer_reasons || 'impolite'; end if;

  if p_q2_rating <= 2 then v_named_reasons := v_named_reasons || 'q2_low'; end if;
  if p_q4_score <= 6 then v_named_reasons := v_named_reasons || 'q4_low'; end if;
  if v_q5 is not null then
    v_q5_lower := lower(v_q5);
    if v_q5_lower ~ '(không thoải mái|khong thoai mai|bỏ buổi|bo buoi|hủy gói|huy goi|hủy|ngừng tập|ngung tap|uncomfortable|cancel|quit|stop training)' then
      v_named_reasons := v_named_reasons || 'q5_keyword';
    end if;
  end if;

  if coalesce(p_anonymous, false) then
    v_anon_reasons := v_trainer_reasons;
  else
    v_named_reasons := v_trainer_reasons || v_named_reasons;
  end if;

  if cardinality(v_named_reasons) > 0 then
    insert into public.survey_red_flags (survey_id, client_id, trainer_id, is_anonymous, reasons)
    values (v_survey_id, v_client_id, v_trainer_id, false, v_named_reasons);
  end if;

  if cardinality(v_anon_reasons) > 0 then
    -- No survey or client link; time rounded to the day so it cannot be matched
    -- to the named submission by timestamp.
    insert into public.survey_red_flags (survey_id, client_id, trainer_id, is_anonymous, reasons, created_at)
    values (
      null, null, v_trainer_id, true, v_anon_reasons,
      (date_trunc('day', now() at time zone 'America/Toronto')) at time zone 'America/Toronto'
    );
  end if;

  -- Points are earned for submitting, whatever the scores.
  insert into public.client_points_ledger (client_id, points, reason, survey_id)
  values (v_client_id, 1, 'survey_submitted', v_survey_id);

  select coalesce(sum(points), 0) into v_points
  from public.client_points_ledger where client_id = v_client_id;

  return jsonb_build_object(
    'survey_id', v_survey_id,
    'points_balance', v_points,
    'has_red_flag', cardinality(v_named_reasons) + cardinality(v_anon_reasons) > 0
  );
end;
$$;

create or replace function public.resolve_survey_red_flag(p_flag_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  v_user := fxa_private.require_role(array['admin', 'manager']);
  if nullif(btrim(coalesce(p_note, '')), '') is null then
    raise exception 'Please add a short note on how this was handled.';
  end if;
  update public.survey_red_flags
  set status = 'resolved',
      resolution_note = btrim(p_note),
      resolved_by = v_user,
      resolved_at = now()
  where id = p_flag_id and status = 'open';
  if not found then
    raise exception 'Red flag not found or already resolved.';
  end if;
end;
$$;

revoke execute on function public.get_client_survey_status() from public, anon;
revoke execute on function public.submit_client_survey(boolean, integer, text[], integer, text[], integer, text[], integer, text[], text, text) from public, anon;
revoke execute on function public.resolve_survey_red_flag(uuid, text) from public, anon;
grant execute on function public.get_client_survey_status() to authenticated, service_role;
grant execute on function public.submit_client_survey(boolean, integer, text[], integer, text[], integer, text[], integer, text[], text, text) to authenticated, service_role;
grant execute on function public.resolve_survey_red_flag(uuid, text) to authenticated, service_role;

revoke execute on function fxa_private.current_client_id() from public, anon;
revoke execute on function fxa_private.survey_trainer_for_client(uuid) from public, anon;

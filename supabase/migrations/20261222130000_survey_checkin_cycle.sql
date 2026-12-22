-- Client review & feedback (spec H), built on the existing periodic survey.
--
-- The 5-question survey becomes the client's 2-week check-in:
--   * Eligible when >= 14 days since the last check-in (or first session) AND
--     >= 6 completed sessions in that period; clients who train less
--     often become eligible after 21 days with >= 3 sessions.
--   * Each check-in is linked to its period (start/end, session count, last
--     completed session) and to the trainer; one check-in per period.
--   * New optional fields: "contact me" and "safety concern".
--   * Red flags become manageable cases: new -> assigned -> in_progress -> resolved,
--     with assignee, notes and dates. Viewing never changes status.
--   * Clients can read back their own submissions; trainers only see aggregates
--     and comments management approved for them.
-- Submissions never touch session balances or financial records.
-- Also fixes the original submit function: `text[] || 'reason'` was parsed as an
-- array literal and failed every submission that raised a red flag.
-- Nutrition coaches also train online: both training and nutrition follow-up
-- sessions count towards the check-in period.

-- 1. Check-in period, contact and safety fields ---------------------------------

alter table public.client_surveys
  add column if not exists wants_contact boolean not null default false,
  add column if not exists safety_concern boolean not null default false,
  add column if not exists period_start timestamptz,
  add column if not exists period_end timestamptz,
  add column if not exists sessions_in_period integer,
  add column if not exists last_session_id uuid references public.session_history(id) on delete set null,
  add column if not exists trainer_visible boolean not null default false,
  add column if not exists trainer_visible_by uuid references public.profiles(id) on delete set null,
  add column if not exists trainer_visible_at timestamptz;

-- One check-in per period: the period is identified by its last completed session.
create unique index if not exists client_surveys_period_unique
  on public.client_surveys (client_id, last_session_id)
  where last_session_id is not null;

-- 2. Red flags become cases -----------------------------------------------------

alter table public.survey_red_flags drop constraint if exists survey_red_flags_status_check;
update public.survey_red_flags set status = 'new' where status = 'open';
alter table public.survey_red_flags alter column status set default 'new';
alter table public.survey_red_flags
  add constraint survey_red_flags_status_check
  check (status in ('new', 'assigned', 'in_progress', 'resolved'));

alter table public.survey_red_flags
  add column if not exists assigned_to uuid references public.profiles(id) on delete set null,
  add column if not exists assigned_by uuid references public.profiles(id) on delete set null,
  add column if not exists assigned_at timestamptz,
  add column if not exists started_at timestamptz;

drop index if exists survey_red_flags_open_idx;
create index if not exists survey_red_flags_status_idx on public.survey_red_flags (status, created_at desc);

-- 3. Eligibility -------------------------------------------------------------------

-- Staff rated in the check-in. Nutrition coaches also train clients online and scan
-- both training and nutrition sessions, so the staff member is whoever ran the
-- client's sessions, whatever their role:
--   1. staff of the most recent training session (14 days),
--   2. the assigned trainer,
--   3. staff of the most recent completed session of any type.
create or replace function fxa_private.survey_trainer_for_client(p_client_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select sh.trainer_id from public.session_history sh
      where sh.client_id = p_client_id and sh.status = 'success'
        and coalesce(sh.session_type, 'training') = 'training'
        and sh.trainer_id is not null
        and sh.created_at >= now() - interval '14 days'
      order by sh.created_at desc limit 1
    ),
    (select assigned_trainer_id from public.clients where id = p_client_id),
    (
      select sh.trainer_id from public.session_history sh
      where sh.client_id = p_client_id and sh.status = 'success' and sh.trainer_id is not null
      order by sh.created_at desc limit 1
    )
  );
$$;

-- Nutrition rating (Q2) goes to the assigned coach, else the staff of the most
-- recent nutrition follow-up session.
create or replace function fxa_private.survey_coach_for_client(p_client_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select assigned_nutrition_coach_id from public.clients where id = p_client_id),
    (
      select sh.trainer_id from public.session_history sh
      where sh.client_id = p_client_id and sh.status = 'success'
        and sh.session_type = 'nutrition_follow_up' and sh.trainer_id is not null
      order by sh.created_at desc limit 1
    )
  );
$$;


-- Period since the last check-in for a client: start, completed training sessions,
-- last completed session and whether a check-in is due.
create or replace function fxa_private.survey_period(p_client_id uuid)
returns table (
  period_start timestamptz,
  sessions_in_period integer,
  last_session_id uuid,
  days_in_period integer,
  is_due boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_last_survey timestamptz;
  v_first_session timestamptz;
begin
  select max(cs.submitted_at) into v_last_survey
  from public.client_surveys cs where cs.client_id = p_client_id;

  if v_last_survey is null then
    select min(sh.created_at) into v_first_session
    from public.session_history sh
    where sh.client_id = p_client_id
      and sh.status = 'success';
  end if;

  period_start := coalesce(v_last_survey, v_first_session);

  if period_start is null then
    sessions_in_period := 0;
    last_session_id := null;
    days_in_period := 0;
    is_due := false;
    return next;
    return;
  end if;

  select count(*)::integer into sessions_in_period
  from public.session_history sh
  where sh.client_id = p_client_id
    and sh.status = 'success'
    and (v_last_survey is null or sh.created_at > v_last_survey);

  select sh.id into last_session_id
  from public.session_history sh
  where sh.client_id = p_client_id
    and sh.status = 'success'
    and (v_last_survey is null or sh.created_at > v_last_survey)
  order by sh.created_at desc
  limit 1;

  days_in_period := floor(extract(epoch from (now() - period_start)) / 86400)::integer;
  is_due := last_session_id is not null and (
    (days_in_period >= 14 and sessions_in_period >= 6)
    or (days_in_period >= 21 and sessions_in_period >= 3)
  );
  return next;
end;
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
  v_period record;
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

  select * into v_period from fxa_private.survey_period(v_client_id);

  v_trainer_id := fxa_private.survey_trainer_for_client(v_client_id);
  select full_name into v_trainer_name from public.profiles where id = v_trainer_id;

  select coalesce(sum(points), 0) into v_points
  from public.client_points_ledger where client_id = v_client_id;

  if v_period.last_session_id is null then
    v_eligible := false; v_reason := 'no_recent_session';
  elsif not v_period.is_due then
    v_eligible := false; v_reason := 'not_due_yet';
  elsif v_trainer_id is null then
    v_eligible := false; v_reason := 'no_trainer';
  else
    v_eligible := true; v_reason := null;
  end if;

  return jsonb_build_object(
    'eligible', v_eligible,
    'reason', v_reason,
    'trainer_name', v_trainer_name,
    'period_start', v_period.period_start,
    'sessions_in_period', v_period.sessions_in_period,
    'days_in_period', v_period.days_in_period,
    'points_balance', v_points
  );
end;
$$;

-- 4. Submit ------------------------------------------------------------------------

drop function if exists public.submit_client_survey(boolean, integer, text[], integer, text[], integer, text[], integer, text[], text, text);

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
  p_language text default 'vi',
  p_wants_contact boolean default false,
  p_safety_concern boolean default false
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
  v_period record;
  v_survey_id uuid;
  v_q5 text := nullif(btrim(coalesce(p_q5_text, '')), '');
  v_q5_lower text;
  v_named_reasons text[] := '{}';
  v_anon_reasons text[] := '{}';
  v_trainer_reasons text[] := '{}';
  v_points integer;
  v_recent_low integer;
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

  -- Serialize submissions per client so the period cannot be raced.
  perform 1 from public.clients where id = v_client_id for update;

  select * into v_period from fxa_private.survey_period(v_client_id);
  if not coalesce(v_period.is_due, false) then
    raise exception 'Your next check-in is not due yet.';
  end if;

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
  v_coach_id := fxa_private.survey_coach_for_client(v_client_id);

  insert into public.client_surveys (
    client_id, trainer_id, nutrition_coach_id, q1q3_anonymous,
    q1_rating, q1_options, q2_rating, q2_options, q3_rating, q3_options,
    q4_score, q4_options, q5_text, language,
    wants_contact, safety_concern,
    period_start, period_end, sessions_in_period, last_session_id
  ) values (
    v_client_id, v_trainer_id, v_coach_id, coalesce(p_anonymous, false),
    case when coalesce(p_anonymous, false) then null else p_q1_rating end,
    case when coalesce(p_anonymous, false) then '{}' else v_q1_opts end,
    p_q2_rating, v_q2_opts,
    case when coalesce(p_anonymous, false) then null else p_q3_rating end,
    case when coalesce(p_anonymous, false) then '{}' else v_q3_opts end,
    p_q4_score, v_q4_opts, v_q5, coalesce(p_language, 'vi'),
    coalesce(p_wants_contact, false), coalesce(p_safety_concern, false),
    v_period.period_start, now(), v_period.sessions_in_period, v_period.last_session_id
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

  -- Trainer-related flags (kept anonymous when the client chose anonymity).
  if p_q1_rating <= 2 then v_trainer_reasons := array_append(v_trainer_reasons, 'q1_low'); end if;
  if p_q3_rating <= 2 then v_trainer_reasons := array_append(v_trainer_reasons, 'q3_low'); end if;
  if 'trainer_not_focused' = any(v_q1_opts) then v_trainer_reasons := array_append(v_trainer_reasons, 'trainer_not_focused'); end if;
  if 'personal_phone' = any(v_q3_opts) then v_trainer_reasons := array_append(v_trainer_reasons, 'personal_phone'); end if;
  if 'impolite' = any(v_q3_opts) then v_trainer_reasons := array_append(v_trainer_reasons, 'impolite'); end if;

  -- Repeated low ratings for the same trainer: 2+ low session ratings in 30 days.
  if v_trainer_id is not null and p_q1_rating <= 2 then
    select count(*) into v_recent_low from (
      select q1_rating from public.client_surveys
      where trainer_id = v_trainer_id and q1_rating <= 2
        and submitted_at >= now() - interval '30 days'
      union all
      select q1_rating from public.client_survey_anonymous
      where trainer_id = v_trainer_id and q1_rating <= 2
        and week_start >= (now() - interval '30 days')::date
    ) low_rows;
    if v_recent_low >= 2 then v_trainer_reasons := array_append(v_trainer_reasons, 'repeated_low'); end if;
  end if;

  if p_q2_rating <= 2 then v_named_reasons := array_append(v_named_reasons, 'q2_low'); end if;
  if p_q4_score <= 6 then v_named_reasons := array_append(v_named_reasons, 'q4_low'); end if;
  if coalesce(p_wants_contact, false) then v_named_reasons := array_append(v_named_reasons, 'contact_request'); end if;
  if coalesce(p_safety_concern, false) then v_named_reasons := array_append(v_named_reasons, 'safety_concern'); end if;
  if v_q5 is not null then
    v_q5_lower := lower(v_q5);
    if v_q5_lower ~ '(không thoải mái|khong thoai mai|bỏ buổi|bo buoi|hủy gói|huy goi|hủy|ngừng tập|ngung tap|uncomfortable|cancel|quit|stop training)' then
      v_named_reasons := array_append(v_named_reasons, 'q5_keyword');
    end if;
    if v_q5_lower ~ '(đau|chấn thương|chan thuong|an toàn|an toan|nguy hiểm|nguy hiem|injur|hurt|pain|unsafe|danger)' then
      v_named_reasons := array_append(v_named_reasons, 'q5_safety_keyword');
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
    insert into public.survey_red_flags (survey_id, client_id, trainer_id, is_anonymous, reasons, created_at)
    values (
      null, null, v_trainer_id, true, v_anon_reasons,
      (date_trunc('day', now() at time zone 'America/Toronto')) at time zone 'America/Toronto'
    );
  end if;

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

-- 5. Client history ------------------------------------------------------------------

-- The signed-in client's own check-ins. Anonymous Q1/Q3 answers are not stored
-- against the client, so they are not returned.
create or replace function public.get_my_survey_history()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_client_id uuid;
begin
  perform fxa_private.require_role(array['client']);
  v_client_id := fxa_private.current_client_id();
  if v_client_id is null then
    raise exception 'No client account is linked to this login.';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', cs.id,
      'submitted_at', cs.submitted_at,
      'period_start', cs.period_start,
      'sessions_in_period', cs.sessions_in_period,
      'trainer_name', p.full_name,
      'anonymous', cs.q1q3_anonymous,
      'q1_rating', cs.q1_rating,
      'q2_rating', cs.q2_rating,
      'q3_rating', cs.q3_rating,
      'q4_score', cs.q4_score,
      'q5_text', cs.q5_text,
      'wants_contact', cs.wants_contact,
      'safety_concern', cs.safety_concern
    ) order by cs.submitted_at desc)
    from public.client_surveys cs
    left join public.profiles p on p.id = cs.trainer_id
    where cs.client_id = v_client_id
  ), '[]'::jsonb);
end;
$$;

-- 6. Case workflow (admin / manager) -------------------------------------------------

create or replace function public.assign_survey_red_flag(p_flag_id uuid, p_assignee uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  v_user := fxa_private.require_role(array['admin', 'manager']);
  if not exists (
    select 1 from public.profiles
    where id = p_assignee and role in ('admin', 'manager', 'trainer', 'nutrition_coach', 'marketing_manager')
  ) then
    raise exception 'Choose a staff member to assign.';
  end if;
  update public.survey_red_flags
  set assigned_to = p_assignee,
      assigned_by = v_user,
      assigned_at = now(),
      status = case when status = 'new' then 'assigned' else status end
  where id = p_flag_id and status <> 'resolved';
  if not found then
    raise exception 'Case not found or already resolved.';
  end if;
end;
$$;

create or replace function public.start_survey_red_flag(p_flag_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'manager']);
  update public.survey_red_flags
  set status = 'in_progress', started_at = coalesce(started_at, now())
  where id = p_flag_id and status in ('new', 'assigned');
  if not found then
    raise exception 'Case not found, already in progress or resolved.';
  end if;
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
  where id = p_flag_id and status <> 'resolved';
  if not found then
    raise exception 'Case not found or already resolved.';
  end if;
end;
$$;

-- Management decides which written comments a trainer may read.
create or replace function public.set_survey_trainer_visibility(p_survey_id uuid, p_visible boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  v_user := fxa_private.require_role(array['admin', 'manager']);
  update public.client_surveys
  set trainer_visible = coalesce(p_visible, false),
      trainer_visible_by = v_user,
      trainer_visible_at = now()
  where id = p_survey_id;
  if not found then
    raise exception 'Check-in not found.';
  end if;
end;
$$;

-- 7. Trainer view -------------------------------------------------------------------

-- Aggregates over the last 90 days plus comments management approved for this trainer.
create or replace function public.get_my_trainer_feedback()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_since timestamptz := now() - interval '90 days';
  v_q1_avg numeric;
  v_q3_avg numeric;
  v_count integer;
  v_q2_avg numeric;
  v_q2_count integer;
begin
  v_user := fxa_private.require_role(array['trainer', 'nutrition_coach']);

  -- Nutrition support rating for clients this staff member coaches.
  select round(avg(q2_rating)::numeric, 2), count(*) into v_q2_avg, v_q2_count
  from public.client_surveys
  where nutrition_coach_id = v_user and submitted_at >= v_since;

  select round(avg(q1_rating)::numeric, 2), round(avg(q3_rating)::numeric, 2), count(*)
    into v_q1_avg, v_q3_avg, v_count
  from (
    select q1_rating, q3_rating from public.client_surveys
    where trainer_id = v_user and not q1q3_anonymous and submitted_at >= v_since
    union all
    select q1_rating, q3_rating from public.client_survey_anonymous
    where trainer_id = v_user and week_start >= v_since::date
  ) r;

  return jsonb_build_object(
    'period_days', 90,
    'reviews', coalesce(v_count, 0),
    'session_rating_avg', v_q1_avg,
    'professionalism_avg', v_q3_avg,
    'nutrition_reviews', coalesce(v_q2_count, 0),
    'nutrition_rating_avg', v_q2_avg,
    'approved_comments', coalesce((
      select jsonb_agg(jsonb_build_object('submitted_at', submitted_at, 'text', q5_text) order by submitted_at desc)
      from (
        select submitted_at, q5_text from public.client_surveys
        where trainer_id = v_user and trainer_visible and q5_text is not null
        order by submitted_at desc limit 20
      ) c
    ), '[]'::jsonb)
  );
end;
$$;

-- 8. Grants --------------------------------------------------------------------------

revoke execute on function fxa_private.survey_period(uuid) from public, anon, authenticated;
revoke execute on function fxa_private.survey_trainer_for_client(uuid) from public, anon, authenticated;
revoke execute on function fxa_private.survey_coach_for_client(uuid) from public, anon, authenticated;

revoke execute on function public.get_client_survey_status() from public, anon;
revoke execute on function public.submit_client_survey(boolean, integer, text[], integer, text[], integer, text[], integer, text[], text, text, boolean, boolean) from public, anon;
revoke execute on function public.get_my_survey_history() from public, anon;
revoke execute on function public.assign_survey_red_flag(uuid, uuid) from public, anon;
revoke execute on function public.start_survey_red_flag(uuid) from public, anon;
revoke execute on function public.resolve_survey_red_flag(uuid, text) from public, anon;
revoke execute on function public.set_survey_trainer_visibility(uuid, boolean) from public, anon;
revoke execute on function public.get_my_trainer_feedback() from public, anon;

grant execute on function public.get_client_survey_status() to authenticated, service_role;
grant execute on function public.submit_client_survey(boolean, integer, text[], integer, text[], integer, text[], integer, text[], text, text, boolean, boolean) to authenticated, service_role;
grant execute on function public.get_my_survey_history() to authenticated, service_role;
grant execute on function public.assign_survey_red_flag(uuid, uuid) to authenticated, service_role;
grant execute on function public.start_survey_red_flag(uuid) to authenticated, service_role;
grant execute on function public.resolve_survey_red_flag(uuid, text) to authenticated, service_role;
grant execute on function public.set_survey_trainer_visibility(uuid, boolean) to authenticated, service_role;
grant execute on function public.get_my_trainer_feedback() to authenticated, service_role;

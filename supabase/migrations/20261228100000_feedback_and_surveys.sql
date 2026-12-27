-- One feedback system for clients: optional feedback after a session, and surveys that
-- management sends to everyone or to chosen clients. Replaces the automatic 2-week survey.
--
-- Additive. Needs 20261222130000_survey_checkin_cycle (cases) and 20261225160000_session_checkin.
-- client_surveys and submit_client_survey() stay as they are; the app no longer calls them.
-- Nothing here touches session balances, payroll or finance.
--
-- Rollback: drop the new functions and the tables session_feedback, survey_responses,
-- survey_invites, surveys; restore get_my_trainer_feedback() from 20261222130000.

begin;

-- 1. Feedback after a session ---------------------------------------------------------------
create table if not exists public.session_feedback (
  session_history_id uuid primary key references public.session_history(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  staff_id uuid references public.profiles(id) on delete set null,
  rating smallint not null check (rating between 1 and 5),
  tags text[] not null default '{}' check (tags <@ array['guidance', 'progress', 'energy', 'plan', 'late', 'not_focused', 'too_hard', 'too_easy', 'pain']),
  comment text check (comment is null or char_length(comment) <= 1000),
  wants_contact boolean not null default false,
  -- Management decides whether the coach may read the comment.
  trainer_visible boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists session_feedback_recent_idx on public.session_feedback (created_at desc);
create index if not exists session_feedback_client_idx on public.session_feedback (client_id, created_at desc);
create index if not exists session_feedback_staff_idx on public.session_feedback (staff_id, created_at desc);

-- 2. Surveys sent by management -------------------------------------------------------------
create table if not exists public.surveys (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  title_en text check (title_en is null or char_length(title_en) <= 120),
  message text check (message is null or char_length(message) <= 500),
  message_en text check (message_en is null or char_length(message_en) <= 500),
  anonymous boolean not null default false,
  questions jsonb not null,
  closes_on date,
  closed_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.survey_invites (
  survey_id uuid not null references public.surveys(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  sent_at timestamptz not null default now(),
  answered_on date,
  primary key (survey_id, client_id)
);
create index if not exists survey_invites_client_idx on public.survey_invites (client_id) where answered_on is null;
-- An anonymous answer has no client, coach or time: only the day it came in.
create table if not exists public.survey_responses (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references public.surveys(id) on delete cascade,
  client_id uuid references public.clients(id) on delete cascade,
  answers jsonb not null,
  wants_contact boolean not null default false,
  submitted_on date not null
);
create index if not exists survey_responses_survey_idx on public.survey_responses (survey_id);

-- 3. Cases can come from either one -----------------------------------------------------------
alter table public.survey_red_flags
  add column if not exists feedback_session_id uuid references public.session_feedback(session_history_id) on delete cascade,
  add column if not exists sent_survey_id uuid references public.surveys(id) on delete cascade,
  add column if not exists detail text;

-- 4. Access: everything is written through functions. Management reads feedback directly;
-- survey answers only through survey_results(), which protects anonymous ones.
alter table public.session_feedback enable row level security;
alter table public.surveys enable row level security;
alter table public.survey_invites enable row level security;
alter table public.survey_responses enable row level security;
revoke all on public.session_feedback, public.surveys, public.survey_invites, public.survey_responses from public, anon, authenticated;
drop policy if exists session_feedback_management_read on public.session_feedback;
create policy session_feedback_management_read on public.session_feedback for select to authenticated
  using ((select public.current_user_role()) in ('admin', 'manager'));
grant select on public.session_feedback to authenticated;
grant all on public.session_feedback, public.surveys, public.survey_invites, public.survey_responses to service_role;

create or replace function fxa_private.toronto_day()
returns date language sql stable set search_path = '' as $$ select (now() at time zone 'America/Toronto')::date $$;

-- The signed-in client, or an error.
create or replace function fxa_private.require_client()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_client uuid;
begin
  perform fxa_private.require_role(array['client']);
  v_client := fxa_private.current_client_id();
  if v_client is null then raise exception 'No client account is linked to this login.'; end if;
  return v_client;
end;
$$;

-- What the client can do now: rate sessions of the last 14 days and answer open surveys.
create or replace function public.my_feedback()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_client uuid := fxa_private.require_client();
begin
  return jsonb_build_object(
    'points', (select coalesce(sum(points), 0) from public.client_points_ledger where client_id = v_client),
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', h.id, 'at', h.created_at, 'coach', p.full_name, 'type', h.session_type, 'topic', h.session_topic,
        'rating', f.rating, 'tags', coalesce(f.tags, '{}'), 'comment', f.comment, 'wants_contact', coalesce(f.wants_contact, false)
      ) order by h.created_at desc)
      from public.session_history h
      left join public.profiles p on p.id = h.trainer_id
      left join public.session_feedback f on f.session_history_id = h.id
      where h.client_id = v_client and h.status in ('success', 'completed') and h.created_at > now() - interval '14 days'
    ), '[]'::jsonb),
    'surveys', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'title', s.title, 'title_en', s.title_en, 'message', s.message, 'message_en', s.message_en,
        'anonymous', s.anonymous, 'questions', s.questions, 'closes_on', s.closes_on
      ) order by i.sent_at desc)
      from public.survey_invites i
      join public.surveys s on s.id = i.survey_id
      where i.client_id = v_client and i.answered_on is null and s.closed_at is null
        and (s.closes_on is null or s.closes_on >= fxa_private.toronto_day())
    ), '[]'::jsonb)
  );
end;
$$;

-- Send or change the feedback for one of the client's own recent sessions.
create or replace function public.submit_session_feedback(p_session_id uuid, p_rating integer, p_tags text[] default '{}', p_comment text default null, p_wants_contact boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client uuid := fxa_private.require_client();
  h public.session_history%rowtype;
  v_tags text[] := array(select distinct x from unnest(coalesce(p_tags, '{}')) x where x is not null order by x);
  v_comment text := nullif(btrim(p_comment), '');
  v_reasons text[] := '{}';
begin
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'Choose a rating from 1 to 5.'; end if;
  if char_length(v_comment) > 1000 then raise exception 'The comment is too long.'; end if;
  select * into h from public.session_history where id = p_session_id and client_id = v_client;
  if h.id is null or h.status not in ('success', 'completed') then raise exception 'Session not found.' using errcode = '42501'; end if;
  if h.created_at <= now() - interval '14 days' then raise exception 'Feedback is open for 14 days after a session.'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_session_id::text, 43));
  insert into public.session_feedback as f (session_history_id, client_id, staff_id, rating, tags, comment, wants_contact)
  values (h.id, v_client, h.trainer_id, p_rating, v_tags, v_comment, coalesce(p_wants_contact, false))
  on conflict (session_history_id) do update
    set rating = excluded.rating, tags = excluded.tags, wants_contact = excluded.wants_contact, updated_at = now(),
        -- A changed comment has to be approved again before the coach reads it.
        trainer_visible = f.trainer_visible and f.comment is not distinct from excluded.comment,
        comment = excluded.comment;

  if p_rating <= 2 then v_reasons := array_append(v_reasons, 'feedback_low'); end if;
  if 'pain' = any(v_tags) then v_reasons := array_append(v_reasons, 'safety_concern'); end if;
  if coalesce(p_wants_contact, false) then v_reasons := array_append(v_reasons, 'contact_request'); end if;
  if cardinality(v_reasons) > 0 then
    update public.survey_red_flags set reasons = v_reasons, detail = v_comment
      where feedback_session_id = h.id and status <> 'resolved';
    -- Once handled, sending the same feedback again does not reopen the case.
    if not found and not exists (select 1 from public.survey_red_flags where feedback_session_id = h.id and reasons @> v_reasons) then
      insert into public.survey_red_flags (client_id, trainer_id, reasons, feedback_session_id, detail)
      values (v_client, h.trainer_id, v_reasons, h.id, v_comment);
    end if;
  end if;
  return jsonb_build_object('has_case', cardinality(v_reasons) > 0);
end;
$$;

-- Raises an error unless the questions are well formed.
-- Each: {type: stars|score|choice|text, text, text_en?, required?, options?: [text], options_en?: [text]}
create or replace function fxa_private.check_survey_questions(p jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  q jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'array' or jsonb_array_length(p) not between 1 and 15 then
    raise exception 'A survey needs 1 to 15 questions.';
  end if;
  for q in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(q) <> 'object' or coalesce(q ->> 'type', '') not in ('stars', 'score', 'choice', 'text')
       or char_length(btrim(coalesce(q ->> 'text', ''))) not between 1 and 300 or char_length(coalesce(q ->> 'text_en', '')) > 300 then
      raise exception 'Every question needs a type and a text.';
    end if;
    if q ->> 'type' = 'choice' then
      if jsonb_typeof(q -> 'options') is distinct from 'array' then raise exception 'A choice question needs 2 to 10 options.'; end if;
      if jsonb_array_length(q -> 'options') not between 2 and 10
         or exists (select 1 from jsonb_array_elements_text(q -> 'options') o where char_length(btrim(coalesce(o, ''))) not between 1 and 120) then
        raise exception 'A choice question needs 2 to 10 options.';
      end if;
      if q ? 'options_en' and (jsonb_typeof(q -> 'options_en') <> 'array' or jsonb_array_length(q -> 'options_en') <> jsonb_array_length(q -> 'options')) then
        raise exception 'English options must match the options.';
      end if;
    end if;
  end loop;
end;
$$;

-- Sends a survey to every active client with an app login, or to the chosen ones.
-- p_id comes from the form, so pressing Send twice sends once.
create or replace function public.send_survey(p_id uuid, p_survey jsonb, p_everyone boolean, p_client_ids uuid[] default '{}')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := fxa_private.require_role(array['admin', 'manager']);
  v_closes date := nullif(p_survey ->> 'closes_on', '')::date;
  v_sent integer;
begin
  if p_id is null then raise exception 'Request key required.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 44));
  if exists (select 1 from public.surveys where id = p_id) then
    return jsonb_build_object('id', p_id, 'sent', (select count(*) from public.survey_invites where survey_id = p_id));
  end if;
  perform fxa_private.check_survey_questions(p_survey -> 'questions');
  if v_closes < fxa_private.toronto_day() then raise exception 'The last day is in the past.'; end if;

  insert into public.surveys (id, title, title_en, message, message_en, anonymous, questions, closes_on, created_by)
  values (p_id, btrim(coalesce(p_survey ->> 'title', '')), nullif(btrim(p_survey ->> 'title_en'), ''), nullif(btrim(p_survey ->> 'message'), ''),
    nullif(btrim(p_survey ->> 'message_en'), ''), coalesce((p_survey ->> 'anonymous')::boolean, false), p_survey -> 'questions', v_closes, v_user);
  insert into public.survey_invites (survey_id, client_id)
    select p_id, c.id from public.clients c
    where c.status = 'active' and c.profile_id is not null
      and (coalesce(p_everyone, false) or c.id = any(coalesce(p_client_ids, '{}')));
  get diagnostics v_sent = row_count;
  if v_sent = 0 then raise exception 'Choose at least one active client with an app login.'; end if;
  return jsonb_build_object('id', p_id, 'sent', v_sent);
end;
$$;

create or replace function public.close_survey(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'manager']);
  update public.surveys set closed_at = now() where id = p_id and closed_at is null;
  if not found then raise exception 'Survey not found or already closed.'; end if;
end;
$$;

-- p_answers: one value per question, in order; null when skipped. Stars 1-5, score 0-10,
-- choice = option index from 0, text up to 1000 characters.
create or replace function public.submit_survey(p_id uuid, p_answers jsonb, p_wants_contact boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client uuid := fxa_private.require_client();
  s public.surveys%rowtype;
  q jsonb;
  a jsonb;
  n integer;
  v_low boolean := false;
  v_answered boolean := false;
  v_reasons text[] := '{}';
  v_contact boolean;
begin
  select * into s from public.surveys where id = p_id;
  -- One answer per invitation, even from two phones at once.
  perform 1 from public.survey_invites where survey_id = p_id and client_id = v_client and answered_on is null for update;
  if not found or s.closed_at is not null or s.closes_on < fxa_private.toronto_day() then
    raise exception 'This survey is closed or already answered.';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) <> jsonb_array_length(s.questions) then
    raise exception 'Invalid answers.';
  end if;
  for i in 0 .. jsonb_array_length(s.questions) - 1 loop
    q := s.questions -> i;
    a := p_answers -> i;
    if a = 'null'::jsonb or (jsonb_typeof(a) = 'string' and btrim(a #>> '{}') = '') then
      if coalesce((q ->> 'required')::boolean, false) then raise exception 'Please answer every required question.'; end if;
      continue;
    end if;
    v_answered := true;
    if q ->> 'type' = 'text' then
      if jsonb_typeof(a) <> 'string' or char_length(a #>> '{}') > 1000 then raise exception 'Invalid answers.'; end if;
    else
      if jsonb_typeof(a) <> 'number' or (a #>> '{}') !~ '^[0-9]{1,2}$' then raise exception 'Invalid answers.'; end if;
      n := (a #>> '{}')::integer;
      if (q ->> 'type' = 'stars' and n not between 1 and 5) or (q ->> 'type' = 'score' and n > 10)
         or (q ->> 'type' = 'choice' and n >= jsonb_array_length(q -> 'options')) then
        raise exception 'Invalid answers.';
      end if;
      v_low := v_low or (q ->> 'type' = 'stars' and n <= 2) or (q ->> 'type' = 'score' and n <= 6);
    end if;
  end loop;
  if not v_answered then raise exception 'Please answer at least one question.'; end if;

  v_contact := coalesce(p_wants_contact, false) and not s.anonymous;
  insert into public.survey_responses (survey_id, client_id, answers, wants_contact, submitted_on)
  values (p_id, case when s.anonymous then null else v_client end, p_answers, v_contact, fxa_private.toronto_day());
  update public.survey_invites set answered_on = fxa_private.toronto_day() where survey_id = p_id and client_id = v_client;
  insert into public.client_points_ledger (client_id, points, reason) values (v_client, 1, 'survey_submitted');

  -- Anonymous answers never open a case: the case would point at the person.
  if not s.anonymous then
    if v_low then v_reasons := array_append(v_reasons, 'survey_low'); end if;
    if v_contact then v_reasons := array_append(v_reasons, 'contact_request'); end if;
    if cardinality(v_reasons) > 0 then
      insert into public.survey_red_flags (client_id, trainer_id, reasons, sent_survey_id, detail)
      values (v_client, fxa_private.survey_trainer_for_client(v_client), v_reasons, p_id, s.title);
    end if;
  end if;
  return jsonb_build_object('has_case', cardinality(v_reasons) > 0,
    'points', (select coalesce(sum(points), 0) from public.client_points_ledger where client_id = v_client));
end;
$$;

create or replace function public.survey_list()
returns table (id uuid, title text, title_en text, anonymous boolean, closes_on date, is_open boolean, created_at timestamptz, sent bigint, answered bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'manager']);
  return query
    select s.id, s.title, s.title_en, s.anonymous, s.closes_on,
      s.closed_at is null and (s.closes_on is null or s.closes_on >= fxa_private.toronto_day()), s.created_at,
      (select count(*) from public.survey_invites i where i.survey_id = s.id),
      (select count(*) from public.survey_invites i where i.survey_id = s.id and i.answered_on is not null)
    from public.surveys s order by s.created_at desc limit 200;
end;
$$;

-- Answers of one survey. Anonymous ones appear from 3 answers up, without names or days,
-- and who has answered is never shown for them.
create or replace function public.survey_results(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.surveys%rowtype;
  v_count integer;
begin
  perform fxa_private.require_role(array['admin', 'manager']);
  select * into s from public.surveys where id = p_id;
  if s.id is null then raise exception 'Survey not found.'; end if;
  select count(*) into v_count from public.survey_responses where survey_id = p_id;
  return jsonb_build_object(
    'questions', s.questions, 'message', s.message, 'message_en', s.message_en, 'anonymous', s.anonymous, 'answered', v_count,
    'held_back', s.anonymous and v_count between 1 and 2,
    'responses', case when s.anonymous and v_count < 3 then '[]'::jsonb else coalesce((
      select jsonb_agg(case when s.anonymous then jsonb_build_object('answers', r.answers)
          else jsonb_build_object('answers', r.answers, 'client_id', r.client_id, 'client_name', c.full_name, 'day', r.submitted_on, 'wants_contact', r.wants_contact) end
        order by case when s.anonymous then null else r.submitted_on end desc, r.id)
      from public.survey_responses r left join public.clients c on c.id = r.client_id where r.survey_id = p_id
    ), '[]'::jsonb) end,
    'waiting', case when s.anonymous then '[]'::jsonb else coalesce((
      select jsonb_agg(c.full_name order by c.full_name) from public.survey_invites i join public.clients c on c.id = i.client_id
      where i.survey_id = p_id and i.answered_on is null
    ), '[]'::jsonb) end
  );
end;
$$;

create or replace function public.set_feedback_visibility(p_session_id uuid, p_visible boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'manager']);
  update public.session_feedback set trainer_visible = coalesce(p_visible, false) where session_history_id = p_session_id;
  if not found then raise exception 'Feedback not found.'; end if;
end;
$$;

-- The coach's own card: averages from session feedback, and approved comments only.
-- Same keys as before, so an open older page keeps working.
create or replace function public.get_my_trainer_feedback()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := fxa_private.require_role(array['trainer', 'nutrition_coach']);
  v_since timestamptz := now() - interval '90 days';
begin
  return jsonb_build_object(
    'period_days', 90,
    'reviews', (select count(*) from public.session_feedback where staff_id = v_user and created_at >= v_since),
    'session_rating_avg', (select round(avg(rating)::numeric, 2) from public.session_feedback where staff_id = v_user and created_at >= v_since),
    'professionalism_avg', null, 'nutrition_reviews', 0, 'nutrition_rating_avg', null,
    'approved_comments', coalesce((
      select jsonb_agg(jsonb_build_object('submitted_at', c.created_at, 'text', c.comment) order by c.created_at desc)
      from (select created_at, comment from public.session_feedback
            where staff_id = v_user and trainer_visible and comment is not null order by created_at desc limit 20) c
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function fxa_private.toronto_day(), fxa_private.require_client(), fxa_private.check_survey_questions(jsonb) from public, anon, authenticated;
revoke all on function public.my_feedback(), public.submit_session_feedback(uuid, integer, text[], text, boolean), public.send_survey(uuid, jsonb, boolean, uuid[]),
  public.close_survey(uuid), public.submit_survey(uuid, jsonb, boolean), public.survey_list(), public.survey_results(uuid), public.set_feedback_visibility(uuid, boolean),
  public.get_my_trainer_feedback() from public, anon;
grant execute on function public.my_feedback(), public.submit_session_feedback(uuid, integer, text[], text, boolean), public.send_survey(uuid, jsonb, boolean, uuid[]),
  public.close_survey(uuid), public.submit_survey(uuid, jsonb, boolean), public.survey_list(), public.survey_results(uuid), public.set_feedback_visibility(uuid, boolean),
  public.get_my_trainer_feedback() to authenticated, service_role;

commit;

-- Undoes 20261228100000_feedback_and_surveys. Deletes session feedback, sent surveys and their
-- answers, and the cases they opened: export them first if they matter. Points stay.
begin;
delete from public.survey_red_flags where feedback_session_id is not null or sent_survey_id is not null;
drop function if exists public.my_feedback(), public.submit_session_feedback(uuid, integer, text[], text, boolean), public.send_survey(uuid, jsonb, boolean, uuid[]),
  public.close_survey(uuid), public.submit_survey(uuid, jsonb, boolean), public.survey_list(), public.survey_results(uuid), public.set_feedback_visibility(uuid, boolean),
  fxa_private.require_client(), fxa_private.check_survey_questions(jsonb), fxa_private.toronto_day();
alter table public.survey_red_flags drop column if exists feedback_session_id, drop column if exists sent_survey_id, drop column if exists detail;
drop table if exists public.survey_responses, public.survey_invites, public.surveys, public.session_feedback;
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
commit;

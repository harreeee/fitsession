-- Undo of 20270108100000_teach_online_from_library.sql. Recorded workouts and sessions stay; the link between them is lost.
begin;
drop function if exists public.finish_online_workout(uuid, jsonb, text, uuid);
drop function if exists public.start_online_workout(uuid, uuid);
drop function if exists public.reply_to_meal(uuid, uuid, text);
drop trigger if exists workout_sessions_one_off on public.workout_sessions;
drop function if exists fxa_private.close_one_off();
drop function if exists public.online_session_report();
create function public.online_session_report()
returns table (week date, staff_id uuid, staff_name text, sessions integer, clients integer, without_app integer, copied integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform fxa_private.require_role(array['admin', 'manager']);
  return query
    with s as (
      select h.*, h.session_content is not distinct from lag(h.session_content) over (partition by h.client_id order by h.created_at) same
      from public.session_history h
      where coalesce(h.session_type, 'training') = 'training' and h.status in ('success', 'completed', 'no_show', 'late_cancel') and h.created_at > now() - interval '180 days')
    select date_trunc('week', s.created_at at time zone 'America/Toronto')::date, s.trainer_id, p.full_name, count(*)::integer, count(distinct s.client_id)::integer,
      count(*) filter (where c.profile_id is null)::integer, count(*) filter (where s.same)::integer
    from s join public.clients c on c.id = s.client_id left join public.profiles p on p.id = s.trainer_id
    where s.session_mode = 'online' and s.created_at > now() - interval '35 days'
    group by 1, 2, 3 order by 1 desc, 4 desc;
end;
$$;
revoke all on function public.online_session_report() from public, anon;
grant execute on function public.online_session_report() to authenticated, service_role;
update public.client_workouts set status = 'archived' where one_off and status = 'active';
alter table public.workout_sessions drop column if exists session_history_id;
alter table public.client_workouts drop column if exists one_off;
commit;

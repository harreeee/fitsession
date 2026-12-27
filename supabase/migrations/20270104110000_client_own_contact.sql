-- A client edits their own contact email and phone. The sign-in email is not changed.
begin;
create or replace function public.set_own_contact(p_email text, p_phone text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['client']);
  v_id uuid;
  v_old text;
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  select c.id, c.email into v_id, v_old from public.clients c where c.profile_id = v_uid order by c.created_at limit 1 for update;
  if v_id is null then raise exception 'Client not found.'; end if;
  if v_email is null or char_length(v_email) > 254 or v_email !~ '^[^\s@,()]+@[^\s@,()]+\.[^\s@,()]+$' then raise exception 'EMAIL_INVALID' using errcode = 'P0001'; end if;
  if v_phone is not null and (v_phone !~ '^\+?[0-9 ().-]{7,25}$' or char_length(regexp_replace(v_phone, '\D', '', 'g')) not between 7 and 15) then
    raise exception 'PHONE_INVALID' using errcode = 'P0001';
  end if;
  -- Some screens find a client by sign-in email, so an email that belongs to someone else is refused.
  if v_email is distinct from lower(btrim(coalesce(v_old, ''))) and (
    exists (select 1 from public.clients c where c.id <> v_id and lower(btrim(c.email)) = v_email)
    or exists (select 1 from public.profiles p where p.id <> v_uid and lower(btrim(p.email)) = v_email)) then
    raise exception 'EMAIL_TAKEN' using errcode = 'P0001';
  end if;
  update public.clients set email = v_email, phone = v_phone where id = v_id;
end;
$$;
revoke all on function public.set_own_contact(text, text) from public, anon;
grant execute on function public.set_own_contact(text, text) to authenticated, service_role;
commit;

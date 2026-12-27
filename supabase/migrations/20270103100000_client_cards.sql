-- Email and profile photo next to client names on staff screens. Additive: one new function.
-- Who may read an email is exactly who may already read the name (fxa_client_names); a photo
-- path is returned only to those the photo storage already lets in (fxa_can_view_profile_photo).
begin;
create or replace function public.fxa_client_cards(p_ids uuid[])
returns table (id uuid, email text, photo_path text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(array_length(p_ids, 1), 0) > 1000 then raise exception 'Too many ids.'; end if;
  return query
    select c.id, nullif(btrim(c.email), ''),
      case when p.profile_photo_path is not null and public.fxa_can_view_profile_photo(p.profile_photo_path) then p.profile_photo_path end
    from public.fxa_client_names(p_ids) n
    join public.clients c on c.id = n.id
    left join public.profiles p on p.id = c.profile_id;
end;
$$;
revoke all on function public.fxa_client_cards(uuid[]) from public, anon;
grant execute on function public.fxa_client_cards(uuid[]) to authenticated, service_role;
commit;

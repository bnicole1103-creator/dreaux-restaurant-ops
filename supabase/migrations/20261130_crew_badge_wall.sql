begin;

-- Badge shares are opt-in chat messages. Keep this list independent of message
-- pagination and respect the same audience, room date and deletion rules.
create or replace function public.crew_badge_wall(p_location_id uuid,p_date date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true
 or public.app_access_allowed(p_location_id,'schedule','chat') is not true then
  raise exception 'Chat access required.' using errcode='42501';
 end if;
 if p_date is null or abs(p_date-(now() at time zone 'America/Chicago')::date)>366 then
  raise exception 'Choose a date within one year.';
 end if;

 return coalesce((
  select jsonb_agg(jsonb_build_object(
   'user_id',badge.user_id,
   'name',case when btrim(p.full_name) ~ '\S+\s+\S+' then btrim(p.full_name) else 'Crew member' end,
   'shared_at',badge.created_at
  ) order by badge.created_at desc,badge.user_id)
  from (
   select distinct on (m.user_id) m.user_id,m.created_at
   from public.crew_messages m
   where m.location_id=p_location_id and m.room_date=p_date and m.deleted_at is null
   and '🏆 I cleared my Shift Quest!' = any(string_to_array(replace(m.body,chr(13),''),chr(10)))
   order by m.user_id,m.created_at desc,m.id desc
  ) badge
  join public.profiles p on p.id=badge.user_id
 ),'[]'::jsonb);
end;
$$;

revoke all on function public.crew_badge_wall(uuid,date) from public,anon,authenticated;
grant execute on function public.crew_badge_wall(uuid,date) to authenticated;
notify pgrst,'reload schema';

commit;

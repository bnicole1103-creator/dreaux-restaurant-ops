begin;

create or replace function public.schedule_availability_links(p_location_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if crew_ops_private.manager(p_location_id) is not true then
  raise exception 'Management schedule access required.' using errcode='42501';
 end if;
 return coalesce((
  select jsonb_object_agg(l.employee_key,l.user_id)
  from public.team_schedule_links l
  join public.location_memberships m on m.location_id=l.location_id and m.user_id=l.user_id and m.status='active'
  where l.location_id=p_location_id and l.employee_key ~ '^[0-9]+$'
   and public.closeout_is_member_for_tasks(p_location_id,l.user_id)
 ),'{}'::jsonb);
end;
$$;

revoke all on function public.schedule_availability_links(uuid) from public,anon,authenticated;
grant execute on function public.schedule_availability_links(uuid) to authenticated;
notify pgrst,'reload schema';
commit;

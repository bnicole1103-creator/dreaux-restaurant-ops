begin;

create or replace function public.crew_mission_detail(
 p_location_id uuid,p_day date,p_mission text,p_award_user uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 people jsonb;
 design jsonb;
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true
  or public.mod_is_manager(p_location_id) is not true
  or not (coalesce(public.app_access_allowed(p_location_id,'schedule','chat'),false)
          or coalesce(public.app_access_allowed(p_location_id,'schedule','crew'),false)) then
  raise exception 'Management access required.' using errcode='42501';
 end if;
 if p_day is null or abs(p_day-(now() at time zone 'America/Chicago')::date)>366
  or p_mission is null or p_mission not in ('preshift','quiz','tasks','sales','challenge') then
  raise exception 'Choose a valid mission and date.';
 end if;
 people:=shift_quest_private.progress(p_location_id,p_day)->'people';
 select badge into design from public.quest_mission_badges where location_id=p_location_id and mission_key=p_mission;
 design:=coalesce(design,jsonb_build_object('icon','trophy','shape','medallion','color','gold','title',
  case p_mission when 'preshift' then 'Pre-shift complete' when 'quiz' then 'Daily quiz complete'
   when 'tasks' then 'Task lists complete' when 'sales' then 'Sales target met' else 'Daily challenge complete' end));
 if p_award_user is not null then
  if not exists(select 1 from jsonb_array_elements(people) r
    where r->>'mission'=p_mission and r->>'user_id'=p_award_user::text and (r->>'done')::boolean) then
   raise exception 'The employee must complete this mission before you award its badge.';
  end if;
  insert into shift_quest_private.daily_awards(location_id,service_day,mission,user_id,awarded_by,design)
   values(p_location_id,p_day,p_mission,p_award_user,auth.uid(),design)
   on conflict do nothing;
 end if;
 return jsonb_build_object('badge',design,'staff',coalesce((
  select jsonb_agg(r-'mission'||jsonb_build_object(
    'awarded',a.user_id is not null,
    'unfinished_task_lists',case when p_mission='tasks' then (
      select coalesce(jsonb_agg(jsonb_build_object(
       'id',t.id,'title',t.title,'items',remaining.items) order by t.title,t.id),'[]'::jsonb)
      from public.staff_task_runs t
      join public.staff_task_assignees staff on staff.run_id=t.id and staff.active
       and staff.user_id=(r->>'user_id')::uuid
      cross join lateral (
        select jsonb_agg(item.task order by item.position) as items
        from jsonb_array_elements_text(t.items) with ordinality item(task,position)
        where not exists (
          select 1 from public.staff_task_checks c
          where c.run_id=t.id and c.user_id=staff.user_id and c.item_index=item.position-1
        )
      ) remaining
      where t.location_id=p_location_id and t.business_date=p_day and t.cancelled_at is null
       and remaining.items is not null
    ) end) order by r->>'name',r->>'user_id')
  from jsonb_array_elements(people) r left join shift_quest_private.daily_awards a
   on a.location_id=p_location_id and a.service_day=p_day and a.mission=p_mission and a.user_id::text=r->>'user_id'
  where r->>'mission'=p_mission
 ),'[]'::jsonb));
end;
$$;

notify pgrst,'reload schema';
commit;

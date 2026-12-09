begin;

-- Deadline status is separate from current completion, so completing work late remains possible.
create or replace function shift_quest_private.mission_deadlines(
 p_location uuid,p_day date,p_mission text,p_staff jsonb
) returns table(user_id uuid,due_at timestamptz,missed boolean,missed_lists jsonb)
language sql stable set search_path='' as $$
 with shifts as materialized (
  select (r->>'user_id')::uuid user_id,min((r->>'start')::timestamptz) start_at
  from jsonb_array_elements(crew_ops_private.day_rows(p_location,p_day)) r
  where coalesce((r->>'assigned')::boolean,true) and coalesce(r->>'id','') not like 'offday:%'
   and nullif(r->>'user_id','') is not null and nullif(r->>'start','') is not null
  group by 1
 ), staff as (
  select s.* from shifts s join jsonb_array_elements(p_staff) person on person->>'user_id'=s.user_id::text
 ), entries as (
  select s.user_id,d.due,null::text title,
   preshift_points_private.viewed_ms(p.id,s.user_id,least(now(),d.due))>=60000 on_time
  from staff s cross join public.preshift_posts p
  cross join lateral (select s.start_at+interval '60 minutes' due) d
  where p_mission='preshift' and p.location_id=p_location and p.shift_date=p_day and p.deleted_at is null
   and p.author_id is distinct from s.user_id and p.created_at<=d.due-interval '60 seconds'
  union all
  select s.user_id,s.start_at+interval '60 minutes',null::text,exists(
   select 1 from public.daily_quiz_attempts a where a.quiz_id=q.id and a.user_id=s.user_id
    and a.submitted_at<=s.start_at+interval '60 minutes')
  from staff s cross join public.daily_quizzes q
  where p_mission='quiz' and q.location_id=p_location and q.quiz_date=p_day and q.published
   and shift_quest_private.quiz_author(q.id,q.updated_by) is distinct from s.user_id
   and (q.updated_at<=s.start_at+interval '60 minutes' or exists (
    select 1 from rebuild_private.quiz_versions v where v.quiz_id=q.id and v.recorded_at<=s.start_at+interval '60 minutes'))
  union all
  select s.user_id,d.due,t.title,(
   select count(*) from public.staff_task_checks c
   where c.run_id=t.id and c.user_id=s.user_id and c.item_index between 0 and jsonb_array_length(t.items)-1
    and c.completed_at<=d.due)=jsonb_array_length(t.items)
  from staff s join public.staff_task_assignees a on a.user_id=s.user_id and a.active
  join public.staff_task_runs t on t.id=a.run_id and t.location_id=p_location and t.business_date=p_day
  cross join lateral (select (to_jsonb(t)->>'available_at')::timestamptz available_at) release
  cross join lateral (
   select case when t.phase='Opening' and (
     t.due_at is null or (t.operations_auto and t.due_at=((p_day+1)+time '04:00') at time zone 'America/Chicago')
    ) then greatest(s.start_at,release.available_at)+interval '90 minutes' else t.due_at end due
  ) d
  where p_mission='tasks' and t.cancelled_at is null and jsonb_array_length(t.items)>0
   and d.due is not null and greatest(release.available_at,t.created_at)<=d.due
 )
 select e.user_id,
  coalesce(min(e.due) filter(where e.due<=now() and not e.on_time),min(e.due) filter(where not e.on_time)),
  bool_or(e.due<=now() and not e.on_time),
  coalesce(jsonb_agg(distinct e.title order by e.title) filter(where e.title is not null and e.due<=now() and not e.on_time),'[]'::jsonb)
 from entries e group by e.user_id;
$$;

create or replace function public.crew_mission_detail_with_deadlines(
 p_location_id uuid,p_day date,p_mission text,p_award_user uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 detail jsonb;
 staff jsonb;
begin
 -- The existing RPC validates the manager, date, mission and badge award.
 detail:=public.crew_mission_detail(p_location_id,p_day,p_mission,p_award_user);
 select coalesce(jsonb_agg(person||jsonb_build_object('deadline',d.due_at,
  'missed_deadline',coalesce(d.missed,false),'missed_lists',coalesce(d.missed_lists,'[]'::jsonb),
  'notice_sent',n.id is not null) order by idx),'[]'::jsonb)
 into staff from jsonb_array_elements(detail->'staff') with ordinality s(person,idx)
 left join shift_quest_private.mission_deadlines(p_location_id,p_day,p_mission,detail->'staff') d
  on d.user_id::text=person->>'user_id'
 left join shift_quest_private.deadline_notices n on n.location_id=p_location_id and n.service_day=p_day
  and n.mission=p_mission and n.user_id::text=person->>'user_id';
 return jsonb_set(detail,'{staff}',staff);
end;
$$;

create or replace function public.send_mission_deadline_notices(
 p_location_id uuid,p_day date,p_mission text,p_user_ids uuid[]
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 detail jsonb;
 result jsonb;
begin
 if p_day>((now() at time zone 'America/Chicago')-interval '4 hours')::date then
  raise exception 'Choose a mission from today or a past shift.';
 end if;
 detail:=public.crew_mission_detail_with_deadlines(p_location_id,p_day,p_mission);
 if coalesce(cardinality(p_user_ids),0) not between 1 and 100 or array_position(p_user_ids,null::uuid) is not null then
  raise exception 'Select between 1 and 100 employees.';
 end if;
 if exists(select 1 from shift_quest_private.notification_styles where location_id=p_location_id and missed='off') then
  raise exception 'Missed-mission notices are turned off for this location.';
 end if;
 with eligible as (
  select (p->>'user_id')::uuid user_id from jsonb_array_elements(detail->'staff') p
  where (p->>'user_id')::uuid=any(p_user_ids)
   and ((p_mission in ('preshift','quiz','tasks') and (p->>'missed_deadline')::boolean)
     or (p_mission in ('sales','challenge') and not (p->>'done')::boolean))
 ), inserted as (
  insert into shift_quest_private.deadline_notices(location_id,service_day,mission,user_id,sent_by)
  select p_location_id,p_day,p_mission,e.user_id,auth.uid() from eligible e
  on conflict do nothing returning user_id
 )
 select jsonb_build_object(
  'sent',coalesce((select jsonb_agg(user_id) from inserted),'[]'::jsonb),
  'already_sent',coalesce((select jsonb_agg(e.user_id) from eligible e where not exists(
   select 1 from inserted i where i.user_id=e.user_id)),'[]'::jsonb),
  'ineligible',coalesce((select jsonb_agg(u) from (select distinct unnest(p_user_ids) u) ids
   where not exists(select 1 from eligible e where e.user_id=ids.u)),'[]'::jsonb)) into result;
 return result;
end;
$$;

create or replace function public.send_mission_deadline_notice(
 p_location_id uuid,p_day date,p_mission text,p_user_id uuid
) returns boolean language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.send_mission_deadline_notices(p_location_id,p_day,p_mission,array[p_user_id]);
 if jsonb_array_length(result->'ineligible')>0 then
  raise exception 'This employee is no longer eligible for a missed-deadline notice.';
 end if;
 return jsonb_array_length(result->'sent')>0;
end;
$$;

revoke all on function shift_quest_private.mission_deadlines(uuid,date,text,jsonb),
 public.crew_mission_detail_with_deadlines(uuid,date,text,uuid),public.send_mission_deadline_notices(uuid,date,text,uuid[])
 from public,anon,authenticated;
grant execute on function public.crew_mission_detail_with_deadlines(uuid,date,text,uuid),
 public.send_mission_deadline_notices(uuid,date,text,uuid[]) to authenticated;

notify pgrst,'reload schema';
commit;

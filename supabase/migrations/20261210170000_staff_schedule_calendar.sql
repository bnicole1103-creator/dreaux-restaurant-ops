begin;

create or replace function public.staff_week_schedule(p_location_id uuid,p_week_start date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if public.crew_room_access(p_location_id) is not true then
  raise exception 'Crew schedule access required.' using errcode='42501';
 end if;
 if p_week_start is null or extract(isodow from p_week_start) not in (1,7)
  or abs(p_week_start-((now() at time zone 'America/Chicago')-interval '4 hours')::date)>366
 then raise exception 'Choose a schedule week within one year.';end if;
 return (
  select jsonb_object_agg(d.day,jsonb_build_object(
   'synced',c.synced_at is not null,
   'error',case when public.official_schedule_enabled(p_location_id) then null else c.last_error end,
   'crew',(select coalesce(jsonb_agg(jsonb_build_object(
    'id',r->>'id','name',r->>'name','role',r->>'role','station',r->>'station',
    'start',r->>'start','end',r->>'end','close',coalesce((r->>'close')::boolean,false),
    'business_decline',coalesce((r->>'business_decline')::boolean,false)
   ) order by r->>'start',r->>'name'),'[]')
   from jsonb_array_elements(crew_ops_private.day_rows(p_location_id,d.day)) r
   where coalesce((r->>'assigned')::boolean,true) and coalesce(r->>'id','') not like 'offday:%')
  ))
  from (select p_week_start+n as day from generate_series(0,6) n) d
  left join public.home_schedule_cache c on c.location_id=p_location_id and c.schedule_date=d.day
 );
end;
$$;

create or replace function public.official_schedule_week(p_location_id uuid,p_week_start date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if crew_ops_private.manager(p_location_id) is not true then
  raise exception 'Management schedule access required.' using errcode='42501';
 end if;
 if p_week_start is null or extract(isodow from p_week_start) not in (1,7)
  or abs(p_week_start-((now() at time zone 'America/Chicago')-interval '4 hours')::date)>366
 then raise exception 'Choose a schedule week within one year.';end if;
 with days as (
  select p_week_start+n as day from generate_series(0,6) n
 )
 select jsonb_agg(jsonb_build_object('day',d.day,'open',now()<staff_ops_private.cutoff(d.day),
  'rows',crew_ops_private.day_rows(p_location_id,d.day),
  'published',exists(select 1 from public.crew_schedule_overrides o
    where o.location_id=p_location_id and o.business_date=d.day)) order by d.day)
 into result from days d;
 return jsonb_build_object('days',result,'official',public.official_schedule_enabled(p_location_id),
  'employees',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name) order by p.full_name,p.id),'[]')
   from public.location_memberships m join public.profiles p on p.id=m.user_id
   where m.location_id=p_location_id and m.status='active' and public.closeout_is_member_for_tasks(p_location_id,p.id)));
end;
$$;

create or replace function public.official_schedule_publish(p_location_id uuid,p_week_start date,p_request_id uuid,p_days jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare prior crew_ops_private.weekly_publications; item jsonb; day date;
begin
 if crew_ops_private.manager(p_location_id) is not true then
  raise exception 'Management schedule access required.' using errcode='42501';
 end if;
 if p_request_id is null or p_week_start is null or extract(isodow from p_week_start) not in (1,7)
  or abs(p_week_start-((now() at time zone 'America/Chicago')-interval '4 hours')::date)>366
  or jsonb_typeof(p_days) is distinct from 'array' or jsonb_array_length(p_days) not between 1 and 7
 then raise exception 'Choose a schedule week and at least one service day to publish.';end if;
 perform pg_advisory_xact_lock(hashtextextended('official-schedule:'||p_location_id::text,0));
 select * into prior from crew_ops_private.weekly_publications
 where location_id=p_location_id and request_id=p_request_id;
 if found then
  if prior.week_start=p_week_start and prior.draft=p_days then return;end if;
  raise exception 'This publication request changed. Review the schedule before publishing.';
 end if;
 if exists(select 1 from jsonb_array_elements(p_days) x group by x->>'day' having count(*)>1)
 then raise exception 'Each date can appear once per publication.';end if;
 for item in select value from jsonb_array_elements(p_days) order by value->>'day' loop
  day:=(item->>'day')::date;
  if day is null or day not between p_week_start and p_week_start+6
   or jsonb_typeof(item->'snapshot') is distinct from 'array'
   or jsonb_typeof(item->'rows') is distinct from 'array'
  then raise exception 'Invalid service day or schedule rows.';end if;
  if exists(select 1 from jsonb_array_elements(item->'rows') x where nullif(x->>'user_id','') is null)
  then raise exception 'Assign an app employee to every shift before publishing %.',day;end if;
  begin
   perform public.crew_schedule_save(p_location_id,day,item->'snapshot',item->'rows');
  exception when others then
   raise exception 'Could not publish %: %',day,sqlerrm using errcode=sqlstate;
  end;
 end loop;
 insert into crew_ops_private.official_locations(location_id,activated_by)
 values(p_location_id,auth.uid()) on conflict(location_id) do nothing;
 insert into crew_ops_private.weekly_publications(location_id,week_start,request_id,draft,published_by)
 values(p_location_id,p_week_start,p_request_id,p_days,auth.uid());
end;
$$;

create or replace function crew_ops_private.schedule_badge_collection(p_location_id uuid, actor uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 current_month date := date_trunc('month', (now() at time zone 'America/Chicago') - interval '4 hours')::date;
 threshold constant integer := 3;
 result jsonb;
begin
 with monthly_votes as (
  select date_trunc('month', business_date)::date as month, count(distinct voter_id) as votes
  from public.closeout_peer_votes
  where location_id=p_location_id and recipient_id=actor and business_date <= ((now() at time zone 'America/Chicago') - interval '4 hours')::date
  group by 1
 ), awards as (
  select 'mission:' || mission as badge_key, mission as label, design, awarded_at
  from shift_quest_private.daily_awards
  where location_id=p_location_id and user_id=actor
  union all
  select 'mission:' || a.mission_key, m.label, a.badge, a.awarded_at
  from public.quest_badge_awards a
  join public.quest_mission_badges m using(location_id,mission_key)
  where a.location_id=p_location_id and a.employee_id=actor
  union all
  select 'peer:teamwork','Teamwork',jsonb_build_object('icon','hands','color','gold','shape','medallion','title','Teamwork'),
   month::timestamp at time zone 'America/Chicago'
  from monthly_votes where votes>=threshold
 ), totals as (
  select distinct on (badge_key) badge_key,label,design,count(*) over(partition by badge_key) as earned
  from awards order by badge_key,awarded_at desc,label
 )
 select jsonb_build_object(
  'badges',coalesce((select jsonb_agg(to_jsonb(t) order by earned desc,label) from totals t),'[]'::jsonb),
  'votes',coalesce((select votes from monthly_votes where month=current_month),0),
  'threshold',threshold,'month',current_month
 ) into result;
 return result;
end $$;

revoke all on function crew_ops_private.schedule_badge_collection(uuid,uuid) from public,anon,authenticated;

create or replace function public.my_badge_collection(p_location_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true then
  raise exception 'Active location membership required.' using errcode='42501';
 end if;
 return crew_ops_private.schedule_badge_collection(p_location_id,auth.uid());
end;
$$;

create or replace function public.schedule_employee_performance(p_location_id uuid,p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if crew_ops_private.manager(p_location_id) is not true then
  raise exception 'Management schedule access required.' using errcode='42501';
 end if;
 if public.closeout_is_member_for_tasks(p_location_id,p_user_id) is not true then
  raise exception 'Choose an active employee at this location.';
 end if;
 return jsonb_build_object(
  'badges',crew_ops_private.schedule_badge_collection(p_location_id,p_user_id)->'badges',
  'missed_notices',(select coalesce(jsonb_object_agg(mission,issued),'{}'::jsonb) from (
   select mission,count(*) as issued from shift_quest_private.deadline_notices
   where location_id=p_location_id and user_id=p_user_id group by mission
  ) counts)
 );
end;
$$;

create table if not exists crew_ops_private.schedule_presets (
 location_id uuid not null references public.locations(id) on delete cascade,
 label text not null check(length(label) between 1 and 60),
 shift jsonb not null,
 primary key(location_id,label)
);
alter table crew_ops_private.schedule_presets enable row level security;
revoke all on crew_ops_private.schedule_presets from public,anon,authenticated;

create or replace function public.schedule_shift_presets(p_location_id uuid,p_label text default null,p_shift jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if crew_ops_private.manager(p_location_id) is not true then
  raise exception 'Management schedule access required.' using errcode='42501';
 end if;
 if p_label is not null then
  p_label:=btrim(p_label);
  if p_shift is null then
   delete from crew_ops_private.schedule_presets where location_id=p_location_id and label=p_label;
  else
   if jsonb_typeof(p_shift) is distinct from 'object' or length(p_label) not between 1 and 60
    or coalesce(length(btrim(p_shift->>'role')),0) not between 1 and 100
    or coalesce(p_shift->>'start_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or coalesce(p_shift->>'end_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
   then raise exception 'Provide a preset name, position, start and end time.'; end if;
   insert into crew_ops_private.schedule_presets(location_id,label,shift)
   values(p_location_id,p_label,jsonb_build_object('role',btrim(p_shift->>'role'),
    'start_time',p_shift->>'start_time','end_time',p_shift->>'end_time',
    'requires_closeout',(p_shift->>'requires_closeout')::boolean,'requires_quiz',(p_shift->>'requires_quiz')::boolean,
    'requires_disposal',(p_shift->>'requires_disposal')::boolean,'requires_tasks',(p_shift->>'requires_tasks')::boolean))
   on conflict(location_id,label) do update set shift=excluded.shift;
  end if;
 end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('label',label,'shift',shift) order by label),'[]'::jsonb)
  from crew_ops_private.schedule_presets where location_id=p_location_id);
end;
$$;

create or replace function public.staff_schedule_calendar(p_location_id uuid,p_from date,p_through date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare is_manager boolean; first_sunday date; days jsonb; requests jsonb;
begin
 if public.crew_room_access(p_location_id) is not true then
  raise exception 'Crew schedule access required.' using errcode='42501';
 end if;
 if p_from is null or p_through is null or p_through-p_from not between 0 and 41 then
  raise exception 'Choose a calendar range of up to six weeks.';
 end if;
 first_sunday:=p_from-extract(dow from p_from)::int;
 select coalesce(jsonb_object_agg(d.key,d.value),'{}'::jsonb) into days
 from generate_series(0,(p_through-first_sunday)/7) w
 cross join lateral jsonb_each(public.staff_week_schedule(p_location_id,first_sunday+7*w)) d
 where d.key::date between p_from and p_through;
 is_manager:=crew_ops_private.manager(p_location_id);
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',r.id,'day',r.business_date,'status',r.status,'note',r.note,
  'original_name',p.full_name,'cover_name',c.full_name) order by r.business_date,r.created_at),'[]'::jsonb)
 into requests
 from public.crew_coverage_requests r
 join public.profiles p on p.id=r.original_user
 join public.profiles c on c.id=r.cover_user
 where r.location_id=p_location_id and r.business_date between p_from and p_through
  and (is_manager or auth.uid() in (r.original_user,r.cover_user,r.requested_by));
 return jsonb_build_object('days',days,'requests',requests);
end;
$$;

revoke all on function public.staff_schedule_calendar(uuid,date,date),public.schedule_shift_presets(uuid,text,jsonb),
 public.schedule_employee_performance(uuid,uuid) from public,anon,authenticated;
grant execute on function public.staff_schedule_calendar(uuid,date,date),public.schedule_shift_presets(uuid,text,jsonb),
 public.schedule_employee_performance(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;

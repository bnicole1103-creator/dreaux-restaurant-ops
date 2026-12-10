begin;

create table if not exists crew_ops_private.official_locations (
 location_id uuid primary key references public.locations(id) on delete cascade,
 activated_at timestamptz not null default clock_timestamp(),
 activated_by uuid not null
);
create table if not exists crew_ops_private.weekly_publications (
 location_id uuid not null references public.locations(id) on delete cascade,
 week_start date not null,
 request_id uuid not null,
 draft jsonb not null,
 published_at timestamptz not null default clock_timestamp(),
 published_by uuid not null,
 primary key (location_id,request_id)
);
revoke all on crew_ops_private.official_locations,crew_ops_private.weekly_publications from public,anon,authenticated;

create or replace function public.official_schedule_enabled(p_location_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select public.closeout_is_member(p_location_id) is true
  and exists(select 1 from crew_ops_private.official_locations o where o.location_id=p_location_id)
$$;

-- Preserve existing imported rows as a starting point and protect app schedules from later syncs.
create or replace function crew_ops_private.block_external_schedule_sync()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if coalesce(current_setting('crew_ops.local_apply',true),'')<>'on'
  and exists(select 1 from crew_ops_private.official_locations o where o.location_id=new.location_id)
 then return null; end if;
 return new;
end;
$$;
drop trigger if exists aa_app_official_schedule on public.home_schedule_cache;
create trigger aa_app_official_schedule before insert or update on public.home_schedule_cache
 for each row execute function crew_ops_private.block_external_schedule_sync();

create or replace function public.staff_week_schedule(p_location_id uuid,p_week_start date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if public.crew_room_access(p_location_id) is not true then
  raise exception 'Crew schedule access required.' using errcode='42501';
 end if;
 if p_week_start is null or extract(isodow from p_week_start)<>1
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
 if p_week_start is null or extract(isodow from p_week_start)<>1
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
 if p_request_id is null or p_week_start is null or extract(isodow from p_week_start)<>1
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

revoke all on function crew_ops_private.block_external_schedule_sync() from public,anon,authenticated;
revoke all on function public.official_schedule_enabled(uuid),public.staff_week_schedule(uuid,date),public.official_schedule_week(uuid,date),
 public.official_schedule_publish(uuid,date,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.official_schedule_enabled(uuid),public.staff_week_schedule(uuid,date),public.official_schedule_week(uuid,date),
 public.official_schedule_publish(uuid,date,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;

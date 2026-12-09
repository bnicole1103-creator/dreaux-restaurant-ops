begin;

create or replace function public.floor_staff_service_access(p_location_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select public.walkin_can_manage(p_location_id) is true
    or (public.closeout_is_member(p_location_id) is true and exists (
      select 1 from public.location_memberships m
      where m.location_id=p_location_id and m.user_id=auth.uid()
        and m.status='active' and m.role in ('host','server','bartender','employee')
    ));
$$;
revoke all on function public.floor_staff_service_access(uuid) from public,anon,authenticated;
grant execute on function public.floor_staff_service_access(uuid) to authenticated;

-- Keep current shift, occupancy, reservation planning, and request replay checks.
do $patch$
declare open_shift text; seat text;
begin
  select pg_get_functiondef('public.floor_open_shift(uuid,uuid,text)'::regprocedure) into open_shift;
  select pg_get_functiondef('public.floor_seat_replanned(jsonb,date,text,jsonb)'::regprocedure) into seat;
  if position('public.floor_staff_service_access' in open_shift)=0 then
    if position('public.walkin_can_manage(p_location_id)' in open_shift)=0 then
      raise exception 'Review the installed open-shift authorization before applying this migration.';
    end if;
    execute replace(open_shift,'public.walkin_can_manage(p_location_id)','public.floor_staff_service_access(p_location_id)');
  end if;
  if position('public.floor_staff_service_access' in seat)=0 then
    if position('public.walkin_can_manage(loc)' in seat)=0
      or position('public.floor_seat_and_rotate_v1(' in seat)=0 then
      raise exception 'Review the installed seating workflow before applying this migration.';
    end if;
    seat:=replace(seat,'public.walkin_can_manage(loc)','public.floor_staff_service_access(loc)');
    seat:=replace(seat,'public.floor_seat_and_rotate_v1(','staff_walkin_private.floor_seat_and_rotate_v1(');
    execute seat;
  end if;
end;
$patch$;

create or replace function public.floor_guest_form_links(p_location_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if public.floor_staff_service_access(p_location_id) is not true then
    raise exception 'Floor service access required.' using errcode='42501';
  end if;
  return jsonb_build_object('walkin',(
    select public_key from public.walkin_settings where location_id=p_location_id and enabled
  ));
end;
$$;

create schema if not exists floor_activity_private;
revoke all on schema floor_activity_private from public,anon,authenticated;

create table if not exists floor_activity_private.events (
  id bigint generated always as identity primary key,
  location_id uuid not null references public.locations(id) on delete cascade,
  actor_id uuid not null,
  happened_at timestamptz not null default clock_timestamp(),
  action text not null,
  detail text
);
alter table floor_activity_private.events enable row level security;
revoke all on floor_activity_private.events from public,anon,authenticated;
create index if not exists floor_activity_location_time
  on floor_activity_private.events(location_id,happened_at desc,id desc);

create or replace function floor_activity_private.record()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  current_row jsonb;
  prior_row jsonb;
  action_name text;
  summary text;
begin
  if actor is null then return null; end if;
  if tg_op<>'DELETE' then current_row:=to_jsonb(new); end if;
  if tg_op<>'INSERT' then prior_row:=to_jsonb(old); end if;
  case tg_table_name
    when 'shifts' then
      if current_row->>'status'='open' and prior_row->>'status' is distinct from 'open' then
        action_name:='Opened shift';
        summary:=current_row->>'shift_name';
      end if;
    when 'floor_section_plans' then
      if tg_op='INSERT' then action_name:='Assigned section';
      elsif tg_op='DELETE' or (current_row->>'cancelled_at' is not null and prior_row->>'cancelled_at' is null) then
        action_name:='Cleared section';
      elsif (current_row-'updated_at'-'version') is distinct from (prior_row-'updated_at'-'version') then
        action_name:='Updated section';
      end if;
      summary:=coalesce(current_row,prior_row)->>'name';
    when 'reservations' then
      if tg_op='INSERT' then action_name:='Added reservation';
      elsif (current_row->'reservation_date',current_row->'reservation_time',current_row->'party_size',
             current_row->'guest_name',current_row->'phone',current_row->'email',current_row->'notes',current_row->'room_id')
          is distinct from (prior_row->'reservation_date',prior_row->'reservation_time',prior_row->'party_size',
             prior_row->'guest_name',prior_row->'phone',prior_row->'email',prior_row->'notes',prior_row->'room_id') then
        action_name:='Edited reservation';
      elsif current_row->>'status' is distinct from prior_row->>'status'
        and current_row->>'status' in ('cancelled','canceled','no_show') then
        action_name:='Updated reservation status';
      end if;
      summary:=concat_ws(' · ',current_row->>'reservation_date',left(current_row->>'reservation_time',5),
        (current_row->>'party_size')||' guests');
    when 'floor_seating_history_v1' then
      action_name:=case when current_row->>'source'='reservation' then 'Seated reservation' else 'Seated walk-in' end;
      summary:=concat_ws(' · ',current_row->>'table_names',(current_row->>'party_size')||' guests');
    when 'walkin_entries' then
      if tg_op='INSERT' then action_name:='Added walk-in';
      elsif current_row->>'status'='left' and prior_row->>'status' is distinct from 'left' then
        action_name:='Removed walk-in from waitlist';
      end if;
      summary:=(current_row->>'party_size')||' guests';
    else null;
  end case;
  if action_name is not null then
    insert into floor_activity_private.events(location_id,actor_id,action,detail)
    values((coalesce(current_row,prior_row)->>'location_id')::uuid,actor,action_name,summary);
  end if;
  return null;
end;
$$;
revoke all on function floor_activity_private.record() from public,anon,authenticated;

drop trigger if exists floor_service_activity on public.shifts;
create trigger floor_service_activity after insert or update of status on public.shifts
  for each row execute function floor_activity_private.record();
drop trigger if exists floor_service_activity on public.floor_section_plans;
create trigger floor_service_activity after insert or update or delete on public.floor_section_plans
  for each row execute function floor_activity_private.record();
drop trigger if exists floor_service_activity on public.reservations;
create trigger floor_service_activity after insert or update on public.reservations
  for each row execute function floor_activity_private.record();
drop trigger if exists floor_service_activity on public.floor_seating_history_v1;
create trigger floor_service_activity after insert on public.floor_seating_history_v1
  for each row execute function floor_activity_private.record();
drop trigger if exists floor_service_activity on public.walkin_entries;
create trigger floor_service_activity after insert or update of status on public.walkin_entries
  for each row execute function floor_activity_private.record();

create or replace function public.floor_activity_log(p_location_id uuid,p_day date,p_mine boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if public.floor_staff_service_access(p_location_id) is not true then
    raise exception 'Floor service access required.' using errcode='42501';
  end if;
  if p_day is null then raise exception 'Choose a service date.'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(activity) order by activity.happened_at desc,activity.id desc)
    from (
      select e.id,e.happened_at,e.action,e.detail,
        coalesce(nullif(p.full_name,''),'Team member') as actor_name
      from floor_activity_private.events e
      left join public.profiles p on p.id=e.actor_id
      where e.location_id=p_location_id and (not coalesce(p_mine,false) or e.actor_id=auth.uid())
        and e.happened_at >= ((p_day + time '04:00') at time zone 'America/Chicago')
        and e.happened_at < ((p_day + 1 + time '04:00') at time zone 'America/Chicago')
      order by e.happened_at desc,e.id desc limit 200
    ) activity
  ),'[]'::jsonb);
end;
$$;
revoke all on function public.floor_guest_form_links(uuid),public.floor_activity_log(uuid,date,boolean) from public,anon,authenticated;
grant execute on function public.floor_guest_form_links(uuid),public.floor_activity_log(uuid,date,boolean) to authenticated;
notify pgrst,'reload schema';
commit;

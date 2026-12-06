begin;
create or replace function public.staff_walkin_list(p_location_id uuid,p_day date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare settings public.walkin_settings; listing jsonb;
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true then
  raise exception 'Active location membership required.' using errcode='42501';
 end if;
 select * into settings from public.walkin_settings where location_id=p_location_id;
 if not found then
  insert into public.walkin_settings(location_id) values(p_location_id) on conflict do nothing;
  select * into strict settings from public.walkin_settings where location_id=p_location_id;
 end if;
 listing:=public.walkin_list(p_location_id,p_day);
 return listing || jsonb_build_object('enabled',settings.enabled,'key',case when settings.enabled then settings.public_key end);
end $$;
revoke all on function public.staff_walkin_list(uuid,date) from public,anon;
grant execute on function public.staff_walkin_list(uuid,date) to authenticated;
-- Private copies keep the public manager operations and their grants intact.
create schema if not exists staff_walkin_private;
revoke all on schema staff_walkin_private from public, anon, authenticated;
create or replace function staff_walkin_private.floor_seat_party(
 p_location_id uuid,p_shift_id uuid,p_table_ids uuid[],p_server_id uuid,
 p_guest_name text,p_guest_phone text,p_guest_email text,p_party_size integer
) returns uuid language plpgsql security definer set search_path='' as $$
declare ids uuid[]; org uuid; session_id uuid;
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true then raise exception 'Seating access required.' using errcode='42501'; end if;
 select array_agg(distinct x order by x) into ids from unnest(p_table_ids) x where x is not null;
 if coalesce(cardinality(ids),0) not between 1 and 100 or p_party_size is null or p_party_size not between 1 and 500 then raise exception 'Choose tables and enter a valid party size.'; end if;
 if p_server_id is null or not exists(select 1 from public.location_memberships where location_id=p_location_id and user_id=p_server_id and status='active') then raise exception 'Choose the server responsible for this party.'; end if;
 if length(coalesce(p_guest_name,''))>200 or length(coalesce(p_guest_phone,''))>100 or length(coalesce(p_guest_email,''))>320 then raise exception 'Guest details are too long.'; end if;
 select organization_id into org from public.shifts where id=p_shift_id and location_id=p_location_id and status='open' for update;
 if not found then raise exception 'Open the shift before seating guests.'; end if;
 perform 1 from public.floor_tables where id=any(ids) and location_id=p_location_id and is_active order by id for update;
 if (select count(*) from public.floor_tables where id=any(ids) and location_id=p_location_id and is_active)<>cardinality(ids) then raise exception 'One or more selected tables are unavailable.'; end if;
 if exists(select 1 from public.table_sessions s where s.location_id=p_location_id and s.closed_at is null and (
  s.table_id=any(ids) or exists(select 1 from public.table_session_tables t where t.table_session_id=s.id and t.table_id=any(ids))
 )) then raise exception 'A selected table is occupied. Clear it or choose another table.'; end if;
 insert into public.table_sessions(organization_id,location_id,shift_id,table_id,server_id,guest_name,guest_phone,guest_email,party_size,status,seated_at)
 values(org,p_location_id,p_shift_id,ids[1],p_server_id,nullif(btrim(p_guest_name),''),nullif(btrim(p_guest_phone),''),nullif(btrim(p_guest_email),''),p_party_size,'seated',clock_timestamp()) returning id into session_id;
 insert into public.table_session_tables(table_session_id,table_id) select session_id,unnest(ids);
 return session_id;
end; $$;
create or replace function staff_walkin_private.floor_seat_walkin(p_location_id uuid,p_walkin_id uuid,p_version integer,p_shift_id uuid,p_table_ids uuid[],p_server_id uuid,p_guest_name text,p_guest_phone text,p_guest_email text,p_party_size integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare entry public.walkin_entries; sid uuid;
begin
 if public.closeout_is_member(p_location_id) is not true then raise exception 'Seating access required.' using errcode='42501';end if;
 select * into entry from public.walkin_entries where id=p_walkin_id and location_id=p_location_id for update;
 if not found then raise exception 'Walk-in not found.';end if;
 if entry.status='seated' and entry.table_session_id is not null then return entry.table_session_id;end if;
 if entry.version is distinct from p_version or entry.status<>'waiting' then raise exception 'This guest changed. Refresh the list.';end if;
 sid:=staff_walkin_private.floor_seat_party(p_location_id,p_shift_id,p_table_ids,p_server_id,p_guest_name,p_guest_phone,p_guest_email,p_party_size);
 update public.walkin_entries set status='seated',table_session_id=sid,version=version+1,changed_by=auth.uid(),changed_at=now() where id=entry.id;
 return sid;
end;$$;
create or replace function staff_walkin_private.floor_seat_and_rotate_v1(
 p_location_id uuid,p_shift_id uuid,p_table_ids uuid[],p_server_id uuid,
 p_guest_name text,p_guest_phone text,p_guest_email text,p_party_size integer,
 p_request_id uuid,p_source text,p_reservation_id uuid default null,
 p_walkin_id uuid default null,p_walkin_version integer default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare
 sid uuid; org uuid; counter_id uuid; server_label text; names text; ids uuid[];
 existing public.floor_seating_history_v1; data jsonb; service_date date;
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true then
  raise exception 'Seating access required.' using errcode='42501';
 end if;
 if p_request_id is null or p_server_id is null or p_source not in ('walk_in','reservation') or p_source is null then
  raise exception 'Choose a server and reservation or walk-in.';
 end if;
 select array_agg(distinct x order by x) into ids from unnest(p_table_ids) x where x is not null;
 data:=jsonb_build_object('tables',ids,'server',p_server_id,'size',p_party_size,'source',p_source,
  'reservation',p_reservation_id,'walkin',p_walkin_id,'name',p_guest_name,'phone',p_guest_phone,'email',p_guest_email);
 perform pg_advisory_xact_lock(hashtextextended('floor-seat-request:'||p_request_id::text,0));
 select * into existing from public.floor_seating_history_v1 where request_id=p_request_id;
 if found then
  if existing.location_id<>p_location_id or existing.shift_id<>p_shift_id or existing.payload is distinct from data then
   raise exception 'This seating request changed. Reopen the seating form.';
  end if;
  return existing.session_id;
 end if;
 select organization_id,shift_date into org,service_date from public.shifts
  where id=p_shift_id and location_id=p_location_id and status='open' for update;
 if not found then raise exception 'Open the shift before seating guests.'; end if;
 if p_source='reservation' then
  if p_reservation_id is null or p_walkin_id is not null then raise exception 'Choose the reservation.'; end if;
  perform 1 from public.reservations where id=p_reservation_id and location_id=p_location_id
   and reservation_date=service_date and status not in ('cancelled','canceled','no_show') for update;
  if not found then raise exception 'Reservation unavailable for this service date.'; end if;
  if exists(select 1 from public.floor_seating_history_v1 where reservation_id=p_reservation_id) then
   raise exception 'This reservation has already been seated.';
  end if;
 elsif p_reservation_id is not null then raise exception 'Choose reservation as the source.';
 end if;
 if p_walkin_id is not null then
  perform 1 from public.walkin_entries where id=p_walkin_id and location_id=p_location_id
   and status='waiting' and version=p_walkin_version for update;
  if not found then raise exception 'This walk-in changed or is already seated. Refresh the list.'; end if;
  sid:=staff_walkin_private.floor_seat_walkin(p_location_id,p_walkin_id,p_walkin_version,p_shift_id,ids,p_server_id,p_guest_name,p_guest_phone,p_guest_email,p_party_size);
 else
  sid:=staff_walkin_private.floor_seat_party(p_location_id,p_shift_id,ids,p_server_id,p_guest_name,p_guest_phone,p_guest_email,p_party_size);
 end if;
 -- A retried walk-in can return its existing session. Do not count it twice.
 if exists(select 1 from public.floor_seating_history_v1 where session_id=sid) then return sid; end if;
 select coalesce(nullif(p.full_name,''),'Team member') into server_label from public.profiles p where p.id=p_server_id;
 server_label:=coalesce(server_label,'Team member');
 select string_agg(t.table_name,', ' order by t.table_name) into names from public.floor_tables t where t.id=any(ids);
 perform pg_advisory_xact_lock(hashtextextended('floor-rotation:'||p_shift_id::text,0));
 select id into counter_id from public.rotation_counters where shift_id=p_shift_id and user_id=p_server_id order by slot_number limit 1 for update;
 if counter_id is null then
  insert into public.rotation_counters(organization_id,location_id,shift_id,user_id,slot_number,display_name,cover_count)
  select org,p_location_id,p_shift_id,p_server_id,coalesce(max(slot_number),0)+1,server_label,0
   from public.rotation_counters where shift_id=p_shift_id returning id into counter_id;
 end if;
 update public.rotation_counters set cover_count=coalesce(cover_count,0)+p_party_size where id=counter_id;
 insert into public.rotation_log(organization_id,location_id,shift_id,rotation_counter_id,user_id,display_name,table_id,table_name,covers_delta,action,created_by)
 values(org,p_location_id,p_shift_id,counter_id,p_server_id,server_label,ids[1],names,p_party_size,'seated',auth.uid());
 insert into public.floor_seating_history_v1(request_id,location_id,shift_id,session_id,server_id,server_name,table_ids,table_names,party_size,source,reservation_id,walkin_id,seated_at,actor_id,payload)
 select p_request_id,p_location_id,p_shift_id,sid,p_server_id,server_label,ids,names,p_party_size,p_source,p_reservation_id,p_walkin_id,s.seated_at,auth.uid(),data
 from public.table_sessions s where s.id=sid;
 return sid;
end; $$;

revoke all on all functions in schema staff_walkin_private from public,anon,authenticated;

create or replace function public.staff_seat_checked_in_walkin(
 p_location_id uuid,p_shift_id uuid,p_walkin_id uuid,p_version integer,
 p_table_ids uuid[],p_server_id uuid,p_request_id uuid
) returns uuid language plpgsql security definer set search_path='' as $$
declare guest public.walkin_entries; day date; cfg jsonb; finish timestamptz;
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true then
  raise exception 'Active location membership required.' using errcode='42501';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('floor-seat-request:'||p_request_id::text,0));
 lock table public.reservations,public.table_sessions,public.table_session_tables,
  public.floor_tables,public.rooms,capacity_private.days in share row exclusive mode;
 select * into strict guest from public.walkin_entries where id=p_walkin_id and location_id=p_location_id for update;
 select shift_date into strict day from public.shifts where id=p_shift_id and location_id=p_location_id and status='open';
 if guest.business_date<>day then raise exception 'Choose a walk-in from this shift date.'; end if;
 if guest.status='seated' and exists(select 1 from public.floor_seating_history_v1 where request_id=p_request_id and walkin_id=guest.id and session_id=guest.table_session_id) then return guest.table_session_id; end if;
 cfg:=capacity_private.block_config(p_location_id,day);
 finish:=now()+make_interval(mins=>coalesce((cfg->>'duration')::integer,90)+coalesce((cfg->>'buffer')::integer,15));
 if exists(select 1 from jsonb_array_elements(capacity_private.block_rows(p_location_id,now(),finish)) b
  where b->>'scope'='day' or (b->'tableIds') ?| p_table_ids::text[])
 or coalesce(cfg->'blockedTables','[]') ?| p_table_ids::text[] then raise exception 'This table is blocked. Choose another table.'; end if;
 if exists(select 1 from public.reservations r left join capacity_private.lengths l on l.reservation_id=r.id
  where r.location_id=p_location_id and r.reservation_date between day-1 and day+1
  and lower(coalesce(r.status,'')) not in ('cancelled','canceled','removed','completed','departed','no_show','no show')
  and to_jsonb(r)->>'deleted_at' is null
  and (r.table_id=any(p_table_ids) or (to_jsonb(r)->'table_ids') ?| p_table_ids::text[])
  and (r.reservation_time is null or (((r.reservation_date+r.reservation_time::time) at time zone 'America/Chicago') < finish
  and ((r.reservation_date+r.reservation_time::time) at time zone 'America/Chicago')+make_interval(mins=>coalesce(l.minutes,(cfg->>'duration')::integer,90)+coalesce((cfg->>'buffer')::integer,15))>now()))) then
  raise exception 'This table is reserved during the seating window. Choose another table.';
 end if;
 return staff_walkin_private.floor_seat_and_rotate_v1(p_location_id,p_shift_id,p_table_ids,p_server_id,
  guest.guest_name,guest.phone,guest.email,guest.party_size,p_request_id,'walk_in',null,guest.id,p_version);
end $$;
revoke all on function public.staff_seat_checked_in_walkin(uuid,uuid,uuid,integer,uuid[],uuid,uuid) from public,anon;
grant execute on function public.staff_seat_checked_in_walkin(uuid,uuid,uuid,integer,uuid[],uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;

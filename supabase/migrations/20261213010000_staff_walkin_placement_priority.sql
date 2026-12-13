begin;

create or replace function public.staff_seat_checked_in_walkin(
 p_location_id uuid,p_shift_id uuid,p_walkin_id uuid,p_version integer,
 p_table_ids uuid[],p_server_id uuid,p_request_id uuid
) returns uuid language plpgsql security definer set search_path='' as $$
declare guest public.walkin_entries; day date; cfg jsonb; finish timestamptz;
 booking public.reservations; displaced jsonb:='[]'; seated_session uuid;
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
 for booking in select r.* from public.reservations r left join capacity_private.lengths l on l.reservation_id=r.id
  where r.location_id=p_location_id and r.reservation_date between day-1 and day+1
  and lower(coalesce(r.status,'')) not in ('cancelled','canceled','removed','completed','departed','no_show','no show')
  and to_jsonb(r)->>'deleted_at' is null
  and (r.table_id=any(p_table_ids) or (to_jsonb(r)->'table_ids') ?| p_table_ids::text[])
  and (r.reservation_time is null or (((r.reservation_date+r.reservation_time::time) at time zone 'America/Chicago') < finish
  and ((r.reservation_date+r.reservation_time::time) at time zone 'America/Chicago')+make_interval(mins=>coalesce(l.minutes,(cfg->>'duration')::integer,90)+coalesce((cfg->>'buffer')::integer,15))>now())) loop
  if booking.placement_locked then
   raise exception 'A selected table is locked for %. Choose another table or unlock the placement.', booking.guest_name;
  end if;
  if booking.reservation_time is null or lower(coalesce(booking.status,''))='seated' then
   raise exception 'A selected table is assigned to a seated party or a reservation without an arrival time.';
  end if;
  update public.reservations set table_id=null,table_ids='{}',table_name=null,
   edit_version=coalesce(edit_version,0)+1 where id=booking.id and location_id=p_location_id;
  displaced:=displaced||jsonb_build_array(jsonb_build_object('id',booking.id,
   'from',case when cardinality(booking.table_ids)>0 then booking.table_ids else array[booking.table_id] end,'to','[]'::jsonb));
 end loop;
 seated_session:=staff_walkin_private.floor_seat_and_rotate_v1(p_location_id,p_shift_id,p_table_ids,p_server_id,
  guest.guest_name,guest.phone,guest.email,guest.party_size,p_request_id,'walk_in',null,guest.id,p_version);
 if jsonb_array_length(displaced)>0 then
  insert into capacity_private.audit(location_id,day,actor,action,details)
   values(p_location_id,day,auth.uid(),'seating_replan',
    jsonb_build_object('session_id',seated_session,'table_changes',displaced,'tables_pending',true));
 end if;
 return seated_session;
end $$;
revoke all on function public.staff_seat_checked_in_walkin(uuid,uuid,uuid,integer,uuid[],uuid,uuid) from public,anon;
grant execute on function public.staff_seat_checked_in_walkin(uuid,uuid,uuid,integer,uuid[],uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;

begin;

alter table public.reservations add column if not exists placement_locked boolean not null default false;

create or replace function reservation_flow_private.guard_locked_placement()
returns trigger language plpgsql set search_path='' as $$
begin
 if old.placement_locked and lower(coalesce(old.status,'')) not in ('seated','completed','departed','cancelled','canceled','removed','no_show','no show')
 and (old.reservation_date is distinct from new.reservation_date
  or old.reservation_time is distinct from new.reservation_time
  or old.table_id is distinct from new.table_id
  or old.table_ids is distinct from new.table_ids) then
  raise exception 'Unlock this reservation’s table placement before moving it.';
 end if;
 return new;
end;
$$;
revoke all on function reservation_flow_private.guard_locked_placement() from public,anon,authenticated;
create or replace trigger reservation_placement_lock_guard
before update of reservation_date,reservation_time,table_ids,table_id on public.reservations
for each row execute function reservation_flow_private.guard_locked_placement();

create or replace function public.floor_reservation_placement_lock(
 p_location_id uuid,p_id uuid,p_version integer,p_locked boolean
) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or public.app_access_allowed(p_location_id,'floor','reservations') is not true then
  raise exception 'Reservation access required.' using errcode='42501';
 end if;
 if p_locked is null then raise exception 'Choose whether to lock the placement.';end if;
 update public.reservations set placement_locked=p_locked,edit_version=coalesce(edit_version,0)+1
 where id=p_id and location_id=p_location_id and edit_version=p_version
  and reservation_date>=((now() at time zone 'America/Chicago')-interval '4 hours')::date
  and lower(coalesce(status,'')) not in ('seated','completed','departed','cancelled','canceled','removed','no_show','no show')
  and (not p_locked or table_id is not null or coalesce(cardinality(table_ids),0)>0)
  and to_jsonb(reservations)->>'deleted_at' is null;
 if not found then raise exception 'The reservation changed or has no table placement. Refresh the floor and try again.' using errcode='40001'; end if;
end;
$$;

create or replace function public.floor_current_shifts(p_location_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or public.app_access_allowed(p_location_id,'floor','*') is not true then
  raise exception 'Active floor access is required.' using errcode='42501';
 end if;
 return (select coalesce(jsonb_agg(jsonb_build_object(
  'id',s.id,'organization_id',s.organization_id,'location_id',s.location_id,
  'shift_date',s.shift_date,'shift_name',s.shift_name,'status',s.status
 ) order by (s.status='open') desc,(s.status='scheduled') desc,s.created_at,s.id),'[]'::jsonb)
 from public.shifts s where s.location_id=p_location_id
  and s.shift_date=((now() at time zone 'America/Chicago')-interval '4 hours')::date
  and s.status in ('scheduled','open','closed'));
end;
$$;
revoke all on function public.floor_current_shifts(uuid),public.floor_reservation_placement_lock(uuid,uuid,integer,boolean)
 from public,anon,authenticated;
grant execute on function public.floor_current_shifts(uuid),public.floor_reservation_placement_lock(uuid,uuid,integer,boolean)
 to authenticated;

create or replace function public.floor_open_shift(
  p_location_id uuid, p_shift_id uuid, p_shift_name text
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  service_day date := ((now() at time zone 'America/Chicago') - interval '4 hours')::date;
  shift_row public.shifts%rowtype;
  organization uuid;
  shift_label text := btrim(p_shift_name);
begin
  if auth.uid() is null or public.app_access_allowed(p_location_id,'floor','*') is not true then
    raise exception 'Active floor access is required to open a shift.' using errcode='42501';
  end if;

  perform set_config('lock_timeout','5s',true);
  perform pg_advisory_xact_lock(hashtextextended('closeout-shift:'||p_location_id::text||':'||service_day::text,0));

  if p_shift_id is not null then
    select * into shift_row from public.shifts
      where id=p_shift_id and location_id=p_location_id and shift_date=service_day
      for update;
    if not found or shift_row.status not in ('scheduled','open') then
      raise exception 'Choose a scheduled shift for the current service day.';
    end if;
  else
    if shift_label is null or length(shift_label) not between 1 and 100 then
      raise exception 'Choose a valid shift name.';
    end if;
    select * into shift_row from public.shifts
      where location_id=p_location_id and shift_date=service_day
        and lower(btrim(shift_name))=lower(shift_label) and status in ('scheduled','open')
      order by (status='open') desc, created_at, id limit 1 for update;
  end if;

  if shift_row.id is null then
    select organization_id into strict organization from public.locations where id=p_location_id;
    insert into public.shifts(organization_id,location_id,shift_date,shift_name,status,opened_by,opened_at)
    values(organization,p_location_id,service_day,shift_label,'open',auth.uid(),now())
    returning * into shift_row;
  elsif shift_row.status='scheduled' then
    update public.shifts set status='open', opened_by=auth.uid(), opened_at=now()
      where id=shift_row.id returning * into shift_row;
  end if;

  return jsonb_build_object('id',shift_row.id,'organization_id',shift_row.organization_id,
    'location_id',shift_row.location_id,'shift_date',shift_row.shift_date,
    'shift_name',shift_row.shift_name,'status',shift_row.status);
end;
$$;

revoke all on function public.floor_open_shift(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.floor_open_shift(uuid,uuid,text) to authenticated;

create or replace function public.reservation_capacity_load(p_location_id uuid,p_day date) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare d jsonb;b jsonb;sources jsonb;begin
 d:=capacity_private.load_before_blocks(p_location_id,p_day);
 b:=capacity_private.block_rows(p_location_id,to_timestamp((d->>'open')::numeric*60),to_timestamp((d->>'close')::numeric*60));
 sources:=public.reservation_sources(p_location_id,array(select x->>'id' from jsonb_array_elements(d->'bookings') x where not coalesce((x->>'live')::boolean,false)));
 d:=d||jsonb_build_object('blocks',b,'bookings',(select coalesce(jsonb_agg(x||jsonb_build_object('locked',coalesce((select r.placement_locked from public.reservations r where r.location_id=p_location_id and r.id::text=x->>'id'),false),'source',case when coalesce((x->>'live')::boolean,false) then coalesce((select h.source from public.floor_seating_history_v1 h where 'live:'||h.session_id::text=x->>'id'),'Seated party') else sources->>(x->>'id') end)),'[]') from jsonb_array_elements(d->'bookings') x),'sections',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'tableIds',p.table_ids)),'[]') from public.floor_section_plans p where p.location_id=p_location_id and p.cancelled_at is null and p.starts_at<to_timestamp((d->>'close')::numeric*60) and to_timestamp((d->>'open')::numeric*60)<p.ends_at));
 return d||jsonb_build_object('fingerprint',md5((d-'now'-'slots'-'canManage')::text));
end$$;

CREATE OR REPLACE FUNCTION reservation_flow_private.save_reservation_tables(
 p_location_id uuid,p_id uuid,p_version integer,
 p_fingerprint text,p_table_ids uuid[],p_floor_move boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE r public.reservations;data jsonb;target jsonb;ids jsonb;
 buffer_minutes integer;before_ids uuid[];destination_room text; conflicts jsonb; displaced jsonb:='[]';
BEGIN
 IF auth.uid() IS NULL
 OR public.closeout_is_member(p_location_id) IS NOT TRUE
 OR public.app_access_allowed(p_location_id,'floor','reservations') IS NOT TRUE
 THEN RAISE EXCEPTION 'Reservation access required.' USING errcode='42501';END IF;
 PERFORM set_config('lock_timeout','5s',true);
 LOCK TABLE public.reservations,public.table_sessions,
 public.table_session_tables,public.floor_tables,public.rooms,
 capacity_private.days IN SHARE ROW EXCLUSIVE MODE;
 IF to_regclass('capacity_private.blocks') IS NOT NULL THEN
  EXECUTE 'LOCK TABLE capacity_private.blocks IN SHARE ROW EXCLUSIVE MODE';
 END IF;
 IF to_regclass('capacity_private.weekdays') IS NOT NULL THEN
  EXECUTE 'LOCK TABLE capacity_private.weekdays IN SHARE ROW EXCLUSIVE MODE';
 END IF;
 SELECT * INTO r FROM public.reservations
 WHERE id=p_id AND location_id=p_location_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reservation unavailable.';END IF;
 IF r.edit_version IS DISTINCT FROM p_version THEN
  RAISE EXCEPTION 'Reservation changed. Reload the map before saving.';
 END IF;
 IF r.reservation_date<((now() AT TIME ZONE 'America/Chicago')-interval '4 hours')::date
 OR lower(coalesce(r.status,'')) IN(
  'seated','completed','departed','cancelled','canceled','removed','no_show','no show'
 ) OR to_jsonb(r)->>'deleted_at' IS NOT NULL THEN
  RAISE EXCEPTION 'Assign tables to an active current or future reservation. Move seated guests through the seating controls.';
 END IF;
 data:=public.reservation_capacity_load(p_location_id,r.reservation_date);
 IF NOT p_floor_move AND data->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN
  RAISE EXCEPTION 'Bookings, blocks or settings changed. Reload the map before saving.';
 END IF;
 IF coalesce((data->>'configured')::boolean,false) IS NOT TRUE
 OR coalesce((data->'config'->>'closed')::boolean,false) THEN
  RAISE EXCEPTION 'Save open service settings before assigning tables.';
 END IF;
 SELECT b INTO target FROM jsonb_array_elements(data->'bookings') b
 WHERE b->>'id'=p_id::text;
 IF target IS NULL OR target->>'start' IS NULL OR target->>'end' IS NULL
 OR coalesce((target->>'party')::integer,0)<1 THEN
  RAISE EXCEPTION 'Add a valid reservation time and party size first.';
 END IF;
 IF coalesce(cardinality(p_table_ids),0) NOT BETWEEN 1 AND 100
 OR EXISTS(SELECT 1 FROM unnest(p_table_ids) x WHERE x IS NULL)
 OR (SELECT count(DISTINCT x) FROM unnest(p_table_ids) x)<>cardinality(p_table_ids)
 THEN RAISE EXCEPTION 'Choose 1–100 distinct tables.';END IF;
 ids:=to_jsonb(p_table_ids);
 buffer_minutes:=(data->'config'->>'buffer')::integer;
 IF (target->>'start')::numeric<(data->>'open')::numeric
 OR (NOT p_floor_move AND (target->>'end')::numeric+buffer_minutes>(data->>'close')::numeric)
 OR (p_floor_move AND (target->>'start')::numeric>=(data->>'close')::numeric)
 THEN
  IF p_floor_move THEN RAISE EXCEPTION 'The reservation arrival is outside service hours.';END IF;
  RAISE EXCEPTION 'Reservation and reset must fit inside service hours.';
 END IF;
 IF EXISTS(
  SELECT 1 FROM unnest(p_table_ids) id WHERE NOT EXISTS(
   SELECT 1 FROM jsonb_array_elements(data->'tables') t
   WHERE t->>'id'=id::text
   AND NOT(data->'config'->'blockedTables' ? id::text)
   AND (p_floor_move OR coalesce(target->>'room','')='' OR t->>'room'=target->>'room'
    OR lower(t->>'roomName')=lower(target->>'room'))
  )
 ) THEN RAISE EXCEPTION 'Choose available tables in the requested room.';END IF;
 IF p_floor_move THEN
  SELECT min(t->>'roomName') INTO destination_room
  FROM jsonb_array_elements(data->'tables') t WHERE ids ? (t->>'id')
  HAVING count(DISTINCT t->>'room')=1;
  IF destination_room IS NULL THEN RAISE EXCEPTION 'Select tables in one room.';END IF;
 END IF;
 IF cardinality(p_table_ids)>1 AND NOT EXISTS(
  SELECT 1 FROM jsonb_array_elements(data->'config'->'joinGroups') g
  WHERE (SELECT jsonb_agg(value ORDER BY value) FROM jsonb_array_elements_text(g.value))
   =(SELECT jsonb_agg(value ORDER BY value) FROM jsonb_array_elements_text(ids))
 ) THEN RAISE EXCEPTION 'Choose an approved joined-table combination.';END IF;
 IF (SELECT coalesce(sum((t->>'seats')::integer),0)
  FROM jsonb_array_elements(data->'tables') t WHERE ids ? (t->>'id'))
  <(target->>'party')::integer
 THEN RAISE EXCEPTION 'Selected tables do not fit this party.';END IF;
 SELECT coalesce(jsonb_agg(b),'[]') into conflicts
 from jsonb_array_elements(data->'bookings') b
 where b->>'id'<>p_id::text
  and (b->>'start' is null or b->>'end' is null or (
   (target->>'start')::numeric<(b->>'end')::numeric+buffer_minutes
   and (b->>'start')::numeric<(target->>'end')::numeric+buffer_minutes
  ))
  and (b->'tableIds') ?| p_table_ids::text[];
 IF NOT p_floor_move AND jsonb_array_length(conflicts)>0 THEN
  RAISE EXCEPTION 'A selected table has an overlapping reservation or seated party.';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(conflicts) b
  WHERE coalesce((b->>'locked')::boolean,false) OR coalesce((b->>'live')::boolean,false)
   OR b->>'start' IS NULL OR b->>'end' IS NULL) THEN
  RAISE EXCEPTION 'A selected table belongs to a locked reservation, a booking without a time, or a seated party.';
 END IF;
 IF EXISTS(
  SELECT 1 FROM jsonb_array_elements(coalesce(data->'blocks','[]'::jsonb)) b
  WHERE (target->>'start')::numeric<extract(epoch FROM (b->>'ends_at')::timestamptz)/60
  AND extract(epoch FROM (b->>'starts_at')::timestamptz)/60
   <(target->>'end')::numeric+buffer_minutes
  AND (b->>'scope'='day' OR EXISTS(
   SELECT 1 FROM jsonb_array_elements_text(b->'tableIds') x WHERE ids ? x.value
  ))
 ) THEN RAISE EXCEPTION 'A selected table is blocked during this reservation.';END IF;
 before_ids:=r.table_ids;
 IF p_floor_move AND jsonb_array_length(conflicts)>0 THEN
  WITH bumped AS (
   UPDATE public.reservations b SET table_ids='{}',table_id=NULL,table_name=NULL,
    edit_version=coalesce(b.edit_version,0)+1
   WHERE b.location_id=p_location_id
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(conflicts) c WHERE c->>'id'=b.id::text)
   RETURNING b.id,b.guest_name
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',guest_name)),'[]') INTO displaced FROM bumped;
 END IF;
 UPDATE public.reservations SET table_ids=p_table_ids,
 table_id=p_table_ids[1],
 table_name=(select string_agg(t.table_name,' + ' order by p.ordinality) from unnest(p_table_ids) with ordinality p(id,ordinality) join public.floor_tables t using(id)),
 dining_area=CASE WHEN p_floor_move AND coalesce(dining_area,'')<>'' THEN destination_room ELSE dining_area END,
 edit_version=coalesce(edit_version,0)+1
 WHERE id=p_id AND location_id=p_location_id;
 INSERT INTO capacity_private.audit(location_id,day,actor,action,details)
 VALUES(p_location_id,r.reservation_date,auth.uid(),'assign reservation tables',
  jsonb_build_object('reservation_id',p_id,'before',before_ids,'after',ids,'displaced',displaced));
END;
$$;

CREATE OR REPLACE FUNCTION public.floor_seat_replanned(
 p_payload jsonb,p_day date,p_fingerprint text,p_assignments jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE loc uuid:=(p_payload->>'p_location_id')::uuid;
 request uuid:=(p_payload->>'p_request_id')::uuid; data jsonb; after_data jsonb;
 ids uuid[]; row jsonb; finish numeric; buffer_minutes integer; changes jsonb:='[]'; further_changes jsonb; result jsonb; prior record; sid uuid; plan jsonb;
BEGIN
 IF auth.uid() IS NULL OR public.closeout_is_member(loc) IS NOT TRUE
 OR public.app_access_allowed(loc,'floor','reservations') IS NOT TRUE
 THEN RAISE EXCEPTION 'Seating and reservation access required.' USING errcode='42501';END IF;
 PERFORM set_config('lock_timeout','5s',true);
 PERFORM pg_advisory_xact_lock(hashtextextended('floor-seat-request:'||request::text,0));
 SELECT * INTO prior FROM reservation_flow_private.planning_requests
 WHERE location_id=loc AND request_id=request AND kind='seat';
 IF FOUND THEN
  IF prior.input IS DISTINCT FROM p_payload THEN RAISE EXCEPTION 'This seating request changed. Reopen the seating form.';END IF;
  RETURN prior.result;
 END IF;
 LOCK TABLE public.reservations,public.table_sessions,public.table_session_tables,
 public.floor_tables,public.rooms,capacity_private.days IN SHARE ROW EXCLUSIVE MODE;
 data:=public.reservation_capacity_load(loc,p_day);
 buffer_minutes:=coalesce((data->'config'->>'buffer')::integer,15);
 finish:=(data->>'now')::numeric+coalesce((data->'config'->>'duration')::integer,90)+buffer_minutes;
 IF data->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN
  RAISE EXCEPTION 'The floor changed. Review tables and seat again.' USING errcode='40001';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(data->'blocks','[]'::jsonb)) b
  WHERE (data->>'now')::numeric<extract(epoch FROM (b->>'ends_at')::timestamptz)/60
  AND extract(epoch FROM (b->>'starts_at')::timestamptz)/60<finish
  AND (b->>'scope'='day' OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_payload->'p_table_ids') t WHERE (b->'tableIds') ? t.value)))
 THEN RAISE EXCEPTION 'A selected table is blocked during this seating window.';END IF;
 ids:=ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(p_payload->'p_table_ids'));
 IF NOT EXISTS(SELECT 1 FROM public.shifts WHERE id::text=p_payload->>'p_shift_id' AND location_id=loc AND shift_date=p_day AND status='open')
 THEN RAISE EXCEPTION 'Open the selected service day before seating.';END IF;
 -- Upcoming bookings sharing these physical tables are released before seating.
 -- When a complete fit is unavailable, the booking remains saved with tables pending.
 FOR row IN SELECT value FROM jsonb_array_elements(data->'bookings') LOOP
  IF coalesce((row->>'live')::boolean,false)
   OR (row->>'start')::numeric>=finish
   OR (row->>'end')::numeric+buffer_minutes<=(data->>'now')::numeric
   OR row->>'id'=coalesce(p_payload->>'p_reservation_id','')
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(row->'tableIds') t WHERE t.value=ANY(ids::text[]))
  THEN CONTINUE;END IF;
  IF row->>'start' IS NULL OR row->>'end' IS NULL THEN
   RAISE EXCEPTION 'Add an arrival time to % or choose another table.',row->>'name';
  END IF;
  IF coalesce((row->>'locked')::boolean,false) THEN
   RAISE EXCEPTION 'A selected table is locked for %. Choose another table or unlock the placement.',row->>'name';
  END IF;
  changes:=changes||jsonb_build_array(jsonb_build_object('id',row->>'id','name',row->>'name','from',row->'tableIds','to','[]'::jsonb));
  UPDATE public.reservations SET table_id=NULL,table_ids='{}'::uuid[],table_name=NULL,edit_version=coalesce(edit_version,0)+1 WHERE id::text=row->>'id' AND location_id=loc AND (table_id IS NOT NULL OR cardinality(table_ids)>0);
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.reservations r
  WHERE r.location_id=loc AND r.id::text=p_payload->>'p_reservation_id' AND r.placement_locked
   AND (SELECT array_agg(t order by t) FROM unnest(ids) t) IS DISTINCT FROM
       (SELECT array_agg(t order by t) FROM unnest(case when cardinality(r.table_ids)>0 then r.table_ids else array[r.table_id] end) t))
 THEN RAISE EXCEPTION 'Seat this reservation at its locked tables or unlock the placement first.';END IF;
 sid:=staff_walkin_private.floor_seat_and_rotate_v1(loc,(p_payload->>'p_shift_id')::uuid,ids,
  (p_payload->>'p_server_id')::uuid,p_payload->>'p_guest_name',p_payload->>'p_guest_phone',
  p_payload->>'p_guest_email',(p_payload->>'p_party_size')::integer,request,
  p_payload->>'p_source',(p_payload->>'p_reservation_id')::uuid,
  (p_payload->>'p_walkin_id')::uuid,(p_payload->>'p_walkin_version')::integer);
 IF p_assignments IS NOT NULL THEN
  BEGIN
  after_data:=public.reservation_capacity_load(loc,p_day);
  plan:=(p_assignments-'seating-candidate'-coalesce(p_payload->>'p_reservation_id',''))||jsonb_build_object('live:'||sid::text,to_jsonb(ids));
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(after_data->'bookings') r CROSS JOIN jsonb_array_elements(coalesce(after_data->'blocks','[]'::jsonb)) b
   WHERE (r->>'start')::numeric<extract(epoch FROM (b->>'ends_at')::timestamptz)/60
   AND extract(epoch FROM (b->>'starts_at')::timestamptz)/60<(r->>'end')::numeric+(after_data->'config'->>'buffer')::integer
   AND (b->>'scope'='day' OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(b->'tableIds') t WHERE (plan->(r->>'id')) ? t.value)))
  THEN RAISE EXCEPTION 'A replacement table is blocked. Review the plan again.';END IF;
   further_changes:=reservation_flow_private.release_future_tables(loc,after_data,plan);
   after_data:=public.reservation_capacity_load(loc,p_day);
   PERFORM public.reservation_capacity_apply(loc,p_day,after_data->>'fingerprint',plan,NULL);
   SELECT coalesce(jsonb_agg(entry||jsonb_build_object('to',coalesce(plan->(entry->>'id'),'[]'::jsonb))),'[]')
    INTO changes FROM jsonb_array_elements(changes||further_changes) entry;
  EXCEPTION WHEN raise_exception OR serialization_failure THEN
   -- Keep successful live seating and the directly displaced bookings pending.
   NULL;
  END;
 END IF;
 result:=jsonb_build_object('session_id',sid,'table_changes',changes,'tables_pending',exists(select 1 from jsonb_array_elements(changes) entry where entry->'to'='[]'::jsonb));
 INSERT INTO reservation_flow_private.planning_requests(location_id,request_id,kind,input,result)
 VALUES(loc,request,'seat',p_payload,result);
 INSERT INTO capacity_private.audit(location_id,day,actor,action,details)
 VALUES(loc,p_day,auth.uid(),'seating_replan',result);
 RETURN result;
END $$;

notify pgrst,'reload schema';
commit;

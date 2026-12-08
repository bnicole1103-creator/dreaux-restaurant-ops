BEGIN;

CREATE OR REPLACE FUNCTION public.reservation_save_verified(
 p_location_id uuid,p_request_id uuid,p_values jsonb,
 p_fingerprint text,p_assignments jsonb,p_duration integer,
 p_source text DEFAULT NULL,p_inquiry_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $function$
DECLARE data jsonb;after_data jsonb;args jsonb;prior jsonb;answer jsonb;
 rid uuid;day date;starts numeric;plan jsonb;row jsonb;booking jsonb;
 ids jsonb;arrival_only boolean;reset_minutes integer;
BEGIN
 IF auth.uid() IS NULL OR public.closeout_is_member(p_location_id) IS NOT TRUE
 OR public.app_access_allowed(p_location_id,'floor','reservations') IS NOT TRUE
 THEN RAISE EXCEPTION 'Reservation access required.' USING errcode='42501';END IF;
 IF p_request_id IS NULL OR jsonb_typeof(p_values) IS DISTINCT FROM 'object'
 OR octet_length(p_values::text)>20000
 OR nullif(btrim(p_values->>'guest_name'),'') IS NULL
 OR nullif(btrim(p_values->>'phone'),'') IS NULL
 OR nullif(p_values->>'reservation_time','') IS NULL
 OR nullif(p_values->>'reservation_date','') IS NULL
 OR (p_values->>'party_size')::integer IS NULL
 OR (p_values->>'party_size')::integer NOT BETWEEN 1 AND 500
 OR p_duration IS NULL OR p_duration NOT BETWEEN 15 AND 480
 THEN RAISE EXCEPTION 'Enter guest name, phone, date, time and 1–500 guests.';END IF;
 IF (p_source IS NULL) IS DISTINCT FROM (p_inquiry_id IS NULL)
 OR (p_source IS NOT NULL AND p_source NOT IN ('Host','Guest form'))
 THEN RAISE EXCEPTION 'Invalid inquiry source.';END IF;
 args:=jsonb_build_object('values',p_values,'duration',p_duration,
 'source',p_source,'inquiry',p_inquiry_id);
 PERFORM set_config('lock_timeout','5s',true);
 PERFORM pg_advisory_xact_lock(hashtextextended('verified-booking:'||p_location_id::text||':'||p_request_id::text,0));
 SELECT result INTO prior FROM reservation_flow_private.requests
 WHERE location_id=p_location_id AND request_id=p_request_id AND input=args;
 IF FOUND THEN RETURN prior;END IF;
 IF EXISTS(SELECT 1 FROM reservation_flow_private.requests
 WHERE location_id=p_location_id AND request_id=p_request_id)
 THEN RAISE EXCEPTION 'This request already saved different details. Reload before saving.';END IF;
 LOCK TABLE public.reservations,public.table_sessions,public.table_session_tables,
 public.floor_tables,public.rooms,capacity_private.days IN SHARE ROW EXCLUSIVE MODE;
 IF to_regclass('capacity_private.blocks') IS NOT NULL THEN
  EXECUTE 'LOCK TABLE capacity_private.blocks IN SHARE ROW EXCLUSIVE MODE';END IF;
 IF to_regclass('capacity_private.weekdays') IS NOT NULL THEN
  EXECUTE 'LOCK TABLE capacity_private.weekdays IN SHARE ROW EXCLUSIVE MODE';END IF;
 day:=(p_values->>'reservation_date')::date;
 data:=public.reservation_capacity_load(p_location_id,day);
 IF data->>'fingerprint' IS DISTINCT FROM p_fingerprint
 THEN RAISE EXCEPTION 'Availability changed. Review the new table suggestion and save again.' USING errcode='40001';END IF;
 IF coalesce((data->>'configured')::boolean,false) IS NOT TRUE
 OR coalesce((data->'config'->>'closed')::boolean,false)
 THEN RAISE EXCEPTION 'Save open service settings for this date first.';END IF;
 SELECT (s->>'value')::numeric INTO starts
 FROM jsonb_array_elements(data->'slots') s
 WHERE to_char(to_timestamp((s->>'value')::numeric*60) AT TIME ZONE 'America/Chicago','HH24:MI')
 =to_char((p_values->>'reservation_time')::time,'HH24:MI') LIMIT 1;
 IF starts IS NULL OR starts<(data->>'now')::numeric
 OR starts>(data->>'close')::numeric-15
 THEN RAISE EXCEPTION 'Choose an available future arrival inside the service window.';END IF;
 IF p_source IS NOT NULL THEN
  answer:=public.inquiry_to_reservation(p_location_id,p_source,p_inquiry_id,p_values);
  IF coalesce((answer->>'already_linked')::boolean,false) THEN
   INSERT INTO reservation_flow_private.requests(location_id,request_id,input,result)
   VALUES(p_location_id,p_request_id,args,answer);RETURN answer;
  END IF;
  rid:=(answer->>'reservation_id')::uuid;
 ELSE
  booking:=p_values||jsonb_build_object('organization_id',data->>'organization',
   'location_id',p_location_id,'status','booked','table_ids','[]'::jsonb,
   'table_id',NULL,'table_name',NULL,'imported_source','manual',
   'external_reservation_id','verified:'||p_request_id::text);
  PERFORM public.reservation_submit(p_location_id,jsonb_build_array(booking));
  SELECT id INTO rid FROM public.reservations WHERE location_id=p_location_id
   AND external_reservation_id='verified:'||p_request_id::text;
  IF rid IS NULL THEN RAISE EXCEPTION 'A duplicate booking may already exist. Find it before retrying.';END IF;
  answer:=jsonb_build_object('reservation_id',rid,'reservation_date',day,'already_linked',false);
 END IF;
 IF rid IS NULL THEN RAISE EXCEPTION 'Booking could not be verified.';END IF;
 INSERT INTO capacity_private.lengths VALUES(rid,p_duration)
 ON CONFLICT(reservation_id) DO UPDATE SET minutes=excluded.minutes;
 after_data:=public.reservation_capacity_load(p_location_id,day);
 SELECT b INTO row FROM jsonb_array_elements(after_data->'bookings') b WHERE b->>'id'=rid::text;
 IF row IS NULL OR (row->>'start')::numeric IS DISTINCT FROM starts
 OR (row->>'end')::numeric IS DISTINCT FROM starts+p_duration
 THEN RAISE EXCEPTION 'Saved booking does not match the reviewed service window.';END IF;
 IF jsonb_typeof(p_assignments) IS DISTINCT FROM 'object' OR NOT(p_assignments?'candidate')
 OR p_assignments?rid::text THEN RAISE EXCEPTION 'Invalid reviewed table plan.';END IF;
 arrival_only:=p_assignments->'_arrival_only'='true'::jsonb;
 IF arrival_only IS TRUE THEN
  IF p_assignments-ARRAY['candidate','_arrival_only']<>'{}'::jsonb
  THEN RAISE EXCEPTION 'Only the new reservation can be assigned in this review.';END IF;
  ids:=p_assignments->'candidate';
  reset_minutes:=(after_data->'config'->>'buffer')::integer;
  IF jsonb_typeof(ids) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Choose valid tables.';END IF;
  IF jsonb_array_length(ids)=0 OR (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(ids))<>jsonb_array_length(ids)
  THEN RAISE EXCEPTION 'Choose valid tables.';END IF;
  IF jsonb_array_length(ids)>1 AND NOT EXISTS (
   SELECT 1 FROM jsonb_array_elements(after_data->'config'->'joinGroups') g
   WHERE (SELECT array_agg(value ORDER BY value) FROM jsonb_array_elements_text(g.value))
    =(SELECT array_agg(value ORDER BY value) FROM jsonb_array_elements_text(ids))
  ) THEN RAISE EXCEPTION 'Use an approved joined-table group.';END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(ids) i WHERE NOT EXISTS (
   SELECT 1 FROM jsonb_array_elements(after_data->'tables') t
   WHERE t->>'id'=i.value AND NOT(after_data->'config'->'blockedTables' ? i.value)
   AND (coalesce(row->>'room','')='' OR t->>'room'=row->>'room' OR lower(t->>'roomName')=lower(row->>'room'))
  )) THEN RAISE EXCEPTION 'A selected table is unavailable or outside the reservation room.';END IF;
  IF coalesce((SELECT sum((t->>'seats')::integer) FROM jsonb_array_elements(after_data->'tables') t
   WHERE ids ? (t->>'id')),0)<(p_values->>'party_size')::integer
  THEN RAISE EXCEPTION 'Party exceeds table capacity.';END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(capacity_private.block_rows(p_location_id,
   to_timestamp(starts*60),to_timestamp((starts+p_duration+reset_minutes)*60))) b
   WHERE b->>'scope'='day' OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(ids) i WHERE b->'tableIds' ? i.value))
  THEN RAISE EXCEPTION 'A selected table or time is blocked.';END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(after_data->'bookings') b
   WHERE b->>'id'<>rid::text
   AND starts<(b->>'end')::numeric+reset_minutes
   AND (b->>'start')::numeric<starts+p_duration+reset_minutes
   AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(ids) i WHERE b->'tableIds' ? i.value))
  THEN RAISE EXCEPTION 'A selected table is assigned to an overlapping party.';END IF;
  UPDATE public.reservations SET table_id=(ids->>0)::uuid,
   table_ids=ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(ids))
   WHERE id=rid AND location_id=p_location_id;
  INSERT INTO capacity_private.audit(location_id,day,actor,action,details)
  VALUES(p_location_id,day,auth.uid(),'arrival_table_assignment',
   jsonb_build_object('reservation_id',rid,'table_ids',ids));
 ELSE
 plan:=(p_assignments-'candidate')||jsonb_build_object(rid::text,p_assignments->'candidate');
 FOR row IN SELECT value FROM jsonb_array_elements(after_data->'bookings') LOOP
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(after_data->'blocks','[]'::jsonb)) b
   WHERE (row->>'start')::numeric<extract(epoch FROM (b->>'ends_at')::timestamptz)/60
   AND extract(epoch FROM (b->>'starts_at')::timestamptz)/60
    <(row->>'end')::numeric+(after_data->'config'->>'buffer')::integer
   AND (b->>'scope'='day' OR EXISTS(
    SELECT 1 FROM jsonb_array_elements_text(b->'tableIds') t
    WHERE (plan->(row->>'id')) ? t.value)))
  THEN RAISE EXCEPTION 'A reviewed table is blocked during this booking. Review availability again.';END IF;
 END LOOP;
 -- Existing capacity validation checks every party, approved joins and overlaps.
 -- Everything, including inquiry conversion, rolls back if validation fails.
 PERFORM public.reservation_capacity_apply(p_location_id,day,after_data->>'fingerprint',plan,NULL);
 END IF;
 answer:=answer||jsonb_build_object('capacity_verified',true,'day_plan_review_pending',arrival_only IS TRUE,'message_sent',false);
 INSERT INTO reservation_flow_private.requests(location_id,request_id,input,result)
 VALUES(p_location_id,p_request_id,args,answer);
 RETURN answer;
END;
$function$;
REVOKE ALL ON FUNCTION public.reservation_save_verified(uuid,uuid,jsonb,text,jsonb,integer,text,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_save_verified(uuid,uuid,jsonb,text,jsonb,integer,text,text)
 TO authenticated;

-- A month of booking blocks without loading reservation or guest records.
CREATE OR REPLACE FUNCTION public.reservation_calendar_blocks(p_location_id uuid,p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE blocks jsonb; closed_days jsonb;
BEGIN
 IF auth.uid() IS NULL OR public.closeout_is_member(p_location_id) IS NOT TRUE OR
  (public.app_access_allowed(p_location_id,'floor','reservations') IS NOT TRUE AND
   public.app_access_allowed(p_location_id,'calendar','reservations') IS NOT TRUE)
 THEN RAISE EXCEPTION 'Reservation access required.' USING errcode='42501';END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_to-p_from NOT BETWEEN 0 AND 41
 THEN RAISE EXCEPTION 'Choose a date range of up to 42 days.';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'id',b.id,'scope',b.scope,'reason',b.reason,'starts_at',b.starts_at,'ends_at',b.ends_at,
  'label',CASE b.scope WHEN 'day' THEN 'Reservations' WHEN 'room' THEN coalesce(r.name,'Room')
   WHEN 'section' THEN coalesce(s.name,'Section') ELSE coalesce(t.names,'Tables') END
 ) ORDER BY b.starts_at,b.id),'[]'::jsonb) INTO blocks
 FROM capacity_private.blocks b
 LEFT JOIN public.rooms r ON r.id=b.room_id AND r.location_id=b.location_id
 LEFT JOIN public.floor_section_plans s ON s.id=b.section_id AND s.location_id=b.location_id
 LEFT JOIN LATERAL (SELECT string_agg(f.table_name,', ' ORDER BY f.table_name) AS names
  FROM public.floor_tables f WHERE f.location_id=b.location_id AND f.id=ANY(b.table_ids)) t ON b.scope='table'
 WHERE b.location_id=p_location_id AND b.removed_at IS NULL
 AND b.starts_at<((p_to+1)::timestamp AT TIME ZONE 'America/Chicago')
 AND b.ends_at>(p_from::timestamp AT TIME ZONE 'America/Chicago');
 SELECT coalesce(jsonb_agg(p_from+n ORDER BY n),'[]'::jsonb) INTO closed_days
 FROM generate_series(0,p_to-p_from) n
 WHERE (capacity_private.block_config(p_location_id,p_from+n)->>'closed')::boolean IS TRUE;
 RETURN jsonb_build_object('blocks',blocks,'closed_days',closed_days);
END $$;
REVOKE ALL ON FUNCTION public.reservation_calendar_blocks(uuid,date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_calendar_blocks(uuid,date,date) TO authenticated;

ALTER TABLE public.crew_moods ALTER COLUMN mood DROP NOT NULL;
create or replace function public.crew_mood_save(p_location_id uuid,p_date date,p_mood text,p_thought text)
returns void language plpgsql security definer set search_path='' as $$
declare selected_mood text:=nullif(btrim(p_mood),'');
 thought_text text:=btrim(coalesce(p_thought,''));
begin
 if public.crew_room_access(p_location_id) is not true then raise exception 'Crew access required.' using errcode='42501';end if;
 if p_date is null or abs(p_date-(now() at time zone 'America/Chicago')::date)>366 or selected_mood not in ('ready','happy','focused','tired','need-support','energized','calm','busy','available','celebrating','learning') or length(thought_text)>120 then raise exception 'Choose a valid mood or enter a thought up to 120 characters.';end if;
 insert into public.crew_moods(location_id,room_date,user_id,mood,thought) values(p_location_id,p_date,auth.uid(),selected_mood,thought_text)
 on conflict(location_id,room_date,user_id) do update set mood=excluded.mood,thought=excluded.thought,updated_at=clock_timestamp();
end;$$;

NOTIFY pgrst,'reload schema';
COMMIT;

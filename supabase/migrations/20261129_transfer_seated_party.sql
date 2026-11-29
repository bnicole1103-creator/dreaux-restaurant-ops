BEGIN;

CREATE OR REPLACE FUNCTION public.floor_transfer_seated_party(
  p_location_id uuid, p_session_id uuid, p_from_table_id uuid, p_to_table_id uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $function$
DECLARE
  party public.table_sessions%ROWTYPE;
  destination public.floor_tables%ROWTYPE;
  service_date date;
  capacity jsonb;
  current_minute numeric;
  release_minute numeric;
BEGIN
  IF auth.uid() IS NULL
    OR public.closeout_is_member(p_location_id) IS NOT TRUE
    OR public.walkin_can_manage(p_location_id) IS NOT TRUE
    OR public.app_access_allowed(p_location_id,'floor','reservations') IS NOT TRUE
  THEN
    RAISE EXCEPTION 'Seating and reservation access required.' USING errcode='42501';
  END IF;

  PERFORM set_config('lock_timeout','5s',true);
  LOCK TABLE public.reservations, public.table_sessions, public.table_session_tables,
    public.floor_tables, public.rooms, capacity_private.days,
    capacity_private.blocks IN SHARE ROW EXCLUSIVE MODE;

  SELECT * INTO party FROM public.table_sessions
  WHERE id=p_session_id AND location_id=p_location_id AND closed_at IS NULL;
  IF NOT FOUND OR party.table_id IS DISTINCT FROM p_from_table_id THEN
    RAISE EXCEPTION 'This party moved or was cleared. Refresh the floor.';
  END IF;

  SELECT shift_date INTO service_date FROM public.shifts
  WHERE id=party.shift_id AND location_id=p_location_id AND status='open' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Open the shift before moving the party.'; END IF;

  SELECT t.* INTO destination FROM public.floor_tables t
  JOIN public.rooms r ON r.id=t.room_id AND r.location_id=p_location_id
  WHERE t.id=p_to_table_id AND t.location_id=p_location_id AND t.is_active AND r.is_active;
  IF NOT FOUND OR coalesce(destination.seat_count,0)<coalesce(party.party_size,1) THEN
    RAISE EXCEPTION 'Choose an available table that fits the party.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.table_sessions s
    WHERE s.location_id=p_location_id AND s.closed_at IS NULL
    AND (s.table_id=p_to_table_id OR EXISTS (
      SELECT 1 FROM public.table_session_tables link
      WHERE link.table_session_id=s.id AND link.table_id=p_to_table_id
    ))
  ) THEN RAISE EXCEPTION 'That table is already occupied.'; END IF;

  capacity:=public.reservation_capacity_load(p_location_id,service_date);
  current_minute:=extract(epoch FROM clock_timestamp())/60;
  release_minute:=greatest(current_minute,extract(epoch FROM party.seated_at)/60
    +coalesce((capacity->'config'->>'duration')::integer,90))
    +coalesce((capacity->'config'->>'buffer')::integer,15);
  IF capacity->'config'->'blockedTables' ? p_to_table_id::text THEN
    RAISE EXCEPTION 'That table is blocked for this service.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(capacity->'bookings') b
    WHERE NOT coalesce((b->>'live')::boolean,false)
      AND b->>'id' IS DISTINCT FROM party.reservation_id::text
      AND b->'tableIds' ? p_to_table_id::text
      AND (b->>'start')::numeric<release_minute
      AND current_minute<(b->>'end')::numeric+coalesce((capacity->'config'->>'buffer')::integer,15)
  ) THEN RAISE EXCEPTION 'That table is assigned to an overlapping reservation.'; END IF;

  UPDATE public.table_sessions SET table_id=p_to_table_id WHERE id=party.id;
  DELETE FROM public.table_session_tables WHERE table_session_id=party.id;
  INSERT INTO public.table_session_tables(table_session_id,table_id) VALUES(party.id,p_to_table_id);
  IF party.reservation_id IS NOT NULL THEN
    UPDATE public.reservations
    SET table_id=p_to_table_id,table_ids=ARRAY[p_to_table_id],table_name=destination.table_name,
        edit_version=coalesce(edit_version,0)+1
    WHERE id=party.reservation_id AND location_id=p_location_id AND status='seated';
    IF NOT FOUND THEN RAISE EXCEPTION 'The reservation changed. Refresh the floor.'; END IF;
  END IF;

  INSERT INTO capacity_private.audit(location_id,day,actor,action,details)
  VALUES(p_location_id,service_date,auth.uid(),'seated_party_moved',
    jsonb_build_object('session_id',party.id,'from',p_from_table_id,'to',p_to_table_id));
END;
$function$;

REVOKE ALL ON FUNCTION public.floor_transfer_seated_party(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.floor_transfer_seated_party(uuid,uuid,uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;

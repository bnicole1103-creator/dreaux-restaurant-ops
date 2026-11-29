BEGIN;

CREATE OR REPLACE FUNCTION public.floor_host_live_seating(
  p_location_id uuid,
  p_day date
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $function$
BEGIN
  IF auth.uid() IS NULL
    OR public.app_access_allowed(p_location_id,'floor','reservations') IS NOT TRUE
    OR NOT EXISTS (
      SELECT 1 FROM public.location_memberships m
      WHERE m.location_id=p_location_id AND m.user_id=auth.uid()
        AND m.status='active' AND m.role='host'
    )
  THEN
    RETURN NULL;
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id',s.id,'reservationId',s.reservation_id,'primaryTableId',s.table_id,'serverId',s.server_id,
      'guestName',s.guest_name,'partySize',coalesce(s.party_size,1),
      'status',coalesce(s.status,'seated'),'seatedAt',s.seated_at,
      'tableIds',ARRAY(SELECT s.table_id WHERE s.table_id IS NOT NULL UNION
        SELECT links.table_id FROM public.table_session_tables links
        JOIN public.floor_tables t ON t.id=links.table_id AND t.location_id=p_location_id
        WHERE links.table_session_id=s.id)
    ) ORDER BY s.seated_at,s.id)
    FROM public.table_sessions s
    JOIN public.shifts sh ON sh.id=s.shift_id AND sh.location_id=p_location_id
    WHERE s.location_id=p_location_id AND s.closed_at IS NULL
      AND sh.shift_date=p_day AND sh.status='open'
  ),'[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.floor_host_live_seating(uuid,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.floor_host_live_seating(uuid,date) TO authenticated;

CREATE OR REPLACE FUNCTION public.floor_unseat_reservation(
  p_location_id uuid,
  p_session_id uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $function$
DECLARE
  session_row public.table_sessions%ROWTYPE;
  seating public.floor_seating_history_v1%ROWTYPE;
  service_date date;
  counter public.rotation_counters%ROWTYPE;
  covers_to_remove integer;
BEGIN
  IF auth.uid() IS NULL
    OR public.closeout_is_member(p_location_id) IS NOT TRUE
    OR public.walkin_can_manage(p_location_id) IS NOT TRUE
    OR public.app_access_allowed(p_location_id,'floor','reservations') IS NOT TRUE
  THEN
    RAISE EXCEPTION 'Seating and reservation access required.' USING errcode='42501';
  END IF;

  PERFORM set_config('lock_timeout','5s',true);
  LOCK TABLE public.reservations, public.table_sessions IN SHARE ROW EXCLUSIVE MODE;

  SELECT s.* INTO session_row
  FROM public.table_sessions s
  WHERE s.id=p_session_id AND s.location_id=p_location_id
    AND s.closed_at IS NULL AND s.reservation_id IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This reservation seating is no longer active. Refresh the floor.';
  END IF;

  SELECT sh.shift_date INTO service_date FROM public.shifts sh
  WHERE sh.id=session_row.shift_id AND sh.location_id=p_location_id AND sh.status='open'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The shift must be open to unseat this reservation.';
  END IF;

  UPDATE public.reservations
  SET status='booked', table_id=NULL, table_ids='{}'::uuid[], table_name=NULL,
      edit_version=coalesce(edit_version,0)+1
  WHERE id=session_row.reservation_id AND location_id=p_location_id AND status='seated';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The reservation changed. Refresh the floor.';
  END IF;

  UPDATE public.table_sessions SET status='ready', closed_at=clock_timestamp()
  WHERE id=p_session_id;

  -- Retain the seating record and its original payload. Release the reservation
  -- link used by floor_seat_and_rotate_v1 to prevent duplicate seating.
  UPDATE public.floor_seating_history_v1
  SET reservation_id=NULL
  WHERE session_id=p_session_id AND location_id=p_location_id
    AND reservation_id=session_row.reservation_id
  RETURNING * INTO seating;

  IF FOUND THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('floor-rotation:'||seating.shift_id::text,0));
    SELECT * INTO counter FROM public.rotation_counters
    WHERE shift_id=seating.shift_id AND user_id=seating.server_id
    ORDER BY slot_number LIMIT 1 FOR UPDATE;
    IF FOUND THEN
      covers_to_remove:=least(greatest(coalesce(counter.cover_count,0),0),seating.party_size);
      UPDATE public.rotation_counters SET cover_count=coalesce(cover_count,0)-covers_to_remove
      WHERE id=counter.id;
      IF covers_to_remove>0 THEN
        INSERT INTO public.rotation_log (
          organization_id,location_id,shift_id,rotation_counter_id,user_id,display_name,
          table_id,table_name,covers_delta,action,created_by
        ) VALUES (
          counter.organization_id,p_location_id,seating.shift_id,counter.id,seating.server_id,
          seating.server_name,session_row.table_id,seating.table_names,-covers_to_remove,
          'correction',auth.uid()
        );
      END IF;
    END IF;
  END IF;

  INSERT INTO capacity_private.audit(location_id,day,actor,action,details)
  VALUES(p_location_id,service_date,auth.uid(),'reservation_unseated',
    jsonb_build_object('session_id',p_session_id,'reservation_id',session_row.reservation_id));
END;
$function$;

REVOKE ALL ON FUNCTION public.floor_unseat_reservation(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.floor_unseat_reservation(uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;

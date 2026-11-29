BEGIN;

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
  WHERE s.id::text=p_session_id::text AND s.location_id::text=p_location_id::text
    AND s.closed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This seating is no longer active. Refresh the floor.';
  END IF;

  SELECT sh.shift_date INTO service_date FROM public.shifts sh
  WHERE sh.id::text=session_row.shift_id::text AND sh.location_id::text=p_location_id::text AND sh.status='open'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The shift must be open to unseat this party.';
  END IF;

  IF session_row.reservation_id IS NOT NULL THEN
    UPDATE public.reservations
    SET status='booked', table_id=NULL, table_ids='{}'::uuid[], table_name=NULL,
        edit_version=coalesce(edit_version,0)+1
    WHERE id::text=session_row.reservation_id::text
      AND location_id::text=p_location_id::text AND status='seated';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The reservation changed. Refresh the floor.';
    END IF;
  ELSE
    UPDATE public.walkin_entries
    SET status='waiting', table_session_id=NULL, version=version+1,
        changed_by=auth.uid(), changed_at=clock_timestamp()
    WHERE location_id=p_location_id AND table_session_id=p_session_id AND status='seated';
  END IF;

  UPDATE public.table_sessions SET status='ready', closed_at=clock_timestamp()
  WHERE id::text=p_session_id::text;

  -- Clear the duplicate-seating link while preserving the original history payload.
  UPDATE public.floor_seating_history_v1
  SET reservation_id=NULL
  WHERE session_id=p_session_id AND location_id=p_location_id
  RETURNING * INTO seating;

  IF FOUND THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('floor-rotation:'||seating.shift_id::text,0));
    SELECT * INTO counter FROM public.rotation_counters
    WHERE shift_id::text=seating.shift_id::text AND user_id::text=seating.server_id::text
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
          seating.server_name,seating.table_ids[1],seating.table_names,-covers_to_remove,
          'correction',auth.uid()
        );
      END IF;
    END IF;
  END IF;

  INSERT INTO capacity_private.audit(location_id,day,actor,action,details)
  VALUES(p_location_id,service_date,auth.uid(),'party_unseated',
    jsonb_build_object('session_id',p_session_id,'reservation_id',session_row.reservation_id));
END;
$function$;

REVOKE ALL ON FUNCTION public.floor_unseat_reservation(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.floor_unseat_reservation(uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;

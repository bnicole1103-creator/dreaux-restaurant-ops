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
      'id',s.id,'primaryTableId',s.table_id,'serverId',s.server_id,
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
NOTIFY pgrst,'reload schema';

COMMIT;

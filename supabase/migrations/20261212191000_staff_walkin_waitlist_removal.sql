BEGIN;

CREATE OR REPLACE FUNCTION public.walkin_status(p_location_id uuid, p_id uuid, p_version integer, p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE can_manage boolean;
BEGIN
  IF auth.uid() IS NULL OR public.closeout_is_member(p_location_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Active location membership required.' USING errcode='42501';
  END IF;
  can_manage := public.walkin_can_manage(p_location_id) IS TRUE;
  IF NOT can_manage AND p_status IS DISTINCT FROM 'left' THEN
    RAISE EXCEPTION 'Host or floor management access required.' USING errcode='42501';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('waiting','seated','left') THEN
    RAISE EXCEPTION 'Choose a valid status.';
  END IF;
  UPDATE public.walkin_entries
  SET status=p_status, version=version+1, changed_by=auth.uid(), changed_at=now()
  WHERE id=p_id AND location_id=p_location_id AND version=p_version
    AND (can_manage OR status='waiting');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This guest changed. Refresh the list.';
  END IF;
END; $$;

REVOKE ALL ON FUNCTION public.walkin_status(uuid,uuid,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.walkin_status(uuid,uuid,integer,text) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;

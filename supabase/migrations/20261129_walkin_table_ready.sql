BEGIN;

CREATE TABLE IF NOT EXISTS public.walkin_table_offers (
  walkin_id uuid PRIMARY KEY REFERENCES public.walkin_entries(id) ON DELETE CASCADE,
  entry_version integer NOT NULL,
  token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  expires_at timestamptz,
  response text CHECK (response IN ('confirmed','canceled'))
);
ALTER TABLE public.walkin_table_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.walkin_table_offers FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.walkin_table_offer_prepare(p_location_id uuid, p_id uuid, p_version integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE entry public.walkin_entries; offer public.walkin_table_offers;
BEGIN
  IF public.walkin_can_manage(p_location_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Host or floor management access required.' USING errcode='42501';
  END IF;
  SELECT * INTO entry FROM public.walkin_entries
    WHERE id=p_id AND location_id=p_location_id FOR UPDATE;
  IF NOT FOUND OR entry.status<>'waiting' OR entry.version IS DISTINCT FROM p_version
    OR entry.business_date<>((now() AT TIME ZONE 'America/Chicago')-interval '4 hours')::date THEN
    RAISE EXCEPTION 'This guest is no longer on the current waitlist. Refresh and try again.';
  END IF;
  IF entry.phone !~ '^[+0-9().[:space:]-]+$'
     OR length(regexp_replace(entry.phone,'[^0-9]','','g')) NOT BETWEEN 7 AND 15 THEN
    RAISE EXCEPTION 'A valid phone number is required.';
  END IF;
  SELECT * INTO offer FROM public.walkin_table_offers WHERE walkin_id=p_id;
  IF FOUND AND offer.entry_version=entry.version
    AND (offer.expires_at IS NULL OR offer.expires_at>clock_timestamp()) THEN
    RETURN offer.token;
  END IF;
  INSERT INTO public.walkin_table_offers(walkin_id,entry_version) VALUES(p_id,entry.version)
  ON CONFLICT(walkin_id) DO UPDATE SET
    entry_version=excluded.entry_version,token=excluded.token,expires_at=NULL,response=NULL
  RETURNING token INTO offer.token;
  RETURN offer.token;
END; $$;

CREATE OR REPLACE FUNCTION public.walkin_table_offer_start(p_location_id uuid, p_token uuid)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE entry public.walkin_entries; deadline timestamptz;
BEGIN
  IF public.walkin_can_manage(p_location_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Host or floor management access required.' USING errcode='42501';
  END IF;
  SELECT e.* INTO entry FROM public.walkin_entries e
    JOIN public.walkin_table_offers o ON o.walkin_id=e.id
    WHERE e.location_id=p_location_id AND o.token=p_token FOR UPDATE OF e;
  IF NOT FOUND OR entry.status<>'waiting' THEN RAISE EXCEPTION 'This table offer is unavailable.'; END IF;
  UPDATE public.walkin_table_offers SET expires_at=coalesce(expires_at,clock_timestamp()+interval '5 minutes')
    WHERE walkin_id=entry.id AND token=p_token AND entry_version=entry.version
      AND (expires_at IS NULL OR expires_at>clock_timestamp()) RETURNING expires_at INTO deadline;
  IF NOT FOUND THEN RAISE EXCEPTION 'This offer is unavailable or expired. Generate a new text.'; END IF;
  RETURN deadline;
END; $$;

CREATE OR REPLACE FUNCTION public.walkin_table_offer_states(p_location_id uuid, p_day date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF public.walkin_can_manage(p_location_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Host or floor management access required.' USING errcode='42501';
  END IF;
  RETURN coalesce((SELECT jsonb_object_agg(e.id,jsonb_build_object(
    'expires_at',o.expires_at,'response',o.response
  )) FROM public.walkin_entries e JOIN public.walkin_table_offers o ON o.walkin_id=e.id
  WHERE e.location_id=p_location_id AND e.business_date=p_day
    AND (o.entry_version=e.version OR (o.response='canceled' AND e.status='left' AND e.version=o.entry_version+1))), '{}'::jsonb);
END; $$;

CREATE OR REPLACE FUNCTION public.walkin_guest_table_offer(p_token uuid, p_response text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE entry public.walkin_entries; offer public.walkin_table_offers; result text;
BEGIN
  IF p_response IS NOT NULL AND p_response NOT IN ('confirmed','canceled') THEN
    RAISE EXCEPTION 'Choose confirm or cancel.';
  END IF;
  SELECT e.* INTO entry FROM public.walkin_entries e
    JOIN public.walkin_table_offers o ON o.walkin_id=e.id
    WHERE o.token=p_token FOR UPDATE OF e;
  SELECT * INTO offer FROM public.walkin_table_offers WHERE walkin_id=entry.id AND token=p_token;
  IF NOT FOUND THEN result:='unavailable';
  ELSIF offer.response='canceled' AND entry.status='left' AND entry.version=offer.entry_version+1 THEN result:='canceled';
  ELSIF entry.status<>'waiting' OR entry.version<>offer.entry_version THEN result:='unavailable';
  ELSIF offer.expires_at IS NULL THEN result:='preparing';
  ELSIF offer.expires_at<=clock_timestamp() THEN result:='expired';
  ELSIF p_response IS NULL THEN result:=coalesce(offer.response,'ready');
  ELSE
    UPDATE public.walkin_table_offers SET response=p_response WHERE walkin_id=entry.id;
    IF p_response='canceled' THEN
      UPDATE public.walkin_entries SET status='left',version=version+1,changed_by=NULL,changed_at=clock_timestamp()
        WHERE id=entry.id;
    END IF;
    result:=p_response;
  END IF;
  RETURN jsonb_build_object('state',result,'expires_at',offer.expires_at);
END; $$;

REVOKE ALL ON FUNCTION public.walkin_table_offer_prepare(uuid,uuid,integer),
 public.walkin_table_offer_start(uuid,uuid), public.walkin_table_offer_states(uuid,date),
 public.walkin_guest_table_offer(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.walkin_table_offer_prepare(uuid,uuid,integer),
 public.walkin_table_offer_start(uuid,uuid), public.walkin_table_offer_states(uuid,date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.walkin_guest_table_offer(uuid,text) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;

BEGIN;
CREATE SCHEMA IF NOT EXISTS reservation_agent_private;
REVOKE ALL ON SCHEMA reservation_agent_private FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS reservation_agent_private.activity(
 location_id uuid NOT NULL,
 source text NOT NULL CHECK(source IN ('Host','Guest form')),
 inquiry_id text NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('Needs staff','Booked · pending confirmation','Booked · needs staff','Booked · needs link','Booked · link sent')),
 reason text NOT NULL CHECK(length(reason)<=500),
 reservation_id uuid,
 actor uuid NOT NULL,
 send_claimed_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(location_id,source,inquiry_id)
);
ALTER TABLE reservation_agent_private.activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON reservation_agent_private.activity FROM PUBLIC,anon,authenticated;
-- Only staff with the existing location-scoped inbox permission may see agent results.
CREATE OR REPLACE FUNCTION public.reservation_agent_activity(p_location uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR public.closeout_is_member(p_location) IS NOT TRUE OR
    public.app_access_allowed(p_location,'guests','inbox') IS NOT TRUE THEN
   RAISE EXCEPTION 'Staff inquiry access required.' USING errcode='42501';
 END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.updated_at DESC),'[]'::jsonb) FROM
 (SELECT source,inquiry_id,outcome,reason,reservation_id,updated_at
  FROM reservation_agent_private.activity WHERE location_id=p_location ORDER BY updated_at DESC LIMIT 200) a);
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_activity(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_activity(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.reservation_agent_record(p_location uuid,p_source text,p_inquiry text,p_outcome text,p_reason text,p_reservation uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM public.reservation_confirmation_access(p_location);
 IF p_source NOT IN ('Host','Guest form') OR nullif(btrim(p_inquiry),'') IS NULL OR length(p_inquiry)>200 OR
    p_outcome NOT IN ('Needs staff','Booked · pending confirmation','Booked · needs staff','Booked · needs link','Booked · link sent') OR
    nullif(btrim(p_reason),'') IS NULL OR length(p_reason)>500 THEN RAISE EXCEPTION 'Invalid agent activity.'; END IF;
 IF p_reservation IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM inquiry_booking_private.links WHERE location_id=p_location AND source=p_source
   AND inquiry_id=p_inquiry AND reservation_id=p_reservation) THEN RAISE EXCEPTION 'Reservation link unavailable.'; END IF;
 INSERT INTO reservation_agent_private.activity(location_id,source,inquiry_id,outcome,reason,reservation_id,actor)
 VALUES(p_location,p_source,p_inquiry,p_outcome,p_reason,p_reservation,auth.uid())
 ON CONFLICT(location_id,source,inquiry_id) DO UPDATE SET
 outcome=excluded.outcome,reason=excluded.reason,reservation_id=coalesce(excluded.reservation_id,reservation_agent_private.activity.reservation_id),actor=excluded.actor,updated_at=clock_timestamp();
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_record(uuid,text,text,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_record(uuid,text,text,text,text,uuid) TO authenticated;

-- Claim only once, before link creation. An uncertain provider result is never automatically retried.
CREATE OR REPLACE FUNCTION public.reservation_agent_claim_send(p_location uuid,p_inquiry text,p_reservation uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM public.reservation_confirmation_access(p_location);
 UPDATE reservation_agent_private.activity a SET send_claimed_at=clock_timestamp()
 WHERE a.location_id=p_location AND a.source='Guest form' AND a.inquiry_id=p_inquiry
 AND a.reservation_id=p_reservation AND a.send_claimed_at IS NULL
 AND a.outcome='Booked · pending confirmation'
 AND EXISTS(SELECT 1 FROM inquiry_booking_private.links l WHERE l.location_id=p_location
   AND l.source='Guest form' AND l.inquiry_id=p_inquiry AND l.reservation_id=p_reservation);
 RETURN FOUND;
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_claim_send(uuid,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_claim_send(uuid,text,uuid) TO authenticated;

-- This wrapper preserves the production fingerprint/capacity save, and adds agent-specific
-- constraints inside its transaction rather than relying only on the browser's checks.
CREATE OR REPLACE FUNCTION public.reservation_agent_book(
 p_location uuid,p_source text,p_inquiry text,p_request uuid,p_values jsonb,
 p_fingerprint text,p_tables jsonb,p_duration int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE h public.reservation_inquiries%rowtype;answer jsonb;rid uuid;day date;v_name text;v_phone text;v_email text;party int;cap jsonb;starts numeric;
BEGIN
 PERFORM public.reservation_confirmation_access(p_location);
 IF p_source NOT IN ('Host','Guest form') OR nullif(btrim(p_inquiry),'') IS NULL OR length(p_inquiry)>200 OR
  p_request IS NULL OR jsonb_typeof(p_values) IS DISTINCT FROM 'object' OR jsonb_typeof(p_tables) IS DISTINCT FROM 'array' OR
  jsonb_array_length(p_tables)<1 OR coalesce(p_values->>'notes','') NOT LIKE 'Reservation agent · automated capacity review%' THEN
   RAISE EXCEPTION 'Invalid agent booking request.';
 END IF;
 day:=(p_values->>'reservation_date')::date;party:=(p_values->>'party_size')::int;
 v_name:=btrim(p_values->>'guest_name');v_phone:=btrim(p_values->>'phone');v_email:=lower(btrim(coalesce(p_values->>'email','')));
 IF party IS NULL OR party NOT BETWEEN 1 AND 15 OR day IS NULL OR day<(now() AT TIME ZONE 'America/Chicago')::date OR
    nullif(v_name,'') IS NULL OR length(regexp_replace(coalesce(v_phone,''),'[^0-9]','','g'))<7 THEN
    RAISE EXCEPTION 'Only complete, traditional future reservation requests can be automatically booked.'; END IF;
 PERFORM set_config('lock_timeout','5s',true);
 LOCK TABLE public.reservations,public.inquiry_archives IN SHARE ROW EXCLUSIVE MODE;
 IF EXISTS(SELECT 1 FROM public.inquiry_archives WHERE location_id=p_location AND source=p_source AND inquiry_id=p_inquiry) THEN
  RAISE EXCEPTION 'Inquiry was archived; staff review required.'; END IF;
 IF EXISTS(SELECT 1 FROM inquiry_booking_private.links WHERE location_id=p_location AND source=p_source AND inquiry_id=p_inquiry) THEN
  RAISE EXCEPTION 'Inquiry already linked; refresh before acting.'; END IF;
 IF p_source='Host' THEN
  SELECT * INTO h FROM public.reservation_inquiries WHERE location_id=p_location AND id::text=p_inquiry FOR UPDATE;
  IF NOT FOUND OR h.inquiry_type<>'table_seating' OR lower(replace(h.status,' ','_')) NOT IN ('new','ready_for_review') OR
   h.party_size IS DISTINCT FROM party OR h.preferred_date IS DISTINCT FROM day OR h.preferred_time IS DISTINCT FROM (p_values->>'reservation_time')::time OR
   btrim(h.guest_name) IS DISTINCT FROM v_name OR btrim(h.phone) IS DISTINCT FROM v_phone OR lower(btrim(coalesce(h.email,''))) IS DISTINCT FROM v_email THEN
   RAISE EXCEPTION 'Host inquiry changed or is not a traditional booking.'; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.reservations r WHERE r.location_id=p_location AND r.reservation_date=day AND
   (right(regexp_replace(coalesce(r.phone,''),'[^0-9]','','g'),10)=right(regexp_replace(v_phone,'[^0-9]','','g'),10)
     OR (v_email<>'' AND lower(btrim(r.email))=v_email))) THEN RAISE EXCEPTION 'Possible duplicate reservation for this contact.'; END IF;
 cap:=public.reservation_capacity_load(p_location,day);
 IF cap->>'fingerprint' IS DISTINCT FROM p_fingerprint OR coalesce((cap->>'configured')::boolean,false) IS NOT TRUE
  OR coalesce((cap->'config'->>'closed')::boolean,false) OR p_duration IS DISTINCT FROM (cap->'config'->>'duration')::int THEN
   RAISE EXCEPTION 'Availability changed or service settings are unavailable.'; END IF;
 SELECT (x->>'value')::numeric INTO starts FROM jsonb_array_elements(cap->'slots') x
 WHERE to_char(to_timestamp((x->>'value')::numeric*60) AT TIME ZONE 'America/Chicago','HH24:MI')=to_char((p_values->>'reservation_time')::time,'HH24:MI') LIMIT 1;
 IF starts IS NULL OR starts<(cap->>'now')::numeric OR starts+p_duration+(cap->'config'->>'buffer')::int>(cap->>'close')::numeric THEN
   RAISE EXCEPTION 'The full dining/reset window does not fit service hours.'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(cap->'bookings') b WHERE
  b->>'start' IS NULL OR b->>'end' IS NULL OR
  (starts<(b->>'end')::numeric+(cap->'config'->>'buffer')::int AND (b->>'start')::numeric<starts+p_duration+(cap->'config'->>'buffer')::int
  AND jsonb_array_length(coalesce(b->'tableIds','[]'::jsonb))=0)) THEN RAISE EXCEPTION 'Overlapping party requires staff table review.'; END IF;
 answer:=public.reservation_save_verified(p_location,p_request,p_values,p_fingerprint,jsonb_build_object('candidate',p_tables,'_arrival_only',true),p_duration,p_source,p_inquiry);
 rid:=(answer->>'reservation_id')::uuid;
 IF rid IS NULL OR coalesce((answer->>'matched_existing')::boolean,false) OR coalesce((answer->>'already_linked')::boolean,false)
 THEN RAISE EXCEPTION 'A new verified agent booking was not created.'; END IF;
 PERFORM public.reservation_agent_record(p_location,p_source,p_inquiry,'Booked · pending confirmation','Capacity verified. Guest response and any required card are pending.',rid);
 RETURN answer;
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_book(uuid,text,text,uuid,jsonb,text,jsonb,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_book(uuid,text,text,uuid,jsonb,text,jsonb,int) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;

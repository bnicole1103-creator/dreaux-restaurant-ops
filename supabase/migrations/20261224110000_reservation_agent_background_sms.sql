BEGIN;
ALTER TABLE reservation_agent_private.background_runtime ADD COLUMN IF NOT EXISTS sms_health jsonb;
ALTER TABLE reservation_agent_private.background_runtime ADD COLUMN IF NOT EXISTS sms_checked_at timestamptz;
-- Service-only health write. Never store any Twilio SID, token, phone, or response body.
CREATE OR REPLACE FUNCTION public.reservation_agent_background_sms_health(p_state jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old reservation_agent_private.background_runtime%rowtype;
BEGIN
 PERFORM reservation_agent_private.require_worker();
 IF p_state IS NOT NULL THEN
  IF jsonb_typeof(p_state) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid health'; END IF;
  INSERT INTO reservation_agent_private.background_runtime(singleton,sms_health,sms_checked_at)
  VALUES(true,jsonb_build_object('account',p_state->'account','auth',p_state->'auth','service',p_state->'service',
    'provider',p_state->'provider','sender',p_state->'sender','enabled',p_state->'legacyEnabled',
    'ready',coalesce(p_state->'credentials'='true'::jsonb AND p_state->'provider'='true'::jsonb AND p_state->'sender'='true'::jsonb AND p_state->'legacyEnabled'='true'::jsonb,false)),clock_timestamp())
  ON CONFLICT(singleton) DO UPDATE SET sms_health=excluded.sms_health,sms_checked_at=excluded.sms_checked_at;
 END IF;
 SELECT * INTO old FROM reservation_agent_private.background_runtime WHERE singleton;
 RETURN jsonb_build_object('health',old.sms_health,'checked_at',old.sms_checked_at,'due',old.sms_checked_at IS NULL OR old.sms_checked_at<clock_timestamp()-interval '10 minutes');
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_background_sms_health(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_background_sms_health(jsonb) TO service_role;
-- The booking agent may issue a single new link and reserve an SMS attempt atomically.
-- Only the Edge worker can submit consent evidence retrieved directly from the original guest form.
CREATE OR REPLACE FUNCTION public.reservation_agent_background_sms_prepare(p_location uuid,p_lease uuid,p_inquiry text,p_reservation uuid,p_consent jsonb,p_source_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s reservation_agent_private.background_settings%rowtype; r public.reservations%rowtype;
 a reservation_agent_private.activity%rowtype; src jsonb; n text;contact jsonb;token text;expiry timestamptz;pid uuid;lid uuid;aid uuid;
 body text;card boolean; disclosure text:='JusTini''s New Orleans may send one text with your reservation confirmation link. Messaging is optional and is not required to book. Message and data rates may apply. Reply STOP to opt out or HELP for help. Privacy and messaging terms: https://justinis-nola.vercel.app/privacy';
 consent_disclosure text:='I agree to receive texts from JusTini’s New Orleans about this reservation request, including a confirmation link if a reservation is available. Message and data rates may apply. Reply STOP to opt out or HELP for help. This is optional.';
BEGIN
 s:=reservation_agent_private.require_lease(p_location,p_lease);
 IF NOT EXISTS(SELECT 1 FROM reservation_agent_private.background_runtime WHERE singleton AND sms_health->'ready'='true'::jsonb AND sms_checked_at>clock_timestamp()-interval '20 minutes') THEN RAISE EXCEPTION 'Automatic messaging is not verified.'; END IF;
 IF p_inquiry !~ '^[a-fA-F0-9-]{36}$' OR jsonb_typeof(p_consent) IS DISTINCT FROM 'object'
 OR p_consent->'optedIn' IS DISTINCT FROM 'true'::jsonb OR p_consent->>'version' IS DISTINCT FROM '2026-11-20-inquiry-text-v1'
 OR p_consent->>'disclosure' IS DISTINCT FROM consent_disclosure OR coalesce(p_consent->>'recordedAt','') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
 OR (p_consent->>'recordedAt')::timestamptz>clock_timestamp() THEN RAISE EXCEPTION 'Written guest consent is not verified.'; END IF;
 SELECT * INTO r FROM public.reservations WHERE location_id=p_location AND id=p_reservation FOR UPDATE;
 IF NOT FOUND OR r.status<>'booked' OR to_jsonb(r)->>'deleted_at' IS NOT NULL OR r.external_reservation_id IS DISTINCT FROM 'inquiry:Guest form:'||p_inquiry
 OR coalesce(r.notes,'') NOT LIKE 'Reservation agent · automated capacity review%' THEN RAISE EXCEPTION 'Active background reservation unavailable.'; END IF;
 SELECT * INTO a FROM reservation_agent_private.activity WHERE location_id=p_location AND source='Guest form' AND inquiry_id=p_inquiry AND reservation_id=p_reservation FOR UPDATE;
 IF NOT FOUND OR a.performed_by<>'background_agent' OR a.outcome<>'Booked · needs link' OR a.send_claimed_at IS NOT NULL OR a.updated_at<clock_timestamp()-interval '5 minutes' THEN RAISE EXCEPTION 'New unclaimed agent booking required.'; END IF;
 SELECT source_snapshot INTO src FROM inquiry_booking_private.links WHERE location_id=p_location AND source='Guest form' AND inquiry_id=p_inquiry AND reservation_id=p_reservation;
 IF NOT FOUND OR (src->>'reservation_date')::date IS DISTINCT FROM r.reservation_date OR (src->>'reservation_time')::time IS DISTINCT FROM r.reservation_time
 OR (src->>'party_size')::int IS DISTINCT FROM r.party_size OR src->>'guest_name' IS DISTINCT FROM r.guest_name OR src->>'phone' IS DISTINCT FROM r.phone
 OR lower(btrim(coalesce(src->>'email',''))) IS DISTINCT FROM lower(btrim(coalesce(r.email,''))) THEN RAISE EXCEPTION 'Booking changed; staff must review.'; END IF;
 n:=reservation_consent_private.sms_phone(r.phone);
 IF n !~ '^\+1[0-9]{10}$' OR n IS DISTINCT FROM reservation_consent_private.sms_phone(p_consent->>'phone') OR n IS DISTINCT FROM reservation_consent_private.sms_phone(p_source_phone) THEN RAISE EXCEPTION 'Guest consent phone does not match.'; END IF;
 IF EXISTS(SELECT 1 FROM reservation_consent_private.links WHERE reservation_id=p_reservation)
 OR EXISTS(SELECT 1 FROM reservation_consent_private.link_sms WHERE reservation_id=p_reservation) THEN RAISE EXCEPTION 'Existing confirmation or attempt; staff must review.'; END IF;
 contact:=public.reservation_policy_contact();
 IF contact->'ready' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Approved public support contact required.'; END IF;
 expiry:=least(now()+interval '7 days',(r.reservation_date+r.reservation_time::time) AT TIME ZONE 'America/Chicago');
 IF expiry IS NULL OR expiry<=now() THEN RAISE EXCEPTION 'Booking has expired.'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('house-policy:'||p_location::text,0));
 SELECT policy_id INTO pid FROM reservation_consent_private.house_policy_current WHERE location_id=p_location;
 IF pid IS NULL THEN RAISE EXCEPTION 'Published house rules required.'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('reservation-link-sms:'||p_location::text||':'||n,0));
 IF EXISTS(SELECT 1 FROM reservation_consent_private.sms_blocks WHERE location_id=p_location AND destination=n)
 OR EXISTS(SELECT 1 FROM reservation_consent_private.link_sms WHERE location_id=p_location AND destination=n AND (status IN ('sending','unknown') OR created_at>now()-interval '15 minutes'))
 OR (SELECT count(*) FROM reservation_consent_private.link_sms WHERE location_id=p_location AND destination=n AND created_at>now()-interval '24 hours')>=5 THEN RAISE EXCEPTION 'Messaging opt-out, attempt or rate limit prevents automatic text.'; END IF;
 card:=r.party_size>=5 AND EXISTS(SELECT 1 FROM reservation_consent_private.square_live_locations WHERE location_id=p_location AND enabled)
 AND NOT EXISTS(SELECT 1 FROM reservation_consent_private.square_live_cards WHERE reservation_id=p_reservation AND (authorized_date,authorized_time,authorized_guests)=(r.reservation_date,r.reservation_time,r.party_size));
 token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 body:='JusTini’s New Orleans: Please review and confirm your reservation here:'||E'\n'||'https://justinis-nola.vercel.app/reservation-confirmation#token='||token||
 CASE WHEN card THEN E'\n\nFor parties of 5 or more, your booking isn’t complete until you add a card on file and tap Confirm. There’s no charge at booking.' ELSE '' END||
 E'\nReply STOP to opt out or HELP for help. Msg & data rates may apply.';
 INSERT INTO reservation_consent_private.links(token_hash,reservation_id,snapshot,created_by,expires_at,consent_version)
 VALUES(encode(sha256(convert_to(token,'UTF8')),'hex'),p_reservation,public.reservation_consent_snapshot(p_reservation),s.authorizer,expiry,'2026-11-06-reservation-sms-v2') RETURNING id INTO lid;
 INSERT INTO reservation_consent_private.link_house_policy(link_id,policy_id) VALUES(lid,pid);
 INSERT INTO reservation_consent_private.link_sms(link_id,reservation_id,location_id,destination,requested_by,method,note,disclosure_version,disclosure,body_hash)
 VALUES(lid,p_reservation,p_location,n,s.authorizer,'written','Background agent · guest form '||p_inquiry||' · explicitly opted in '||(p_consent->>'recordedAt')||' · 2026-11-20-inquiry-text-v1','2026-11-12-one-link-v1',disclosure,encode(sha256(convert_to(body,'UTF8')),'hex')) RETURNING id INTO aid;
 UPDATE reservation_agent_private.activity SET send_claimed_at=clock_timestamp(),updated_at=clock_timestamp(),reason='Background agent claimed one text attempt; check messaging history before retrying.' WHERE location_id=p_location AND source='Guest form' AND inquiry_id=p_inquiry;
 RETURN jsonb_build_object('attempt_id',aid,'destination',n,'body',body);
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_background_sms_prepare(uuid,uuid,text,uuid,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_background_sms_prepare(uuid,uuid,text,uuid,jsonb,text) TO service_role;

-- Recheck pause, active reservation, consent link validity, and suppression immediately before provider call.
CREATE OR REPLACE FUNCTION public.reservation_agent_background_sms_validate(p_location uuid,p_lease uuid,p_attempt uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM reservation_agent_private.require_lease(p_location,p_lease);
 RETURN EXISTS(SELECT 1 FROM reservation_consent_private.link_sms m
 JOIN reservation_consent_private.links l ON l.id=m.link_id
 JOIN public.reservations r ON r.id=m.reservation_id AND r.location_id=p_location
 JOIN reservation_agent_private.activity a ON a.location_id=p_location AND a.reservation_id=r.id AND a.source='Guest form' AND a.performed_by='background_agent' AND a.send_claimed_at IS NOT NULL
 WHERE m.id=p_attempt AND m.location_id=p_location AND m.status='sending' AND r.status='booked' AND l.revoked_at IS NULL AND l.expires_at>now() AND l.snapshot=public.reservation_consent_snapshot(r.id)
 AND NOT EXISTS(SELECT 1 FROM reservation_consent_private.sms_blocks b WHERE b.location_id=p_location AND b.destination=m.destination));
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_background_sms_validate(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_background_sms_validate(uuid,uuid,uuid) TO service_role;

-- Finish is allowed after a pause to record the result of an in-flight request; it never sends/retries.
CREATE OR REPLACE FUNCTION public.reservation_agent_background_sms_finish(p_location uuid,p_attempt uuid,p_status text,p_provider text DEFAULT NULL,p_error text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m reservation_consent_private.link_sms%rowtype; a reservation_agent_private.activity%rowtype; valid boolean;
BEGIN
 PERFORM reservation_agent_private.require_worker();
 IF p_status IS NULL OR p_status NOT IN ('accepted','failed','unknown','canceled') OR (p_status='accepted' AND coalesce(p_provider,'') !~ '^(SM|MM)[a-fA-F0-9]{32}$') THEN RAISE EXCEPTION 'Invalid provider result.'; END IF;
 SELECT * INTO m FROM reservation_consent_private.link_sms WHERE id=p_attempt AND location_id=p_location AND status='sending' FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO a FROM reservation_agent_private.activity WHERE location_id=p_location AND reservation_id=m.reservation_id AND source='Guest form' AND performed_by='background_agent' AND send_claimed_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND OR m.note NOT LIKE 'Background agent · guest form %' THEN RAISE EXCEPTION 'Background attempt unavailable.'; END IF;
 PERFORM public.reservation_link_sms_finish(p_attempt,p_status,p_provider,left(p_error,50));
 IF p_status='accepted' THEN
  UPDATE reservation_consent_private.links l SET sent_at=coalesce(l.sent_at,clock_timestamp()),sent_by=coalesce(l.sent_by,a.actor)
  WHERE id=m.link_id AND revoked_at IS NULL AND expires_at>now() AND snapshot=public.reservation_consent_snapshot(m.reservation_id);
  valid:=FOUND;
 END IF;
 UPDATE reservation_agent_private.activity SET outcome=CASE WHEN p_status='accepted' AND valid THEN 'Booked · link sent' ELSE 'Booked · needs staff' END,
 reason=CASE WHEN p_status='accepted' AND valid THEN 'Text provider accepted the one-time confirmation/card link. Guest confirmation and any required card remain pending.'
 WHEN p_status='accepted' THEN 'Provider accepted text but booking/link changed; check the current booking and delivery history.'
 WHEN p_status='unknown' THEN 'Text outcome unknown; check provider history before sending again.'
 WHEN p_status='canceled' THEN 'Text canceled before provider call; staff review the existing link.'
 ELSE 'Provider rejected the confirmation text; check delivery history before retrying.' END,updated_at=clock_timestamp()
 WHERE location_id=p_location AND source='Guest form' AND inquiry_id=a.inquiry_id;
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_background_sms_finish(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_background_sms_finish(uuid,uuid,text,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;

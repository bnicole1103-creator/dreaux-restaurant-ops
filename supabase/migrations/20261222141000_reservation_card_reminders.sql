BEGIN;
CREATE OR REPLACE FUNCTION public.reservation_confirmation_summaries(p_location uuid,p_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM public.reservation_staff_confirmation_access(p_location);
 IF p_ids IS NULL OR cardinality(p_ids)>250 THEN RAISE EXCEPTION 'Choose at most 250 reservations.';END IF;
 RETURN coalesce((SELECT jsonb_object_agg(r.id,jsonb_build_object(
 'link_id',CASE WHEN l.revoked_at IS NULL AND l.snapshot=public.reservation_consent_snapshot(r.id) THEN l.id END,
 'link_sent_at',l.sent_at,
 'square_card_required',coalesce(s.enabled AND r.party_size>=5,false),
 'square_card_saved',c.reservation_id IS NOT NULL,
 'confirmation_open',coalesce((r.reservation_date+r.reservation_time::time) AT TIME ZONE 'America/Chicago'>now(),false),
 'booking_confirmed',coalesce(l.booking_confirmed,false),'responded_at',l.responded_at,'expires_at',l.expires_at,
 'valid',coalesce(l.revoked_at IS NULL AND l.expires_at>now() AND l.snapshot=public.reservation_consent_snapshot(r.id),false),
 'confirmation_current',coalesce(l.revoked_at IS NULL AND l.responded_at IS NOT NULL AND l.booking_confirmed
   AND a.booking_snapshot=reservation_consent_private.house_snapshot(to_jsonb(r)),false)
 )) FROM public.reservations r
 LEFT JOIN LATERAL (SELECT * FROM reservation_consent_private.links WHERE reservation_id=r.id ORDER BY created_at DESC,id DESC LIMIT 1) l ON true
 LEFT JOIN reservation_consent_private.square_live_locations s ON s.location_id=r.location_id
 LEFT JOIN reservation_consent_private.square_live_cards c ON c.reservation_id=r.id
   AND (c.authorized_date,c.authorized_time,c.authorized_guests)=(r.reservation_date,r.reservation_time,r.party_size)
 LEFT JOIN reservation_consent_private.house_acceptances a ON a.link_id=l.id
 WHERE r.location_id=p_location AND r.id=ANY(p_ids)),'{}'::jsonb);
END;$$;

CREATE FUNCTION public.reservation_staff_card_reminder_link(p_location uuid,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE booking public.reservations%ROWTYPE;
BEGIN
 PERFORM public.reservation_staff_confirmation_access(p_location);
 SELECT * INTO booking FROM public.reservations WHERE location_id=p_location AND id=p_id FOR UPDATE;
 IF NOT FOUND OR booking.party_size IS NULL OR booking.party_size<5 OR NOT EXISTS (
   SELECT 1 FROM reservation_consent_private.square_live_locations WHERE location_id=p_location AND enabled
 ) THEN RAISE EXCEPTION 'This booking does not require a card.'; END IF;
 IF EXISTS (
  SELECT 1 FROM reservation_consent_private.square_live_cards c
  WHERE c.reservation_id=p_id AND (c.authorized_date,c.authorized_time,c.authorized_guests)
    =(booking.reservation_date,booking.reservation_time,booking.party_size)
 ) THEN RAISE EXCEPTION 'This guest already added a card.'; END IF;
 IF EXISTS (
  SELECT 1 FROM reservation_consent_private.links l JOIN reservation_consent_private.house_acceptances a ON a.link_id=l.id
  WHERE l.reservation_id=p_id AND l.revoked_at IS NULL AND l.booking_confirmed
    AND a.booking_snapshot=reservation_consent_private.house_snapshot(to_jsonb(booking))
 ) THEN RAISE EXCEPTION 'This reservation is already confirmed.'; END IF;
 RETURN public.reservation_staff_link_create(p_id);
END;
$$;
REVOKE ALL ON FUNCTION public.reservation_staff_card_reminder_link(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_staff_card_reminder_link(uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;

BEGIN;

CREATE TABLE reservation_consent_private.square_live_locations (
  location_id uuid PRIMARY KEY REFERENCES public.locations(id),
  enabled boolean NOT NULL DEFAULT false
);
REVOKE ALL ON reservation_consent_private.square_live_locations FROM PUBLIC,anon,authenticated;

CREATE TABLE IF NOT EXISTS reservation_consent_private.square_live_cards (
  reservation_id uuid PRIMARY KEY REFERENCES public.reservations(id) ON DELETE CASCADE,
  square_card_id text NOT NULL,
  square_customer_id text NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  authorized_date date NOT NULL,
  authorized_time time NOT NULL,
  authorized_guests integer NOT NULL,
  consent_version text NOT NULL,
  confirmed_at timestamptz
);

REVOKE ALL ON reservation_consent_private.square_live_cards FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.reservation_square_live_card(
  p_token text,
  p_card_id text DEFAULT NULL,
  p_customer_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  booking public.reservations%ROWTYPE;
  info jsonb;
  saved boolean;
BEGIN
  SELECT r.* INTO booking
  FROM public.reservations r
  JOIN reservation_consent_private.links l ON l.reservation_id=r.id
  WHERE l.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex')
  FOR UPDATE OF r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reservation unavailable.'; END IF;
  info:=public.reservation_guest_link_load(p_token);
  IF NOT EXISTS (SELECT 1 FROM reservation_consent_private.square_live_locations
      WHERE location_id=booking.location_id AND enabled)
     OR booking.party_size < 5 OR info->'house_rules' IS NULL OR info->'house_rules'='null'::jsonb
     OR lower(coalesce(booking.status,'')) NOT IN ('booked','confirmed')
     OR (booking.reservation_date+booking.reservation_time::time) AT TIME ZONE 'America/Chicago' <= clock_timestamp()
  THEN RAISE EXCEPTION 'This reservation cannot use the Square card authorization.'; END IF;
  IF p_card_id IS NOT NULL AND p_customer_id IS NOT NULL THEN
    INSERT INTO reservation_consent_private.square_live_cards AS existing
      (reservation_id,square_card_id,square_customer_id,authorized_date,authorized_time,authorized_guests,consent_version)
    VALUES (booking.id,p_card_id,p_customer_id,booking.reservation_date,booking.reservation_time,booking.party_size,'attendance-fee-v1')
    ON CONFLICT (reservation_id) DO UPDATE SET square_card_id=EXCLUDED.square_card_id,
      square_customer_id=EXCLUDED.square_customer_id, authorized_date=EXCLUDED.authorized_date,
      authorized_time=EXCLUDED.authorized_time, authorized_guests=EXCLUDED.authorized_guests,
      consent_version=EXCLUDED.consent_version,saved_at=clock_timestamp(),confirmed_at=NULL
    WHERE (existing.authorized_date,existing.authorized_time,existing.authorized_guests)
       IS DISTINCT FROM (EXCLUDED.authorized_date,EXCLUDED.authorized_time,EXCLUDED.authorized_guests)
    RETURNING square_card_id=p_card_id INTO saved;
    RETURN jsonb_build_object('saved',true,'accepted_card',coalesce(saved,false),
      'duplicate_other_card',EXISTS(SELECT 1 FROM reservation_consent_private.square_live_cards c
        WHERE c.reservation_id=booking.id AND c.square_card_id<>p_card_id));
  END IF;
  SELECT EXISTS (SELECT 1 FROM reservation_consent_private.square_live_cards c
                 WHERE c.reservation_id=booking.id AND c.authorized_date=booking.reservation_date
                   AND c.authorized_time=booking.reservation_time AND c.authorized_guests=booking.party_size) INTO saved;
  RETURN jsonb_build_object('reservation_id',booking.id,'saved',saved);
END; $$;

REVOKE ALL ON FUNCTION public.reservation_square_live_card(text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_square_live_card(text,text,text) TO service_role;


CREATE TABLE reservation_consent_private.square_live_fees (
  reservation_id uuid PRIMARY KEY REFERENCES public.reservations(id),
  idempotency_key uuid NOT NULL DEFAULT gen_random_uuid(),
  baseline integer NOT NULL,
  arrivals integer NOT NULL,
  amount integer NOT NULL CHECK (amount>0),
  requested_by uuid NOT NULL,
  square_card_id text NOT NULL,
  square_customer_id text NOT NULL,
  payment_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON reservation_consent_private.square_live_fees FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.reservation_square_live_fee(
 p_location uuid,p_reservation uuid,p_actor uuid,p_action text,p_arrivals integer DEFAULT NULL,
 p_expected_amount integer DEFAULT NULL,p_payment_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  booking public.reservations%ROWTYPE;
  fee reservation_consent_private.square_live_fees%ROWTYPE;
  card reservation_consent_private.square_live_cards%ROWTYPE;
  starts timestamptz;
  cutoff timestamptz;
  baseline integer;
  amount integer;
BEGIN
  SELECT * INTO booking FROM public.reservations WHERE id=p_reservation AND location_id=p_location FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reservation unavailable.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM reservation_consent_private.square_live_locations WHERE location_id=p_location AND enabled)
  THEN RETURN jsonb_build_object('available',false,'reason','Live reservation fees are disabled for this location.'); END IF;
  SELECT * INTO card FROM reservation_consent_private.square_live_cards WHERE reservation_id=p_reservation;
  IF NOT FOUND THEN RETURN jsonb_build_object('available',false,'reason','No authorized live Square card on file.'); END IF;
  IF card.confirmed_at IS NULL OR card.consent_version <> 'attendance-fee-v1'
  THEN RETURN jsonb_build_object('available',false,'reason','The guest has not confirmed the card and fee policy.'); END IF;
  SELECT * INTO fee FROM reservation_consent_private.square_live_fees WHERE reservation_id=p_reservation;
  IF p_action='complete' AND fee.reservation_id IS NOT NULL AND nullif(p_payment_id,'') IS NOT NULL THEN
    UPDATE reservation_consent_private.square_live_fees SET payment_id=coalesce(payment_id,p_payment_id)
    WHERE reservation_id=p_reservation AND (payment_id IS NULL OR payment_id=p_payment_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'A different payment is already recorded.'; END IF;
    RETURN jsonb_build_object('paid',true,'amount',fee.amount);
  END IF;
  IF fee.payment_id IS NOT NULL THEN
    RETURN jsonb_build_object('paid',true,'amount',fee.amount);
  END IF;

  starts := (booking.reservation_date+booking.reservation_time) AT TIME ZONE 'America/Chicago';
  cutoff := starts-interval '24 hours';
  IF fee.reservation_id IS NULL AND (starts IS NULL OR starts+interval '15 minutes'>clock_timestamp() OR lower(coalesce(booking.status,'')) NOT IN
    ('no_show','partially_arrived','seated','completed','departed'))
  THEN RETURN jsonb_build_object('available',false,'reason','Record attendance and wait until the 15-minute grace period ends.'); END IF;

  SELECT party_size INTO baseline FROM reservation_consent_private.reservation_headcounts
  WHERE reservation_id=p_reservation AND recorded_at<=cutoff ORDER BY recorded_at DESC,id DESC LIMIT 1;
  IF NOT FOUND AND booking.created_at>=cutoff THEN
    SELECT party_size INTO baseline FROM reservation_consent_private.reservation_headcounts
    WHERE reservation_id=p_reservation AND captured_at_creation ORDER BY recorded_at,id LIMIT 1;
  END IF;
  baseline := coalesce(fee.baseline,baseline);
  IF baseline IS NULL OR baseline<5 THEN
    RETURN jsonb_build_object('available',false,'reason','No eligible headcount is available for the 24-hour cutoff.');
  END IF;

  IF fee.reservation_id IS NULL AND
     (card.authorized_date IS DISTINCT FROM booking.reservation_date OR card.authorized_time IS DISTINCT FROM booking.reservation_time
      OR baseline>card.authorized_guests) THEN
    RETURN jsonb_build_object('available',false,'reason','The confirmed card authorization does not cover this booking time and headcount.');
  END IF;
  IF p_action='preview' THEN
    RETURN jsonb_build_object('available',true,'baseline',coalesce(fee.baseline,baseline),
      'arrivals',coalesce(fee.arrivals,CASE WHEN booking.status='no_show' THEN 0 ELSE booking.arrived_guests END),
      'noShow',fee.reservation_id IS NULL AND booking.status='no_show','retry',fee.reservation_id IS NOT NULL);
  END IF;
  IF p_action<>'claim' OR p_arrivals IS NULL OR p_arrivals<0 OR p_arrivals>500
     OR (fee.reservation_id IS NULL AND booking.status='no_show' AND p_arrivals<>0)
  THEN RAISE EXCEPTION 'Review the actual arrivals before charging.'; END IF;
  amount := greatest(baseline-p_arrivals,0)*2500;
  IF fee.reservation_id IS NOT NULL THEN
    IF fee.arrivals<>p_arrivals THEN RAISE EXCEPTION 'Retry with the original arrival count.'; END IF;
    amount := fee.amount;
  END IF;
  IF amount=0 OR amount IS DISTINCT FROM p_expected_amount THEN
    RAISE EXCEPTION 'The fee changed. Refresh and review it before charging.';
  END IF;
  IF fee.reservation_id IS NULL THEN
    INSERT INTO reservation_consent_private.square_live_fees(reservation_id,baseline,arrivals,amount,requested_by,square_card_id,square_customer_id)
    VALUES(p_reservation,baseline,p_arrivals,amount,p_actor,card.square_card_id,card.square_customer_id) RETURNING * INTO fee;
  END IF;
  RETURN jsonb_build_object('available',true,'amount',fee.amount,'key',fee.idempotency_key,
     'card',fee.square_card_id,'customer',fee.square_customer_id);
END;
$$;

REVOKE ALL ON FUNCTION public.reservation_square_live_fee(uuid,uuid,uuid,text,integer,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_square_live_fee(uuid,uuid,uuid,text,integer,integer,text) TO service_role;


ALTER FUNCTION public.reservation_guest_link_view(text) RENAME TO reservation_guest_link_view_before_square;
REVOKE ALL ON FUNCTION public.reservation_guest_link_view_before_square(text) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.reservation_guest_link_view(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE info jsonb;
BEGIN
  info := public.reservation_guest_link_view_before_square(p_token);
  IF coalesce((info->>'canceled')::boolean,false) THEN RETURN info; END IF;
  RETURN info || jsonb_build_object('square_card_required', EXISTS (
    SELECT 1 FROM reservation_consent_private.links l
    JOIN public.reservations r ON r.id=l.reservation_id
    JOIN reservation_consent_private.square_live_locations s ON s.location_id=r.location_id
    WHERE l.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') AND s.enabled AND r.party_size>=5));
END;
$$;
REVOKE ALL ON FUNCTION public.reservation_guest_link_view(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reservation_guest_link_view(text) TO anon,authenticated;

ALTER FUNCTION public.reservation_guest_link_respond_v3(text,boolean,boolean,uuid,boolean,boolean,text)
  RENAME TO reservation_guest_respond_before_square;
REVOKE ALL ON FUNCTION public.reservation_guest_respond_before_square(text,boolean,boolean,uuid,boolean,boolean,text)
  FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.reservation_guest_link_respond_v3(
 p_token text,p_booking boolean,p_accept_rules boolean,p_policy_id uuid,p_sms boolean,p_email boolean,p_version text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE booking public.reservations%ROWTYPE; needs_card boolean; result jsonb;
BEGIN
  SELECT r.* INTO booking FROM public.reservations r
  JOIN reservation_consent_private.links l ON l.reservation_id=r.id
  WHERE l.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') FOR UPDATE OF r;
  needs_card := booking.party_size>=5 AND EXISTS (
    SELECT 1 FROM reservation_consent_private.square_live_locations WHERE location_id=booking.location_id AND enabled
  );
  IF needs_card AND NOT EXISTS (
    SELECT 1 FROM reservation_consent_private.square_live_cards c
    WHERE c.reservation_id=booking.id AND c.authorized_date=booking.reservation_date
      AND c.authorized_time=booking.reservation_time AND c.authorized_guests=booking.party_size
  ) THEN RAISE EXCEPTION 'Save a card and accept the reservation fee policy before confirming.'; END IF;
  result := public.reservation_guest_respond_before_square(p_token,p_booking,p_accept_rules,p_policy_id,p_sms,p_email,p_version);
  IF needs_card AND result->>'booking_confirmed'='true' THEN
    UPDATE reservation_consent_private.square_live_cards SET confirmed_at=coalesce(confirmed_at,clock_timestamp())
    WHERE reservation_id=booking.id;
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.reservation_guest_link_respond_v3(text,boolean,boolean,uuid,boolean,boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reservation_guest_link_respond_v3(text,boolean,boolean,uuid,boolean,boolean,text) TO anon,authenticated;
COMMIT;

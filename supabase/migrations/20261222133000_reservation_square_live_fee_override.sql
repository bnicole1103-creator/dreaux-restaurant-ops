BEGIN;

CREATE OR REPLACE FUNCTION public.reservation_square_live_fee(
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
      'amount',fee.amount,
      'noShow',fee.reservation_id IS NULL AND booking.status='no_show','retry',fee.reservation_id IS NOT NULL);
  END IF;
  IF p_action<>'claim' OR p_arrivals IS NULL OR p_arrivals<0 OR p_arrivals>500
     OR (fee.reservation_id IS NULL AND booking.status='no_show' AND p_arrivals<>0)
  THEN RAISE EXCEPTION 'Review the actual arrivals before charging.'; END IF;
  amount := greatest(baseline-p_arrivals,0)*2500;
  IF fee.reservation_id IS NOT NULL THEN
    IF fee.arrivals<>p_arrivals THEN RAISE EXCEPTION 'Retry with the original arrival count.'; END IF;
    amount := fee.amount;
    IF amount IS DISTINCT FROM p_expected_amount THEN
      RAISE EXCEPTION 'Retry with the original charge amount. Refresh to see it.';
    END IF;
  ELSE
    IF p_expected_amount IS NULL OR p_expected_amount<=0 OR p_expected_amount>amount THEN
      RAISE EXCEPTION 'Enter a positive fee at or below the guest-authorized maximum.';
    END IF;
    amount := p_expected_amount;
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

COMMIT;

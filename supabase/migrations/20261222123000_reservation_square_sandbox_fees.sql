BEGIN;

CREATE TABLE reservation_consent_private.reservation_headcounts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reservation_id uuid NOT NULL REFERENCES public.reservations(id) ON DELETE CASCADE,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  party_size integer,
  captured_at_creation boolean NOT NULL DEFAULT false
);
CREATE INDEX ON reservation_consent_private.reservation_headcounts (reservation_id, recorded_at, id);

CREATE FUNCTION reservation_consent_private.record_reservation_headcount()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='INSERT' OR OLD.party_size IS DISTINCT FROM NEW.party_size THEN
    INSERT INTO reservation_consent_private.reservation_headcounts(reservation_id,party_size,captured_at_creation)
    VALUES(NEW.id,NEW.party_size,TG_OP='INSERT');
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER record_reservation_headcount AFTER INSERT OR UPDATE OF party_size ON public.reservations
FOR EACH ROW EXECUTE FUNCTION reservation_consent_private.record_reservation_headcount();

INSERT INTO reservation_consent_private.reservation_headcounts(reservation_id,party_size)
SELECT id,party_size FROM public.reservations;

CREATE TABLE reservation_consent_private.square_sandbox_fees (
  reservation_id uuid PRIMARY KEY REFERENCES public.reservations(id),
  idempotency_key uuid NOT NULL DEFAULT gen_random_uuid(),
  baseline integer NOT NULL,
  arrivals integer NOT NULL,
  amount integer NOT NULL CHECK (amount>0),
  requested_by uuid NOT NULL,
  payment_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON reservation_consent_private.reservation_headcounts, reservation_consent_private.square_sandbox_fees FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION reservation_consent_private.record_reservation_headcount() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.reservation_square_sandbox_fee(
 p_location uuid,p_reservation uuid,p_actor uuid,p_action text,p_arrivals integer DEFAULT NULL,
 p_expected_amount integer DEFAULT NULL,p_payment_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  booking public.reservations%ROWTYPE;
  fee reservation_consent_private.square_sandbox_fees%ROWTYPE;
  card reservation_consent_private.square_sandbox_cards%ROWTYPE;
  starts timestamptz;
  cutoff timestamptz;
  baseline integer;
  amount integer;
BEGIN
  SELECT * INTO booking FROM public.reservations WHERE id=p_reservation AND location_id=p_location FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reservation unavailable.'; END IF;
  SELECT * INTO card FROM reservation_consent_private.square_sandbox_cards WHERE reservation_id=p_reservation;
  IF NOT FOUND THEN RETURN jsonb_build_object('available',false,'reason','No Square Sandbox card on file.'); END IF;
  SELECT * INTO fee FROM reservation_consent_private.square_sandbox_fees WHERE reservation_id=p_reservation;
  IF p_action='complete' AND fee.reservation_id IS NOT NULL AND nullif(p_payment_id,'') IS NOT NULL THEN
    UPDATE reservation_consent_private.square_sandbox_fees SET payment_id=coalesce(payment_id,p_payment_id)
    WHERE reservation_id=p_reservation AND (payment_id IS NULL OR payment_id=p_payment_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'A different payment is already recorded.'; END IF;
    RETURN jsonb_build_object('paid',true,'amount',fee.amount);
  END IF;
  IF fee.payment_id IS NOT NULL THEN
    RETURN jsonb_build_object('paid',true,'amount',fee.amount);
  END IF;

  starts := (booking.reservation_date+booking.reservation_time) AT TIME ZONE 'America/Chicago';
  cutoff := starts-interval '24 hours';
  IF fee.reservation_id IS NULL AND (starts IS NULL OR starts>clock_timestamp() OR lower(coalesce(booking.status,'')) NOT IN
    ('no_show','partially_arrived','seated','completed','departed'))
  THEN RETURN jsonb_build_object('available',false,'reason','Record the no-show or arrival status after the reservation starts.'); END IF;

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
    INSERT INTO reservation_consent_private.square_sandbox_fees(reservation_id,baseline,arrivals,amount,requested_by)
    VALUES(p_reservation,baseline,p_arrivals,amount,p_actor) RETURNING * INTO fee;
  END IF;
  RETURN jsonb_build_object('available',true,'amount',fee.amount,'key',fee.idempotency_key,
     'card',card.square_card_id,'customer',card.square_customer_id);
END;
$$;

REVOKE ALL ON FUNCTION public.reservation_square_sandbox_fee(uuid,uuid,uuid,text,integer,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_square_sandbox_fee(uuid,uuid,uuid,text,integer,integer,text) TO service_role;
COMMIT;

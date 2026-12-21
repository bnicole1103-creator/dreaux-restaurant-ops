BEGIN;

CREATE TABLE IF NOT EXISTS reservation_consent_private.square_sandbox_cards (
  reservation_id uuid PRIMARY KEY REFERENCES public.reservations(id) ON DELETE CASCADE,
  square_card_id text NOT NULL,
  square_customer_id text NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON reservation_consent_private.square_sandbox_cards FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.reservation_square_sandbox_card(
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
  IF booking.party_size < 5 OR info->'house_rules' IS NULL OR info->'house_rules'='null'::jsonb
     OR lower(coalesce(booking.status,'')) NOT IN ('booked','confirmed')
     OR (booking.reservation_date+booking.reservation_time::time) AT TIME ZONE 'America/Chicago' <= clock_timestamp()
  THEN RAISE EXCEPTION 'This reservation cannot use the Square test form.'; END IF;
  IF p_card_id IS NOT NULL AND p_customer_id IS NOT NULL THEN
    INSERT INTO reservation_consent_private.square_sandbox_cards AS existing
      (reservation_id,square_card_id,square_customer_id)
    VALUES (booking.id,p_card_id,p_customer_id)
    ON CONFLICT (reservation_id) DO UPDATE SET square_card_id=existing.square_card_id
    RETURNING square_card_id=p_card_id INTO saved;
    RETURN jsonb_build_object('saved',true,'accepted_card',saved);
  END IF;
  SELECT EXISTS (SELECT 1 FROM reservation_consent_private.square_sandbox_cards c
                 WHERE c.reservation_id=booking.id) INTO saved;
  RETURN jsonb_build_object('reservation_id',booking.id,'saved',saved);
END; $$;

REVOKE ALL ON FUNCTION public.reservation_square_sandbox_card(text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_square_sandbox_card(text,text,text) TO service_role;

COMMIT;

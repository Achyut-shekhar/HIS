-- Slice 22 fix OT-F4 (O3.5, O5.1, O11): the confirmation (a fit, signed pre-anaesthetic check and a live consent) must still hold at commit for a
-- booking that is CONFIRMED or IN_PROGRESS. Until now it was proved only for CONFIRMED, so one transaction could void the consent (or record a NOT_FIT
-- check), open the case and move the booking to IN_PROGRESS, and commit. A later void or NOT_FIT on a booking that is under way is refused (HIS30).
CREATE OR REPLACE FUNCTION ot_confirmation_holds(p_booking uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT b.status NOT IN ('CONFIRMED', 'IN_PROGRESS') OR (
    EXISTS (SELECT 1 FROM public.ot_pac p
             WHERE p.booking_id = b.id AND p.fitness IN ('FIT', 'FIT_WITH_CONDITIONS') AND p.signed_at <= b.start_at AND p.signed_at >= b.start_at - interval '7 days'
               AND p.version = (SELECT max(q.version) FROM public.ot_pac q WHERE q.booking_id = b.id))
    AND EXISTS (SELECT 1 FROM public.ot_procedure_consent c WHERE c.booking_id = b.id AND c.voided_at IS NULL))
    FROM public.ot_booking b WHERE b.id = p_booking
$$;
REVOKE ALL ON FUNCTION ot_confirmation_holds(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ot_confirmation_holds(uuid) TO his_app;

-- Slice 22: the procedure consent guard allows the clock slack the app's rule has (a signing time up to 2 minutes ahead, and up to 7 days back, by the app's clock):
-- 3 minutes ahead and one minute more than 7 days back by the database's. Replaces the function of 20261219210000_ot_masters_booking.
CREATE OR REPLACE FUNCTION ot_procedure_consent_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  bk record;
BEGIN
  SELECT b.status, a.encounter_id INTO bk
    FROM public.ot_booking b JOIN public.admission a ON a.id = b.admission_id WHERE b.id = NEW.booking_id;
  IF NOT FOUND OR bk.status NOT IN ('BOOKED', 'CONFIRMED') THEN
    RAISE EXCEPTION 'a procedure consent is of a booked or confirmed operation' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT public.ipd_doctor_may(bk.encounter_id, uid, 'ot.booking.write') THEN
    RAISE EXCEPTION 'a procedure consent is taken and voided by a doctor of the admission''s department' USING ERRCODE = 'HIS30';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.signed_at > now() + interval '3 minutes' OR NEW.signed_at < now() - interval '7 days' - interval '1 minute' THEN
      RAISE EXCEPTION 'a procedure consent is signed in the past, at most 7 days ago' USING ERRCODE = 'HIS30';
    END IF;
    NEW.voided_at := NULL;
    NEW.voided_by_id := NULL;
    NEW.void_reason := NULL;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.booking_id, NEW.form_no, NEW.signer_kind, NEW.signer_name, NEW.signer_relationship, NEW.signer_phone, NEW.language, NEW.signed_at,
      NEW.anaesthesia_included, NEW.created_at, NEW.created_by_id)
     IS DISTINCT FROM
     (OLD.id, OLD.booking_id, OLD.form_no, OLD.signer_kind, OLD.signer_name, OLD.signer_relationship, OLD.signer_phone, OLD.language, OLD.signed_at,
      OLD.anaesthesia_included, OLD.created_at, OLD.created_by_id) THEN
    RAISE EXCEPTION 'what a consent says never changes: a wrong one is voided' USING ERRCODE = 'HIS30';
  END IF;
  IF OLD.voided_at IS NOT NULL OR NEW.void_reason IS NULL THEN
    RAISE EXCEPTION 'a consent is voided once, with a reason' USING ERRCODE = 'HIS30';
  END IF;
  NEW.voided_at := now();
  NEW.voided_by_id := uid;
  RETURN NEW;
END $$;

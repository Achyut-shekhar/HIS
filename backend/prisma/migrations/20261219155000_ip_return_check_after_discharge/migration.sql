-- Slice 20 (M9): a return is CHECKED by the pharmacist even after the patient has left the ward (a return at discharge is checked afterwards), so the
-- IN_WARD rule of ip_med_return_guard (HIS28) applies to a new return only. From 20261219154000_ward_dispensing_returns; only that check moves.
CREATE OR REPLACE FUNCTION ip_med_return_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  adm record;
  ln record;
  returned bigint;
  left_milli bigint;
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR (TG_OP = 'INSERT' AND adm.status <> 'IN_WARD') THEN
    RAISE EXCEPTION 'medicines are returned for a patient who is in the ward' USING ERRCODE = 'HIS28';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'restocked', 'discarded', 'discard_reason', 'checked_at', 'checked_by_id', 'version', 'updated_at', 'updated_by_id'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'restocked', 'discarded', 'discard_reason', 'checked_at', 'checked_by_id', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a return never changes but to be checked' USING ERRCODE = 'HIS28';
    END IF;
    IF OLD.status <> 'PENDING_CHECK' OR NEW.status <> 'CHECKED' OR NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'a return is checked once, moving its version by one' USING ERRCODE = 'HIS28';
    END IF;
    IF NOT public.ipd_pharmacist_may(uid, 'pharmacy.return.check') THEN
      RAISE EXCEPTION 'only a pharmacist checks a return' USING ERRCODE = 'HIS28';
    END IF;
    IF NEW.restocked > 0 AND NOT EXISTS (
         SELECT 1 FROM public.ip_dispense_line l JOIN public.drug_batch b ON b.id = l.batch_id WHERE l.id = OLD.line_id AND b.expiry_date >= public.hospital_today()) THEN
      RAISE EXCEPTION 'units of an expired batch never go back on the shelf' USING ERRCODE = 'HIS28';
    END IF;
    NEW.checked_at := now();
    NEW.checked_by_id := uid;
    RETURN NEW;
  END IF;
  IF adm.encounter_id <> NEW.encounter_id OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a return is for its admission''s encounter and patient' USING ERRCODE = 'HIS28';
  END IF;
  IF NOT public.ipd_nurse_may(NEW.admission_id, uid, 'inpatient.medication.administer') THEN
    RAISE EXCEPTION 'only a nurse of the ward the patient is in returns medicines' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.status <> 'PENDING_CHECK' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a new return waits for the pharmacy''s check' USING ERRCODE = 'HIS28';
  END IF;
  -- Serialise the returns of one line, then count what was already returned.
  SELECT l.quantity, l.cancelled_at, d.admission_id, o.dose_unit INTO ln
    FROM public.ip_dispense_line l JOIN public.ip_dispense d ON d.id = l.dispense_id JOIN public.ip_med_order o ON o.id = l.order_id
   WHERE l.id = NEW.line_id FOR NO KEY UPDATE OF l;
  IF NOT FOUND OR ln.admission_id <> NEW.admission_id THEN
    RAISE EXCEPTION 'a return is from a line of its admission' USING ERRCODE = 'HIS28';
  END IF;
  IF ln.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'nothing is returned from a cancelled line' USING ERRCODE = 'HIS28';
  END IF;
  SELECT coalesce(sum(r.units), 0) INTO returned FROM public.ip_med_return r WHERE r.line_id = NEW.line_id;
  IF ln.dose_unit IN ('TABLET', 'CAPSULE') THEN
    left_milli := ln.quantity::bigint * 1000 - public.ip_line_given_milli(NEW.line_id) - returned * 1000;
  ELSE
    left_milli := (ln.quantity::bigint - returned) * 1000;
  END IF;
  IF NEW.units::bigint * 1000 > left_milli THEN
    RAISE EXCEPTION 'a return is at most the units left on the line' USING ERRCODE = 'HIS28';
  END IF;
  RETURN NEW;
END $$;

-- Intake and output (slice 19, W7, HIS27): the same arrival check as an observation (nothing measured before the patient reached the ward).
CREATE OR REPLACE FUNCTION ip_fluid_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  acting uuid;
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id, a.ward_arrived_at INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'intake and output are recorded only while the patient is in the ward' USING ERRCODE = 'HIS27';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS NULL OR NOT public.ipd_nurse_may(NEW.admission_id, public.his_current_user_id(), 'inpatient.observation.record') THEN
    RAISE EXCEPTION 'intake and output are recorded by a nurse of the ward the patient is in' USING ERRCODE = 'HIS27';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version', 'updated_at', 'updated_by_id'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'an entry never changes: it can only be entered in error' USING ERRCODE = 'HIS27';
    END IF;
    IF OLD.status <> 'ACTIVE' OR NEW.status <> 'ENTERED_IN_ERROR' THEN
      RAISE EXCEPTION 'an entry is entered in error once, and never back' USING ERRCODE = 'HIS27';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of an entry moves its version by one' USING ERRCODE = 'HIS27';
    END IF;
    NEW.error_at := now();
    NEW.error_by_staff_id := acting;
    RETURN NEW;
  END IF;
  IF adm.encounter_id <> NEW.encounter_id OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'an entry is for its admission''s encounter and patient' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.recorded_by_staff_id <> acting OR NEW.status <> 'ACTIVE' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'an entry is recorded, active, by the signed-in nurse' USING ERRCODE = 'HIS27';
  END IF;
  IF adm.ward_arrived_at IS NULL OR NEW.observed_at < adm.ward_arrived_at THEN
    RAISE EXCEPTION 'an entry cannot be measured before the patient reached the ward' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.observed_at > now() + interval '3 minutes' THEN
    RAISE EXCEPTION 'an entry cannot be measured in the future' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.observed_at < now() - interval '121 minutes' THEN
    RAISE EXCEPTION 'an entry is recorded within 2 hours of being measured' USING ERRCODE = 'HIS27';
  END IF;
  NEW.recorded_at := now();
  RETURN NEW;
END $$;

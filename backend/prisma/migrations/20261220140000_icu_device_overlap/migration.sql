-- V2: a new device episode is refused only when one of its kind is in place or contained its insertion time; a removal is refused when a later episode of the kind began before the removal time. Re-created from 20261220130000_icu_probe_fixes.

CREATE OR REPLACE FUNCTION ip_device_episode_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  acting uuid;
  uid uuid := public.his_current_user_id();
  keep text[] := ARRAY['updated_at', 'updated_by_id'];
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id, a.started_at INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'devices are recorded only while the patient is in the ward' USING ERRCODE = 'HIS31';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL OR NOT (public.ipd_unit_nurse_may(NEW.admission_id, uid, 'inpatient.device.record') OR public.ipd_doctor_may(adm.encounter_id, uid, 'inpatient.device.record')) THEN
    RAISE EXCEPTION 'devices are recorded by the nurse of the ward or a doctor of the patient' USING ERRCODE = 'HIS31';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of a device episode moves its version by one' USING ERRCODE = 'HIS31';
    END IF;
    IF OLD.status = 'IN_PLACE' AND NEW.status = 'REMOVED' THEN
      IF (to_jsonb(NEW) - (ARRAY['status', 'removed_at', 'removal_reason', 'removal_reason_note', 'removed_by_staff_id', 'version'] || keep))
         IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['status', 'removed_at', 'removal_reason', 'removal_reason_note', 'removed_by_staff_id', 'version'] || keep)) THEN
        RAISE EXCEPTION 'a removal changes only the removal' USING ERRCODE = 'HIS31';
      END IF;
      IF NEW.removed_by_staff_id <> acting THEN
        RAISE EXCEPTION 'a removal is recorded by the signed-in person' USING ERRCODE = 'HIS31';
      END IF;
      IF OLD.kind IN ('VENTILATOR', 'URINARY_CATHETER') AND EXISTS (
           SELECT 1 FROM public.ip_device_episode d
            WHERE d.admission_id = OLD.admission_id AND d.kind = OLD.kind AND d.status <> 'ENTERED_IN_ERROR' AND d.id <> OLD.id
              AND d.inserted_at >= OLD.inserted_at AND d.inserted_at < NEW.removed_at) THEN
        RAISE EXCEPTION 'a later episode of this device began before this removal time' USING ERRCODE = 'HIS31';
      END IF;
      IF NEW.removed_at < OLD.inserted_at THEN
        RAISE EXCEPTION 'a device cannot be removed before it was put in' USING ERRCODE = 'HIS31';
      END IF;
      IF NEW.removed_at > now() + interval '1 minute' THEN
        RAISE EXCEPTION 'a removal cannot be in the future' USING ERRCODE = 'HIS31';
      END IF;
      IF NEW.removed_at < now() - interval '48 hours' THEN
        RAISE EXCEPTION 'a removal is entered within 48 hours' USING ERRCODE = 'HIS31';
      END IF;
      RETURN NEW;
    END IF;
    IF OLD.status IN ('IN_PLACE', 'REMOVED') AND NEW.status = 'ENTERED_IN_ERROR' THEN
      IF (to_jsonb(NEW) - (ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version'] || keep))
         IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version'] || keep)) THEN
        RAISE EXCEPTION 'entering a device in error changes only that' USING ERRCODE = 'HIS31';
      END IF;
      NEW.error_at := now();
      NEW.error_by_staff_id := acting;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'a removed or erroneous device episode is frozen: it can only be entered in error' USING ERRCODE = 'HIS31';
  END IF;
  IF adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a device episode is for its admission''s patient' USING ERRCODE = 'HIS31';
  END IF;
  IF NEW.kind IN ('VENTILATOR', 'URINARY_CATHETER') AND EXISTS (
       SELECT 1 FROM public.ip_device_episode d
        WHERE d.admission_id = NEW.admission_id AND d.kind = NEW.kind AND d.status <> 'ENTERED_IN_ERROR'
          AND (d.status = 'IN_PLACE' OR (d.inserted_at <= NEW.inserted_at AND d.removed_at > NEW.inserted_at))) THEN
    RAISE EXCEPTION 'this patient has this device in place, or had it at that time' USING ERRCODE = 'HIS31';
  END IF;
  IF NEW.recorded_by_staff_id <> acting OR NEW.status <> 'IN_PLACE' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a device episode is recorded, in place, by the signed-in person' USING ERRCODE = 'HIS31';
  END IF;
  IF NEW.inserted_at > now() + interval '1 minute' THEN
    RAISE EXCEPTION 'a device cannot be put in in the future' USING ERRCODE = 'HIS31';
  END IF;
  IF NEW.inserted_where NOT IN ('OUTSIDE_HOSPITAL', 'EMERGENCY') AND NEW.inserted_at < adm.started_at - interval '48 hours' THEN
    RAISE EXCEPTION 'a device put in before the admission is recorded as put in outside the hospital or in the emergency' USING ERRCODE = 'HIS31';
  END IF;
  IF now() - NEW.inserted_at > interval '48 hours' AND NEW.note IS NULL THEN
    RAISE EXCEPTION 'a record made more than 48 hours after the insertion needs a note' USING ERRCODE = 'HIS31';
  END IF;
  NEW.recorded_at := now();
  RETURN NEW;
END $$;

-- Slice 23 probe fixes (backend). New SQLSTATE use stays HIS31.
-- ICU-1: ip_device_episode_guard let ANY doctor with inpatient.device.record hospital-wide pass its "nurse" branch (ipd_nurse_may accepts a
-- hospital-wide grant). The nurse branch now needs a grant scoped to exactly the unit of the admission's current bed (ipd_unit_nurse_may, built on
-- ipd_unit_grant); doctors still pass through ipd_doctor_may (their department, or the ICU unit grant).
-- ICU-4: the ventilator a mode needs is the one in place AT THE ENTRY'S TIME (inserted_at <= observed_at < removed_at, not entered in error).
-- ICU-6: a new ventilator or urinary catheter episode may not overlap another of the same kind that is not in error.
-- ICU-5: icu_doctor is granted only for an ICU-kind unit (the API refuses first; this trigger is the backstop).
-- Latest definitions re-created: ip_icu_observation_guard and ip_device_episode_guard (20261220110000_icu_chart_devices).

CREATE FUNCTION ipd_unit_nurse_may(p_admission uuid, p_user uuid, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT public.ipd_unit_grant(u.id, p_permission, b.unit_id)
      FROM public.admission a
      JOIN public.bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL
      JOIN public.bed b ON b.id = st.bed_id
      JOIN public.app_user u ON u.id = p_user
      JOIN public.staff s ON s.id = u.staff_id
     WHERE a.id = p_admission AND s.status IN ('ACTIVE', 'NOTICE')), false)
$$;
REVOKE ALL ON FUNCTION ipd_unit_nurse_may(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ipd_unit_nurse_may(uuid, uuid, text) TO his_app;

CREATE OR REPLACE FUNCTION ip_icu_observation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  obs record;
  acting uuid;
  expect_map integer;
  expect_gcs integer;
BEGIN
  SELECT a.status, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'the ICU chart is written only while the patient is in the ward' USING ERRCODE = 'HIS31';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS NULL OR NOT public.ipd_nurse_may(NEW.admission_id, public.his_current_user_id(), 'inpatient.icu.chart.record') THEN
    RAISE EXCEPTION 'the ICU chart is written by the ICU staff of the unit the patient is in' USING ERRCODE = 'HIS31';
  END IF;
  SELECT o.id, o.admission_id, o.patient_id, o.observed_at, o.icu_entry, o.recorded_by_staff_id, o.status, o.systolic_bp, o.diastolic_bp INTO obs
    FROM public.ip_observation o WHERE o.id = NEW.id;
  IF NOT FOUND OR NOT obs.icu_entry THEN
    RAISE EXCEPTION 'an ICU row belongs to an ICU entry''s observation' USING ERRCODE = 'HIS31';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'version', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'an ICU row never changes: it can only be entered in error' USING ERRCODE = 'HIS31';
    END IF;
    IF OLD.status <> 'ACTIVE' OR NEW.status <> 'ENTERED_IN_ERROR' OR obs.status <> 'ENTERED_IN_ERROR' THEN
      RAISE EXCEPTION 'an ICU row is entered in error once, with its observation' USING ERRCODE = 'HIS31';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of an ICU row moves its version by one' USING ERRCODE = 'HIS31';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM public.bed_stay st JOIN public.bed b ON b.id = st.bed_id JOIN public.unit un ON un.id = b.unit_id
        WHERE st.admission_id = NEW.admission_id AND st.ended_at IS NULL AND st.voided_at IS NULL AND un.kind = 'ICU') THEN
    RAISE EXCEPTION 'the ICU chart is written only while the patient''s bed is in an ICU unit' USING ERRCODE = 'HIS31';
  END IF;
  IF obs.admission_id <> NEW.admission_id OR obs.patient_id <> NEW.patient_id OR adm.patient_id <> NEW.patient_id
     OR obs.observed_at <> NEW.observed_at OR obs.recorded_by_staff_id <> acting OR obs.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'an ICU row is for its own active observation: same admission, patient, time and recorder' USING ERRCODE = 'HIS31';
  END IF;
  IF NEW.status <> 'ACTIVE' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a new ICU row is active' USING ERRCODE = 'HIS31';
  END IF;
  expect_map := CASE WHEN obs.systolic_bp IS NOT NULL AND obs.diastolic_bp IS NOT NULL THEN round((obs.systolic_bp + 2 * obs.diastolic_bp)::numeric / 3)::integer END;
  IF NEW.mean_arterial_pressure IS DISTINCT FROM expect_map THEN
    RAISE EXCEPTION 'the mean arterial pressure is computed from the systolic and diastolic pressures' USING ERRCODE = 'HIS31';
  END IF;
  expect_gcs := CASE WHEN NEW.gcs_eye IS NOT NULL THEN NEW.gcs_eye + NEW.gcs_motor + coalesce(NEW.gcs_verbal, 1) END;
  IF NEW.gcs_total IS DISTINCT FROM expect_gcs THEN
    RAISE EXCEPTION 'the Glasgow coma scale total is computed from eye, verbal and motor' USING ERRCODE = 'HIS31';
  END IF;
  IF NEW.vent_mode IN ('VC', 'PC', 'SIMV', 'PSV', 'CPAP') AND NOT EXISTS (
       SELECT 1 FROM public.ip_device_episode d WHERE d.admission_id = NEW.admission_id AND d.kind = 'VENTILATOR' AND d.status <> 'ENTERED_IN_ERROR'
          AND d.inserted_at <= NEW.observed_at AND (d.removed_at IS NULL OR d.removed_at > NEW.observed_at)) THEN
    RAISE EXCEPTION 'a ventilator mode needs a ventilator in place at the time of the entry' USING ERRCODE = 'HIS31';
  END IF;
  RETURN NEW;
END $$;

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
          AND (d.removed_at IS NULL OR d.removed_at > NEW.inserted_at)) THEN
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

CREATE FUNCTION user_role_icu_doctor_unit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.role r WHERE r.id = NEW.role_id AND r.code = 'icu_doctor')
     AND NOT EXISTS (SELECT 1 FROM public.unit un WHERE un.id = NEW.unit_id AND un.kind = 'ICU') THEN
    RAISE EXCEPTION 'the ICU doctor is granted for an ICU unit' USING ERRCODE = 'HIS31';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION user_role_icu_doctor_unit() FROM PUBLIC;
CREATE TRIGGER user_role_icu_doctor_unit BEFORE INSERT OR UPDATE OF role_id, unit_id ON user_role
  FOR EACH ROW EXECUTE FUNCTION user_role_icu_doctor_unit();

-- Slice 14: after a take-over, the emergency case's CURRENT doctor may acknowledge an open critical lab value or imaging finding of the case
-- (the ordering doctor may still). OPD is unchanged: only the ordering doctor. The functions keep their names, search_path and grants.
CREATE OR REPLACE FUNCTION lab_critical_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r record;
  enc record;
  me uuid := public.his_current_user_id();
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT x.status, x.encounter_id, x.patient_id, x.verified_by_id INTO r FROM public.lab_result x WHERE x.id = NEW.result_id FOR SHARE;
    IF NOT FOUND OR r.status NOT IN ('VERIFIED', 'RELEASED') OR r.encounter_id <> NEW.encounter_id OR r.patient_id <> NEW.patient_id
       OR r.verified_by_id <> NEW.verified_by_id THEN
      RAISE EXCEPTION 'a critical value is of a verified result, with its visit, patient and verifier' USING ERRCODE = 'HIS18';
    END IF;
    SELECT e.doctor_staff_id INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF NOT FOUND OR enc.doctor_staff_id <> NEW.ordering_doctor_staff_id THEN
      RAISE EXCEPTION 'a critical value names the visit''s doctor' USING ERRCODE = 'HIS18';
    END IF;
    IF NEW.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a critical value opens open' USING ERRCODE = 'HIS18';
    END IF;
    NEW.opened_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.result_id, NEW.encounter_id, NEW.patient_id, NEW.ordering_doctor_staff_id, NEW.verified_by_id, NEW.parameter_code, NEW.flag, NEW.value_text, NEW.opened_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.result_id, OLD.encounter_id, OLD.patient_id, OLD.ordering_doctor_staff_id, OLD.verified_by_id, OLD.parameter_code, OLD.flag, OLD.value_text, OLD.opened_at, OLD.created_at) THEN
    RAISE EXCEPTION 'what a critical value is never changes' USING ERRCODE = 'HIS18';
  END IF;
  IF OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a closed critical value never changes' USING ERRCODE = 'HIS18';
  END IF;
  IF NEW.closed_how IS NULL THEN
    RAISE EXCEPTION 'a critical value is closed with a named recipient' USING ERRCODE = 'HIS18';
  END IF;
  IF NEW.closed_how = 'COMMUNICATION' THEN
    IF NEW.to_name IS NULL OR NEW.to_role IS NULL OR NEW.how IS NULL OR NEW.read_back IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'a critical value is closed with a named recipient: a name, a role, how, and a read-back' USING ERRCODE = 'HIS18';
    END IF;
    NEW.told_at := coalesce(NEW.told_at, now());
    IF NEW.told_at < OLD.opened_at THEN
      RAISE EXCEPTION 'the recipient cannot have been told before the critical value opened' USING ERRCODE = 'HIS18';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.app_user u WHERE u.id = me AND u.staff_id = OLD.ordering_doctor_staff_id)
       AND NOT EXISTS (SELECT 1 FROM public.app_user u JOIN public.encounter e ON e.id = OLD.encounter_id
                        WHERE u.id = me AND e.type = 'EMERGENCY' AND e.doctor_staff_id IS NOT NULL AND u.staff_id = e.doctor_staff_id) THEN
      RAISE EXCEPTION 'only the ordering doctor acknowledges a critical value' USING ERRCODE = 'HIS18';
    END IF;
  END IF;
  NEW.closed_at := now();
  NEW.closed_by_id := me;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION rad_critical_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r record;
  enc record;
  me uuid := public.his_current_user_id();
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT v.booking_id, v.critical, v.released_by_id, b.encounter_id, b.patient_id,
           (SELECT max(x.version_no) FROM public.rad_report_version x WHERE x.booking_id = v.booking_id) = v.version_no AS newest INTO r
      FROM public.rad_report_version v JOIN public.rad_booking b ON b.id = v.booking_id WHERE v.id = NEW.report_version_id;
    IF NOT FOUND OR NOT r.critical OR NOT r.newest OR r.booking_id <> NEW.booking_id OR r.encounter_id <> NEW.encounter_id
       OR r.patient_id <> NEW.patient_id OR r.released_by_id <> NEW.released_by_id THEN
      RAISE EXCEPTION 'a critical finding is of a released report marked critical, with its study, visit, patient and releaser' USING ERRCODE = 'HIS19';
    END IF;
    SELECT e.doctor_staff_id INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF NOT FOUND OR enc.doctor_staff_id <> NEW.ordering_doctor_staff_id THEN
      RAISE EXCEPTION 'a critical finding names the visit''s doctor' USING ERRCODE = 'HIS19';
    END IF;
    IF NEW.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a critical finding opens open' USING ERRCODE = 'HIS19';
    END IF;
    NEW.opened_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.booking_id, NEW.report_version_id, NEW.encounter_id, NEW.patient_id, NEW.ordering_doctor_staff_id, NEW.released_by_id, NEW.opened_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.booking_id, OLD.report_version_id, OLD.encounter_id, OLD.patient_id, OLD.ordering_doctor_staff_id, OLD.released_by_id, OLD.opened_at, OLD.created_at) THEN
    RAISE EXCEPTION 'what a critical finding is never changes' USING ERRCODE = 'HIS19';
  END IF;
  IF OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a closed critical finding never changes' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.closed_how IS NULL THEN
    RAISE EXCEPTION 'a critical finding is closed with a named recipient' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.closed_how = 'COMMUNICATION' THEN
    IF NEW.to_name IS NULL OR NEW.to_role IS NULL OR NEW.how IS NULL OR NEW.read_back IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'a critical finding is closed with a named recipient: a name, a role, how, and a read-back' USING ERRCODE = 'HIS19';
    END IF;
    NEW.told_at := coalesce(NEW.told_at, now());
    IF NEW.told_at < OLD.opened_at THEN
      RAISE EXCEPTION 'the recipient cannot have been told before the critical finding opened' USING ERRCODE = 'HIS19';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.app_user u WHERE u.id = me AND u.staff_id = OLD.ordering_doctor_staff_id)
       AND NOT EXISTS (SELECT 1 FROM public.app_user u JOIN public.encounter e ON e.id = OLD.encounter_id
                        WHERE u.id = me AND e.type = 'EMERGENCY' AND e.doctor_staff_id IS NOT NULL AND u.staff_id = e.doctor_staff_id) THEN
      RAISE EXCEPTION 'only the ordering doctor acknowledges a critical finding' USING ERRCODE = 'HIS19';
    END IF;
  END IF;
  NEW.closed_at := now();
  NEW.closed_by_id := me;
  RETURN NEW;
END $$;

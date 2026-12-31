-- Slice 25 (E6, E10, E12): the guards of death, the deceased mark and the refusals after a death. SQLSTATE HIS33. Each rule the services check first is checked here again.

-- Whether the admission came from an emergency case marked MLC: the FLAG only (ed_case.is_mlc), never the restricted MLC record.
CREATE FUNCTION ip_admission_is_mlc(p_admission uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT c.is_mlc FROM public.admission a JOIN public.admission_request r ON r.id = a.admission_request_id
                     JOIN public.ed_case c ON c.encounter_id = r.source_encounter_id WHERE a.id = p_admission), false)
$$;
REVOKE ALL ON FUNCTION ip_admission_is_mlc(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_admission_is_mlc(uuid) TO his_app;

-- A doctor of the admission for a death step: the encounter's doctor rule (the department's doctor holding the permission hospital-wide; the ICU doctor of the current
-- unit) or, after the stay has ended, the unit grant of the last unit (the ICU doctor's scope follows the last bed).
CREATE FUNCTION ip_death_doctor_may(p_admission uuid, p_user uuid, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT public.ipd_doctor_may(a.encounter_id, p_user, p_permission)
                          OR public.ipd_unit_staff_grant(p_user, p_permission, public.ip_last_stay_unit(a.id))
                     FROM public.admission a WHERE a.id = p_admission), false)
$$;
REVOKE ALL ON FUNCTION ip_death_doctor_may(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_death_doctor_may(uuid, uuid, text) TO his_app;

-- The ward nurse of the unit of the last stay (or the nursing superintendent, hospital-wide) for the body steps.
CREATE FUNCTION ip_death_nurse_may(p_admission uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT public.ipd_unit_may(public.ip_last_stay_unit(p_admission), p_user, 'inpatient.body.release')
$$;
REVOKE ALL ON FUNCTION ip_death_nurse_may(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_death_nurse_may(uuid, uuid) TO his_app;

-- ---- The death detail
CREATE FUNCTION ip_death_detail_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  er record;
  adm record;
  relatives_cols text[] := ARRAY['relatives_recorded_at', 'relatives_informed_by_staff_id', 'relatives_none_known', 'relatives_name', 'relatives_relation', 'relatives_phone',
                                 'relatives_informed_at', 'relatives_note'];
  body_cols text[] := ARRAY['body_left_at', 'body_destination', 'body_left_by_staff_id'];
  ml_cols text[] := ARRAY['medico_legal', 'medico_legal_note'];
  meta text[] := ARRAY['updated_at', 'updated_by_id'];
  changed_relatives boolean;
  changed_body boolean;
  changed_ml boolean;
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'the detail of a death is written by a signed-in member of staff' USING ERRCODE = 'HIS33';
  END IF;
  SELECT r.kind, r.status, r.recorded_by_staff_id, r.recorded_at, r.event_at, r.admission_id INTO er FROM public.ip_end_record r WHERE r.id = NEW.end_record_id;
  IF NOT FOUND OR er.kind <> 'DEATH' THEN
    RAISE EXCEPTION 'a death detail belongs to a death record' USING ERRCODE = 'HIS33';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF er.status <> 'RECORDED' OR er.recorded_at <> now() OR er.recorded_by_staff_id <> acting THEN
      RAISE EXCEPTION 'the detail is written with its death record, by the person who recorded it' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.relatives_recorded_at IS NOT NULL OR NEW.body_left_at IS NOT NULL THEN
      RAISE EXCEPTION 'relatives informed and the body leaving the ward are recorded afterwards' USING ERRCODE = 'HIS33';
    END IF;
    -- The underlying cause is the last line filled, and the emergency case's MLC flag is read here: neither is typed.
    NEW.underlying_line := CASE WHEN NEW.cause_c IS NOT NULL THEN 'C' WHEN NEW.cause_b IS NOT NULL THEN 'B' ELSE 'A' END;
    NEW.underlying_text := CASE WHEN NEW.cause_c IS NOT NULL THEN NEW.cause_c WHEN NEW.cause_b IS NOT NULL THEN NEW.cause_b ELSE NEW.cause_immediate END;
    NEW.medico_legal_auto := public.ip_admission_is_mlc(er.admission_id);
    NEW.medico_legal := NEW.medico_legal OR NEW.medico_legal_auto;
    RETURN NEW;
  END IF;

  -- UPDATE: the medico-legal flag (false to true, never back), relatives informed (once) and the body leaving the ward (once).
  IF (to_jsonb(NEW) - ml_cols - relatives_cols - body_cols - meta) IS DISTINCT FROM (to_jsonb(OLD) - ml_cols - relatives_cols - body_cols - meta) THEN
    RAISE EXCEPTION 'what is recorded of a death never changes' USING ERRCODE = 'HIS33';
  END IF;
  SELECT a.status, a.encounter_id INTO adm FROM public.admission a WHERE a.id = er.admission_id;
  changed_ml := (NEW.medico_legal, NEW.medico_legal_note) IS DISTINCT FROM (OLD.medico_legal, OLD.medico_legal_note);
  changed_relatives := (NEW.relatives_recorded_at, NEW.relatives_informed_by_staff_id, NEW.relatives_none_known, NEW.relatives_name, NEW.relatives_relation, NEW.relatives_phone,
                        NEW.relatives_informed_at, NEW.relatives_note)
                       IS DISTINCT FROM (OLD.relatives_recorded_at, OLD.relatives_informed_by_staff_id, OLD.relatives_none_known, OLD.relatives_name, OLD.relatives_relation,
                                         OLD.relatives_phone, OLD.relatives_informed_at, OLD.relatives_note);
  changed_body := (NEW.body_left_at, NEW.body_destination, NEW.body_left_by_staff_id) IS DISTINCT FROM (OLD.body_left_at, OLD.body_destination, OLD.body_left_by_staff_id);
  IF (changed_ml::int + changed_relatives::int + changed_body::int) > 1 THEN
    RAISE EXCEPTION 'one step of a death is recorded at a time' USING ERRCODE = 'HIS33';
  END IF;
  IF er.status NOT IN ('RECORDED', 'ENDED') THEN
    RAISE EXCEPTION 'a death that was voided no longer changes' USING ERRCODE = 'HIS33';
  END IF;
  IF changed_ml THEN
    IF OLD.medico_legal OR NOT NEW.medico_legal OR NOT public.ip_death_doctor_may(er.admission_id, uid, 'inpatient.death.record') THEN
      RAISE EXCEPTION 'a death is marked medico-legal by its doctor, and never back' USING ERRCODE = 'HIS33';
    END IF;
  ELSIF changed_relatives THEN
    IF OLD.relatives_recorded_at IS NOT NULL OR NEW.relatives_recorded_at IS NULL
       OR NOT (public.ip_death_nurse_may(er.admission_id, uid) OR public.ip_death_doctor_may(er.admission_id, uid, 'inpatient.death.record')) THEN
      RAISE EXCEPTION 'relatives are recorded as informed once, by the nurse or the doctor of the patient' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.relatives_informed_at > now() + interval '2 minutes' THEN
      RAISE EXCEPTION 'the relatives were not told in the future' USING ERRCODE = 'HIS33';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.relatives_informed_by_staff_id AND s.status IN ('ACTIVE', 'NOTICE')) THEN
      RAISE EXCEPTION 'who told the relatives is serving staff' USING ERRCODE = 'HIS33';
    END IF;
    NEW.relatives_recorded_at := now();
  ELSIF changed_body THEN
    IF OLD.body_left_at IS NOT NULL OR NEW.body_left_at IS NULL OR er.status <> 'RECORDED' OR adm.status <> 'IN_WARD'
       OR NEW.body_left_by_staff_id IS DISTINCT FROM acting OR NOT public.ip_death_nurse_may(er.admission_id, uid) THEN
      RAISE EXCEPTION 'the body leaves the ward once, recorded by a nurse of the ward while the body is on the bed' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.body_left_at < er.event_at OR NEW.body_left_at > now() + interval '2 minutes' THEN
      RAISE EXCEPTION 'the body leaves the ward after the death and not in the future' USING ERRCODE = 'HIS33';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_death_detail_guard() FROM PUBLIC;
CREATE TRIGGER ip_death_detail_guard BEFORE INSERT OR UPDATE ON ip_death_detail FOR EACH ROW EXECUTE FUNCTION ip_death_detail_guard();

-- ---- The certificate: insert-only; version 1 copies the recorded cause; each later version is an amendment by a doctor of the patient.
CREATE FUNCTION ip_death_certificate_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  er record;
  d record;
  latest integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a signed certificate never changes: an amendment is a new version' USING ERRCODE = 'HIS33';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  SELECT r.kind, r.status, r.admission_id INTO er FROM public.ip_end_record r WHERE r.id = NEW.end_record_id;
  IF acting IS NULL OR NOT FOUND OR er.kind <> 'DEATH' OR er.status NOT IN ('RECORDED', 'ENDED') OR NEW.signed_by_staff_id <> acting THEN
    RAISE EXCEPTION 'the certificate of a death is signed by the signed-in doctor' USING ERRCODE = 'HIS33';
  END IF;
  IF NOT public.ip_death_doctor_may(er.admission_id, uid, 'inpatient.death.certify') THEN
    RAISE EXCEPTION 'the certificate is signed by a doctor of the patient' USING ERRCODE = 'HIS33';
  END IF;
  SELECT coalesce(max(c.version_no), 0) INTO latest FROM public.ip_death_certificate c WHERE c.end_record_id = NEW.end_record_id;
  IF NEW.version_no <> latest + 1 THEN
    RAISE EXCEPTION 'a certificate version follows the latest one' USING ERRCODE = 'HIS33';
  END IF;
  NEW.underlying_line := CASE WHEN NEW.cause_c IS NOT NULL THEN 'C' WHEN NEW.cause_b IS NOT NULL THEN 'B' ELSE 'A' END;
  NEW.underlying_text := CASE WHEN NEW.cause_c IS NOT NULL THEN NEW.cause_c WHEN NEW.cause_b IS NOT NULL THEN NEW.cause_b ELSE NEW.cause_immediate END;
  IF NEW.version_no = 1 THEN
    SELECT * INTO d FROM public.ip_death_detail x WHERE x.end_record_id = NEW.end_record_id;
    IF NOT FOUND OR (NEW.cause_immediate, NEW.cause_immediate_interval, NEW.cause_b, NEW.cause_b_interval, NEW.cause_c, NEW.cause_c_interval, NEW.other_conditions, NEW.manner_of_death)
       IS DISTINCT FROM (d.cause_immediate, d.cause_immediate_interval, d.cause_b, d.cause_b_interval, d.cause_c, d.cause_c_interval, d.other_conditions, d.manner_of_death) THEN
      RAISE EXCEPTION 'the first certificate states the cause recorded with the death' USING ERRCODE = 'HIS33';
    END IF;
  END IF;
  NEW.signed_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_death_certificate_guard() FROM PUBLIC;
CREATE TRIGGER ip_death_certificate_guard BEFORE INSERT OR UPDATE ON ip_death_certificate FOR EACH ROW EXECUTE FUNCTION ip_death_certificate_guard();

-- ---- The body handover: once, after the body's leaving is recorded (or with it); a medico-legal death goes only to the police.
CREATE FUNCTION ip_body_handover_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  er record;
  d record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a body handover never changes' USING ERRCODE = 'HIS33';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  SELECT r.kind, r.status, r.admission_id, r.event_at INTO er FROM public.ip_end_record r WHERE r.id = NEW.end_record_id;
  IF acting IS NULL OR NOT FOUND OR er.kind <> 'DEATH' OR er.status NOT IN ('RECORDED', 'ENDED') OR NEW.handed_by_staff_id <> acting THEN
    RAISE EXCEPTION 'a body is handed over by the signed-in nurse, for a recorded death' USING ERRCODE = 'HIS33';
  END IF;
  SELECT x.medico_legal, x.body_left_at INTO d FROM public.ip_death_detail x WHERE x.end_record_id = NEW.end_record_id;
  IF NOT FOUND OR d.body_left_at IS NULL THEN
    RAISE EXCEPTION 'a body is handed over once it has left the ward' USING ERRCODE = 'HIS33';
  END IF;
  IF NOT public.ip_death_nurse_may(er.admission_id, uid) THEN
    RAISE EXCEPTION 'a body is handed over by a nurse of the ward' USING ERRCODE = 'HIS33';
  END IF;
  IF d.medico_legal AND NEW.handed_to <> 'POLICE' THEN
    RAISE EXCEPTION 'the body of a medico-legal death is handed only to the police' USING ERRCODE = 'HIS33';
  END IF;
  IF NEW.handed_at < er.event_at OR NEW.handed_at > now() + interval '2 minutes' THEN
    RAISE EXCEPTION 'the body is handed over after the death and not in the future' USING ERRCODE = 'HIS33';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.witness_staff_id AND s.status IN ('ACTIVE', 'NOTICE')) THEN
    RAISE EXCEPTION 'the witness is serving staff' USING ERRCODE = 'HIS33';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_body_handover_guard() FROM PUBLIC;
CREATE TRIGGER ip_body_handover_guard BEFORE INSERT OR UPDATE ON ip_body_handover FOR EACH ROW EXECUTE FUNCTION ip_body_handover_guard();

-- ---- The registrar report: once, by the medical records officer, not before the death and not in the future.
CREATE FUNCTION ip_death_registration_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  er record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a registrar report never changes' USING ERRCODE = 'HIS33';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  SELECT r.kind, r.status, r.event_at INTO er FROM public.ip_end_record r WHERE r.id = NEW.end_record_id;
  IF acting IS NULL OR NOT FOUND OR er.kind <> 'DEATH' OR er.status NOT IN ('RECORDED', 'ENDED') OR NEW.recorded_by_staff_id <> acting
     OR NOT public.ipd_pharmacist_may(uid, 'inpatient.death.registrar') THEN
    RAISE EXCEPTION 'the registrar report of a death is recorded by the medical records officer' USING ERRCODE = 'HIS33';
  END IF;
  IF NEW.reported_on > public.hospital_today() OR NEW.reported_on < (er.event_at AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'the report is dated from the day of the death to today' USING ERRCODE = 'HIS33';
  END IF;
  NEW.recorded_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_death_registration_guard() FROM PUBLIC;
CREATE TRIGGER ip_death_registration_guard BEFORE INSERT OR UPDATE ON ip_death_registration FOR EACH ROW EXECUTE FUNCTION ip_death_registration_guard();

-- ---- A death record is complete at commit: its detail exists; it is ENDED exactly when the body has left the ward; handed over means a handover row.
CREATE FUNCTION ip_death_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  rid uuid := CASE TG_TABLE_NAME WHEN 'ip_end_record' THEN (to_jsonb(NEW) ->> 'id')::uuid ELSE (to_jsonb(NEW) ->> 'end_record_id')::uuid END;
  r record;
  d record;
BEGIN
  SELECT x.kind, x.status INTO r FROM public.ip_end_record x WHERE x.id = rid;
  IF NOT FOUND OR r.kind <> 'DEATH' THEN
    RETURN NULL;
  END IF;
  SELECT x.body_left_at, x.body_destination INTO d FROM public.ip_death_detail x WHERE x.end_record_id = rid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a death record has its detail' USING ERRCODE = 'HIS33';
  END IF;
  IF r.status = 'ENDED' AND d.body_left_at IS NULL THEN
    RAISE EXCEPTION 'a death ends the stay when the body leaves the ward' USING ERRCODE = 'HIS33';
  END IF;
  IF r.status IN ('RECORDED', 'VOIDED') AND d.body_left_at IS NOT NULL THEN
    RAISE EXCEPTION 'the body has left the ward: the death record is ended' USING ERRCODE = 'HIS33';
  END IF;
  IF d.body_destination = 'HANDED_OVER' AND NOT EXISTS (SELECT 1 FROM public.ip_body_handover h WHERE h.end_record_id = rid) THEN
    RAISE EXCEPTION 'a body that left handed over has its handover recorded' USING ERRCODE = 'HIS33';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ip_death_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ip_death_complete AFTER INSERT OR UPDATE ON ip_end_record DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ip_death_complete();
CREATE CONSTRAINT TRIGGER ip_death_complete AFTER INSERT OR UPDATE ON ip_death_detail DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ip_death_complete();

-- ---- The patient's deceased mark (E10): set in the transaction of the event that proves it (an inpatient death record, an emergency DEATH disposition, or an approved
-- merge that carries it to the kept record) and cleared only by the voiding of that death (or the reversal of the merge that carried it). The owner at the console may repair.
CREATE FUNCTION patient_deceased_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  me uuid := public.his_current_user_id();
BEGIN
  IF (NEW.deceased_at, NEW.deceased_source, NEW.deceased_source_id) IS NOT DISTINCT FROM (OLD.deceased_at, OLD.deceased_source, OLD.deceased_source_id) THEN
    RETURN NEW;
  END IF;
  IF session_user = 'his_owner' THEN
    RETURN NEW;
  END IF;
  IF OLD.deceased_at IS NULL THEN
    -- the kept record of an approved merge carries the mark of the record merged into it (decided by the user writing it, in this transaction)
    IF EXISTS (SELECT 1 FROM public.approval_request r JOIN public.patient_merge_proposal p ON p.id = r.subject_id JOIN public.patient m ON m.id = p.merged_id
                WHERE r.kind = 'patients.merge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now() AND p.survivor_id = NEW.id
                  AND (m.deceased_at, m.deceased_source, m.deceased_source_id) IS NOT DISTINCT FROM (NEW.deceased_at, NEW.deceased_source, NEW.deceased_source_id)) THEN
      RETURN NEW;
    END IF;
    IF NEW.deceased_source = 'INPATIENT_DEATH' THEN
      IF NOT EXISTS (SELECT 1 FROM public.ip_end_record r WHERE r.id = NEW.deceased_source_id AND r.kind = 'DEATH' AND r.patient_id = NEW.id AND r.status = 'RECORDED'
                        AND r.recorded_at = now() AND r.event_at = NEW.deceased_at) THEN
        RAISE EXCEPTION 'a patient is marked deceased by a death recorded in this transaction' USING ERRCODE = 'HIS33';
      END IF;
    ELSIF NEW.deceased_source = 'ED_DEATH' THEN
      IF NOT EXISTS (SELECT 1 FROM public.ed_disposition d WHERE d.id = NEW.deceased_source_id AND d.kind = 'DEATH' AND d.patient_id = NEW.id AND d.disposed_at = now()
                        AND d.death_at = NEW.deceased_at) THEN
        RAISE EXCEPTION 'a patient is marked deceased by an emergency death disposition made in this transaction' USING ERRCODE = 'HIS33';
      END IF;
    ELSE
      RAISE EXCEPTION 'a patient is marked deceased by a death' USING ERRCODE = 'HIS33';
    END IF;
  ELSIF NEW.deceased_at IS NULL THEN
    -- the reversal of the merge that carried the mark to this record takes it away again
    IF EXISTS (SELECT 1 FROM public.approval_request r JOIN public.patient_unmerge_proposal u ON u.id = r.subject_id JOIN public.patient_merge pm ON pm.id = u.merge_id
                 JOIN public.patient m ON m.id = pm.merged_id
                WHERE r.kind = 'patients.unmerge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now() AND pm.survivor_id = NEW.id
                  AND (m.deceased_at, m.deceased_source, m.deceased_source_id) IS NOT DISTINCT FROM (OLD.deceased_at, OLD.deceased_source, OLD.deceased_source_id)) THEN
      RETURN NEW;
    END IF;
    IF NOT (OLD.deceased_source = 'INPATIENT_DEATH' AND EXISTS (SELECT 1 FROM public.ip_end_record r WHERE r.id = OLD.deceased_source_id AND r.kind = 'DEATH'
                                                                 AND r.status = 'VOIDED' AND r.voided_at = now() AND r.patient_id = NEW.id)) THEN
      RAISE EXCEPTION 'the deceased mark is cleared only by the voiding of the death that set it' USING ERRCODE = 'HIS33';
    END IF;
  ELSE
    RAISE EXCEPTION 'the deceased mark is set once' USING ERRCODE = 'HIS33';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION patient_deceased_guard() FROM PUBLIC;
CREATE TRIGGER patient_deceased_guard BEFORE UPDATE ON patient FOR EACH ROW EXECUTE FUNCTION patient_deceased_guard();

-- ---- Refusals: a deceased patient has no new visit, appointment, admission request, admission or emergency registration (E10).
CREATE FUNCTION deceased_patient_refuse() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.patient p WHERE p.id = (to_jsonb(NEW) ->> 'patient_id')::uuid AND p.deceased_at IS NOT NULL) THEN
    RAISE EXCEPTION 'the patient has died: nothing new is started for this patient (patient_deceased)' USING ERRCODE = 'HIS33';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION deceased_patient_refuse() FROM PUBLIC;
CREATE TRIGGER deceased_patient_refuse BEFORE INSERT ON encounter FOR EACH ROW EXECUTE FUNCTION deceased_patient_refuse();
CREATE TRIGGER deceased_patient_refuse BEFORE INSERT ON opd_appointment FOR EACH ROW EXECUTE FUNCTION deceased_patient_refuse();
CREATE TRIGGER deceased_patient_refuse BEFORE INSERT ON admission_request FOR EACH ROW EXECUTE FUNCTION deceased_patient_refuse();
CREATE TRIGGER deceased_patient_refuse BEFORE INSERT ON admission FOR EACH ROW EXECUTE FUNCTION deceased_patient_refuse();

-- ---- Refusals after a recorded death: no new clinical activity on the admission (orders, medicine doses, observations, fluid entries, ICU chart entries, devices, risk
-- assessments, dispensing, nursing assessments, OT bookings). Notes, the summary, the certificate and medicine returns are still allowed.
CREATE FUNCTION after_death_refuse() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  j jsonb := to_jsonb(NEW);
  adm uuid := (to_jsonb(NEW) ->> 'admission_id')::uuid;
BEGIN
  IF adm IS NULL AND j ->> 'encounter_id' IS NOT NULL THEN
    SELECT a.id INTO adm FROM public.admission a WHERE a.encounter_id = (j ->> 'encounter_id')::uuid;
  END IF;
  IF adm IS NOT NULL AND EXISTS (SELECT 1 FROM public.ip_end_record r WHERE r.admission_id = adm AND r.kind = 'DEATH' AND r.status IN ('RECORDED', 'ENDED')) THEN
    RAISE EXCEPTION 'the patient has died: no new clinical activity on this admission (patient_deceased)' USING ERRCODE = 'HIS33';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION after_death_refuse() FROM PUBLIC;
CREATE TRIGGER after_death_refuse BEFORE INSERT ON clinical_order FOR EACH ROW EXECUTE FUNCTION after_death_refuse();
CREATE TRIGGER after_death_refuse BEFORE INSERT ON clinical_order_item FOR EACH ROW EXECUTE FUNCTION after_death_refuse();
CREATE TRIGGER after_death_refuse BEFORE INSERT ON ip_med_order FOR EACH ROW EXECUTE FUNCTION after_death_refuse();
CREATE TRIGGER after_death_refuse BEFORE INSERT ON ip_med_administration FOR EACH ROW EXECUTE FUNCTION after_death_refuse();
CREATE TRIGGER after_death_refuse BEFORE INSERT ON ip_observation FOR EACH ROW EXECUTE FUNCTION after_death_refuse();
CREATE TRIGGER after_death_refuse BEFORE INSERT ON ip_fluid_entry FOR EACH ROW EXECUTE FUNCTION after_death_refuse();
CREATE TRIGGER after_death_refuse BEFORE INSERT ON ip_icu_observation FOR EACH ROW EXECUTE FUNCTION after_death_refuse();
CREATE TRIGGER after_death_refuse BEFORE INSERT ON ip_device_episode FOR EACH ROW EXECUTE FUNCTION after_death_refuse();
CREATE TRIGGER after_death_refuse BEFORE INSERT ON ip_risk_assessment FOR EACH ROW EXECUTE FUNCTION after_death_refuse();
CREATE TRIGGER after_death_refuse BEFORE INSERT ON ip_ews_review FOR EACH ROW EXECUTE FUNCTION after_death_refuse();
CREATE TRIGGER after_death_refuse BEFORE INSERT ON nursing_assessment FOR EACH ROW EXECUTE FUNCTION after_death_refuse();
CREATE TRIGGER after_death_refuse BEFORE INSERT ON ip_dispense FOR EACH ROW EXECUTE FUNCTION after_death_refuse();
CREATE TRIGGER after_death_refuse BEFORE INSERT ON ot_booking FOR EACH ROW EXECUTE FUNCTION after_death_refuse();

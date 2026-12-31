-- Slice 14 review fixes: (1) the case's current doctor cancels an earlier doctor's emergency prescription; (2) on an emergency case only the CURRENT doctor
-- acknowledges a critical lab value or imaging finding; (3) a death is not before arrival unless the patient was brought dead; (4) a handed-over case's
-- order items, vitals and prescriptions no longer change (an approved refund still cancels a paid item); (5) his_report reads the audit log and the number
-- counters only through views that leave out medico-legal cases. Function names, search_path and grants are unchanged (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION prescription_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  acting uuid;
BEGIN
  SELECT e.patient_id, e.doctor_staff_id, e.status, e.type INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
  IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a prescription is for its visit''s patient' USING ERRCODE = 'HIS15';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  -- On an emergency case the prescription's own doctor may be an earlier one (a take-over): the current doctor still prescribes and cancels; what a prescription is stays frozen below.
  IF acting IS DISTINCT FROM enc.doctor_staff_id
     OR (NEW.doctor_staff_id <> enc.doctor_staff_id AND (TG_OP = 'INSERT' OR enc.type <> 'EMERGENCY')) THEN
    RAISE EXCEPTION 'only the visit''s own doctor prescribes and cancels' USING ERRCODE = 'HIS15';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'SIGNED' OR NEW.cancel_reason IS NOT NULL OR NEW.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new prescription is SIGNED' USING ERRCODE = 'HIS15';
    END IF;
    IF enc.status <> 'IN_CONSULTATION' THEN
      RAISE EXCEPTION 'prescriptions are written only while the patient is with the doctor' USING ERRCODE = 'HIS15';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.allergy_review r WHERE r.encounter_id = NEW.encounter_id) THEN
      RAISE EXCEPTION 'prescribing needs the allergy list reviewed in this visit' USING ERRCODE = 'HIS15';
    END IF;
    NEW.version := 0;
    NEW.signed_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.encounter_id, NEW.patient_id, NEW.doctor_staff_id, NEW.signed_at, NEW.dose_rule_set_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.encounter_id, OLD.patient_id, OLD.doctor_staff_id, OLD.signed_at, OLD.dose_rule_set_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what a prescription is never changes' USING ERRCODE = 'HIS15';
  END IF;
  IF OLD.status <> 'SIGNED' OR NEW.status <> 'CANCELLED' THEN
    RAISE EXCEPTION 'a prescription moves only from SIGNED to CANCELLED' USING ERRCODE = 'HIS15';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a prescription moves its version by one' USING ERRCODE = 'HIS15';
  END IF;
  IF enc.status NOT IN ('IN_CONSULTATION', 'COMPLETED') THEN
    RAISE EXCEPTION 'a prescription is cancelled only on a visit with the doctor or finished' USING ERRCODE = 'HIS15';
  END IF;
  IF EXISTS (SELECT 1 FROM public.dispense d WHERE d.prescription_id = OLD.id AND d.status <> 'CANCELLED') THEN
    RAISE EXCEPTION 'a prescription with an active dispense is not cancelled' USING ERRCODE = 'HIS15';
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
END $$;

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
    -- An emergency case's alert is the current doctor's (the earlier doctor no longer has the patient); any other visit's, the ordering doctor's.
    IF NOT EXISTS (SELECT 1 FROM public.app_user u JOIN public.encounter e ON e.id = OLD.encounter_id
                    WHERE u.id = me AND u.staff_id IS NOT NULL
                      AND u.staff_id = CASE WHEN e.type = 'EMERGENCY' THEN e.doctor_staff_id ELSE OLD.ordering_doctor_staff_id END) THEN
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
    -- An emergency case's alert is the current doctor's (the earlier doctor no longer has the patient); any other visit's, the ordering doctor's.
    IF NOT EXISTS (SELECT 1 FROM public.app_user u JOIN public.encounter e ON e.id = OLD.encounter_id
                    WHERE u.id = me AND u.staff_id IS NOT NULL
                      AND u.staff_id = CASE WHEN e.type = 'EMERGENCY' THEN e.doctor_staff_id ELSE OLD.ordering_doctor_staff_id END) THEN
      RAISE EXCEPTION 'only the ordering doctor acknowledges a critical finding' USING ERRCODE = 'HIS19';
    END IF;
  END IF;
  NEW.closed_at := now();
  NEW.closed_by_id := me;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION ed_disposition_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  cs record;
  acting uuid;
BEGIN
  SELECT c.encounter_id, c.patient_id, c.arrived_at, c.disposed_at, e.status, e.doctor_staff_id INTO cs
    FROM public.ed_case c JOIN public.encounter e ON e.id = c.encounter_id WHERE c.id = NEW.ed_case_id;
  IF NOT FOUND OR cs.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a disposition is for its case''s patient' USING ERRCODE = 'HIS21';
  END IF;
  IF cs.disposed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a case has one disposition' USING ERRCODE = 'HIS21';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF cs.status <> 'IN_CONSULTATION' OR cs.doctor_staff_id IS NULL OR acting IS DISTINCT FROM cs.doctor_staff_id OR NEW.disposed_by_staff_id <> cs.doctor_staff_id THEN
    RAISE EXCEPTION 'only the case''s doctor disposes of it, while the patient is with them' USING ERRCODE = 'HIS21';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.consultation_note n WHERE n.encounter_id = cs.encounter_id AND n.current_version >= 1) THEN
    RAISE EXCEPTION 'a case is disposed only after its consultation note is signed' USING ERRCODE = 'HIS21';
  END IF;
  IF NEW.admission_request_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.admission_request r WHERE r.id = NEW.admission_request_id AND r.source_encounter_id = cs.encounter_id AND r.patient_id = NEW.patient_id) THEN
    RAISE EXCEPTION 'an admit disposition names the admission request of this case' USING ERRCODE = 'HIS21';
  END IF;
  IF NEW.opd_referral_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.opd_referral r WHERE r.id = NEW.opd_referral_id AND r.from_encounter_id = cs.encounter_id AND r.patient_id = NEW.patient_id) THEN
    RAISE EXCEPTION 'a to-OPD disposition names the referral of this case' USING ERRCODE = 'HIS21';
  END IF;
  IF NEW.lama_witness_staff_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.staff st WHERE st.id = NEW.lama_witness_staff_id AND st.status IN ('ACTIVE', 'NOTICE')) THEN
    RAISE EXCEPTION 'the witness of a LAMA is serving staff' USING ERRCODE = 'HIS21';
  END IF;
  IF NEW.death_at IS NOT NULL AND (NEW.death_at > now() OR NEW.death_at < cs.arrived_at - CASE WHEN NEW.brought_dead IS TRUE THEN interval '1 day' ELSE interval '0' END) THEN
    RAISE EXCEPTION 'a death is recorded between the arrival (a day before it for one brought dead) and now' USING ERRCODE = 'HIS21';
  END IF;
  NEW.disposed_at := now();
  NEW.disposed_by_id := public.his_current_user_id();
  RETURN NEW;
END $$;

-- Frozen after hand-over, now for changes too: cancelling an order item, marking vitals in error and cancelling a prescription are refused (HIS21).
-- A paid item's refund, once approved, still cancels it (billing's own rule), so that one change is let through.
CREATE OR REPLACE FUNCTION aa_ed_frozen() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'clinical_order_item' AND EXISTS (
       SELECT 1 FROM public.billing_refund r JOIN public.charge c ON c.id = r.charge_id
        WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = OLD.id AND c.entry_type = 'CHARGE' AND r.status = 'APPROVED') THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.ed_case c WHERE c.encounter_id = NEW.encounter_id AND c.departed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'the emergency case has been handed over: nothing about it changes' USING ERRCODE = 'HIS21';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER aa_ed_frozen ON clinical_order_item;
DROP TRIGGER aa_ed_frozen ON vitals;
DROP TRIGGER aa_ed_frozen ON prescription;
CREATE TRIGGER aa_ed_frozen BEFORE INSERT OR UPDATE ON clinical_order_item FOR EACH ROW EXECUTE FUNCTION aa_ed_frozen();
CREATE TRIGGER aa_ed_frozen BEFORE INSERT OR UPDATE ON vitals FOR EACH ROW EXECUTE FUNCTION aa_ed_frozen();
CREATE TRIGGER aa_ed_frozen BEFORE INSERT OR UPDATE ON prescription FOR EACH ROW EXECUTE FUNCTION aa_ed_frozen();

-- 5. The report role reads the audit log and the number counters only through views without medico-legal cases.
REVOKE SELECT ON audit_event, number_series_counter FROM his_report;
CREATE VIEW report_audit_event WITH (security_barrier = true) AS
  SELECT id, occurred_at, table_name, row_id, action, user_id, request_id, changed_fields, row_digest
    FROM audit_event
   WHERE table_name NOT IN ('mlc_record', 'mlc_record_version')
     AND NOT (table_name = 'ed_case' AND 'is_mlc' = ANY (changed_fields));
CREATE VIEW report_number_series_counter WITH (security_barrier = true) AS
  SELECT * FROM number_series_counter WHERE series <> 'ed.mlc';
REVOKE ALL ON report_audit_event, report_number_series_counter FROM PUBLIC, his_app;
GRANT SELECT ON report_audit_event, report_number_series_counter TO his_report;

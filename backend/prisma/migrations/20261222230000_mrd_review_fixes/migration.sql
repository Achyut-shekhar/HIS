-- Slice 26 review fixes (MR-I1, MR-I2, MR-I3/MR-P1, MR-I5, MR-I6, MR-P4, MR-P5). Each function is re-created from its latest definition (20261222101000_mrd_guards, 20261222111000_mrd_release_guards).
-- The lock reaches the OT case and its checklist, operation note and anaesthesia record, and the handover addenda; a record closes only with active codes and the retention its stay's class
-- and rule give; a release is approved and recorded only for stays of the patient's family and, for a stay that is medico-legal now, by the medical superintendent.

CREATE OR REPLACE FUNCTION aa_mrd_closed() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm uuid;
  st text;
  chart_status text;
BEGIN
  IF TG_TABLE_NAME IN ('ip_death_certificate', 'ip_death_detail', 'ip_body_handover', 'ip_death_registration', 'ip_abscond_detail', 'ip_death_void_proposal') THEN
    SELECT r.admission_id INTO adm FROM public.ip_end_record r WHERE r.id = NEW.end_record_id;
  ELSIF TG_TABLE_NAME = 'ot_operation_note_addendum' THEN
    SELECT b.admission_id INTO adm FROM public.ot_operation_note n JOIN public.ot_case c ON c.id = n.case_id JOIN public.ot_booking b ON b.id = c.booking_id WHERE n.id = NEW.note_id;
  ELSIF TG_TABLE_NAME = 'ot_anaesthesia_addendum' THEN
    SELECT b.admission_id INTO adm FROM public.ot_anaesthesia_record n JOIN public.ot_case c ON c.id = n.case_id JOIN public.ot_booking b ON b.id = c.booking_id WHERE n.id = NEW.record_id;
  ELSIF TG_TABLE_NAME = 'ot_case' THEN
    SELECT b.admission_id INTO adm FROM public.ot_booking b WHERE b.id = NEW.booking_id;
  ELSIF TG_TABLE_NAME IN ('ot_checklist_phase', 'ot_operation_note', 'ot_anaesthesia_record') THEN
    SELECT b.admission_id INTO adm FROM public.ot_case c JOIN public.ot_booking b ON b.id = c.booking_id WHERE c.id = NEW.case_id;
  ELSIF TG_TABLE_NAME = 'ot_checklist_answer' THEN
    SELECT b.admission_id INTO adm FROM public.ot_checklist_phase ph JOIN public.ot_case c ON c.id = ph.case_id JOIN public.ot_booking b ON b.id = c.booking_id WHERE ph.id = NEW.phase_id;
  ELSIF TG_TABLE_NAME = 'ip_handover_addendum' THEN
    SELECT n.admission_id INTO adm FROM public.ip_handover_note n WHERE n.id = NEW.note_id;
  ELSIF TG_TABLE_NAME = 'ip_round_note_version' THEN
    SELECT n.admission_id INTO adm FROM public.ip_round_note n WHERE n.id = NEW.note_id;
  ELSIF TG_TABLE_NAME IN ('mrd_chart_diagnosis', 'mrd_chart_procedure', 'mrd_chart_exception') THEN
    -- The record's own rows: the chart row is locked FOR SHARE, so a close waits for the writer (and the writer after a close sees CLOSED).
    SELECT c.status INTO chart_status FROM public.mrd_chart c WHERE c.id = NEW.chart_id FOR SHARE;
    IF chart_status = 'CLOSED' THEN
      RAISE EXCEPTION 'the medical record is closed' USING ERRCODE = 'HIS34';
    END IF;
    RETURN NEW;
  ELSE
    adm := NEW.admission_id; -- ip_end_record, ip_med_return, ip_discharge_summary_version, ip_round_note, admission_consent, nursing_assessment
  END IF;
  IF adm IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT a.status::text INTO st FROM public.admission a WHERE a.id = adm;
  IF st IS DISTINCT FROM 'ENDED' THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM public.admission a WHERE a.id = adm FOR SHARE;
  IF EXISTS (SELECT 1 FROM public.mrd_chart c WHERE c.admission_id = adm AND c.status = 'CLOSED') THEN
    RAISE EXCEPTION 'the medical record is closed' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON ot_case FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON ot_checklist_phase FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON ot_checklist_answer FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON ot_operation_note FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON ot_anaesthesia_record FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT ON ip_handover_addendum FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();

CREATE OR REPLACE FUNCTION mrd_chart_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  adm record;
  endk text;
  ended_on date;
  admitted_on date;
  birth date;
  cls text;
  rl record;
  expected date;
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  SELECT a.status::text AS status, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF TG_OP = 'INSERT' THEN
    IF NOT FOUND OR adm.status <> 'ENDED' THEN
      RAISE EXCEPTION 'a medical record is started for an ended stay only' USING ERRCODE = 'HIS34';
    END IF;
    IF NEW.patient_id <> adm.patient_id OR NEW.status <> 'OPEN' OR NEW.version <> 0 THEN
      RAISE EXCEPTION 'a medical record starts OPEN, for the stay''s patient' USING ERRCODE = 'HIS34';
    END IF;
    IF NEW.file_received_by_staff_id IS NOT NULL AND (acting IS NULL OR NEW.file_received_by_staff_id <> acting) THEN
      RAISE EXCEPTION 'the file is received by the signed-in officer' USING ERRCODE = 'HIS34';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id <> OLD.id OR NEW.admission_id <> OLD.admission_id OR NEW.patient_id <> OLD.patient_id THEN
    RAISE EXCEPTION 'a medical record never moves to another stay or patient' USING ERRCODE = 'HIS34';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a change to a medical record counts one version' USING ERRCODE = 'HIS34';
  END IF;
  IF OLD.status = 'CLOSED' THEN
    -- Frozen: the one change is the approved reopening, which leaves every closing fact and the ticks as they were.
    IF NEW.status <> 'REOPENED' OR NEW.closure_no IS DISTINCT FROM OLD.closure_no OR NEW.closed_at IS DISTINCT FROM OLD.closed_at OR NEW.closed_by_staff_id IS DISTINCT FROM OLD.closed_by_staff_id
       OR NEW.retention_class IS DISTINCT FROM OLD.retention_class OR NEW.retain_until IS DISTINCT FROM OLD.retain_until OR NEW.retention_rule_id IS DISTINCT FROM OLD.retention_rule_id
       OR NEW.file_received_on IS DISTINCT FROM OLD.file_received_on OR NEW.file_received_by_staff_id IS DISTINCT FROM OLD.file_received_by_staff_id
       OR NEW.paper_pages_filed IS DISTINCT FROM OLD.paper_pages_filed THEN
      RAISE EXCEPTION 'the medical record is closed' USING ERRCODE = 'HIS34';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.file_received_by_staff_id IS DISTINCT FROM OLD.file_received_by_staff_id AND NEW.file_received_by_staff_id IS NOT NULL AND (acting IS NULL OR NEW.file_received_by_staff_id <> acting) THEN
    RAISE EXCEPTION 'the file is received by the signed-in officer' USING ERRCODE = 'HIS34';
  END IF;
  IF NEW.status = 'CLOSED' THEN
    IF adm.status <> 'ENDED' OR NEW.closure_no <> OLD.closure_no + 1 OR acting IS NULL OR NEW.closed_by_staff_id IS DISTINCT FROM acting THEN
      RAISE EXCEPTION 'a record is closed once for the stay, by the signed-in officer' USING ERRCODE = 'HIS34';
    END IF;
    -- The retention is the stay's class and that class's rule (E8): derived here from the stay, not taken from the caller.
    SELECT e.kind::text, public.hospital_date(e.ended_at) INTO endk, ended_on FROM public.admission_end e WHERE e.admission_id = NEW.admission_id;
    SELECT public.hospital_date(a.started_at), p.birth_date INTO admitted_on, birth FROM public.admission a JOIN public.patient p ON p.id = a.patient_id WHERE a.id = NEW.admission_id;
    cls := CASE WHEN public.records_stay_medico_legal(NEW.admission_id) THEN 'MLC'
                WHEN endk = 'DEATH' THEN 'DEATH'
                WHEN birth IS NOT NULL AND extract(year FROM age(admitted_on, birth)) < 18 THEN 'MINOR'
                ELSE 'GENERAL' END;
    SELECT r.* INTO rl FROM public.mrd_retention_rule r WHERE r.id = NEW.retention_rule_id;
    IF NOT FOUND OR NEW.retention_class IS DISTINCT FROM cls OR rl.class <> cls THEN
      RAISE EXCEPTION 'a record is closed with the retention class of its stay and a rule of that class' USING ERRCODE = 'HIS34';
    END IF;
    expected := CASE WHEN rl.hold THEN NULL
                     WHEN rl.class = 'MINOR' THEN greatest((ended_on + make_interval(years => rl.years))::date, (birth + make_interval(years => rl.minor_until_age))::date)
                     ELSE (ended_on + make_interval(years => rl.years))::date END;
    IF NEW.retain_until IS DISTINCT FROM expected THEN
      RAISE EXCEPTION 'a record is closed with the retention date its rule gives' USING ERRCODE = 'HIS34';
    END IF;
    NEW.closed_at := now();
  ELSIF NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'a record that is not closed cannot be reopened' USING ERRCODE = 'HIS34';
  ELSIF NEW.closure_no IS DISTINCT FROM OLD.closure_no OR NEW.closed_at IS DISTINCT FROM OLD.closed_at OR NEW.closed_by_staff_id IS DISTINCT FROM OLD.closed_by_staff_id
        OR NEW.retention_class IS DISTINCT FROM OLD.retention_class OR NEW.retain_until IS DISTINCT FROM OLD.retain_until OR NEW.retention_rule_id IS DISTINCT FROM OLD.retention_rule_id THEN
    RAISE EXCEPTION 'the closing facts change only when the record is closed' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION mrd_chart_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  kind text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admission a WHERE a.id = NEW.admission_id AND a.status = 'ENDED') THEN
    RAISE EXCEPTION 'a record is closed for an ended stay only' USING ERRCODE = 'HIS34';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mrd_chart_diagnosis d WHERE d.chart_id = NEW.id AND d.role = 'PRINCIPAL' AND d.superseded_at IS NULL) THEN
    RAISE EXCEPTION 'a record is closed with a principal diagnosis' USING ERRCODE = 'HIS34';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mrd_chart_diagnosis d WHERE d.chart_id = NEW.id AND d.role IN ('PRINCIPAL', 'SECONDARY') AND d.superseded_at IS NULL
                AND substring(d.icd10_code from 1 for 3) BETWEEN 'S00' AND 'T98')
     AND NOT EXISTS (SELECT 1 FROM public.mrd_chart_diagnosis d WHERE d.chart_id = NEW.id AND d.role = 'EXTERNAL_CAUSE' AND d.superseded_at IS NULL) THEN
    RAISE EXCEPTION 'an injury or poisoning is closed with an external cause' USING ERRCODE = 'HIS34';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mrd_chart_diagnosis d WHERE d.chart_id = NEW.id AND d.superseded_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM public.icd10_code i WHERE i.code = d.icd10_code AND i.active))
     OR EXISTS (SELECT 1 FROM public.mrd_chart_procedure p WHERE p.chart_id = NEW.id AND p.superseded_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM public.procedure_code c WHERE c.code = p.procedure_code AND c.active)) THEN
    RAISE EXCEPTION 'a record is closed with active codes of the masters' USING ERRCODE = 'HIS34';
  END IF;
  SELECT e.kind::text INTO kind FROM public.admission_end e WHERE e.admission_id = NEW.admission_id;
  IF (kind = 'DEATH') <> EXISTS (SELECT 1 FROM public.mrd_chart_diagnosis d WHERE d.chart_id = NEW.id AND d.role = 'UNDERLYING_DEATH' AND d.superseded_at IS NULL) THEN
    RAISE EXCEPTION 'the underlying cause of death is coded for a death, and only for a death' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION record_release_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  ar record;
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'a release is written by signed-in staff' USING ERRCODE = 'HIS34';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'REQUESTED' OR NEW.version <> 0 OR NEW.approval_request_id IS NOT NULL OR NEW.requested_by_staff_id <> acting
       OR NOT public.records_user_holds(uid, 'records.release.request') THEN
      RAISE EXCEPTION 'a release request starts REQUESTED, entered by the signed-in medical records officer' USING ERRCODE = 'HIS34';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.merged_into_id IS NULL) THEN
      RAISE EXCEPTION 'a release is for the patient record that stays' USING ERRCODE = 'HIS34';
    END IF;
    IF NEW.evidence_date IS NOT NULL AND NEW.evidence_date > public.hospital_today() THEN
      RAISE EXCEPTION 'the date of the evidence is not in the future' USING ERRCODE = 'HIS34';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status NOT IN ('REQUESTED', 'APPROVED') THEN
    RAISE EXCEPTION 'a release that is released, refused or cancelled is frozen' USING ERRCODE = 'HIS34';
  END IF;
  IF NEW.id <> OLD.id OR NEW.number <> OLD.number OR NEW.patient_id <> OLD.patient_id OR NEW.requester_kind <> OLD.requester_kind OR NEW.requester_name <> OLD.requester_name
     OR NEW.relation IS DISTINCT FROM OLD.relation OR NEW.id_proof_type IS DISTINCT FROM OLD.id_proof_type OR NEW.id_proof_last4 IS DISTINCT FROM OLD.id_proof_last4
     OR NEW.purpose <> OLD.purpose OR NEW.legal_basis <> OLD.legal_basis OR NEW.needs_ms <> OLD.needs_ms OR NEW.requested_by_staff_id <> OLD.requested_by_staff_id
     OR NEW.evidence_reference IS DISTINCT FROM OLD.evidence_reference OR NEW.evidence_date IS DISTINCT FROM OLD.evidence_date
     OR NEW.evidence_authority IS DISTINCT FROM OLD.evidence_authority OR NEW.evidence_officer IS DISTINCT FROM OLD.evidence_officer THEN
    RAISE EXCEPTION 'a release request never changes: only its state moves' USING ERRCODE = 'HIS34';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a change to a release counts one version' USING ERRCODE = 'HIS34';
  END IF;

  IF OLD.status = 'REQUESTED' AND NEW.status = 'REQUESTED' THEN
    -- the approval request is attached once
    IF OLD.approval_request_id IS NOT NULL OR NEW.approval_request_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.id = NEW.approval_request_id AND a.kind = 'records.release' AND a.subject_id = NEW.id AND a.status = 'PENDING') THEN
      RAISE EXCEPTION 'a release request is attached to its own pending approval once' USING ERRCODE = 'HIS34';
    END IF;
  ELSIF OLD.status = 'REQUESTED' AND NEW.status IN ('APPROVED', 'REFUSED') THEN
    SELECT a.status::text AS status INTO ar FROM public.approval_request a
     WHERE a.id = OLD.approval_request_id AND a.kind = 'records.release' AND a.subject_id = OLD.id AND a.decided_by_id = uid;
    IF NOT FOUND OR ar.status <> (CASE NEW.status WHEN 'APPROVED' THEN 'APPROVED' ELSE 'REJECTED' END) OR NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id
       OR NEW.decided_by_staff_id IS DISTINCT FROM acting THEN
      RAISE EXCEPTION 'a release is decided as its approval was decided, by the approver' USING ERRCODE = 'HIS34';
    END IF;
    IF NEW.status = 'APPROVED' THEN
      IF EXISTS (SELECT 1 FROM public.record_release_item i JOIN public.admission a ON a.id = i.admission_id
                  WHERE i.release_id = OLD.id AND NOT (a.patient_id = ANY (public.patient_family_ids(OLD.patient_id)))) THEN
        RAISE EXCEPTION 'a stay of this release is no longer of the patient''s record' USING ERRCODE = 'HIS34';
      END IF;
    END IF;
    IF NOT public.records_user_holds(uid, 'records.release.approve')
       OR ((OLD.needs_ms OR EXISTS (SELECT 1 FROM public.record_release_item i WHERE i.release_id = OLD.id AND public.records_stay_medico_legal(i.admission_id)))
           AND NOT public.records_user_holds(uid, 'records.chart.reopen.approve')) THEN
      RAISE EXCEPTION 'a medico-legal release, a police requisition or a court order is decided by the medical superintendent' USING ERRCODE = 'HIS34';
    END IF;
    NEW.decided_at := now();
  ELSIF OLD.status = 'REQUESTED' AND NEW.status = 'CANCELLED' THEN
    IF NEW.cancelled_by_staff_id IS DISTINCT FROM acting OR acting <> OLD.requested_by_staff_id
       OR (OLD.approval_request_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.id = OLD.approval_request_id AND a.status = 'WITHDRAWN')) THEN
      RAISE EXCEPTION 'a release request is cancelled by the officer who made it, with its approval withdrawn' USING ERRCODE = 'HIS34';
    END IF;
    NEW.cancelled_at := now();
  ELSIF OLD.status = 'APPROVED' AND NEW.status = 'RELEASED' THEN
    IF NEW.released_by_staff_id IS DISTINCT FROM acting OR NOT public.records_user_holds(uid, 'records.release.record')
       OR NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id OR NEW.decided_by_staff_id IS DISTINCT FROM OLD.decided_by_staff_id OR NEW.decided_at IS DISTINCT FROM OLD.decided_at THEN
      RAISE EXCEPTION 'an approved release is recorded by a medical records officer' USING ERRCODE = 'HIS34';
    END IF;
    IF EXISTS (SELECT 1 FROM public.record_release_item i JOIN public.admission a ON a.id = i.admission_id
                WHERE i.release_id = OLD.id AND NOT (a.patient_id = ANY (public.patient_family_ids(OLD.patient_id)))) THEN
      RAISE EXCEPTION 'a stay of this release is no longer of the patient''s record' USING ERRCODE = 'HIS34';
    END IF;
    IF NEW.release_mode = 'IN_PERSON' AND OLD.id_proof_type IS NOT NULL AND (NEW.received_id_type IS DISTINCT FROM OLD.id_proof_type OR upper(NEW.received_id_last4) IS DISTINCT FROM upper(OLD.id_proof_last4)) THEN
      RAISE EXCEPTION 'the ID shown at the release is not the one of the request' USING ERRCODE = 'HIS34';
    END IF;
    NEW.released_at := now();
  ELSE
    RAISE EXCEPTION 'a release moves REQUESTED to APPROVED, REFUSED or CANCELLED, and APPROVED to RELEASED' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NEW;
END $$;

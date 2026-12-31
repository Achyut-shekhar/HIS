-- Slice 26 (E2, E6, E12): the guards of the medical record, SQLSTATE HIS34 ("the medical record is closed" and the rules of the record itself), and the lock that a CLOSED record puts
-- on the clinical writes of its stay. Each rule the services check first is checked here again.

-- ---- The lock. One trigger function, one trigger name (aa_mrd_closed, which fires before every other BEFORE trigger of the table), on each table whose writes a closed record
-- refuses: the death steps, the end record, the medicine returns (the nurse's insert only: the pharmacist's check moves stock and money and is not locked, MR9), the OT addenda,
-- the discharge summary, round notes, consents, the nursing assessment, and the record's own coding and exceptions. A write to a stay that is not ENDED passes without a lock (no
-- record can be closed then). For an ENDED stay the writer takes the admission row FOR SHARE, so a close (which takes it FOR UPDATE) waits for the writer and a writer that
-- comes after the close sees CLOSED.
CREATE FUNCTION aa_mrd_closed() RETURNS trigger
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
REVOKE ALL ON FUNCTION aa_mrd_closed() FROM PUBLIC;

CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON ip_death_certificate FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON ip_death_detail FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON ip_body_handover FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON ip_death_registration FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON ip_abscond_detail FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT ON ip_death_void_proposal FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON ip_end_record FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT ON ip_med_return FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT ON ot_operation_note_addendum FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT ON ot_anaesthesia_addendum FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON ip_discharge_summary_version FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON ip_round_note FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON ip_round_note_version FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON admission_consent FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON nursing_assessment FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON mrd_chart_diagnosis FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON mrd_chart_procedure FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();
CREATE TRIGGER aa_mrd_closed BEFORE INSERT OR UPDATE ON mrd_chart_exception FOR EACH ROW EXECUTE FUNCTION aa_mrd_closed();

-- ---- The record
CREATE FUNCTION mrd_chart_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  adm record;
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
    NEW.closed_at := now();
  ELSIF NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'a record that is not closed cannot be reopened' USING ERRCODE = 'HIS34';
  ELSIF NEW.closure_no IS DISTINCT FROM OLD.closure_no OR NEW.closed_at IS DISTINCT FROM OLD.closed_at OR NEW.closed_by_staff_id IS DISTINCT FROM OLD.closed_by_staff_id
        OR NEW.retention_class IS DISTINCT FROM OLD.retention_class OR NEW.retain_until IS DISTINCT FROM OLD.retain_until OR NEW.retention_rule_id IS DISTINCT FROM OLD.retention_rule_id THEN
    RAISE EXCEPTION 'the closing facts change only when the record is closed' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mrd_chart_guard() FROM PUBLIC;
CREATE TRIGGER mrd_chart_guard BEFORE INSERT OR UPDATE ON mrd_chart FOR EACH ROW EXECUTE FUNCTION mrd_chart_guard();

-- A CLOSED record has a principal diagnosis, an external cause when a diagnosis is an injury or poisoning (S00 to T98), and for a death the underlying cause (and only a death has
-- one). The coding rows are in other tables, so this is checked at commit.
CREATE FUNCTION mrd_chart_complete() RETURNS trigger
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
  SELECT e.kind::text INTO kind FROM public.admission_end e WHERE e.admission_id = NEW.admission_id;
  IF (kind = 'DEATH') <> EXISTS (SELECT 1 FROM public.mrd_chart_diagnosis d WHERE d.chart_id = NEW.id AND d.role = 'UNDERLYING_DEATH' AND d.superseded_at IS NULL) THEN
    RAISE EXCEPTION 'the underlying cause of death is coded for a death, and only for a death' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION mrd_chart_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER mrd_chart_complete AFTER INSERT OR UPDATE ON mrd_chart DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status = 'CLOSED') EXECUTE FUNCTION mrd_chart_complete();

-- The closing history: a CLOSED event for the record's closing, a REOPENED one for the reopening; never changed.
CREATE FUNCTION mrd_chart_event_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  c record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a record event never changes' USING ERRCODE = 'HIS34';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  SELECT x.status, x.closure_no INTO c FROM public.mrd_chart x WHERE x.id = NEW.chart_id;
  IF NOT FOUND OR c.closure_no <> NEW.closure_no OR c.status <> NEW.kind OR acting IS NULL OR NEW.by_staff_id <> acting THEN
    RAISE EXCEPTION 'a record event is written with the closing or reopening it records, by the signed-in staff' USING ERRCODE = 'HIS34';
  END IF;
  NEW.at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mrd_chart_event_guard() FROM PUBLIC;
CREATE TRIGGER mrd_chart_event_guard BEFORE INSERT OR UPDATE ON mrd_chart_event FOR EACH ROW EXECUTE FUNCTION mrd_chart_event_guard();

-- Coding rows: an active code; the underlying cause of a death stay only; a superseded row never comes back and nothing else of it changes.
CREATE FUNCTION mrd_chart_diagnosis_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  kind text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.superseded_at IS NOT NULL OR NEW.superseded_at IS NULL OR NEW.chart_id <> OLD.chart_id OR NEW.role <> OLD.role OR NEW.icd10_code <> OLD.icd10_code OR NEW.position <> OLD.position THEN
      RAISE EXCEPTION 'a coded diagnosis is only superseded, once' USING ERRCODE = 'HIS34';
    END IF;
    NEW.superseded_at := now();
    RETURN NEW;
  END IF;
  IF NEW.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'a coded diagnosis starts live' USING ERRCODE = 'HIS34';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.icd10_code i WHERE i.code = NEW.icd10_code AND i.active) THEN
    RAISE EXCEPTION 'the ICD-10 code is not an active code of the master' USING ERRCODE = 'HIS34';
  END IF;
  IF NEW.role = 'UNDERLYING_DEATH' THEN
    SELECT e.kind::text INTO kind FROM public.mrd_chart c JOIN public.admission_end e ON e.admission_id = c.admission_id WHERE c.id = NEW.chart_id;
    IF kind IS DISTINCT FROM 'DEATH' THEN
      RAISE EXCEPTION 'the underlying cause of death is coded for a death only' USING ERRCODE = 'HIS34';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mrd_chart_diagnosis_guard() FROM PUBLIC;
CREATE TRIGGER mrd_chart_diagnosis_guard BEFORE INSERT OR UPDATE ON mrd_chart_diagnosis FOR EACH ROW EXECUTE FUNCTION mrd_chart_diagnosis_guard();

CREATE FUNCTION mrd_chart_procedure_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.superseded_at IS NOT NULL OR NEW.superseded_at IS NULL OR NEW.chart_id <> OLD.chart_id OR NEW.procedure_code <> OLD.procedure_code OR NEW.done_on <> OLD.done_on
       OR NEW.ot_case_id IS DISTINCT FROM OLD.ot_case_id OR NEW.position <> OLD.position THEN
      RAISE EXCEPTION 'a coded procedure is only superseded, once' USING ERRCODE = 'HIS34';
    END IF;
    NEW.superseded_at := now();
    RETURN NEW;
  END IF;
  IF NEW.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'a coded procedure starts live' USING ERRCODE = 'HIS34';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.procedure_code p WHERE p.code = NEW.procedure_code AND p.active) THEN
    RAISE EXCEPTION 'the procedure code is not an active code of the master' USING ERRCODE = 'HIS34';
  END IF;
  IF NEW.done_on > public.hospital_today() THEN
    RAISE EXCEPTION 'a procedure is not done in the future' USING ERRCODE = 'HIS34';
  END IF;
  IF NEW.ot_case_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.mrd_chart c JOIN public.ot_booking b ON b.admission_id = c.admission_id JOIN public.ot_case oc ON oc.booking_id = b.id
        WHERE c.id = NEW.chart_id AND oc.id = NEW.ot_case_id) THEN
    RAISE EXCEPTION 'the operation theatre case belongs to another stay' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mrd_chart_procedure_guard() FROM PUBLIC;
CREATE TRIGGER mrd_chart_procedure_guard BEFORE INSERT OR UPDATE ON mrd_chart_procedure FOR EACH ROW EXECUTE FUNCTION mrd_chart_procedure_guard();

-- An item is accepted as missing by the signed-in officer, never changed.
CREATE FUNCTION mrd_chart_exception_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'an item accepted as missing never changes' USING ERRCODE = 'HIS34';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL OR NEW.by_staff_id <> acting THEN
    RAISE EXCEPTION 'an item is accepted as missing by the signed-in officer' USING ERRCODE = 'HIS34';
  END IF;
  NEW.at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mrd_chart_exception_guard() FROM PUBLIC;
CREATE TRIGGER mrd_chart_exception_guard BEFORE INSERT OR UPDATE ON mrd_chart_exception FOR EACH ROW EXECUTE FUNCTION mrd_chart_exception_guard();

-- ---- A yes or no from the emergency module: the MLC register entry of the admission's emergency case is complete. Nothing of the restricted record crosses (mlc_record and
-- mlc_record_version are behind row level security): a case marked MLC has its record with at least one version (guaranteed by ed_case_mlc_record_exists and
-- mlc_record_has_version), so this is false only for a case marked MLC whose record has no version. False for a stay with no MLC case.
CREATE FUNCTION ip_admission_mlc_entry_complete(p_admission uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT EXISTS (SELECT 1 FROM public.mlc_record m JOIN public.mlc_record_version v ON v.mlc_record_id = m.id WHERE m.ed_case_id = c.id)
                     FROM public.admission a JOIN public.admission_request r ON r.id = a.admission_request_id
                     JOIN public.ed_case c ON c.encounter_id = r.source_encounter_id AND c.is_mlc
                    WHERE a.id = p_admission), false)
$$;
REVOKE ALL ON FUNCTION ip_admission_mlc_entry_complete(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_admission_mlc_entry_complete(uuid) TO his_app;

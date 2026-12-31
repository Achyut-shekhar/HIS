-- Slice 4 review fixes (backend).

-- 1. Diagnoses join a note version only in the transaction (and by the user) that signs it.
CREATE OR REPLACE FUNCTION consultation_diagnosis_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'diagnoses of a signed note version never change' USING ERRCODE = 'HIS14';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.consultation_note_version v
                  WHERE v.id = NEW.note_version_id AND v.signed_at = now()
                    AND v.signed_by_id = public.his_current_user_id()) THEN
    RAISE EXCEPTION 'diagnoses can be added only in the transaction that signs the note version' USING ERRCODE = 'HIS14';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.icd10_code c WHERE c.code = NEW.icd10_code AND c.active) THEN
    RAISE EXCEPTION 'diagnosis code must exist and be active in icd10_code' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NEW;
END $$;

-- 2. A new consultation note starts at version 1 (the client sends 0 for "no note yet").
CREATE OR REPLACE FUNCTION consultation_note_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_doc uuid;
  v_status public.opd_visit_status;
  v_acting uuid;
BEGIN
  SELECT e.doctor_staff_id, e.status INTO v_doc, v_status FROM public.encounter e WHERE e.id = NEW.encounter_id;
  SELECT u.staff_id INTO v_acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF v_doc IS NULL OR v_acting IS DISTINCT FROM v_doc OR NEW.doctor_staff_id IS DISTINCT FROM v_doc THEN
    RAISE EXCEPTION 'only the visit''s own doctor writes the consultation note' USING ERRCODE = 'HIS14';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF v_status <> 'IN_CONSULTATION' THEN
      RAISE EXCEPTION 'a consultation note starts only while the patient is with the doctor' USING ERRCODE = 'HIS14';
    END IF;
    IF NEW.status <> 'DRAFT' OR NEW.current_version <> 0 THEN
      RAISE EXCEPTION 'a new consultation note starts as DRAFT with version 0' USING ERRCODE = 'HIS14';
    END IF;
    NEW.version := 1; -- a new note starts at 1: the client's "no note yet" is 0, so a stale save is a conflict
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.encounter_id, NEW.doctor_staff_id) IS DISTINCT FROM (OLD.id, OLD.encounter_id, OLD.doctor_staff_id) THEN
    RAISE EXCEPTION 'a consultation note keeps its visit and doctor' USING ERRCODE = 'HIS14';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a consultation note moves its version by one' USING ERRCODE = 'HIS14';
  END IF;
  IF OLD.current_version = 0 AND v_status <> 'IN_CONSULTATION' THEN
    RAISE EXCEPTION 'an unsigned consultation note can be edited or signed only while with the doctor' USING ERRCODE = 'HIS14';
  END IF;
  IF OLD.current_version >= 1 AND v_status NOT IN ('IN_CONSULTATION', 'COMPLETED') THEN
    RAISE EXCEPTION 'this visit cannot carry a note in its current status' USING ERRCODE = 'HIS14';
  END IF;
  IF OLD.status = 'DRAFT' AND NEW.status = 'DRAFT' THEN
    IF NEW.current_version IS DISTINCT FROM OLD.current_version THEN
      RAISE EXCEPTION 'saving a draft keeps current_version fixed' USING ERRCODE = 'HIS14';
    END IF;
  ELSIF OLD.status = 'DRAFT' AND NEW.status = 'SIGNED' THEN
    IF NEW.current_version IS DISTINCT FROM OLD.current_version + 1 THEN
      RAISE EXCEPTION 'signing advances current_version by one' USING ERRCODE = 'HIS14';
    END IF;
  ELSIF OLD.status = 'SIGNED' AND NEW.status = 'DRAFT' THEN
    IF NEW.current_version IS DISTINCT FROM OLD.current_version THEN
      RAISE EXCEPTION 'amending opens a draft without changing current_version' USING ERRCODE = 'HIS14';
    END IF;
  ELSE
    RAISE EXCEPTION 'a consultation note moves only DRAFT->DRAFT, DRAFT->SIGNED or SIGNED->DRAFT' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NEW;
END $$;

-- 8. Wrong vitals can be marked entered in error after the visit is finished (only that transition).
CREATE OR REPLACE FUNCTION vitals_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_status public.opd_visit_status;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'new vitals must start ACTIVE' USING ERRCODE = 'HIS14';
    END IF;
    SELECT e.status INTO v_status FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF v_status IS NULL OR v_status NOT IN ('WAITING', 'IN_CONSULTATION') THEN
      RAISE EXCEPTION 'vitals are recorded only while a patient is waiting or in consultation' USING ERRCODE = 'HIS14';
    END IF;
    NEW.version := 0;
    NEW.recorded_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.encounter_id, NEW.recorded_at, NEW.height_mm, NEW.weight_g, NEW.bmi_tenths,
      NEW.systolic, NEW.diastolic, NEW.pulse, NEW.temperature_c_tenths, NEW.spo2, NEW.age_years,
      NEW.vital_range_set_id, NEW.flags)
     IS DISTINCT FROM
     (OLD.id, OLD.encounter_id, OLD.recorded_at, OLD.height_mm, OLD.weight_g, OLD.bmi_tenths,
      OLD.systolic, OLD.diastolic, OLD.pulse, OLD.temperature_c_tenths, OLD.spo2, OLD.age_years,
      OLD.vital_range_set_id, OLD.flags) THEN
    RAISE EXCEPTION 'recorded vitals never change: mark them entered in error and record a new set' USING ERRCODE = 'HIS14';
  END IF;
  IF OLD.status <> 'ACTIVE' OR NEW.status <> 'ENTERED_IN_ERROR' THEN
    RAISE EXCEPTION 'vitals can only move from ACTIVE to ENTERED_IN_ERROR' USING ERRCODE = 'HIS14';
  END IF;
  SELECT e.status INTO v_status FROM public.encounter e WHERE e.id = OLD.encounter_id;
  IF v_status NOT IN ('WAITING', 'IN_CONSULTATION', 'COMPLETED') THEN
    RAISE EXCEPTION 'vitals can be marked entered in error only on a visit that is open or finished' USING ERRCODE = 'HIS14';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of vitals moves their version by one' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NEW;
END $$;

-- 4. Vital range sets are frozen once written: ranges only into a set created in the same transaction,
--    never updated; new sets start PROVISIONAL; approval will come through platform/approvals (later slice).
CREATE FUNCTION vital_range_set_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status <> 'PROVISIONAL' THEN
    RAISE EXCEPTION 'a new vital range set starts PROVISIONAL; approval is a separate maker-checker step' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vital_range_set_guard() FROM PUBLIC;
CREATE TRIGGER vital_range_set_guard BEFORE INSERT ON vital_range_set
  FOR EACH ROW EXECUTE FUNCTION vital_range_set_guard();

CREATE FUNCTION vital_range_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a vital range never changes: write a new range set' USING ERRCODE = 'HIS14';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vital_range_set s WHERE s.id = NEW.range_set_id AND s.created_at = now()) THEN
    RAISE EXCEPTION 'ranges can be added only in the transaction that creates their range set' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vital_range_guard() FROM PUBLIC;
CREATE TRIGGER vital_range_guard BEFORE INSERT OR UPDATE ON vital_range
  FOR EACH ROW EXECUTE FUNCTION vital_range_guard();

REVOKE UPDATE (status) ON vital_range_set FROM his_app;

-- 5. ICD-10 titles are frozen (signed notes show the current title); a code can still be deactivated.
REVOKE UPDATE (title) ON icd10_code FROM his_app;

-- 6. his_record_access also logs reads of a table whose row key is its single uuid primary key
--    (patient_allergy_state is keyed by patient_id), so the allergy list gets its own access row.
CREATE OR REPLACE FUNCTION his_record_access(p_table text, p_row_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  uid uuid := public.his_current_user_id(); -- HIS01 outside withTx
  rel regclass;
  keycol name;
  row_exists boolean;
BEGIN
  SELECT c.oid::regclass,
         coalesce(
           (SELECT a.attname FROM pg_catalog.pg_attribute a
             WHERE a.attrelid = c.oid AND a.attname = 'id' AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped),
           (SELECT a.attname FROM pg_catalog.pg_index i
              JOIN pg_catalog.pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
             WHERE i.indrelid = c.oid AND i.indisprimary AND i.indnatts = 1
               AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped))
    INTO rel, keycol
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = p_table AND c.relkind IN ('r', 'p')
     AND EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
                  WHERE t.tgrelid = c.oid AND t.tgname = 'his_audit' AND NOT t.tgisinternal);
  IF rel IS NULL OR keycol IS NULL THEN
    RAISE EXCEPTION 'his_record_access: not an audited table with a uuid id' USING ERRCODE = 'HIS02';
  END IF;
  IF p_row_id IS NULL OR p_row_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'his_record_access: the row id must be a lower-case uuid' USING ERRCODE = 'HIS02';
  END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1::uuid)', rel, keycol) INTO row_exists USING p_row_id;
  IF NOT row_exists THEN
    RAISE EXCEPTION 'his_record_access: no such row' USING ERRCODE = 'HIS02';
  END IF;
  IF EXISTS (SELECT 1 FROM public.audit_event
              WHERE table_name = p_table AND row_id = p_row_id AND action = 'ACCESS'
                AND user_id = uid AND occurred_at > now() - interval '15 minutes') THEN
    RETURN false;
  END IF;
  INSERT INTO public.audit_event (table_name, row_id, action, user_id, request_id)
  VALUES (p_table, p_row_id, 'ACCESS', uid, NULLIF(current_setting('app.request_id', true), ''));
  RETURN true;
END $$;

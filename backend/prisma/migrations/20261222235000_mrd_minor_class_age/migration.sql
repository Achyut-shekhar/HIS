-- The MINOR class uses the app age rule (a 29 February birth turns 18 on 28 February in other years).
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
                WHEN birth IS NOT NULL AND admitted_on < (birth + make_interval(years => 18))::date THEN 'MINOR'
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

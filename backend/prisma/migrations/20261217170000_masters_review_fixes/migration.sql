-- Slice 13 review fixes: (1) a master with an approved set never gets a provisional one (HIS20); (2) a lab or radiology definition
-- is written only by the system user (seeds, fixtures) or by the approval of its DEFINITION_CREATE (HIS20); (3) the gate covers every
-- Laboratory or Radiology service (not only INVESTIGATIONs) and needs a definition with at least one set.

CREATE OR REPLACE FUNCTION master_set_approval_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  want text;
  req record;
  me uuid := public.his_current_user_id();
BEGIN
  IF NEW.status = 'PROVISIONAL' THEN
    IF NEW.approval_request_id IS NOT NULL THEN
      RAISE EXCEPTION 'a provisional set has no approval request' USING ERRCODE = 'HIS20';
    END IF;
    -- A master that has an approved set never gets a provisional one: the newest set is what results, prescriptions and bookings use.
    IF TG_TABLE_NAME = 'lab_range_set' THEN
      IF EXISTS (SELECT 1 FROM public.lab_range_set s WHERE s.definition_id = NEW.definition_id AND s.status = 'APPROVED') THEN
        RAISE EXCEPTION 'a provisional set cannot be written over an approved one' USING ERRCODE = 'HIS20';
      END IF;
    ELSIF TG_TABLE_NAME = 'rad_definition_version' THEN
      IF EXISTS (SELECT 1 FROM public.rad_definition_version s WHERE s.definition_id = NEW.definition_id AND s.status = 'APPROVED') THEN
        RAISE EXCEPTION 'a provisional set cannot be written over an approved one' USING ERRCODE = 'HIS20';
      END IF;
    ELSE
      IF EXISTS (SELECT 1 FROM public.dose_rule_set s WHERE s.status = 'APPROVED') THEN
        RAISE EXCEPTION 'a provisional set cannot be written over an approved one' USING ERRCODE = 'HIS20';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  want := CASE TG_TABLE_NAME
            WHEN 'lab_range_set' THEN 'lab.test_setup_change'
            WHEN 'rad_definition_version' THEN 'radiology.study_setup_change'
            ELSE 'pharmacy.formulary_change' END;
  SELECT r.kind, r.status, r.decided_by_id, r.subject_id INTO req FROM public.approval_request r WHERE r.id = NEW.approval_request_id;
  IF NOT FOUND OR req.kind <> want OR req.status <> 'APPROVED' OR req.decided_by_id IS DISTINCT FROM me THEN
    RAISE EXCEPTION 'an approved set is written only by the approval of its own kind, decided by the user writing it' USING ERRCODE = 'HIS20';
  END IF;
  -- And the approved change is about this very master.
  IF TG_TABLE_NAME = 'dose_rule_set' THEN
    IF NOT EXISTS (SELECT 1 FROM public.master_change c WHERE c.id = req.subject_id AND c.kind = want AND c.op = 'DOSE_RULES') THEN
      RAISE EXCEPTION 'the approved change is not a change of the dose rules' USING ERRCODE = 'HIS20';
    END IF;
  ELSIF TG_TABLE_NAME = 'lab_range_set' THEN
    IF NOT EXISTS (SELECT 1 FROM public.master_change c WHERE c.id = req.subject_id AND c.kind = want
                    AND ((c.op = 'RANGE_SET' AND c.target_id = NEW.definition_id)
                      OR (c.op = 'DEFINITION_CREATE' AND NEW.version = 1
                          AND c.target_id = (SELECT d.service_id FROM public.lab_test_definition d WHERE d.id = NEW.definition_id)))) THEN
      RAISE EXCEPTION 'the approved change is not a change of this test' USING ERRCODE = 'HIS20';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.master_change c WHERE c.id = req.subject_id AND c.kind = want
                    AND ((c.op = 'VERSION' AND c.target_id = NEW.definition_id)
                      OR (c.op = 'DEFINITION_CREATE' AND NEW.version = 1
                          AND c.target_id = (SELECT d.service_id FROM public.rad_study_definition d WHERE d.id = NEW.definition_id)))) THEN
      RAISE EXCEPTION 'the approved change is not a change of this study' USING ERRCODE = 'HIS20';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION lab_test_definition_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.service_id, NEW.container, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.service_id, OLD.container, OLD.created_at) THEN
      RAISE EXCEPTION 'a lab test definition never changes but its pathologist release: its ranges are versioned sets' USING ERRCODE = 'HIS18';
    END IF;
    IF NEW.needs_pathologist IS DISTINCT FROM OLD.needs_pathologist AND NOT EXISTS (
         SELECT 1 FROM public.approval_request r JOIN public.master_change c ON c.id = r.subject_id
          WHERE r.kind = 'lab.test_setup_change' AND r.status = 'APPROVED' AND r.decided_by_id = public.his_current_user_id()
            AND r.decided_at = now() AND c.kind = r.kind AND c.op = 'DEFINITION_UPDATE' AND c.target_id = OLD.id) THEN
      RAISE EXCEPTION 'the pathologist release of a test changes only by an approved change decided by the user writing it' USING ERRCODE = 'HIS20';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.billable_service s JOIN public.department d ON d.id = s.department_id
                  WHERE s.id = NEW.service_id AND s.category = 'INVESTIGATION' AND d.code = 'LABORATORY') THEN
    RAISE EXCEPTION 'a lab test is defined for an investigation of the Laboratory department' USING ERRCODE = 'HIS18';
  END IF;
  IF public.his_current_user_id() IS DISTINCT FROM '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid AND NOT EXISTS (
       SELECT 1 FROM public.approval_request r JOIN public.master_change c ON c.id = r.subject_id
        WHERE r.kind = 'lab.test_setup_change' AND r.status = 'APPROVED' AND r.decided_by_id = public.his_current_user_id()
          AND r.decided_at = now() AND c.kind = r.kind AND c.op = 'DEFINITION_CREATE' AND c.target_id = NEW.service_id) THEN
    RAISE EXCEPTION 'a definition is written only by an approved change decided by the user writing it' USING ERRCODE = 'HIS20';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION rad_study_definition_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a study definition never changes: its settings are versioned sets' USING ERRCODE = 'HIS19';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.billable_service s JOIN public.department d ON d.id = s.department_id
                  WHERE s.id = NEW.service_id AND s.category = 'INVESTIGATION' AND d.code = 'RADIOLOGY') THEN
    RAISE EXCEPTION 'a study is defined for an investigation of the Radiology department' USING ERRCODE = 'HIS19';
  END IF;
  IF public.his_current_user_id() IS DISTINCT FROM '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid AND NOT EXISTS (
       SELECT 1 FROM public.approval_request r JOIN public.master_change c ON c.id = r.subject_id
        WHERE r.kind = 'radiology.study_setup_change' AND r.status = 'APPROVED' AND r.decided_by_id = public.his_current_user_id()
          AND r.decided_at = now() AND c.kind = r.kind AND c.op = 'DEFINITION_CREATE' AND c.target_id = NEW.service_id) THEN
    RAISE EXCEPTION 'a definition is written only by an approved change decided by the user writing it' USING ERRCODE = 'HIS20';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION clinical_order_item_setup_ready() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.billable_service s JOIN public.department d ON d.id = s.department_id
              WHERE s.id = NEW.service_id AND d.code = 'LABORATORY')
     AND NOT EXISTS (SELECT 1 FROM public.lab_test_definition x JOIN public.lab_range_set rs ON rs.definition_id = x.id WHERE x.service_id = NEW.service_id) THEN
    RAISE EXCEPTION 'a laboratory test that is not set up in the laboratory cannot be ordered' USING ERRCODE = 'HIS20';
  END IF;
  IF EXISTS (SELECT 1 FROM public.billable_service s JOIN public.department d ON d.id = s.department_id
              WHERE s.id = NEW.service_id AND d.code = 'RADIOLOGY')
     AND NOT EXISTS (SELECT 1 FROM public.rad_study_definition x JOIN public.rad_definition_version v ON v.definition_id = x.id WHERE x.service_id = NEW.service_id) THEN
    RAISE EXCEPTION 'an imaging study that is not set up in radiology cannot be ordered' USING ERRCODE = 'HIS20';
  END IF;
  RETURN NEW;
END $$;

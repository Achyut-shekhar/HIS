-- Slice 13, DEFINITION_UPDATE: a lab test's "needs pathologist" flag is the one column of a definition that may change, and only
-- in the transaction of an approved lab.test_setup_change request (op DEFINITION_UPDATE, about that definition) decided by the
-- current user (HIS20). Everything else about a definition stays fixed (HIS18).
GRANT UPDATE (needs_pathologist) ON lab_test_definition TO his_app;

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
  RETURN NEW;
END $$;

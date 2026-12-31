-- Patient merge review fixes (slice 15).
-- 1. A referral made on a record that was later merged becomes a visit of the survivor: the VISITED check accepts any record of the
--    patient's family (patient_family_ids), as encounter_guard already does. Everything else of the function is unchanged.
CREATE OR REPLACE FUNCTION opd_referral_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  vis record;
  acting uuid;
BEGIN
  SELECT e.patient_id, e.doctor_staff_id, e.status, e.department_id INTO enc FROM public.encounter e WHERE e.id = NEW.from_encounter_id;
  IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a referral is for its visit''s patient' USING ERRCODE = 'HIS16';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF acting IS DISTINCT FROM enc.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor refers' USING ERRCODE = 'HIS16';
    END IF;
    IF enc.status <> 'IN_CONSULTATION' THEN
      RAISE EXCEPTION 'a referral is written only while the patient is with the doctor' USING ERRCODE = 'HIS16';
    END IF;
    IF NEW.status <> 'OPEN' OR NEW.visited_encounter_id IS NOT NULL OR NEW.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new referral is OPEN' USING ERRCODE = 'HIS16';
    END IF;
    IF NEW.to_department_id = enc.department_id OR NOT EXISTS (SELECT 1 FROM public.department d WHERE d.id = NEW.to_department_id AND d.active) THEN
      RAISE EXCEPTION 'a referral is to another active department' USING ERRCODE = 'HIS16';
    END IF;
    IF NEW.to_doctor_staff_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.staff st
                                                           WHERE st.id = NEW.to_doctor_staff_id AND st.status IN ('ACTIVE', 'NOTICE')
                                                             AND st.department_id = NEW.to_department_id) THEN
      RAISE EXCEPTION 'a referral names a serving doctor of the department' USING ERRCODE = 'HIS16';
    END IF;
    NEW.version := 0;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.patient_id, NEW.from_encounter_id, NEW.to_department_id, NEW.to_doctor_staff_id, NEW.reason, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.patient_id, OLD.from_encounter_id, OLD.to_department_id, OLD.to_doctor_staff_id, OLD.reason, OLD.created_at) THEN
    RAISE EXCEPTION 'what a referral is never changes' USING ERRCODE = 'HIS16';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a referral moves its version by one' USING ERRCODE = 'HIS16';
  END IF;
  IF OLD.status <> 'OPEN' THEN
    RAISE EXCEPTION 'a visited or cancelled referral does not move again' USING ERRCODE = 'HIS16';
  END IF;
  NEW.cancelled_at := OLD.cancelled_at;
  IF NEW.status = 'VISITED' THEN
    SELECT e.patient_id, e.department_id, e.referral_id INTO vis FROM public.encounter e WHERE e.id = NEW.visited_encounter_id;
    IF NOT FOUND OR NOT (vis.patient_id = ANY (public.patient_family_ids(NEW.patient_id))) OR vis.department_id <> NEW.to_department_id OR vis.referral_id IS DISTINCT FROM NEW.id THEN
      RAISE EXCEPTION 'a referral is visited by a visit of its patient (or of the record it was merged into), in its department, made from it' USING ERRCODE = 'HIS16';
    END IF;
  ELSIF NEW.status = 'CANCELLED' THEN
    SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF NEW.visited_encounter_id IS NOT NULL OR acting IS DISTINCT FROM enc.doctor_staff_id OR enc.status <> 'IN_CONSULTATION' THEN
      RAISE EXCEPTION 'a referral is cancelled by the visit''s doctor while the patient is with the doctor' USING ERRCODE = 'HIS16';
    END IF;
    NEW.cancelled_at := now();
  ELSE
    RAISE EXCEPTION 'a referral moves only from OPEN to VISITED or CANCELLED' USING ERRCODE = 'HIS16';
  END IF;
  RETURN NEW;
END $$;
-- 2. The moved-row log is tied to its own merge: identifiers and allergies move from the merged record to the survivor and only
--    rows that belong to the merged record now; the patient rows logged are the merged record itself or records merged into it.
CREATE OR REPLACE FUNCTION patient_merge_moved_row_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  pm record;
  owner uuid;
BEGIN
  SELECT m.survivor_id, m.merged_id INTO pm
    FROM public.patient_merge m JOIN public.approval_request r ON r.id = m.merge_request_id
   WHERE m.id = NEW.merge_id AND r.kind = 'patients.merge' AND r.status = 'APPROVED'
     AND r.decided_by_id = public.his_current_user_id() AND r.decided_at = now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a moved row is logged only by the apply of its own merge' USING ERRCODE = 'HIS22';
  END IF;
  IF NEW.table_name IN ('patient_identifier', 'patient_allergy') THEN
    IF NEW.column_name <> 'patient_id' OR NEW.from_value IS DISTINCT FROM pm.merged_id::text OR NEW.to_value IS DISTINCT FROM pm.survivor_id::text THEN
      RAISE EXCEPTION 'a moved row goes from this merge''s merged record to its survivor' USING ERRCODE = 'HIS22';
    END IF;
    IF NEW.table_name = 'patient_identifier' THEN
      SELECT t.patient_id INTO owner FROM public.patient_identifier t WHERE t.id = NEW.row_id;
    ELSE
      SELECT t.patient_id INTO owner FROM public.patient_allergy t WHERE t.id = NEW.row_id;
    END IF;
    IF owner IS DISTINCT FROM pm.merged_id THEN
      RAISE EXCEPTION 'only a row of this merge''s merged record is logged as moved' USING ERRCODE = 'HIS22';
    END IF;
  ELSIF NEW.table_name = 'patient_allergy_state' THEN
    IF NEW.row_id <> pm.survivor_id OR NEW.column_name <> 'state' THEN
      RAISE EXCEPTION 'the allergy state logged is the survivor''s' USING ERRCODE = 'HIS22';
    END IF;
  ELSIF NEW.table_name = 'patient' THEN
    IF NEW.row_id = pm.merged_id THEN
      IF NEW.column_name NOT IN ('status', 'merged_into_id') THEN
        RAISE EXCEPTION 'a merge logs the merged record''s status and pointer' USING ERRCODE = 'HIS22';
      END IF;
    ELSIF NEW.column_name = 'merged_into_id' AND NEW.from_value IS NOT DISTINCT FROM pm.merged_id::text AND NEW.to_value IS NOT DISTINCT FROM pm.survivor_id::text THEN
      SELECT t.merged_into_id INTO owner FROM public.patient t WHERE t.id = NEW.row_id;
      IF owner IS DISTINCT FROM pm.merged_id THEN
        RAISE EXCEPTION 'only a record merged into this merge''s merged record is re-pointed' USING ERRCODE = 'HIS22';
      END IF;
    ELSE
      RAISE EXCEPTION 'a moved patient row is the merged record or one merged into it' USING ERRCODE = 'HIS22';
    END IF;
  ELSE
    RAISE EXCEPTION 'a merge moves identifiers, allergies, allergy state and patient pointers only' USING ERRCODE = 'HIS22';
  END IF;
  RETURN NEW;
END $$;

-- 3. Two concurrent approved merges cannot leave a chain: the survivor row is locked FOR SHARE while it is checked, so a merge of the
--    survivor into another record (which updates that row) waits for this one and then sees it.
CREATE OR REPLACE FUNCTION patient_merge_pointer_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  me uuid := public.his_current_user_id();
BEGIN
  IF OLD.status = 'MERGED' AND NEW.status = 'MERGED'
     AND (to_jsonb(NEW) - ARRAY['merged_into_id', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['merged_into_id', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'a merged record is read-only' USING ERRCODE = 'HIS22';
  END IF;
  IF NEW.status = OLD.status AND NEW.merged_into_id IS NOT DISTINCT FROM OLD.merged_into_id THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'merged_into_id', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'merged_into_id', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'a merge changes only the status and the pointer' USING ERRCODE = 'HIS22';
  END IF;
  IF OLD.status = 'ACTIVE' AND NEW.status = 'MERGED' THEN
    -- The merge: this record, into a known active record, decided by the current user in this transaction.
    IF NOT EXISTS (SELECT 1 FROM public.approval_request r JOIN public.patient_merge_proposal p ON p.id = r.subject_id
                    WHERE r.kind = 'patients.merge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now()
                      AND p.merged_id = NEW.id AND p.survivor_id = NEW.merged_into_id) THEN
      RAISE EXCEPTION 'a record is merged only by an approved merge request decided by the user writing it' USING ERRCODE = 'HIS22';
    END IF;
    PERFORM 1 FROM public.patient s WHERE s.id = NEW.merged_into_id AND s.status = 'ACTIVE' AND s.merged_into_id IS NULL AND NOT s.is_unknown FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'a record is merged into an active, known record that is not itself merged' USING ERRCODE = 'HIS22';
    END IF;
    IF EXISTS (SELECT 1 FROM public.patient c WHERE c.merged_into_id = NEW.id) THEN
      RAISE EXCEPTION 'records merged into this one point at the survivor first (no chains)' USING ERRCODE = 'HIS22';
    END IF;
  ELSIF OLD.status = 'MERGED' AND NEW.status = 'MERGED' THEN
    PERFORM 1 FROM public.patient s WHERE s.id = NEW.merged_into_id AND s.status = 'ACTIVE' AND s.merged_into_id IS NULL FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'a merged record points at an active record that is not itself merged' USING ERRCODE = 'HIS22';
    END IF;
    IF NOT (EXISTS (SELECT 1 FROM public.approval_request r JOIN public.patient_merge_proposal p ON p.id = r.subject_id
                     WHERE r.kind = 'patients.merge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now()
                       AND p.merged_id = OLD.merged_into_id AND p.survivor_id = NEW.merged_into_id)
         OR EXISTS (SELECT 1 FROM public.approval_request r JOIN public.patient_unmerge_proposal u ON u.id = r.subject_id
                      JOIN public.patient_merge pm ON pm.id = u.merge_id
                     WHERE r.kind = 'patients.unmerge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now()
                       AND pm.survivor_id = OLD.merged_into_id AND pm.merged_id = NEW.merged_into_id)) THEN
      RAISE EXCEPTION 'a merged record is re-pointed only by the apply of an approved merge or reversal' USING ERRCODE = 'HIS22';
    END IF;
  ELSIF OLD.status = 'MERGED' AND NEW.status = 'ACTIVE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.approval_request r JOIN public.patient_unmerge_proposal u ON u.id = r.subject_id
                     JOIN public.patient_merge pm ON pm.id = u.merge_id
                    WHERE r.kind = 'patients.unmerge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now()
                      AND pm.merged_id = NEW.id AND pm.survivor_id = OLD.merged_into_id) THEN
      RAISE EXCEPTION 'a record is reactivated only by an approved reversal decided by the user writing it' USING ERRCODE = 'HIS22';
    END IF;
  ELSE
    RAISE EXCEPTION 'this change of a record''s status is not allowed' USING ERRCODE = 'HIS22';
  END IF;
  RETURN NEW;
END $$;

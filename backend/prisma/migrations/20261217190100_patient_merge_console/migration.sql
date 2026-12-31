-- Patient merge, follow-up: the owner at the console (no acting user: app.user_id unset) may still change status and merged_into_id of a patient,
-- as it may for the other guards of this schema; the app role never can. Tests that need a merged record in a fixed state use this path.
CREATE OR REPLACE FUNCTION patient_merge_pointer_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  me uuid := public.his_current_user_id();
BEGIN
  IF session_user = 'his_owner' AND me IS NULL THEN
    RETURN NEW; -- the owner at the console or in a migration (no acting user) may repair a record; the app never reaches here
  END IF;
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
    IF NOT EXISTS (SELECT 1 FROM public.patient s WHERE s.id = NEW.merged_into_id AND s.status = 'ACTIVE' AND s.merged_into_id IS NULL AND NOT s.is_unknown) THEN
      RAISE EXCEPTION 'a record is merged into an active, known record that is not itself merged' USING ERRCODE = 'HIS22';
    END IF;
    IF EXISTS (SELECT 1 FROM public.patient c WHERE c.merged_into_id = NEW.id) THEN
      RAISE EXCEPTION 'records merged into this one point at the survivor first (no chains)' USING ERRCODE = 'HIS22';
    END IF;
  ELSIF OLD.status = 'MERGED' AND NEW.status = 'MERGED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.patient s WHERE s.id = NEW.merged_into_id AND s.status = 'ACTIVE' AND s.merged_into_id IS NULL) THEN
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

CREATE OR REPLACE FUNCTION patient_merge_log_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  me uuid := public.his_current_user_id();
  col text;
  fromv text;
  tov text;
BEGIN
  IF session_user = 'his_owner' AND me IS NULL THEN
    RETURN NULL; -- as in patient_merge_pointer_guard
  END IF;
  FOREACH col IN ARRAY TG_ARGV LOOP
    fromv := to_jsonb(OLD) ->> col;
    tov := to_jsonb(NEW) ->> col;
    IF fromv IS NOT DISTINCT FROM tov THEN CONTINUE; END IF;
    IF NOT (EXISTS (SELECT 1 FROM public.patient_merge_moved_row m JOIN public.patient_merge pm ON pm.id = m.merge_id
                      JOIN public.approval_request r ON r.id = pm.merge_request_id
                     WHERE m.table_name = TG_TABLE_NAME AND m.row_id = NEW.id AND m.column_name = col
                       AND m.from_value IS NOT DISTINCT FROM fromv AND m.to_value IS NOT DISTINCT FROM tov
                       AND r.kind = 'patients.merge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now())
         OR EXISTS (SELECT 1 FROM public.patient_merge_moved_row m JOIN public.patient_merge pm ON pm.id = m.merge_id
                      JOIN public.approval_request r ON r.id = pm.reversal_request_id
                     WHERE m.table_name = TG_TABLE_NAME AND m.row_id = NEW.id AND m.column_name = col
                       AND m.from_value IS NOT DISTINCT FROM tov AND m.to_value IS NOT DISTINCT FROM fromv
                       AND r.kind = 'patients.unmerge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now())) THEN
      RAISE EXCEPTION 'a change of % has no logged moved row of an approved merge or reversal', col USING ERRCODE = 'HIS22';
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

-- Patient merge review fix: two concurrent approved merges cannot leave a chain (B -> A -> D). The survivor row is locked FOR SHARE while it is
-- checked, so a merge of that survivor into another record (which updates the row) waits for this one and then sees it. This is the function of
-- 20261217190200 (the owner at the console still repairs a record) with only that lock added.
CREATE OR REPLACE FUNCTION patient_merge_pointer_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  me uuid := public.his_current_user_id();
BEGIN
  IF session_user = 'his_owner' THEN
    RETURN NEW; -- the owner at the console or in a migration may repair a record; the app (his_app) never reaches here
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

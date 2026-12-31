-- SE-C2: the voiding of a death clears the deceased mark on the kept record too, when the dead record was merged into another (the end record names the absorbed
-- record, so the check on its patient accepts every record of the family). Everything else of patient_deceased_guard is as in 20261221111000_death_guards.
CREATE OR REPLACE FUNCTION patient_deceased_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  me uuid := public.his_current_user_id();
BEGIN
  IF (NEW.deceased_at, NEW.deceased_source, NEW.deceased_source_id) IS NOT DISTINCT FROM (OLD.deceased_at, OLD.deceased_source, OLD.deceased_source_id) THEN
    RETURN NEW;
  END IF;
  IF session_user = 'his_owner' THEN
    RETURN NEW;
  END IF;
  IF OLD.deceased_at IS NULL THEN
    -- the kept record of an approved merge carries the mark of the record merged into it (decided by the user writing it, in this transaction)
    IF EXISTS (SELECT 1 FROM public.approval_request r JOIN public.patient_merge_proposal p ON p.id = r.subject_id JOIN public.patient m ON m.id = p.merged_id
                WHERE r.kind = 'patients.merge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now() AND p.survivor_id = NEW.id
                  AND (m.deceased_at, m.deceased_source, m.deceased_source_id) IS NOT DISTINCT FROM (NEW.deceased_at, NEW.deceased_source, NEW.deceased_source_id)) THEN
      RETURN NEW;
    END IF;
    IF NEW.deceased_source = 'INPATIENT_DEATH' THEN
      IF NOT EXISTS (SELECT 1 FROM public.ip_end_record r WHERE r.id = NEW.deceased_source_id AND r.kind = 'DEATH' AND r.patient_id = NEW.id AND r.status = 'RECORDED'
                        AND r.recorded_at = now() AND r.event_at = NEW.deceased_at) THEN
        RAISE EXCEPTION 'a patient is marked deceased by a death recorded in this transaction' USING ERRCODE = 'HIS33';
      END IF;
    ELSIF NEW.deceased_source = 'ED_DEATH' THEN
      IF NOT EXISTS (SELECT 1 FROM public.ed_disposition d WHERE d.id = NEW.deceased_source_id AND d.kind = 'DEATH' AND d.patient_id = NEW.id AND d.disposed_at = now()
                        AND d.death_at = NEW.deceased_at) THEN
        RAISE EXCEPTION 'a patient is marked deceased by an emergency death disposition made in this transaction' USING ERRCODE = 'HIS33';
      END IF;
    ELSE
      RAISE EXCEPTION 'a patient is marked deceased by a death' USING ERRCODE = 'HIS33';
    END IF;
  ELSIF NEW.deceased_at IS NULL THEN
    -- the reversal of the merge that carried the mark to this record takes it away again
    IF EXISTS (SELECT 1 FROM public.approval_request r JOIN public.patient_unmerge_proposal u ON u.id = r.subject_id JOIN public.patient_merge pm ON pm.id = u.merge_id
                 JOIN public.patient m ON m.id = pm.merged_id
                WHERE r.kind = 'patients.unmerge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now() AND pm.survivor_id = NEW.id
                  AND (m.deceased_at, m.deceased_source, m.deceased_source_id) IS NOT DISTINCT FROM (OLD.deceased_at, OLD.deceased_source, OLD.deceased_source_id)) THEN
      RETURN NEW;
    END IF;
    IF NOT (OLD.deceased_source = 'INPATIENT_DEATH' AND EXISTS (SELECT 1 FROM public.ip_end_record r WHERE r.id = OLD.deceased_source_id AND r.kind = 'DEATH'
                                                                 AND r.status = 'VOIDED' AND r.voided_at = now() AND r.patient_id = ANY(public.patient_family_ids(NEW.id)))) THEN
      RAISE EXCEPTION 'the deceased mark is cleared only by the voiding of the death that set it' USING ERRCODE = 'HIS33';
    END IF;
  ELSE
    RAISE EXCEPTION 'the deceased mark is set once' USING ERRCODE = 'HIS33';
  END IF;
  RETURN NEW;
END $$;

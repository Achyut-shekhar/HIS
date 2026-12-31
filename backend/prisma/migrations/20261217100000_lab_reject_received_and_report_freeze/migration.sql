-- Slice 11 fixes.
-- 1. A RECEIVED sample that has no result yet can be rejected (clotted, haemolysed... seen at the bench). The state
--    shape lets a REJECTED sample keep its receiving stamps (both set or both empty).
ALTER TABLE lab_sample DROP CONSTRAINT lab_sample_state_shape;
ALTER TABLE lab_sample ADD CONSTRAINT lab_sample_state_shape CHECK (CASE status
    WHEN 'AWAITING_COLLECTION' THEN recollect_of_id IS NOT NULL AND sample_no IS NULL AND collected_at IS NULL AND collected_by_id IS NULL
         AND id_checked_at IS NULL AND id_checked_by_id IS NULL AND received_at IS NULL AND received_by_id IS NULL
         AND rejected_at IS NULL AND rejected_by_id IS NULL AND reject_reason IS NULL AND reject_note IS NULL
         AND patient_age_days IS NULL AND patient_sex IS NULL
    WHEN 'COLLECTED' THEN sample_no IS NOT NULL AND collected_at IS NOT NULL AND collected_by_id IS NOT NULL
         AND id_checked_at IS NOT NULL AND id_checked_by_id IS NOT NULL AND received_at IS NULL AND received_by_id IS NULL
         AND rejected_at IS NULL AND rejected_by_id IS NULL AND reject_reason IS NULL AND reject_note IS NULL
         AND patient_age_days IS NOT NULL AND patient_sex IS NOT NULL
    WHEN 'RECEIVED' THEN sample_no IS NOT NULL AND collected_at IS NOT NULL AND collected_by_id IS NOT NULL
         AND id_checked_at IS NOT NULL AND id_checked_by_id IS NOT NULL AND received_at IS NOT NULL AND received_by_id IS NOT NULL
         AND rejected_at IS NULL AND rejected_by_id IS NULL AND reject_reason IS NULL AND reject_note IS NULL
         AND patient_age_days IS NOT NULL AND patient_sex IS NOT NULL
    WHEN 'REJECTED' THEN sample_no IS NOT NULL AND collected_at IS NOT NULL AND collected_by_id IS NOT NULL
         AND id_checked_at IS NOT NULL AND id_checked_by_id IS NOT NULL AND (received_at IS NULL) = (received_by_id IS NULL)
         AND rejected_at IS NOT NULL AND rejected_by_id IS NOT NULL AND reject_reason IS NOT NULL
         AND (reject_reason <> 'OTHER' OR reject_note IS NOT NULL)
         AND patient_age_days IS NOT NULL AND patient_sex IS NOT NULL
    ELSE false END);

-- 2. lab_sample_guard: COLLECTED or RECEIVED -> REJECTED (a received sample only while it has no result); and an
--    AWAITING_COLLECTION recollection is collected when at least one of its tests is still ordered and collectable
--    (a test the doctor cancelled meanwhile is left behind).
CREATE OR REPLACE FUNCTION lab_sample_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  parent record;
  me uuid := public.his_current_user_id();
  counter_value bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT e.patient_id INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a sample is of its visit''s patient' USING ERRCODE = 'HIS18';
    END IF;
    IF NEW.version <> 0 OR NEW.status NOT IN ('COLLECTED', 'AWAITING_COLLECTION') THEN
      RAISE EXCEPTION 'a new sample is COLLECTED or AWAITING_COLLECTION, version 0' USING ERRCODE = 'HIS18';
    END IF;
    IF NEW.status = 'AWAITING_COLLECTION' THEN
      SELECT s.status, s.encounter_id, s.container INTO parent FROM public.lab_sample s WHERE s.id = NEW.recollect_of_id;
      IF NOT FOUND OR parent.status <> 'REJECTED' OR parent.encounter_id <> NEW.encounter_id OR parent.container <> NEW.container THEN
        RAISE EXCEPTION 'a recollection replaces a rejected sample of the same visit and container' USING ERRCODE = 'HIS18';
      END IF;
    ELSE
      IF NEW.sample_no IS NULL OR NEW.sample_no !~ '^SM-[0-9]{4}-[0-9]{6}$' THEN
        RAISE EXCEPTION 'a collected sample has a sample number' USING ERRCODE = 'HIS18';
      END IF;
      SELECT c.last_value INTO counter_value FROM public.number_series_counter c
       WHERE c.series = 'lab.sample' AND c.period = substring(NEW.sample_no from 4 for 4);
      IF NOT FOUND OR substring(NEW.sample_no from 9 for 6)::bigint NOT BETWEEN 1 AND counter_value THEN
        RAISE EXCEPTION 'a sample number is a value of the gap-free sample counter' USING ERRCODE = 'HIS18';
      END IF;
      NEW.collected_at := now();
      NEW.collected_by_id := me;
      NEW.id_checked_at := now();
      NEW.id_checked_by_id := me;
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.encounter_id, NEW.patient_id, NEW.container, NEW.recollect_of_id, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.encounter_id, OLD.patient_id, OLD.container, OLD.recollect_of_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what a sample is never changes' USING ERRCODE = 'HIS18';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a sample moves its version by one' USING ERRCODE = 'HIS18';
  END IF;
  IF OLD.sample_no IS NOT NULL AND NEW.sample_no IS DISTINCT FROM OLD.sample_no THEN
    RAISE EXCEPTION 'a sample number never changes' USING ERRCODE = 'HIS18';
  END IF;
  IF OLD.status = 'AWAITING_COLLECTION' AND NEW.status = 'COLLECTED' THEN
    IF NEW.sample_no IS NULL OR NEW.sample_no !~ '^SM-[0-9]{4}-[0-9]{6}$' THEN
      RAISE EXCEPTION 'a collected sample has a sample number' USING ERRCODE = 'HIS18';
    END IF;
    SELECT c.last_value INTO counter_value FROM public.number_series_counter c
     WHERE c.series = 'lab.sample' AND c.period = substring(NEW.sample_no from 4 for 4);
    IF NOT FOUND OR substring(NEW.sample_no from 9 for 6)::bigint NOT BETWEEN 1 AND counter_value THEN
      RAISE EXCEPTION 'a sample number is a value of the gap-free sample counter' USING ERRCODE = 'HIS18';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.lab_sample_item x JOIN public.clinical_order_item i ON i.id = x.order_item_id
                    WHERE x.sample_id = OLD.id AND i.status = 'ORDERED')
       OR EXISTS (SELECT 1 FROM public.lab_sample_item x JOIN public.clinical_order_item i ON i.id = x.order_item_id
                   WHERE x.sample_id = OLD.id AND i.status = 'ORDERED' AND NOT public.lab_item_collectable(x.order_item_id)) THEN
      RAISE EXCEPTION 'a test is collected only while it is ordered and paid for (or owes nothing)' USING ERRCODE = 'HIS18';
    END IF;
    NEW.collected_at := now();
    NEW.collected_by_id := me;
    NEW.id_checked_at := now();
    NEW.id_checked_by_id := me;
  ELSIF OLD.status = 'COLLECTED' AND NEW.status = 'RECEIVED' THEN
    NEW.received_at := now();
    NEW.received_by_id := me;
  ELSIF OLD.status IN ('COLLECTED', 'RECEIVED') AND NEW.status = 'REJECTED' THEN
    IF EXISTS (SELECT 1 FROM public.lab_result r WHERE r.sample_id = OLD.id) THEN
      RAISE EXCEPTION 'a sample with a result is not rejected' USING ERRCODE = 'HIS18';
    END IF;
    NEW.rejected_at := now();
    NEW.rejected_by_id := me;
  ELSE
    RAISE EXCEPTION 'a sample moves only AWAITING_COLLECTION -> COLLECTED, COLLECTED -> RECEIVED, COLLECTED or RECEIVED -> REJECTED' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NEW;
END $$;

-- 3. Report version 1 is exactly the verified values: every value written with it equals the working value of the
--    same parameter (a later amendment, version 2 and up, is free to differ: it is checked by the service and audited).
CREATE OR REPLACE FUNCTION lab_report_value_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  rep record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a report value never changes' USING ERRCODE = 'HIS18';
  END IF;
  SELECT v.result_id, v.version_no INTO rep
    FROM public.lab_report_version v
    JOIN public.lab_range_set rs ON rs.id = v.range_set_id
    JOIN public.lab_test_parameter p ON p.definition_id = rs.definition_id
   WHERE v.id = NEW.report_id AND p.id = NEW.parameter_id AND v.created_at = now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a report value is of a parameter of the report''s test, written in the transaction that writes the report' USING ERRCODE = 'HIS18';
  END IF;
  IF rep.version_no = 1 AND NOT EXISTS (
       SELECT 1 FROM public.lab_result_value w
        WHERE w.result_id = rep.result_id AND w.parameter_id = NEW.parameter_id
          AND (w.value_text, w.value_num, w.flag, w.delta, w.previous_value, w.previous_at, w.range_low, w.range_high)
              IS NOT DISTINCT FROM (NEW.value_text, NEW.value_num, NEW.flag, NEW.delta, NEW.previous_value, NEW.previous_at, NEW.range_low, NEW.range_high)) THEN
    RAISE EXCEPTION 'the first report version holds exactly the verified values' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NEW;
END $$;

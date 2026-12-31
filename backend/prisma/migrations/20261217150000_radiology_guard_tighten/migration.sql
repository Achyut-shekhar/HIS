-- Tightens rad_booking_guard (slice 12 review fixes). (1) A status change may change nothing but the columns its own transition stamps, so it
-- cannot also move the booking, back-date consent or the start, or stamp another step; a move or the consent changes nothing else (the *_by_id
-- columns included). (2) The contrast creatinine is dated by when its sample was collected, not when the report was released (an amendment of an
-- old sample must not look new), and a start is refused when a newer released creatinine of the patient exists.
CREATE OR REPLACE FUNCTION rad_booking_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  me uuid := public.his_current_user_id();
  i record;
  dv record;
  m record;
  counter_value bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 0 OR NEW.status <> 'BOOKED' THEN
      RAISE EXCEPTION 'a new booking is BOOKED, version 0' USING ERRCODE = 'HIS19';
    END IF;
    SELECT it.encounter_id, it.patient_id, it.service_id INTO i FROM public.clinical_order_item it WHERE it.id = NEW.order_item_id;
    IF NOT FOUND OR i.encounter_id <> NEW.encounter_id OR i.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a booking is of an order item of its visit and patient' USING ERRCODE = 'HIS19';
    END IF;
    IF NOT public.rad_item_bookable(NEW.order_item_id) THEN
      RAISE EXCEPTION 'a study is booked only while it is ordered and paid for (or owes nothing)' USING ERRCODE = 'HIS19';
    END IF;
    SELECT d.modality, v.slot_minutes, v.version, (SELECT max(x.version) FROM public.rad_definition_version x WHERE x.definition_id = d.id) AS newest INTO dv
      FROM public.rad_definition_version v JOIN public.rad_study_definition d ON d.id = v.definition_id
     WHERE v.id = NEW.definition_version_id AND d.service_id = i.service_id;
    IF NOT FOUND OR dv.version <> dv.newest OR dv.slot_minutes <> NEW.slot_minutes THEN
      RAISE EXCEPTION 'a booking takes the study''s newest definition and its slot length' USING ERRCODE = 'HIS19';
    END IF;
    SELECT k.modality, k.active INTO m FROM public.rad_machine k WHERE k.id = NEW.machine_id;
    IF NOT FOUND OR NOT m.active OR m.modality <> dv.modality THEN
      RAISE EXCEPTION 'a study is booked on an active machine of its modality' USING ERRCODE = 'HIS19';
    END IF;
    SELECT c.last_value INTO counter_value FROM public.number_series_counter c
     WHERE c.series = 'radiology.accession' AND c.period = substring(NEW.accession from 4 for 4);
    IF NOT FOUND OR substring(NEW.accession from 9 for 6)::bigint NOT BETWEEN 1 AND counter_value THEN
      RAISE EXCEPTION 'an accession number is a value of the gap-free accession counter' USING ERRCODE = 'HIS19';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.accession, NEW.order_item_id, NEW.encounter_id, NEW.patient_id, NEW.definition_version_id, NEW.slot_minutes, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.accession, OLD.order_item_id, OLD.encounter_id, OLD.patient_id, OLD.definition_version_id, OLD.slot_minutes, OLD.created_at) THEN
    RAISE EXCEPTION 'what a booking is never changes' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a booking moves its version by one' USING ERRCODE = 'HIS19';
  END IF;

  IF NEW.status = OLD.status THEN
    IF (NEW.machine_id, NEW.starts_at, NEW.ends_at) IS DISTINCT FROM (OLD.machine_id, OLD.starts_at, OLD.ends_at) THEN
      -- A move.
      IF OLD.status NOT IN ('BOOKED', 'CHECKED_IN') THEN
        RAISE EXCEPTION 'a study that has started or ended is not moved' USING ERRCODE = 'HIS19';
      END IF;
      IF NEW.machine_id <> OLD.machine_id THEN
        SELECT k.modality, k.active INTO m FROM public.rad_machine k WHERE k.id = NEW.machine_id;
        IF NOT FOUND OR NOT m.active OR m.modality <> (SELECT k.modality FROM public.rad_machine k WHERE k.id = OLD.machine_id) THEN
          RAISE EXCEPTION 'a study moves to an active machine of its modality' USING ERRCODE = 'HIS19';
        END IF;
      END IF;
      IF (to_jsonb(NEW) - ARRAY['status','version','updated_at','updated_by_id','machine_id','starts_at','ends_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','updated_at','updated_by_id','machine_id','starts_at','ends_at']) THEN
        RAISE EXCEPTION 'a move changes nothing else' USING ERRCODE = 'HIS19';
      END IF;
    ELSIF NEW.consent_at IS NOT NULL AND OLD.consent_at IS NULL THEN
      -- The contrast consent.
      IF OLD.status <> 'CHECKED_IN' OR NOT EXISTS (SELECT 1 FROM public.rad_definition_version v WHERE v.id = OLD.definition_version_id AND v.uses_contrast) THEN
        RAISE EXCEPTION 'contrast consent is recorded at check-in, for a contrast study' USING ERRCODE = 'HIS19';
      END IF;
      IF (to_jsonb(NEW) - ARRAY['status','version','updated_at','updated_by_id','consent_at','consent_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','updated_at','updated_by_id','consent_at','consent_by_id']) THEN
        RAISE EXCEPTION 'recording the consent changes nothing else' USING ERRCODE = 'HIS19';
      END IF;
      NEW.consent_at := now();
      NEW.consent_by_id := me;
    ELSE
      RAISE EXCEPTION 'this change of a booking is not allowed' USING ERRCODE = 'HIS19';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'BOOKED' AND NEW.status = 'CHECKED_IN' THEN
    IF (to_jsonb(NEW) - ARRAY['status','version','updated_at','updated_by_id','id_checked_at','id_checked_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','updated_at','updated_by_id','id_checked_at','id_checked_by_id']) THEN
      RAISE EXCEPTION 'a change of status changes nothing but what its own step stamps' USING ERRCODE = 'HIS19';
    END IF;
    NEW.id_checked_at := now();
    NEW.id_checked_by_id := me;
  ELSIF OLD.status = 'CHECKED_IN' AND NEW.status = 'STARTED' THEN
    IF (to_jsonb(NEW) - ARRAY['status','version','updated_at','updated_by_id','started_at','started_by_id','contrast_creatinine','contrast_creatinine_at','contrast_lab_result_id','contrast_report_version']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','updated_at','updated_by_id','started_at','started_by_id','contrast_creatinine','contrast_creatinine_at','contrast_lab_result_id','contrast_report_version']) THEN
      RAISE EXCEPTION 'a change of status changes nothing but what its own step stamps' USING ERRCODE = 'HIS19';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.clinical_order_item it WHERE it.id = OLD.order_item_id AND it.status = 'ORDERED') THEN
      RAISE EXCEPTION 'a cancelled order is not performed' USING ERRCODE = 'HIS19';
    END IF;
    IF EXISTS (SELECT 1 FROM public.rad_definition_version v WHERE v.id = OLD.definition_version_id AND v.uses_contrast) THEN
      IF OLD.consent_at IS NULL OR NEW.contrast_creatinine IS NULL THEN
        RAISE EXCEPTION 'a contrast study starts with the consent recorded and a creatinine' USING ERRCODE = 'HIS19';
      END IF;
      IF NEW.contrast_creatinine > 1.5
         OR public.hospital_today() - (NEW.contrast_creatinine_at AT TIME ZONE 'Asia/Kolkata')::date NOT BETWEEN 0 AND 30
         OR NOT EXISTS (
           SELECT 1 FROM public.lab_report_version v
             JOIN public.lab_result r ON r.id = v.result_id
             JOIN public.lab_sample s ON s.id = r.sample_id
             JOIN public.lab_report_value rv ON rv.report_id = v.id
             JOIN public.lab_test_parameter p ON p.id = rv.parameter_id
            WHERE r.id = NEW.contrast_lab_result_id AND r.patient_id = NEW.patient_id AND r.status = 'RELEASED'
              AND v.version_no = NEW.contrast_report_version AND v.version_no = r.report_version
              AND p.code = 'CREAT' AND rv.value_num = NEW.contrast_creatinine
              AND abs(extract(epoch FROM (s.collected_at - NEW.contrast_creatinine_at))) < 0.001)
         OR EXISTS (
           SELECT 1 FROM public.lab_report_version v2
             JOIN public.lab_result r2 ON r2.id = v2.result_id AND r2.status = 'RELEASED' AND v2.version_no = r2.report_version
             JOIN public.lab_sample s2 ON s2.id = r2.sample_id
             JOIN public.lab_report_value rv2 ON rv2.report_id = v2.id
             JOIN public.lab_test_parameter p2 ON p2.id = rv2.parameter_id
            WHERE r2.patient_id = NEW.patient_id AND p2.code = 'CREAT' AND rv2.value_num IS NOT NULL
              AND s2.collected_at > NEW.contrast_creatinine_at + interval '1 millisecond') THEN
        RAISE EXCEPTION 'a contrast study starts with the patient''s newest released creatinine, of at most 1.5 mg/dL, taken in the last 30 days' USING ERRCODE = 'HIS19';
      END IF;
    ELSIF (NEW.contrast_creatinine, NEW.contrast_creatinine_at, NEW.contrast_lab_result_id, NEW.contrast_report_version) IS DISTINCT FROM (NULL::numeric, NULL::timestamptz, NULL::uuid, NULL::int) THEN
      RAISE EXCEPTION 'only a contrast study stores a creatinine' USING ERRCODE = 'HIS19';
    END IF;
    NEW.started_at := now();
    NEW.started_by_id := me;
  ELSIF OLD.status = 'STARTED' AND NEW.status = 'FINISHED' THEN
    IF (to_jsonb(NEW) - ARRAY['status','version','updated_at','updated_by_id','finished_at','finished_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','updated_at','updated_by_id','finished_at','finished_by_id']) THEN
      RAISE EXCEPTION 'a change of status changes nothing but what its own step stamps' USING ERRCODE = 'HIS19';
    END IF;
    NEW.finished_at := now();
    NEW.finished_by_id := me;
  ELSIF OLD.status IN ('BOOKED', 'CHECKED_IN') AND NEW.status = 'CANCELLED' THEN
    IF (to_jsonb(NEW) - ARRAY['status','version','updated_at','updated_by_id','cancelled_at','cancelled_by_id','cancel_reason']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','updated_at','updated_by_id','cancelled_at','cancelled_by_id','cancel_reason']) THEN
      RAISE EXCEPTION 'a change of status changes nothing but what its own step stamps' USING ERRCODE = 'HIS19';
    END IF;
    NEW.cancelled_at := now();
    NEW.cancelled_by_id := me;
  ELSIF OLD.status IN ('BOOKED', 'CHECKED_IN') AND NEW.status = 'NO_SHOW' THEN
    IF (to_jsonb(NEW) - ARRAY['status','version','updated_at','updated_by_id','no_show_at','no_show_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','updated_at','updated_by_id','no_show_at','no_show_by_id']) THEN
      RAISE EXCEPTION 'a change of status changes nothing but what its own step stamps' USING ERRCODE = 'HIS19';
    END IF;
    IF now() < OLD.ends_at THEN
      RAISE EXCEPTION 'a study is marked as not come after its end time' USING ERRCODE = 'HIS19';
    END IF;
    NEW.no_show_at := now();
    NEW.no_show_by_id := me;
  ELSE
    RAISE EXCEPTION 'a booking moves only BOOKED -> CHECKED_IN -> STARTED -> FINISHED, or to CANCELLED or NO_SHOW before it starts' USING ERRCODE = 'HIS19';
  END IF;
  RETURN NEW;
END $$;

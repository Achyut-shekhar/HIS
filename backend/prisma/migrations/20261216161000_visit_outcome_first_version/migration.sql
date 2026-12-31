-- The first visit outcome is version 1 (as a consultation note is): the client's
-- "nothing recorded yet" is version 0, so two doctors' screens that both saw no
-- outcome cannot both create one (the second save is a conflict, not a replace).
-- Only the guard's insert branch changes; the rest is as in visit_outcome.

CREATE OR REPLACE FUNCTION visit_outcome_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  acting uuid;
  linked_encounter uuid;
  linked_status text;
BEGIN
  SELECT e.patient_id, e.doctor_staff_id, e.status, e.service_date INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
  IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'an outcome is for its visit''s patient' USING ERRCODE = 'HIS16';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS DISTINCT FROM enc.doctor_staff_id THEN
    RAISE EXCEPTION 'only the visit''s own doctor records the outcome' USING ERRCODE = 'HIS16';
  END IF;
  IF enc.status <> 'IN_CONSULTATION' THEN
    RAISE EXCEPTION 'the outcome is recorded only while the patient is with the doctor' USING ERRCODE = 'HIS16';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.version := 1; -- a first outcome is version 1: the client's "none recorded yet" is 0, so a stale first save is a conflict
    NEW.decided_by_staff_id := acting;
  ELSE
    IF (NEW.id, NEW.encounter_id, NEW.patient_id, NEW.decided_by_staff_id, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.encounter_id, OLD.patient_id, OLD.decided_by_staff_id, OLD.created_at) THEN
      RAISE EXCEPTION 'what an outcome belongs to never changes' USING ERRCODE = 'HIS16';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of an outcome moves its version by one' USING ERRCODE = 'HIS16';
    END IF;
  END IF;
  NEW.decided_at := now();
  IF NEW.kind = 'FOLLOW_UP' AND (NEW.follow_up_date <= enc.service_date OR NEW.follow_up_date > enc.service_date + 365) THEN
    RAISE EXCEPTION 'a follow-up is after the visit and within 365 days' USING ERRCODE = 'HIS16';
  END IF;
  IF NEW.referral_id IS NOT NULL THEN
    SELECT r.from_encounter_id, r.status::text INTO linked_encounter, linked_status FROM public.opd_referral r WHERE r.id = NEW.referral_id;
    IF NOT FOUND OR linked_encounter <> NEW.encounter_id OR linked_status <> 'OPEN' THEN
      RAISE EXCEPTION 'an outcome''s referral is this visit''s own and open' USING ERRCODE = 'HIS16';
    END IF;
  END IF;
  IF NEW.admission_request_id IS NOT NULL THEN
    SELECT a.source_encounter_id, a.status::text INTO linked_encounter, linked_status FROM public.admission_request a WHERE a.id = NEW.admission_request_id;
    IF NOT FOUND OR linked_encounter <> NEW.encounter_id OR linked_status <> 'REQUESTED' THEN
      RAISE EXCEPTION 'an outcome''s admission request is this visit''s own and waiting' USING ERRCODE = 'HIS16';
    END IF;
  END IF;
  RETURN NEW;
END $$;

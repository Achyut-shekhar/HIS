-- Slice 34 (E2, QG5): an action is never given to the person who reported the incident: the owner's name is shown to the investigator, so it would reveal the reporter. Fix forward of the action guard
-- (the body is 20261230110000_incidents' with one more rule on insert).
CREATE OR REPLACE FUNCTION qa_incident_action_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  actor uuid := public.his_user_staff_id(public.his_current_user_id());
  inc RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'an incident action is never deleted' USING ERRCODE = 'HIS42'; END IF;
  IF actor IS NULL THEN RAISE EXCEPTION 'an incident action is written by a signed-in member of staff' USING ERRCODE = 'HIS42'; END IF;
  SELECT i.status, i.reported_by_staff_id, i.investigator_staff_id INTO inc FROM public.qa_incident i WHERE i.id = NEW.incident_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'an action belongs to an incident' USING ERRCODE = 'HIS42'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN' OR NEW.version <> 0 THEN RAISE EXCEPTION 'an action starts open' USING ERRCODE = 'HIS42'; END IF;
    IF inc.status NOT IN ('INVESTIGATING', 'FINDINGS_RECORDED') THEN RAISE EXCEPTION 'an action is added while the incident is being investigated' USING ERRCODE = 'HIS42'; END IF;
    IF actor = inc.reported_by_staff_id OR NOT (actor = inc.investigator_staff_id OR public.ipd_pharmacist_may(uid, 'quality.incident.manage')) THEN
      RAISE EXCEPTION 'an action is added by the investigator or the quality team, never the reporter' USING ERRCODE = 'HIS42';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.app_user u ON u.staff_id = s.id WHERE s.id = NEW.owner_staff_id AND s.status IN ('ACTIVE', 'NOTICE') AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())) THEN
      RAISE EXCEPTION 'the owner is a member of staff with a live login who has not left' USING ERRCODE = 'HIS42';
    END IF;
    IF NEW.owner_staff_id = inc.reported_by_staff_id THEN RAISE EXCEPTION 'an action is not given to the person who reported the incident' USING ERRCODE = 'HIS42'; END IF;
    IF NEW.due_on < public.hospital_today() THEN RAISE EXCEPTION 'an action is due today or later' USING ERRCODE = 'HIS42'; END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'done_note', 'done_at', 'dropped_reason', 'dropped_by_staff_id', 'updated_at', 'updated_by_id'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'done_note', 'done_at', 'dropped_reason', 'dropped_by_staff_id', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'what an action says never changes' USING ERRCODE = 'HIS42';
  END IF;
  IF OLD.status <> 'OPEN' THEN RAISE EXCEPTION 'only an open action changes' USING ERRCODE = 'HIS42'; END IF;
  IF NEW.version <> OLD.version + 1 THEN RAISE EXCEPTION 'each change of an action moves its version by one' USING ERRCODE = 'HIS42'; END IF;
  IF inc.status IN ('CLOSED', 'DECLINED') THEN RAISE EXCEPTION 'the actions of a closed or declined incident do not change' USING ERRCODE = 'HIS42'; END IF;
  IF NEW.status = 'DONE' THEN
    IF actor <> OLD.owner_staff_id THEN RAISE EXCEPTION 'an action is marked done by its owner' USING ERRCODE = 'HIS42'; END IF;
    NEW.done_at := now();
    RETURN NEW;
  END IF;
  IF NEW.status = 'DROPPED' THEN
    IF actor = inc.reported_by_staff_id OR NOT public.ipd_pharmacist_may(uid, 'quality.incident.manage') THEN RAISE EXCEPTION 'an action is dropped by the quality team, never the reporter' USING ERRCODE = 'HIS42'; END IF;
    IF NEW.dropped_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'an action is dropped by the signed-in person' USING ERRCODE = 'HIS42'; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'this change of an action is not allowed' USING ERRCODE = 'HIS42';
END $$;

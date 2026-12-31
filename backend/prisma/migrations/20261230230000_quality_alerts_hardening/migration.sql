-- Slice 34 fixes (QG-M1, M2-M4 database side, P1, P2): the action guard locks the incident row and no longer refuses the reporter as an action owner (that refusal told an investigator who reported);
-- the alert guards accept recipients and level moves only from the raising or escalating transaction; an acknowledgement time needs alerts.settings.manage; the report role reads no reporter
-- identity, patient or free text of alerts.

CREATE OR REPLACE FUNCTION qa_incident_action_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  actor uuid := public.his_user_staff_id(public.his_current_user_id());
  inc RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'an incident action is never deleted' USING ERRCODE = 'HIS42'; END IF;
  IF actor IS NULL THEN RAISE EXCEPTION 'an incident action is written by a signed-in member of staff' USING ERRCODE = 'HIS42'; END IF;
  SELECT i.status, i.reported_by_staff_id, i.investigator_staff_id INTO inc FROM public.qa_incident i WHERE i.id = NEW.incident_id FOR SHARE;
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

CREATE OR REPLACE FUNCTION alert_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'an alert is never deleted' USING ERRCODE = 'HIS42'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN' OR NEW.level <> 1 OR NEW.version <> 0 OR NEW.acknowledged_by_staff_id IS NOT NULL OR NEW.acknowledged_at IS NOT NULL OR NEW.ack_note IS NOT NULL
       OR NEW.settled_at IS NOT NULL OR NEW.settled_reason IS NOT NULL THEN
      RAISE EXCEPTION 'an alert is raised open, at level 1 and untouched' USING ERRCODE = 'HIS42';
    END IF;
    IF NEW.level_started_at IS DISTINCT FROM NEW.raised_at THEN RAISE EXCEPTION 'level 1 starts when the alert is raised' USING ERRCODE = 'HIS42'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'OPEN' THEN RAISE EXCEPTION 'an alert that is no longer open does not change' USING ERRCODE = 'HIS42'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.severity IS DISTINCT FROM OLD.severity OR NEW.source_kind IS DISTINCT FROM OLD.source_kind
     OR NEW.source_id IS DISTINCT FROM OLD.source_id OR NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
     OR NEW.department_id IS DISTINCT FROM OLD.department_id OR NEW.named_staff_id IS DISTINCT FROM OLD.named_staff_id OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.channel IS DISTINCT FROM OLD.channel OR NEW.raised_at IS DISTINCT FROM OLD.raised_at THEN
    RAISE EXCEPTION 'what an alert is about does not change' USING ERRCODE = 'HIS42';
  END IF;
  IF NEW.status = 'OPEN' THEN
    IF NEW.level <> OLD.level + 1 THEN RAISE EXCEPTION 'an alert moves up one level at a time' USING ERRCODE = 'HIS42'; END IF;
    IF public.his_current_user_id() IS DISTINCT FROM '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid
       AND NOT EXISTS (SELECT 1 FROM public.alert x WHERE x.id = OLD.id AND x.xmin = pg_current_xact_id()::xid) THEN
      RAISE EXCEPTION 'only the escalation job, or the transaction that raised the alert, moves it up a level' USING ERRCODE = 'HIS42';
    END IF;
    IF NEW.level_started_at < OLD.level_started_at THEN RAISE EXCEPTION 'a level starts no earlier than the one before it' USING ERRCODE = 'HIS42'; END IF;
    RETURN NEW;
  END IF;
  -- Leaving OPEN: the level, its start and its deadline stay as they were.
  IF NEW.level IS DISTINCT FROM OLD.level OR NEW.level_started_at IS DISTINCT FROM OLD.level_started_at OR NEW.level_due_at IS DISTINCT FROM OLD.level_due_at
     OR NEW.setting_version_id IS DISTINCT FROM OLD.setting_version_id THEN
    RAISE EXCEPTION 'an alert that leaves open keeps its level and deadline' USING ERRCODE = 'HIS42';
  END IF;
  IF NEW.status = 'ACKNOWLEDGED' THEN
    actor := public.his_user_staff_id(public.his_current_user_id());
    IF actor IS NULL OR NEW.acknowledged_by_staff_id IS DISTINCT FROM actor THEN
      RAISE EXCEPTION 'an alert is acknowledged by the signed-in person' USING ERRCODE = 'HIS42';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.alert_recipient r WHERE r.alert_id = OLD.id AND r.staff_id = actor AND r.level <= OLD.level) THEN
      RAISE EXCEPTION 'only someone told of this alert, at a level reached, acknowledges it' USING ERRCODE = 'HIS42';
    END IF;
    IF NEW.settled_at IS NOT NULL OR NEW.settled_reason IS NOT NULL THEN RAISE EXCEPTION 'an acknowledged alert is not settled' USING ERRCODE = 'HIS42'; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION alert_recipient_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  a RECORD;
  live boolean;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'a recipient of an alert never changes' USING ERRCODE = 'HIS42'; END IF;
  SELECT x.status, x.level, x.xmin = pg_current_xact_id()::xid AS mine INTO a FROM public.alert x WHERE x.id = NEW.alert_id;
  IF NOT FOUND OR a.status <> 'OPEN' OR a.level <> NEW.level THEN RAISE EXCEPTION 'a recipient is added for the level an open alert is at' USING ERRCODE = 'HIS42'; END IF;
  IF NOT a.mine THEN RAISE EXCEPTION 'recipients are written by the transaction that raised the alert or started its level' USING ERRCODE = 'HIS42'; END IF;
  SELECT s.status IN ('ACTIVE', 'NOTICE') INTO live FROM public.staff s WHERE s.id = NEW.staff_id;
  IF live IS NOT TRUE THEN RAISE EXCEPTION 'a recipient is a member of staff who has not left' USING ERRCODE = 'HIS42'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION alert_ack_setting_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'an acknowledgement time is never changed: a new version replaces it' USING ERRCODE = 'HIS42'; END IF;
  IF public.his_current_user_id() = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid THEN
    IF NEW.set_by_staff_id IS NOT NULL THEN RAISE EXCEPTION 'a starting value is set by no one' USING ERRCODE = 'HIS42'; END IF;
    RETURN NEW;
  END IF;
  actor := public.his_user_staff_id(public.his_current_user_id());
  IF actor IS NULL OR NEW.set_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'an acknowledgement time is set by the signed-in person' USING ERRCODE = 'HIS42'; END IF;
  IF NOT public.ipd_pharmacist_may(public.his_current_user_id(), 'alerts.settings.manage') THEN RAISE EXCEPTION 'an acknowledgement time is set by a holder of alerts.settings.manage' USING ERRCODE = 'HIS42'; END IF;
  IF NEW.effective_from < now() - interval '1 minute' THEN RAISE EXCEPTION 'an acknowledgement time takes effect from now on, not in the past' USING ERRCODE = 'HIS42'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE VIEW report_audit_event WITH (security_barrier = true) AS
  SELECT id, occurred_at, table_name, row_id, action, user_id, request_id, changed_fields, row_digest
    FROM audit_event
   WHERE table_name NOT IN ('mlc_record', 'mlc_record_version', 'qa_incident', 'qa_incident_action', 'qa_incident_event', 'alert', 'alert_recipient', 'alert_event')
     AND NOT (table_name = 'ed_case' AND 'is_mlc' = ANY (changed_fields));
REVOKE SELECT ON alert, alert_recipient, alert_event, alert_ack_setting FROM his_report;
GRANT SELECT (id, kind, severity, source_kind, unit_id, department_id, channel, raised_at, level, level_started_at, level_due_at, status, acknowledged_at, settled_at, settled_reason, setting_version_id, created_at) ON alert TO his_report;
GRANT SELECT (id, alert_id, level, staff_id, added_at) ON alert_recipient TO his_report;
GRANT SELECT (id, alert_id, kind, level, at, by_staff_id) ON alert_event TO his_report;
GRANT SELECT (id, kind, level, minutes, effective_from, set_by_staff_id, created_at) ON alert_ack_setting TO his_report;

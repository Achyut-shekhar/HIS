-- FC-V3: cancelling a request changes nothing but its state, close time and closer (the recorded work stays as it was).
CREATE OR REPLACE FUNCTION fac_request_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  a RECORD;
  actor uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'NEW' OR NEW.version <> 0 OR NEW.reopen_count <> 0 OR NEW.assignee_id IS NOT NULL OR NEW.assigned_at IS NOT NULL OR NEW.started_at IS NOT NULL
       OR NEW.waiting_for_parts_since IS NOT NULL OR NEW.done_at IS NOT NULL OR NEW.done_by_id IS NOT NULL OR NEW.action_taken IS NOT NULL OR NEW.parts_note IS NOT NULL
       OR NEW.closed_at IS NOT NULL OR NEW.closed_by_id IS NOT NULL OR NEW.closed_without_sign_off THEN
      RAISE EXCEPTION 'a request is raised new and untouched' USING ERRCODE = 'HIS41';
    END IF;
    IF NEW.priority <> NEW.suggested_priority THEN RAISE EXCEPTION 'a request is raised with the suggested priority' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.raised_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a request is raised now' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.raised_by_id IS DISTINCT FROM public.his_user_staff_id(public.his_current_user_id()) THEN RAISE EXCEPTION 'a request is raised by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.asset_id IS NOT NULL THEN
      SELECT x.kind, x.status INTO a FROM public.fac_asset x WHERE x.id = NEW.asset_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'unknown asset' USING ERRCODE = 'HIS41'; END IF;
      IF a.status = 'RETIRED' THEN RAISE EXCEPTION 'a retired asset takes no new request' USING ERRCODE = 'HIS41'; END IF;
      IF a.kind = 'BIOMEDICAL' AND NEW.category <> 'BIOMEDICAL' THEN RAISE EXCEPTION 'a request on biomedical equipment is a biomedical request' USING ERRCODE = 'HIS41'; END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.number IS DISTINCT FROM OLD.number OR NEW.raised_at IS DISTINCT FROM OLD.raised_at OR NEW.raised_by_id IS DISTINCT FROM OLD.raised_by_id
     OR NEW.unit_id IS DISTINCT FROM OLD.unit_id OR NEW.asset_id IS DISTINCT FROM OLD.asset_id OR NEW.category IS DISTINCT FROM OLD.category OR NEW.place IS DISTINCT FROM OLD.place
     OR NEW.description IS DISTINCT FROM OLD.description OR NEW.suggested_priority IS DISTINCT FROM OLD.suggested_priority OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'what was reported never changes' USING ERRCODE = 'HIS41';
  END IF;
  IF OLD.state IN ('CLOSED', 'CANCELLED') THEN RAISE EXCEPTION 'a closed or cancelled request does not change' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN RAISE EXCEPTION 'a request change bumps the version by one' USING ERRCODE = 'HIS41'; END IF;
  actor := public.his_user_staff_id(public.his_current_user_id());
  IF NEW.reopen_count IS DISTINCT FROM OLD.reopen_count AND NOT (OLD.state = 'DONE' AND NEW.state = 'ASSIGNED') THEN
    RAISE EXCEPTION 'the reopen count changes only when work is sent back as not fixed' USING ERRCODE = 'HIS41';
  END IF;
  IF NEW.priority IS DISTINCT FROM OLD.priority AND NOT (NEW.state = 'ASSIGNED' AND OLD.state IN ('NEW', 'ASSIGNED', 'IN_PROGRESS')) THEN
    RAISE EXCEPTION 'the priority changes only when the request is assigned' USING ERRCODE = 'HIS41';
  END IF;
  IF OLD.state = 'DONE' AND NEW.state = 'CLOSED' AND (NEW.action_taken, NEW.parts_note) IS DISTINCT FROM (OLD.action_taken, OLD.parts_note) THEN
    RAISE EXCEPTION 'closing does not rewrite the recorded work' USING ERRCODE = 'HIS41';
  END IF;

  IF OLD.state = 'NEW' AND NEW.state = 'ASSIGNED' THEN
    NULL; -- the assignee checks below
  ELSIF OLD.state = 'ASSIGNED' AND NEW.state = 'ASSIGNED' THEN
    IF NEW.assignee_id IS NOT DISTINCT FROM OLD.assignee_id THEN RAISE EXCEPTION 're-assigning names another person' USING ERRCODE = 'HIS41'; END IF;
  ELSIF OLD.state = 'ASSIGNED' AND NEW.state = 'IN_PROGRESS' THEN
    IF NEW.assignee_id IS DISTINCT FROM OLD.assignee_id OR NEW.priority IS DISTINCT FROM OLD.priority OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at THEN RAISE EXCEPTION 'starting work changes nothing else' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.started_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'work starts now' USING ERRCODE = 'HIS41'; END IF;
    RETURN NEW;
  ELSIF OLD.state = 'IN_PROGRESS' AND NEW.state = 'IN_PROGRESS' THEN
    IF NEW.assignee_id IS DISTINCT FROM OLD.assignee_id OR NEW.priority IS DISTINCT FROM OLD.priority OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at OR NEW.started_at IS DISTINCT FROM OLD.started_at
       OR NEW.reopen_count IS DISTINCT FROM OLD.reopen_count OR NEW.parts_note IS DISTINCT FROM OLD.parts_note THEN
      RAISE EXCEPTION 'only the waiting for parts flag changes here' USING ERRCODE = 'HIS41';
    END IF;
    IF NEW.waiting_for_parts_since IS NOT DISTINCT FROM OLD.waiting_for_parts_since THEN RAISE EXCEPTION 'the waiting for parts flag must change' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.waiting_for_parts_since IS NOT NULL AND OLD.waiting_for_parts_since IS NOT NULL THEN RAISE EXCEPTION 'already waiting for parts' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.waiting_for_parts_since IS NOT NULL AND NEW.waiting_for_parts_since <> now() THEN RAISE EXCEPTION 'waiting for parts starts now' USING ERRCODE = 'HIS41'; END IF;
    RETURN NEW;
  ELSIF OLD.state = 'IN_PROGRESS' AND NEW.state = 'ASSIGNED' THEN
    IF NEW.assignee_id IS NOT DISTINCT FROM OLD.assignee_id THEN RAISE EXCEPTION 're-assigning names another person' USING ERRCODE = 'HIS41'; END IF;
  ELSIF OLD.state = 'IN_PROGRESS' AND NEW.state = 'DONE' THEN
    IF NEW.assignee_id IS DISTINCT FROM OLD.assignee_id OR NEW.priority IS DISTINCT FROM OLD.priority OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at OR NEW.started_at IS DISTINCT FROM OLD.started_at THEN
      RAISE EXCEPTION 'finishing work changes nothing else' USING ERRCODE = 'HIS41';
    END IF;
    IF NEW.done_by_id IS DISTINCT FROM OLD.assignee_id THEN RAISE EXCEPTION 'only the assignee marks the work done' USING ERRCODE = 'HIS41'; END IF;
    IF actor IS DISTINCT FROM OLD.assignee_id THEN RAISE EXCEPTION 'only the assignee marks the work done' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.done_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'work is done now' USING ERRCODE = 'HIS41'; END IF;
    RETURN NEW;
  ELSIF OLD.state = 'DONE' AND NEW.state IN ('CLOSED', 'ASSIGNED') THEN
    IF actor IS NULL OR actor = OLD.assignee_id OR actor = OLD.done_by_id OR EXISTS (SELECT 1 FROM public.fac_request_event e WHERE e.request_id = OLD.id AND e.kind = 'WORK_DONE' AND e.by_id = actor) THEN
      RAISE EXCEPTION 'nobody signs off work they did' USING ERRCODE = 'HIS41';
    END IF;
    IF NEW.state = 'CLOSED' THEN
      IF NEW.assignee_id IS DISTINCT FROM OLD.assignee_id OR NEW.priority IS DISTINCT FROM OLD.priority OR NEW.done_at IS DISTINCT FROM OLD.done_at OR NEW.done_by_id IS DISTINCT FROM OLD.done_by_id THEN
        RAISE EXCEPTION 'closing changes nothing else' USING ERRCODE = 'HIS41';
      END IF;
      IF NEW.closed_at IS DISTINCT FROM now() OR NEW.closed_by_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a request is closed now by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
      IF NEW.closed_without_sign_off AND NOT (now() > OLD.done_at + interval '72 hours') THEN RAISE EXCEPTION 'a request waits more than 72 hours for sign-off before it is closed without it' USING ERRCODE = 'HIS41'; END IF;
    ELSE
      IF NEW.assignee_id IS DISTINCT FROM OLD.assignee_id THEN RAISE EXCEPTION 'a request that is not fixed goes back to the same technician' USING ERRCODE = 'HIS41'; END IF;
      IF NEW.reopen_count IS DISTINCT FROM OLD.reopen_count + 1 OR NEW.assigned_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a reopen counts and is assigned now' USING ERRCODE = 'HIS41'; END IF;
      RETURN NEW;
    END IF;
    RETURN NEW;
  ELSIF NEW.state = 'CANCELLED' AND OLD.state IN ('NEW', 'ASSIGNED', 'IN_PROGRESS') THEN
    IF NEW.closed_at IS DISTINCT FROM now() OR NEW.closed_by_id IS DISTINCT FROM actor OR NEW.waiting_for_parts_since IS NOT NULL THEN RAISE EXCEPTION 'a request is cancelled now by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
    IF (NEW.assignee_id, NEW.assigned_at, NEW.started_at, NEW.done_at, NEW.done_by_id, NEW.action_taken, NEW.parts_note) IS DISTINCT FROM (OLD.assignee_id, OLD.assigned_at, OLD.started_at, OLD.done_at, OLD.done_by_id, OLD.action_taken, OLD.parts_note) THEN
      RAISE EXCEPTION 'cancelling changes nothing else' USING ERRCODE = 'HIS41';
    END IF;
    RETURN NEW;
  ELSE
    RAISE EXCEPTION 'a request does not move from % to %', OLD.state, NEW.state USING ERRCODE = 'HIS41';
  END IF;

  -- NEW -> ASSIGNED, ASSIGNED -> ASSIGNED and IN_PROGRESS -> ASSIGNED: the (new) assignee.
  IF NEW.assignee_id IS NULL THEN RAISE EXCEPTION 'an assigned request has an assignee' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.assignee_id = OLD.raised_by_id THEN RAISE EXCEPTION 'nobody works a request they raised' USING ERRCODE = 'HIS41'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.assignee_id AND s.status IN ('ACTIVE', 'NOTICE')) THEN RAISE EXCEPTION 'the assignee is on active duty' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.assigned_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a request is assigned now' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.started_at IS NOT NULL OR NEW.waiting_for_parts_since IS NOT NULL OR NEW.done_at IS NOT NULL OR NEW.closed_at IS NOT NULL OR NEW.reopen_count IS DISTINCT FROM OLD.reopen_count THEN
    RAISE EXCEPTION 'assigning starts the work afresh' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NEW;
END $$;

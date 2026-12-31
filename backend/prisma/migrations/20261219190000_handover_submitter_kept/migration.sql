-- HIS29: an accept or a close never rewrites who handed a handover over, or when (re-created from 20261219181000_handover).
CREATE OR REPLACE FUNCTION ip_handover_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  kind text;
  free_cols text[] := ARRAY['status', 'submitted_at', 'submitted_by_staff_id', 'accepted_at', 'accepted_by_staff_id', 'accept_comment',
                            'closed_at', 'closed_by_staff_id', 'close_reason', 'version', 'updated_at', 'updated_by_id'];
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'a handover is changed by a signed-in member of staff' USING ERRCODE = 'HIS29';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT un.kind::text INTO kind FROM public.unit un WHERE un.id = NEW.unit_id;
    IF kind IS NULL OR kind NOT IN ('WARD', 'ICU') THEN
      RAISE EXCEPTION 'a handover is of a ward or ICU unit' USING ERRCODE = 'HIS29';
    END IF;
    IF NEW.version <> 0 THEN
      RAISE EXCEPTION 'a new handover has version 0' USING ERRCODE = 'HIS29';
    END IF;
    IF NEW.status = 'DRAFT' THEN
      IF NOT public.ipd_unit_may(NEW.unit_id, uid, 'inpatient.handover.write') THEN
        RAISE EXCEPTION 'a handover is started by a ward nurse of the unit' USING ERRCODE = 'HIS29';
      END IF;
    ELSIF NEW.status = 'CLOSED' THEN
      IF NOT public.ipd_unit_may(NEW.unit_id, uid, 'inpatient.handover.oversee') THEN
        RAISE EXCEPTION 'a handover is closed by the nursing superintendent' USING ERRCODE = 'HIS29';
      END IF;
      IF NEW.submitted_at IS NOT NULL OR NEW.accepted_at IS NOT NULL THEN
        RAISE EXCEPTION 'a handover created closed was never submitted' USING ERRCODE = 'HIS29';
      END IF;
      NEW.closed_at := now();
      NEW.closed_by_staff_id := acting;
    ELSE
      RAISE EXCEPTION 'a new handover is a draft, or created closed' USING ERRCODE = 'HIS29';
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE
  IF (to_jsonb(NEW) - free_cols) IS DISTINCT FROM (to_jsonb(OLD) - free_cols) THEN
    RAISE EXCEPTION 'only the state of a handover changes' USING ERRCODE = 'HIS29';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a handover moves its version by one' USING ERRCODE = 'HIS29';
  END IF;
  IF NOT (OLD.status = 'DRAFT' AND NEW.status = 'SUBMITTED')
     AND (NEW.submitted_at IS DISTINCT FROM OLD.submitted_at OR NEW.submitted_by_staff_id IS DISTINCT FROM OLD.submitted_by_staff_id) THEN
    RAISE EXCEPTION 'who handed a handover over, and when, never changes' USING ERRCODE = 'HIS29';
  END IF;
  IF OLD.status = 'DRAFT' AND NEW.status = 'SUBMITTED' THEN
    IF NOT public.ipd_unit_may(OLD.unit_id, uid, 'inpatient.handover.write') THEN
      RAISE EXCEPTION 'a handover is handed over by a ward nurse of the unit' USING ERRCODE = 'HIS29';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ip_handover_note n WHERE n.handover_id = OLD.id AND n.in_ward_at_submit IS NULL) THEN
      RAISE EXCEPTION 'every note is given its facts when the handover is handed over' USING ERRCODE = 'HIS29';
    END IF;
    NEW.submitted_at := now();
    NEW.submitted_by_staff_id := acting;
  ELSIF OLD.status = 'SUBMITTED' AND NEW.status = 'ACCEPTED' THEN
    IF NOT public.ipd_unit_may(OLD.unit_id, uid, 'inpatient.handover.write') THEN
      RAISE EXCEPTION 'a handover is accepted by a ward nurse of the unit' USING ERRCODE = 'HIS29';
    END IF;
    IF acting = OLD.submitted_by_staff_id THEN
      RAISE EXCEPTION 'the nurse who handed a handover over does not accept it' USING ERRCODE = 'HIS29';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ip_handover_note n WHERE n.handover_id = OLD.id AND acting = ANY(n.author_staff_ids)) THEN
      RAISE EXCEPTION 'a nurse who wrote a note of a handover does not accept it' USING ERRCODE = 'HIS29';
    END IF;
    NEW.accepted_at := now();
    NEW.accepted_by_staff_id := acting;
  ELSIF OLD.status IN ('DRAFT', 'SUBMITTED') AND NEW.status = 'CLOSED' THEN
    IF NOT public.ipd_unit_may(OLD.unit_id, uid, 'inpatient.handover.oversee') THEN
      RAISE EXCEPTION 'a handover is closed by the nursing superintendent' USING ERRCODE = 'HIS29';
    END IF;
    NEW.closed_at := now();
    NEW.closed_by_staff_id := acting;
  ELSE
    RAISE EXCEPTION 'a handover moves only draft, submitted, then accepted or closed (or draft to closed)' USING ERRCODE = 'HIS29';
  END IF;
  RETURN NEW;
END $$;

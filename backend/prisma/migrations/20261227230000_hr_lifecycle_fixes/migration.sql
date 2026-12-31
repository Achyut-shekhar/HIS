-- Slice 31 fixes (TE-M1, TE-M2/TE-P1/TE-A4, TE-M5).

-- 1. The clearance rule: a role-wide holder of a clearing role clears the item; the head of department only for the leaver's own department (as hr_user_decides_leave does).
CREATE FUNCTION hr_user_clears_item(p_user uuid, p_item text, p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM unnest(public.hr_clearance_roles(p_item, p_staff)) r
                  WHERE public.hr_user_holds_role_wide(p_user, r, 'hr.exit.clear')
                    AND (r <> 'head_of_department'
                         OR (SELECT hs.department_id FROM public.staff hs WHERE hs.id = public.his_user_staff_id(p_user))
                            IS NOT DISTINCT FROM (SELECT st.department_id FROM public.staff st WHERE st.id = p_staff)))
$$;
REVOKE ALL ON FUNCTION hr_user_clears_item(uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hr_user_clears_item(uuid, text, uuid) TO his_app;

CREATE OR REPLACE FUNCTION hr_exit_clearance_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  sys boolean := uid = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid;
  own uuid := public.his_user_staff_id(public.his_current_user_id());
  ex record;
  ok boolean := false;
  r text;
BEGIN
  SELECT e.staff_id, e.status INTO ex FROM public.hr_staff_exit e WHERE e.id = NEW.exit_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'a clearance item belongs to an exit' USING ERRCODE = 'HIS40'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT public.hr_user_holds_permission(uid, 'hr.exit.manage') OR ex.status <> 'OPEN' OR NEW.cleared_at IS NOT NULL OR NEW.reopened_at IS NOT NULL THEN
      RAISE EXCEPTION 'clearance items are made, not cleared, with an open exit' USING ERRCODE = 'HIS40';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.exit_id, NEW.item) IS DISTINCT FROM (OLD.exit_id, OLD.item) THEN
    RAISE EXCEPTION 'a clearance item keeps its exit and function' USING ERRCODE = 'HIS40';
  END IF;
  IF ex.status NOT IN ('OPEN', 'COMPLETED') THEN
    RAISE EXCEPTION 'a withdrawn exit has no clearance' USING ERRCODE = 'HIS40';
  END IF;
  IF own IS NOT NULL AND own = ex.staff_id THEN
    RAISE EXCEPTION 'nobody clears or reopens an item of their own exit' USING ERRCODE = 'HIS40';
  END IF;
  IF OLD.cleared_at IS NULL AND NEW.cleared_at IS NOT NULL THEN
    IF NEW.cleared_at IS DISTINCT FROM now() OR NEW.cleared_by_id IS DISTINCT FROM uid THEN
      RAISE EXCEPTION 'a clearance stamps who and when' USING ERRCODE = 'HIS40';
    END IF;
    IF NOT sys THEN
      ok := public.hr_user_holds_permission(uid, 'hr.exit.clear') AND public.hr_user_clears_item(uid, NEW.item::text, ex.staff_id);
      IF NOT ok THEN RAISE EXCEPTION 'this item is cleared by another function' USING ERRCODE = 'HIS40'; END IF;
    END IF;
    IF NEW.reopen_reason IS DISTINCT FROM OLD.reopen_reason OR NEW.reopened_at IS DISTINCT FROM OLD.reopened_at THEN
      RAISE EXCEPTION 'clearing an item does not touch its reopening' USING ERRCODE = 'HIS40';
    END IF;
    RETURN NEW;
  ELSIF OLD.cleared_at IS NOT NULL AND NEW.cleared_at IS NULL THEN
    IF NOT public.hr_user_holds_permission(uid, 'hr.exit.manage') THEN
      RAISE EXCEPTION 'a cleared item is reopened by whoever manages exits' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.reopened_at IS DISTINCT FROM now() OR NEW.reopened_by_id IS DISTINCT FROM uid OR NEW.reopen_reason IS NULL THEN
      RAISE EXCEPTION 'a reopening stamps who, when and why' USING ERRCODE = 'HIS40';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a clearance item is cleared once or reopened' USING ERRCODE = 'HIS40';
END $$;

-- 2. A session moved later does not leave people booked after their last working date.
CREATE OR REPLACE FUNCTION hr_training_session_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  sys boolean := uid = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid;
  keep text[] := ARRAY['version', 'updated_at', 'updated_by_id'];
BEGIN
  IF NOT public.hr_user_holds_permission(uid, 'hr.training.manage') THEN
    RAISE EXCEPTION 'sessions are kept by whoever manages training' USING ERRCODE = 'HIS40';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'SCHEDULED' OR NEW.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new session is scheduled' USING ERRCODE = 'HIS40';
    END IF;
    IF NOT sys AND NEW.starts_at <= now() THEN
      RAISE EXCEPTION 'a session is scheduled to start in the future' USING ERRCODE = 'HIS40';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'SCHEDULED' AND NEW.status = 'SCHEDULED' THEN
    IF (to_jsonb(NEW) - keep - ARRAY['starts_at', 'ends_at', 'place', 'trainer', 'capacity']) IS DISTINCT FROM (to_jsonb(OLD) - keep - ARRAY['starts_at', 'ends_at', 'place', 'trainer', 'capacity']) THEN
      RAISE EXCEPTION 'a session changes its place, trainer, times and seats only' USING ERRCODE = 'HIS40';
    END IF;
    IF NOT sys AND OLD.starts_at <= now() THEN
      RAISE EXCEPTION 'a session that has started is not changed' USING ERRCODE = 'HIS40';
    END IF;
    IF NOT sys AND NEW.starts_at IS DISTINCT FROM OLD.starts_at AND NEW.starts_at <= now() THEN
      RAISE EXCEPTION 'a session is moved to a start in the future' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.starts_at IS DISTINCT FROM OLD.starts_at AND EXISTS (
         SELECT 1 FROM public.hr_training_attendee a JOIN public.staff st ON st.id = a.staff_id
          WHERE a.session_id = NEW.id AND a.removed_at IS NULL
            AND (st.status::text NOT IN ('ACTIVE', 'NOTICE') OR st.last_working_date < public.hospital_date(NEW.starts_at))) THEN
      RAISE EXCEPTION 'nobody booked is left after their last working date' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.capacity < (SELECT count(*) FROM public.hr_training_attendee a WHERE a.session_id = NEW.id AND a.removed_at IS NULL) THEN
      RAISE EXCEPTION 'the seats cannot go below the people booked' USING ERRCODE = 'HIS40';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - keep - ARRAY['status', 'cancel_reason', 'cancelled_by_id', 'cancelled_at']) IS DISTINCT FROM (to_jsonb(OLD) - keep - ARRAY['status', 'cancel_reason', 'cancelled_by_id', 'cancelled_at']) THEN
    RAISE EXCEPTION 'a session is held or cancelled without other changes' USING ERRCODE = 'HIS40';
  END IF;
  IF OLD.status = 'SCHEDULED' AND NEW.status = 'HELD' THEN
    IF NOT sys AND OLD.starts_at > now() THEN
      RAISE EXCEPTION 'a session is held once it has started' USING ERRCODE = 'HIS40';
    END IF;
    IF NOT sys AND NOT EXISTS (SELECT 1 FROM public.hr_training_attendee a WHERE a.session_id = NEW.id AND a.removed_at IS NULL AND a.attendance <> 'NOT_MARKED') THEN
      RAISE EXCEPTION 'a session is held when attendance is recorded' USING ERRCODE = 'HIS40';
    END IF;
  ELSIF OLD.status = 'SCHEDULED' AND NEW.status = 'CANCELLED' THEN
    IF NOT sys AND OLD.starts_at <= now() THEN
      RAISE EXCEPTION 'a session is cancelled before it starts' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.cancelled_by_id IS DISTINCT FROM uid OR NEW.cancelled_at IS DISTINCT FROM now() THEN
      RAISE EXCEPTION 'a cancellation stamps who and when' USING ERRCODE = 'HIS40';
    END IF;
    IF EXISTS (SELECT 1 FROM public.hr_training_attendee a WHERE a.session_id = NEW.id AND a.attendance <> 'NOT_MARKED') THEN
      RAISE EXCEPTION 'a session with attendance recorded is not cancelled' USING ERRCODE = 'HIS40';
    END IF;
  ELSE
    RAISE EXCEPTION 'a session does not move from % to %', OLD.status, NEW.status USING ERRCODE = 'HIS40';
  END IF;
  RETURN NEW;
END $$;

-- 3. A login made after an exit is recorded ends with the exit.
CREATE FUNCTION app_user_exit_access_on_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE ends timestamptz;
BEGIN
  IF NEW.staff_id IS NOT NULL THEN
    SELECT e.access_ends_at INTO ends FROM public.hr_staff_exit e WHERE e.staff_id = NEW.staff_id AND e.status = 'OPEN';
    IF FOUND AND (NEW.access_ends_at IS NULL OR NEW.access_ends_at > ends) THEN NEW.access_ends_at := ends; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_user_exit_access_on_insert() FROM PUBLIC;
CREATE TRIGGER app_user_exit_access_on_insert BEFORE INSERT ON app_user FOR EACH ROW EXECUTE FUNCTION app_user_exit_access_on_insert();

-- Slice 30 review fixes (HIS39 as before). Every function is re-created from its latest definition (the migration named at each).

-- WF-M1. The shortfalls of a roster count only people who can still be rostered on the date (hr_not_rosterable): a person suspended, moved or left after being rostered no
-- longer fills a shift. From 20261226100000_workforce_rosters section 4.
CREATE OR REPLACE FUNCTION hr_roster_unacknowledged(p_roster uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT count(*)::int
    FROM public.hr_roster r
   CROSS JOIN generate_series(0, 6) AS d(i)
   CROSS JOIN unnest(enum_range(NULL::public.hr_roster_shift)) AS sh(shift)
   CROSS JOIN LATERAL (SELECT public.hr_required_staff(r.unit_id, r.department_id, sh.shift, r.week_start + d.i) AS required) q
   WHERE r.id = p_roster AND q.required IS NOT NULL
     AND (SELECT count(*) FROM public.hr_roster_entry e
           WHERE e.roster_id = r.id AND e.date = r.week_start + d.i AND e.shift = sh.shift AND e.status = 'ON_DUTY' AND e.removed_at IS NULL
             AND public.hr_not_rosterable(e.staff_id, e.date, r.unit_id, r.department_id) IS NULL) < q.required
     AND NOT EXISTS (SELECT 1 FROM public.hr_roster_ack a
                      WHERE a.roster_id = r.id AND a.date = r.week_start + d.i AND a.shift = sh.shift AND char_length(btrim(a.note)) >= 10)
$$;

-- WF-M2 and WF-M4. The punch guard, from 20261226110000_attendance_punches section 5. Nobody punches for themselves by any source (a pasted punch file included); a punch is
-- accepted up to 12:00 IST on the day after the last working date (a NIGHT shift of the last day ends at 08:00 the next morning; lastPunchTime in the shared attendance rules).
CREATE OR REPLACE FUNCTION hr_attendance_punch_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  last_day date;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a punch is never changed' USING ERRCODE = 'HIS39';
  END IF;
  SELECT st.last_working_date INTO last_day FROM public.staff st WHERE st.id = NEW.staff_id;
  IF last_day IS NOT NULL AND NEW.punched_at > ((last_day + 1)::timestamp + interval '12 hours') AT TIME ZONE 'Asia/Kolkata' THEN
    RAISE EXCEPTION 'no punch after the last working date' USING ERRCODE = 'HIS39';
  END IF;
  IF NEW.staff_id IS NOT DISTINCT FROM public.his_user_staff_id(uid) THEN
    RAISE EXCEPTION 'nobody marks their own attendance' USING ERRCODE = 'HIS39';
  END IF;
  IF NEW.source = 'MANUAL' THEN
    IF NEW.recorded_by_id IS DISTINCT FROM uid THEN
      RAISE EXCEPTION 'a manual punch is recorded by the user who makes it' USING ERRCODE = 'HIS39';
    END IF;
    IF NOT public.hr_user_holds_permission(uid, 'hr.attendance.mark') THEN
      RAISE EXCEPTION 'a manual punch is made by whoever may mark attendance' USING ERRCODE = 'HIS39';
    END IF;
  ELSIF NOT public.hr_user_holds_permission(uid, 'hr.attendance.import') THEN
    RAISE EXCEPTION 'a file punch is imported by whoever may import punches' USING ERRCODE = 'HIS39';
  END IF;
  RETURN NEW;
END $$;

-- WF-M6. A named cover is made in the leave's own transaction (the leave's created_at is that transaction's now()): the approver signs the covers, so none is added later.
-- From 20261226120000_workforce_leave_swaps section 5b.
CREATE OR REPLACE FUNCTION hr_leave_cover_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  l record;
  e record;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'a named cover is never changed' USING ERRCODE = 'HIS39'; END IF;
  SELECT x.staff_id, x.status::text AS status, x.from_date, x.to_date, x.created_by_id, x.created_at INTO l FROM public.hr_leave x WHERE x.id = NEW.leave_id;
  IF NOT FOUND OR l.status <> 'WAITING' OR l.created_by_id IS DISTINCT FROM public.his_current_user_id() THEN
    RAISE EXCEPTION 'covers are named with the leave, by whoever asked for it' USING ERRCODE = 'HIS39';
  END IF;
  IF l.created_at <> now() THEN
    RAISE EXCEPTION 'covers are named with the leave, not after it was asked for' USING ERRCODE = 'HIS39';
  END IF;
  SELECT y.staff_id, y.date, y.status::text AS status, y.removed_at INTO e FROM public.hr_roster_entry y WHERE y.id = NEW.entry_id;
  IF NOT FOUND OR e.staff_id <> l.staff_id OR e.status <> 'ON_DUTY' OR e.removed_at IS NOT NULL OR e.date NOT BETWEEN l.from_date AND l.to_date THEN
    RAISE EXCEPTION 'a cover is named for a rostered shift of the person on leave, inside the dates' USING ERRCODE = 'HIS39';
  END IF;
  IF NEW.cover_staff_id = l.staff_id THEN
    RAISE EXCEPTION 'a person cannot cover their own shift' USING ERRCODE = 'HIS39';
  END IF;
  RETURN NEW;
END $$;

-- WF-M7 (and WF-P3). An approved leave is cancelled by HR or the keeper of a roster the leave took a shift off, as the service's keepsShift says: not by any holder of
-- hr.roster.write. From 20261226120000_workforce_leave_swaps section 5a.
CREATE OR REPLACE FUNCTION hr_leave_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  own uuid := public.his_user_staff_id(public.his_current_user_id());
  st text;
  other text[] := ARRAY['status', 'decided_by_id', 'decided_at', 'cancel_reason', 'cancelled_by_id', 'cancelled_at', 'updated_at', 'updated_by_id'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'WAITING' OR NEW.decided_by_id IS NOT NULL OR NEW.cancelled_at IS NOT NULL OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a new leave is waiting for a decision' USING ERRCODE = 'HIS39';
    END IF;
    SELECT s.status::text INTO st FROM public.staff s WHERE s.id = NEW.staff_id;
    IF st IS NULL OR st NOT IN ('ACTIVE', 'NOTICE') THEN
      RAISE EXCEPTION 'leave is for a person who works here' USING ERRCODE = 'HIS39';
    END IF;
    IF NEW.from_date < public.hospital_today() - (CASE WHEN NEW.type = 'SICK' THEN 8 ELSE 1 END) THEN
      RAISE EXCEPTION 'leave starts today or later (sick leave up to 7 days back)' USING ERRCODE = 'HIS39';
    END IF;
    IF own IS DISTINCT FROM NEW.staff_id AND NOT public.hr_user_holds_permission(uid, 'hr.leave.record') THEN
      RAISE EXCEPTION 'leave is asked for by the person or recorded by whoever may record leave' USING ERRCODE = 'HIS39';
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - other) IS DISTINCT FROM (to_jsonb(OLD) - other) THEN
    RAISE EXCEPTION 'a leave changes only by its decision' USING ERRCODE = 'HIS39';
  END IF;
  IF NEW.status = OLD.status THEN
    RAISE EXCEPTION 'a leave changes only by a decision' USING ERRCODE = 'HIS39';
  END IF;
  IF OLD.status = 'WAITING' AND NEW.status IN ('APPROVED', 'REJECTED') THEN
    IF NEW.decided_by_id IS DISTINCT FROM uid OR NEW.decided_at IS DISTINCT FROM now() OR NEW.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'a decision stamps the decider and the time' USING ERRCODE = 'HIS39';
    END IF;
    IF NOT public.hr_user_decides_leave(uid, NEW.staff_id) THEN
      RAISE EXCEPTION 'a leave is decided by its decider and never by the person on leave' USING ERRCODE = 'HIS39';
    END IF;
  ELSIF OLD.status = 'WAITING' AND NEW.status = 'WITHDRAWN' THEN
    IF OLD.created_by_id IS DISTINCT FROM uid OR NEW.decided_by_id IS NOT NULL OR NEW.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'a waiting leave is withdrawn by whoever asked for it' USING ERRCODE = 'HIS39';
    END IF;
  ELSIF OLD.status = 'APPROVED' AND NEW.status = 'CANCELLED' THEN
    IF NEW.cancelled_by_id IS DISTINCT FROM uid OR NEW.cancelled_at IS DISTINCT FROM now() OR NEW.decided_by_id IS DISTINCT FROM OLD.decided_by_id OR NEW.decided_at IS DISTINCT FROM OLD.decided_at THEN
      RAISE EXCEPTION 'a cancellation stamps who and when and keeps the decision' USING ERRCODE = 'HIS39';
    END IF;
    IF OLD.from_date <= public.hospital_today() THEN
      RAISE EXCEPTION 'a leave is cancelled before its first day' USING ERRCODE = 'HIS39';
    END IF;
    IF own IS NOT DISTINCT FROM OLD.staff_id OR NOT (public.hr_user_holds_permission(uid, 'hr.leave.record')
         OR EXISTS (SELECT 1 FROM public.hr_roster_entry e JOIN public.hr_roster r ON r.id = e.roster_id
                     WHERE e.leave_id = OLD.id AND e.source <> 'COVER' AND e.removed_at IS NULL AND public.hr_user_keeps(uid, 'hr.roster.write', r.unit_id, r.department_id))) THEN
      RAISE EXCEPTION 'a leave is cancelled by HR or the roster keeper, never by the person' USING ERRCODE = 'HIS39';
    END IF;
  ELSE
    RAISE EXCEPTION 'a leave does not move from % to %', OLD.status, NEW.status USING ERRCODE = 'HIS39';
  END IF;
  RETURN NEW;
END $$;

-- WF-M8. A note on a PUBLISHED shift changes only inside an amendment with its reason. From 20261226120000_workforce_leave_swaps section 6.
CREATE OR REPLACE FUNCTION hr_roster_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  r record;
  why text;
  amended boolean;
BEGIN
  SELECT ro.unit_id, ro.department_id, ro.week_start, ro.status::text AS status INTO r FROM public.hr_roster ro WHERE ro.id = NEW.roster_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'the roster does not exist' USING ERRCODE = 'HIS39'; END IF;
  amended := EXISTS (SELECT 1 FROM public.hr_roster_amendment a WHERE a.roster_id = NEW.roster_id AND a.created_at = now() AND a.created_by_id = uid);

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'ON_DUTY' OR NEW.removed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new shift is on duty' USING ERRCODE = 'HIS39';
    END IF;
    IF NEW.date < r.week_start OR NEW.date > r.week_start + 6 THEN
      RAISE EXCEPTION 'a shift is on a date inside the roster week' USING ERRCODE = 'HIS39';
    END IF;
    IF r.unit_id IS NOT NULL AND NEW.shift = 'GENERAL' THEN
      RAISE EXCEPTION 'a unit roster uses the nursing shifts only' USING ERRCODE = 'HIS39';
    END IF;
    IF NEW.starts_at <> public.hr_shift_starts_at(NEW.date, NEW.shift) OR NEW.ends_at <> public.hr_shift_ends_at(NEW.date, NEW.shift) THEN
      RAISE EXCEPTION 'a shift has the start and end of its shift and date' USING ERRCODE = 'HIS39';
    END IF;
    why := public.hr_not_rosterable(NEW.staff_id, NEW.date, r.unit_id, r.department_id);
    IF why IS NOT NULL THEN
      RAISE EXCEPTION 'this person cannot be rostered on that date (%)', why USING ERRCODE = 'HIS39';
    END IF;
    IF NEW.source = 'COVER' THEN
      IF NEW.leave_id IS NULL OR NOT EXISTS (
           SELECT 1
             FROM public.hr_leave l
             JOIN public.hr_leave_cover c ON c.leave_id = l.id
             JOIN public.hr_roster_entry oe ON oe.id = c.entry_id
            WHERE l.id = NEW.leave_id AND l.status = 'APPROVED' AND l.staff_id <> NEW.staff_id AND NEW.date BETWEEN l.from_date AND l.to_date
              AND c.cover_staff_id = NEW.staff_id
              AND oe.roster_id = NEW.roster_id AND oe.date = NEW.date AND oe.shift = NEW.shift AND oe.status = 'ON_LEAVE' AND oe.leave_id = l.id
              AND public.hr_user_decides_leave(uid, l.staff_id)) THEN
        RAISE EXCEPTION 'a cover is for the person an approved leave names, for the shift it was named for' USING ERRCODE = 'HIS39';
      END IF;
    ELSIF r.status = 'DRAFT' THEN
      IF NEW.source <> 'PLANNED' OR NEW.leave_id IS NOT NULL THEN
        RAISE EXCEPTION 'a shift on a draft roster is planned' USING ERRCODE = 'HIS39';
      END IF;
      IF NOT public.hr_user_keeps(uid, 'hr.roster.write', r.unit_id, r.department_id) THEN
        RAISE EXCEPTION 'shifts are rostered by whoever keeps the roster' USING ERRCODE = 'HIS39';
      END IF;
    ELSIF NEW.source = 'AMENDED' THEN
      IF NOT amended OR NEW.leave_id IS NOT NULL OR NOT public.hr_user_keeps(uid, 'hr.roster.write', r.unit_id, r.department_id) THEN
        RAISE EXCEPTION 'a published roster is amended by its keeper with a reason' USING ERRCODE = 'HIS39';
      END IF;
    ELSE
      RAISE EXCEPTION 'a published roster changes by an amendment, an approved leave or an approved swap' USING ERRCODE = 'HIS39';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a shift taken off the roster never changes' USING ERRCODE = 'HIS39';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['staff_id', 'status', 'source', 'note', 'leave_id', 'removed_at', 'removed_by_id', 'updated_at', 'updated_by_id'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['staff_id', 'status', 'source', 'note', 'leave_id', 'removed_at', 'removed_by_id', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'a shift changes only its person, status, source, note, leave and removal' USING ERRCODE = 'HIS39';
  END IF;
  IF NEW.removed_at IS NOT NULL THEN
    IF NEW.removed_at <> now() OR NEW.removed_by_id IS DISTINCT FROM uid
       OR NEW.staff_id <> OLD.staff_id OR NEW.status <> OLD.status OR NEW.source <> OLD.source OR NEW.leave_id IS DISTINCT FROM OLD.leave_id THEN
      RAISE EXCEPTION 'taking a shift off stamps the time and the user and changes nothing else' USING ERRCODE = 'HIS39';
    END IF;
    IF NOT public.hr_user_keeps(uid, 'hr.roster.write', r.unit_id, r.department_id) OR (r.status = 'PUBLISHED' AND NOT amended) THEN
      RAISE EXCEPTION 'a shift is taken off by the roster''s keeper, on a published roster in an amendment' USING ERRCODE = 'HIS39';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status <> 'ON_DUTY' OR NEW.status <> 'ON_LEAVE' OR NEW.leave_id IS NULL OR NEW.staff_id <> OLD.staff_id OR NEW.source <> OLD.source THEN
      RAISE EXCEPTION 'a shift goes on leave only through an approved leave' USING ERRCODE = 'HIS39';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.hr_leave l
                    WHERE l.id = NEW.leave_id AND l.status = 'APPROVED' AND l.staff_id = NEW.staff_id AND NEW.date BETWEEN l.from_date AND l.to_date
                      AND public.hr_user_decides_leave(uid, l.staff_id)) THEN
      RAISE EXCEPTION 'a shift goes on leave only under an approved leave of that person that holds the date' USING ERRCODE = 'HIS39';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.staff_id <> OLD.staff_id THEN
    IF r.status <> 'PUBLISHED' OR NEW.source <> 'SWAP' OR OLD.status <> 'ON_DUTY' THEN
      RAISE EXCEPTION 'a shift changes hands only by an approved swap on a published roster' USING ERRCODE = 'HIS39';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.hr_shift_swap s
                    WHERE s.status = 'AGREED'
                      AND ((s.give_entry_id = OLD.id AND s.proposer_staff_id = OLD.staff_id AND s.partner_staff_id = NEW.staff_id)
                        OR (s.take_entry_id = OLD.id AND s.partner_staff_id = OLD.staff_id AND s.proposer_staff_id = NEW.staff_id)))
       OR NOT public.hr_user_keeps(uid, 'hr.swap.approve', r.unit_id, r.department_id) THEN
      RAISE EXCEPTION 'a shift changes hands under an agreed swap, approved by the roster''s keeper' USING ERRCODE = 'HIS39';
    END IF;
    why := public.hr_not_rosterable(NEW.staff_id, NEW.date, r.unit_id, r.department_id);
    IF why IS NOT NULL THEN
      RAISE EXCEPTION 'this person cannot take that shift (%)', why USING ERRCODE = 'HIS39';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.source IS DISTINCT FROM OLD.source OR NEW.leave_id IS DISTINCT FROM OLD.leave_id THEN
    RAISE EXCEPTION 'the source and leave of a shift change with a swap or a leave only' USING ERRCODE = 'HIS39';
  END IF;
  IF NOT public.hr_user_keeps(uid, 'hr.roster.write', r.unit_id, r.department_id) OR (r.status = 'PUBLISHED' AND NOT amended) THEN
    RAISE EXCEPTION 'a note on a shift is written by the roster''s keeper, on a published roster in an amendment' USING ERRCODE = 'HIS39';
  END IF;
  RETURN NEW;
END $$;

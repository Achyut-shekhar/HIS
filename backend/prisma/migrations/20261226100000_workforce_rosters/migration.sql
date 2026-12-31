-- CreateEnum
CREATE TYPE "hr_roster_shift" AS ENUM ('MORNING', 'EVENING', 'NIGHT', 'GENERAL');

-- CreateEnum
CREATE TYPE "hr_roster_status" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "hr_roster_entry_status" AS ENUM ('ON_DUTY', 'ON_LEAVE');

-- CreateEnum
CREATE TYPE "hr_roster_entry_source" AS ENUM ('PLANNED', 'COVER', 'SWAP', 'AMENDED');

-- CreateTable
CREATE TABLE "hr_staffing_norm" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "seq" SERIAL NOT NULL,
    "unit_id" UUID,
    "department_id" UUID,
    "shift" "hr_roster_shift" NOT NULL,
    "patients_per_staff" SMALLINT,
    "minimum_staff" SMALLINT NOT NULL,
    "valid_from" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_staffing_norm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_roster" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "unit_id" UUID,
    "department_id" UUID,
    "week_start" DATE NOT NULL,
    "status" "hr_roster_status" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 0,
    "published_at" TIMESTAMPTZ(6),
    "published_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_roster_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_roster_entry" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "roster_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "shift" "hr_roster_shift" NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "status" "hr_roster_entry_status" NOT NULL DEFAULT 'ON_DUTY',
    "source" "hr_roster_entry_source" NOT NULL DEFAULT 'PLANNED',
    "note" VARCHAR(200),
    "leave_id" UUID,
    "removed_at" TIMESTAMPTZ(6),
    "removed_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_roster_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_roster_ack" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "roster_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "shift" "hr_roster_shift" NOT NULL,
    "required" SMALLINT NOT NULL,
    "rostered" SMALLINT NOT NULL,
    "note" VARCHAR(200) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_roster_ack_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_roster_amendment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "roster_id" UUID NOT NULL,
    "reason" VARCHAR(200) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_roster_amendment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "hr_staffing_norm_seq_key" ON "hr_staffing_norm"("seq");

-- CreateIndex
CREATE INDEX "hr_staffing_norm_unit_id_shift_valid_from_idx" ON "hr_staffing_norm"("unit_id", "shift", "valid_from");

-- CreateIndex
CREATE INDEX "hr_staffing_norm_department_id_shift_valid_from_idx" ON "hr_staffing_norm"("department_id", "shift", "valid_from");

-- CreateIndex
CREATE INDEX "hr_roster_week_start_idx" ON "hr_roster"("week_start");

-- CreateIndex
CREATE UNIQUE INDEX "hr_roster_one_per_unit_week" ON "hr_roster"("unit_id", "week_start") WHERE (unit_id IS NOT NULL);

-- CreateIndex
CREATE UNIQUE INDEX "hr_roster_one_per_department_week" ON "hr_roster"("department_id", "week_start") WHERE (department_id IS NOT NULL);

-- CreateIndex
CREATE INDEX "hr_roster_entry_roster_id_idx" ON "hr_roster_entry"("roster_id");

-- CreateIndex
CREATE INDEX "hr_roster_entry_staff_id_starts_at_idx" ON "hr_roster_entry"("staff_id", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "hr_roster_entry_one_shift_each" ON "hr_roster_entry"("roster_id", "staff_id", "date", "shift") WHERE (removed_at IS NULL);

-- CreateIndex
CREATE INDEX "hr_roster_ack_roster_id_date_shift_idx" ON "hr_roster_ack"("roster_id", "date", "shift");

-- CreateIndex
CREATE INDEX "hr_roster_amendment_roster_id_idx" ON "hr_roster_amendment"("roster_id");

-- AddForeignKey
ALTER TABLE "hr_staffing_norm" ADD CONSTRAINT "hr_staffing_norm_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_staffing_norm" ADD CONSTRAINT "hr_staffing_norm_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_roster" ADD CONSTRAINT "hr_roster_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_roster" ADD CONSTRAINT "hr_roster_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_roster_entry" ADD CONSTRAINT "hr_roster_entry_roster_id_fkey" FOREIGN KEY ("roster_id") REFERENCES "hr_roster"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_roster_entry" ADD CONSTRAINT "hr_roster_entry_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_roster_ack" ADD CONSTRAINT "hr_roster_ack_roster_id_fkey" FOREIGN KEY ("roster_id") REFERENCES "hr_roster"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_roster_amendment" ADD CONSTRAINT "hr_roster_amendment_roster_id_fkey" FOREIGN KEY ("roster_id") REFERENCES "hr_roster"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================
-- Slice 30 (E1 to E3, E8), part 1: staffing norms and rosters. Hand-written SQL: shape CHECKs, the double-booking exclusion constraint, audit, privileges and the
-- guards (SQLSTATE HIS39). The services check each rule first and explain it (409 double_booked, not_rosterable, roster_shortfall ...); these are the backstop
-- for whatever path writes. Prisma models none of the exclusion constraint, so test/workforce-roster-db.test.js asserts it. Nothing is deleted: a shift taken
-- off a roster is marked removed, a norm change adds a row, an amendment adds its reason.
-- =====================================================================

-- 1. One definition of a shift's bounds (hospital time, IST has no daylight saving): the SQL twin of rosterShiftBounds in shared/src/roster-rules.js. A NIGHT shift belongs
-- to the day it starts and ends at 08:00 the next day. A test compares both across a NIGHT shift over midnight and the GENERAL shift.
CREATE FUNCTION hr_shift_starts_at(p_date date, p_shift hr_roster_shift) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT (p_date::timestamp + CASE p_shift WHEN 'MORNING' THEN interval '08:00' WHEN 'EVENING' THEN interval '14:00' WHEN 'NIGHT' THEN interval '20:00' ELSE interval '09:00' END) AT TIME ZONE 'Asia/Kolkata'
$$;
CREATE FUNCTION hr_shift_ends_at(p_date date, p_shift hr_roster_shift) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT (p_date::timestamp + CASE p_shift WHEN 'MORNING' THEN interval '14:00' WHEN 'EVENING' THEN interval '20:00' WHEN 'NIGHT' THEN interval '1 day 08:00' ELSE interval '17:00' END) AT TIME ZONE 'Asia/Kolkata'
$$;
REVOKE ALL ON FUNCTION hr_shift_starts_at(date, hr_roster_shift), hr_shift_ends_at(date, hr_roster_shift) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hr_shift_starts_at(date, hr_roster_shift), hr_shift_ends_at(date, hr_roster_shift) TO his_app;

-- 2. Who keeps which roster (E1, WF4), from LIVE grants as the permission loader counts them (SECURITY DEFINER: his_app cannot read the grant tables through a trigger's
-- caller). The nursing superintendent (a hospital-wide grant of that role holding the permission) keeps every UNIT roster; a head of department (that role, hospital-wide or
-- on a unit, holding the permission) keeps the rosters of the department of the head's OWN staff record. The system user (seeds) keeps everything.
CREATE FUNCTION hr_user_keeps_units(p_user uuid, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.app_user u
      JOIN public.user_role ur ON ur.user_id = u.id AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now())
      JOIN public.role r ON r.id = ur.role_id AND r.code = 'nursing_superintendent'
      JOIN public.role_permission rp ON rp.role_id = r.id AND rp.permission = p_permission
     WHERE u.id = p_user AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())
       AND ur.unit_id IS NULL
       AND public.his_user_may_hold_role(u.id, ur.role_id) IS TRUE)
$$;
CREATE FUNCTION hr_user_keeps_department(p_user uuid, p_permission text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.department_id
    FROM public.app_user u
    JOIN public.staff s ON s.id = u.staff_id
   WHERE u.id = p_user AND s.department_id IS NOT NULL AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())
     AND EXISTS (
       SELECT 1
         FROM public.user_role ur
         JOIN public.role r ON r.id = ur.role_id AND r.code = 'head_of_department'
         JOIN public.role_permission rp ON rp.role_id = r.id AND rp.permission = p_permission
        WHERE ur.user_id = u.id AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now())
          AND public.his_user_may_hold_role(u.id, ur.role_id) IS TRUE)
$$;
CREATE FUNCTION hr_user_keeps(p_user uuid, p_permission text, p_unit uuid, p_department uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p_user = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid
      OR CASE WHEN p_unit IS NOT NULL THEN public.hr_user_keeps_units(p_user, p_permission)
              ELSE p_department IS NOT NULL AND public.hr_user_keeps_department(p_user, p_permission) IS NOT DISTINCT FROM p_department END
$$;
REVOKE ALL ON FUNCTION hr_user_keeps_units(uuid, text), hr_user_keeps_department(uuid, text), hr_user_keeps(uuid, text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hr_user_keeps_units(uuid, text), hr_user_keeps_department(uuid, text), hr_user_keeps(uuid, text, uuid, uuid) TO his_app;

-- 3. Leave and rosterability. hr_staff_on_leave is the one place that says whether a person is on APPROVED leave on a date; this part answers false (no leave table yet) and the
-- leave part of the slice replaces it (CREATE OR REPLACE) with the question of hr_leave. hr_not_rosterable is the SQL twin of the reasons in shared/src/roster-rules.js
-- (NOT_ROSTERABLE_REASONS): NOT_ACTIVE, AFTER_LAST_WORKING_DAY, NOT_A_NURSE (a unit roster takes staff whose designation suggests a nursing role), WRONG_DEPARTMENT, ON_LEAVE.
CREATE FUNCTION hr_staff_on_leave(p_staff uuid, p_date date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$ SELECT false $$;
CREATE FUNCTION hr_not_rosterable(p_staff uuid, p_date date, p_unit uuid, p_department uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  s record;
BEGIN
  SELECT st.status::text AS status, st.last_working_date, st.department_id, st.designation_id INTO s FROM public.staff st WHERE st.id = p_staff;
  IF NOT FOUND OR s.status NOT IN ('ACTIVE', 'NOTICE') THEN RETURN 'NOT_ACTIVE'; END IF;
  IF s.last_working_date IS NOT NULL AND p_date > s.last_working_date THEN RETURN 'AFTER_LAST_WORKING_DAY'; END IF;
  IF p_unit IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.designation_role dr JOIN public.role r ON r.id = dr.role_id
                    WHERE dr.designation_id = s.designation_id AND r.required_profession = 'NURSING') THEN RETURN 'NOT_A_NURSE'; END IF;
  ELSIF s.department_id IS DISTINCT FROM p_department THEN
    RETURN 'WRONG_DEPARTMENT';
  END IF;
  IF public.hr_staff_on_leave(p_staff, p_date) THEN RETURN 'ON_LEAVE'; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION hr_staff_on_leave(uuid, date), hr_not_rosterable(uuid, date, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hr_staff_on_leave(uuid, date), hr_not_rosterable(uuid, date, uuid, uuid) TO his_app;

-- 4. Required staff (E2): the larger of the norm's minimum and ceil(active beds / patients per staff), from the norm in force on the date (the latest valid_from on or before
-- it, a later row wins a tie); NULL when no norm is in force. The SQL twin of requiredStaff and normInForce; beds count only for a unit.
CREATE FUNCTION hr_required_staff(p_unit uuid, p_department uuid, p_shift hr_roster_shift, p_date date) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT greatest(n.minimum_staff::int,
                  CASE WHEN n.patients_per_staff IS NOT NULL AND b.beds > 0 THEN ceil(b.beds::numeric / n.patients_per_staff)::int ELSE 0 END)
    FROM (SELECT x.minimum_staff, x.patients_per_staff
            FROM public.hr_staffing_norm x
           WHERE x.shift = p_shift AND x.valid_from <= p_date
             AND ((p_unit IS NOT NULL AND x.unit_id = p_unit) OR (p_unit IS NULL AND x.department_id = p_department))
           ORDER BY x.valid_from DESC, x.seq DESC LIMIT 1) n,
         LATERAL (SELECT CASE WHEN p_unit IS NULL THEN 0 ELSE (SELECT count(*)::int FROM public.bed bd WHERE bd.unit_id = p_unit AND bd.active) END AS beds) b
$$;
-- The shortfalls of a roster not acknowledged: for each date of the week and shift with a norm in force, ON_DUTY entries (not removed) below the required number, with no
-- acknowledgement of that date and shift carrying a note of at least 10 characters (unacknowledgedShortfalls). The publish guard refuses while this is above 0.
CREATE FUNCTION hr_roster_unacknowledged(p_roster uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT count(*)::int
    FROM public.hr_roster r
   CROSS JOIN generate_series(0, 6) AS d(i)
   CROSS JOIN unnest(enum_range(NULL::public.hr_roster_shift)) AS sh(shift)
   CROSS JOIN LATERAL (SELECT public.hr_required_staff(r.unit_id, r.department_id, sh.shift, r.week_start + d.i) AS required) q
   WHERE r.id = p_roster AND q.required IS NOT NULL
     AND (SELECT count(*) FROM public.hr_roster_entry e
           WHERE e.roster_id = r.id AND e.date = r.week_start + d.i AND e.shift = sh.shift AND e.status = 'ON_DUTY' AND e.removed_at IS NULL) < q.required
     AND NOT EXISTS (SELECT 1 FROM public.hr_roster_ack a
                      WHERE a.roster_id = r.id AND a.date = r.week_start + d.i AND a.shift = sh.shift AND char_length(btrim(a.note)) >= 10)
$$;
REVOKE ALL ON FUNCTION hr_required_staff(uuid, uuid, hr_roster_shift, date), hr_roster_unacknowledged(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hr_required_staff(uuid, uuid, hr_roster_shift, date), hr_roster_unacknowledged(uuid) TO his_app;

-- 5. Shape CHECKs.
ALTER TABLE hr_staffing_norm
  ADD CONSTRAINT hr_staffing_norm_one_scope CHECK ((unit_id IS NULL) <> (department_id IS NULL)),
  ADD CONSTRAINT hr_staffing_norm_unit_shift CHECK (unit_id IS NULL OR shift <> 'GENERAL'),
  ADD CONSTRAINT hr_staffing_norm_ratio CHECK (patients_per_staff IS NULL OR patients_per_staff BETWEEN 1 AND 20),
  ADD CONSTRAINT hr_staffing_norm_minimum CHECK (minimum_staff BETWEEN 0 AND 50),
  ADD CONSTRAINT hr_staffing_norm_something CHECK (patients_per_staff IS NOT NULL OR minimum_staff > 0),
  ADD CONSTRAINT hr_staffing_norm_valid_from CHECK (valid_from BETWEEN DATE '2000-01-01' AND DATE '2100-01-01');

ALTER TABLE hr_roster
  ADD CONSTRAINT hr_roster_one_scope CHECK ((unit_id IS NULL) <> (department_id IS NULL)),
  ADD CONSTRAINT hr_roster_monday CHECK (extract(isodow FROM week_start) = 1),
  ADD CONSTRAINT hr_roster_published_shape CHECK ((status = 'PUBLISHED') = (published_at IS NOT NULL) AND (published_at IS NULL) = (published_by_id IS NULL)),
  ADD CONSTRAINT hr_roster_version_nonneg CHECK (version >= 0);

ALTER TABLE hr_roster_entry
  ADD CONSTRAINT hr_roster_entry_times CHECK (starts_at < ends_at),
  ADD CONSTRAINT hr_roster_entry_note CHECK (note IS NULL OR (his_is_clean_text(note) AND char_length(note) <= 200)),
  ADD CONSTRAINT hr_roster_entry_removed_shape CHECK ((removed_at IS NULL) = (removed_by_id IS NULL)),
  ADD CONSTRAINT hr_roster_entry_leave_shape CHECK ((status <> 'ON_LEAVE' OR leave_id IS NOT NULL) AND (source <> 'COVER' OR leave_id IS NOT NULL)),
  -- One person is never ON_DUTY on two overlapping shifts in ANY roster (draft or published). Deferrable, so a swap that exchanges two people's shifts can set the
  -- constraint DEFERRED inside its transaction; it is checked at the end of the statement otherwise.
  ADD CONSTRAINT hr_roster_entry_no_double_booking EXCLUDE USING gist (staff_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
    WHERE (status = 'ON_DUTY' AND removed_at IS NULL) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE hr_roster_ack
  ADD CONSTRAINT hr_roster_ack_note CHECK (his_is_clean_text(note) AND char_length(btrim(note)) >= 10 AND char_length(note) <= 200),
  ADD CONSTRAINT hr_roster_ack_counts CHECK (required >= 0 AND rostered >= 0);

ALTER TABLE hr_roster_amendment
  ADD CONSTRAINT hr_roster_amendment_reason CHECK (his_is_clean_text(reason) AND char_length(reason) BETWEEN 10 AND 200);

-- 6. Audit and privileges. Nothing is deleted; norms, acknowledgements and amendments are never changed. Reports count and total: never a note or a leave link.
SELECT his_enable_audit('hr_staffing_norm', 'full');
SELECT his_enable_audit('hr_roster', 'full');
SELECT his_enable_audit('hr_roster_entry', 'full');
SELECT his_enable_audit('hr_roster_ack', 'full');
SELECT his_enable_audit('hr_roster_amendment', 'full');

REVOKE ALL ON hr_staffing_norm, hr_roster, hr_roster_entry, hr_roster_ack, hr_roster_amendment FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON hr_staffing_norm, hr_roster, hr_roster_entry, hr_roster_ack, hr_roster_amendment TO his_app;
GRANT USAGE ON SEQUENCE hr_staffing_norm_seq_seq TO his_app;
GRANT UPDATE (status, version, published_at, published_by_id) ON hr_roster TO his_app;
GRANT UPDATE (staff_id, status, source, note, leave_id, removed_at, removed_by_id) ON hr_roster_entry TO his_app;
GRANT SELECT (id, unit_id, department_id, shift, patients_per_staff, minimum_staff, valid_from, created_at, created_by_id) ON hr_staffing_norm TO his_report;
GRANT SELECT (id, unit_id, department_id, week_start, status, version, published_at, created_at) ON hr_roster TO his_report;
GRANT SELECT (id, roster_id, staff_id, date, shift, starts_at, ends_at, status, source, removed_at, created_at) ON hr_roster_entry TO his_report;
GRANT SELECT (id, roster_id, date, shift, required, rostered, created_at) ON hr_roster_ack TO his_report;

-- 7. Guards (HIS39).
-- 7a. A norm is inserted, never changed, for a unit of a roster kind or an active department, by whoever keeps it (the nursing superintendent for units, the head of the
-- department for their own).
CREATE FUNCTION hr_staffing_norm_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a staffing norm is never changed: a change adds a row' USING ERRCODE = 'HIS39';
  END IF;
  IF NEW.unit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.unit u WHERE u.id = NEW.unit_id AND u.active AND u.kind::text IN ('WARD', 'ICU', 'EMERGENCY', 'OT', 'OPD')) THEN
    RAISE EXCEPTION 'a norm is for an active unit that keeps a nursing roster' USING ERRCODE = 'HIS39';
  END IF;
  IF NEW.department_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.department d WHERE d.id = NEW.department_id AND d.active) THEN
    RAISE EXCEPTION 'a norm is for an active department' USING ERRCODE = 'HIS39';
  END IF;
  IF NOT public.hr_user_keeps(public.his_current_user_id(), 'hr.staffing_norm.set', NEW.unit_id, NEW.department_id) THEN
    RAISE EXCEPTION 'a staffing norm is set by whoever keeps the rosters of its unit or department' USING ERRCODE = 'HIS39';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hr_staffing_norm_guard() FROM PUBLIC;
CREATE TRIGGER hr_staffing_norm_guard BEFORE INSERT OR UPDATE ON hr_staffing_norm FOR EACH ROW EXECUTE FUNCTION hr_staffing_norm_guard();

-- 7b. A roster. INSERT: a DRAFT at version 0, for an active unit of a roster kind or an active department, by its keeper, for this hospital week or up to 8 weeks ahead.
-- UPDATE: scope and week never change. DRAFT to PUBLISHED, by the keeper, stamped now and by the user, version +1, with every shortfall acknowledged (hr_roster_unacknowledged
-- = 0). Otherwise only the version moves up (every entry change moves it, by the statement triggers below). A published roster never goes back.
CREATE FUNCTION hr_roster_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  this_monday date := (date_trunc('week', public.hospital_today()::timestamp))::date;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' OR NEW.version <> 0 OR NEW.published_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new roster is a draft' USING ERRCODE = 'HIS39';
    END IF;
    IF NEW.week_start < this_monday OR NEW.week_start > this_monday + 56 THEN
      RAISE EXCEPTION 'a roster is for this week or up to 8 weeks ahead' USING ERRCODE = 'HIS39';
    END IF;
    IF NEW.unit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.unit u WHERE u.id = NEW.unit_id AND u.active AND u.kind::text IN ('WARD', 'ICU', 'EMERGENCY', 'OT', 'OPD')) THEN
      RAISE EXCEPTION 'a unit roster is for an active unit that keeps a nursing roster' USING ERRCODE = 'HIS39';
    END IF;
    IF NEW.department_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.department d WHERE d.id = NEW.department_id AND d.active) THEN
      RAISE EXCEPTION 'a department roster is for an active department' USING ERRCODE = 'HIS39';
    END IF;
    IF NOT public.hr_user_keeps(uid, 'hr.roster.write', NEW.unit_id, NEW.department_id) THEN
      RAISE EXCEPTION 'a roster is made by whoever keeps the rosters of its unit or department' USING ERRCODE = 'HIS39';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'published_at', 'published_by_id', 'updated_at', 'updated_by_id'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'published_at', 'published_by_id', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'a roster changes only by publishing and by its version' USING ERRCODE = 'HIS39';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN
      RAISE EXCEPTION 'a roster is published once and never goes back' USING ERRCODE = 'HIS39';
    END IF;
    IF NEW.published_at IS DISTINCT FROM now() OR NEW.published_by_id IS DISTINCT FROM uid OR NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'publishing stamps the time and the publisher and moves the version by one' USING ERRCODE = 'HIS39';
    END IF;
    IF NOT public.hr_user_keeps(uid, 'hr.roster.write', NEW.unit_id, NEW.department_id) THEN
      RAISE EXCEPTION 'a roster is published by whoever keeps it' USING ERRCODE = 'HIS39';
    END IF;
    IF public.hr_roster_unacknowledged(NEW.id) > 0 THEN
      RAISE EXCEPTION 'a roster is published with every shortfall acknowledged' USING ERRCODE = 'HIS39';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.published_at IS DISTINCT FROM OLD.published_at OR NEW.published_by_id IS DISTINCT FROM OLD.published_by_id OR NEW.version <= OLD.version THEN
    RAISE EXCEPTION 'a roster outside publishing changes only by moving its version up' USING ERRCODE = 'HIS39';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hr_roster_guard() FROM PUBLIC;
CREATE TRIGGER hr_roster_guard BEFORE INSERT OR UPDATE ON hr_roster FOR EACH ROW EXECUTE FUNCTION hr_roster_guard();

-- 7c. A shift on a roster. INSERT: ON_DUTY, on a date inside the roster's week, with the bounds of the shift (hr_shift_starts_at and hr_shift_ends_at), a shift the roster's scope
-- uses (a unit roster: not GENERAL), for a person rostered on that date (hr_not_rosterable: active, not after the last working date, a nurse for a unit or of the department,
-- not on leave). Who adds: on a DRAFT, PLANNED by the roster's keeper; on a PUBLISHED roster, AMENDED by the keeper in the transaction of an amendment (hr_roster_amendment row
-- made now), or COVER for an approved leave (leave_id set; its approval is the engine's). UPDATE: only the columns the app may write, once removed never again, and only through
-- one of: removal (the keeper; on a published roster in an amendment), a leave (ON_DUTY to ON_LEAVE with the leave named, nothing else), a swap (the person changes on a published
-- ON_DUTY shift with source SWAP, the new person rostered on that date), or a note by the keeper.
CREATE FUNCTION hr_roster_entry_guard() RETURNS trigger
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
    IF r.status = 'DRAFT' THEN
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
    ELSIF NEW.source = 'COVER' THEN
      IF NEW.leave_id IS NULL THEN
        RAISE EXCEPTION 'a cover is for an approved leave' USING ERRCODE = 'HIS39';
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
    RETURN NEW;
  END IF;
  IF NEW.staff_id <> OLD.staff_id THEN
    IF r.status <> 'PUBLISHED' OR NEW.source <> 'SWAP' OR OLD.status <> 'ON_DUTY' THEN
      RAISE EXCEPTION 'a shift changes hands only by an approved swap on a published roster' USING ERRCODE = 'HIS39';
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
  IF NOT public.hr_user_keeps(uid, 'hr.roster.write', r.unit_id, r.department_id) THEN
    RAISE EXCEPTION 'a note on a shift is written by the roster''s keeper' USING ERRCODE = 'HIS39';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hr_roster_entry_guard() FROM PUBLIC;
CREATE TRIGGER hr_roster_entry_guard BEFORE INSERT OR UPDATE ON hr_roster_entry FOR EACH ROW EXECUTE FUNCTION hr_roster_entry_guard();

-- Every change of a shift moves the roster's version up, once per statement: a screen holding an older version is refused (409 conflict) until it reloads.
CREATE FUNCTION hr_roster_entry_bump_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.hr_roster SET version = version + 1 WHERE id IN (SELECT DISTINCT roster_id FROM new_rows);
  RETURN NULL;
END $$;
CREATE FUNCTION hr_roster_entry_bump_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.hr_roster SET version = version + 1 WHERE id IN (SELECT DISTINCT roster_id FROM new_rows);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION hr_roster_entry_bump_insert(), hr_roster_entry_bump_update() FROM PUBLIC;
CREATE TRIGGER hr_roster_entry_bump_insert AFTER INSERT ON hr_roster_entry REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION hr_roster_entry_bump_insert();
CREATE TRIGGER hr_roster_entry_bump_update AFTER UPDATE ON hr_roster_entry REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION hr_roster_entry_bump_update();

-- 7d. An acknowledgement (on a DRAFT or PUBLISHED roster, by its keeper, for a date in the week and a shift the roster uses) and an amendment (on a PUBLISHED roster, by its
-- keeper) are inserted, never changed.
CREATE FUNCTION hr_roster_ack_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r record;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'an acknowledgement or an amendment is never changed' USING ERRCODE = 'HIS39'; END IF;
  SELECT ro.unit_id, ro.department_id, ro.week_start, ro.status::text AS status INTO r FROM public.hr_roster ro WHERE ro.id = NEW.roster_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'the roster does not exist' USING ERRCODE = 'HIS39'; END IF;
  IF NOT public.hr_user_keeps(public.his_current_user_id(), 'hr.roster.write', r.unit_id, r.department_id) THEN
    RAISE EXCEPTION 'a shortfall is acknowledged and a roster amended by whoever keeps it' USING ERRCODE = 'HIS39';
  END IF;
  IF TG_TABLE_NAME = 'hr_roster_amendment' THEN
    IF r.status <> 'PUBLISHED' THEN RAISE EXCEPTION 'only a published roster is amended' USING ERRCODE = 'HIS39'; END IF;
  ELSE
    IF NEW.date < r.week_start OR NEW.date > r.week_start + 6 OR (r.unit_id IS NOT NULL AND NEW.shift = 'GENERAL') THEN
      RAISE EXCEPTION 'a shortfall is on a date of the roster week and a shift the roster uses' USING ERRCODE = 'HIS39';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hr_roster_ack_guard() FROM PUBLIC;
CREATE TRIGGER hr_roster_ack_guard BEFORE INSERT OR UPDATE ON hr_roster_ack FOR EACH ROW EXECUTE FUNCTION hr_roster_ack_guard();
CREATE TRIGGER hr_roster_amendment_guard BEFORE INSERT OR UPDATE ON hr_roster_amendment FOR EACH ROW EXECUTE FUNCTION hr_roster_ack_guard();

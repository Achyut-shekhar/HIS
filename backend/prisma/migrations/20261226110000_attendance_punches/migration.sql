-- CreateEnum
CREATE TYPE "hr_punch_source" AS ENUM ('DEVICE_FILE', 'MANUAL');

-- CreateTable
CREATE TABLE "hr_attendance_import" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "file_name" VARCHAR(120) NOT NULL,
    "added" INTEGER NOT NULL,
    "already_there" INTEGER NOT NULL,
    "refused" INTEGER NOT NULL,
    "refused_rows" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_attendance_import_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_attendance_punch" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "staff_id" UUID NOT NULL,
    "punched_at" TIMESTAMPTZ(6) NOT NULL,
    "source" "hr_punch_source" NOT NULL,
    "device_code" VARCHAR(32) NOT NULL DEFAULT '',
    "import_id" UUID,
    "reason" VARCHAR(200),
    "recorded_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_attendance_punch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hr_attendance_punch_staff_id_punched_at_idx" ON "hr_attendance_punch"("staff_id", "punched_at");

-- CreateIndex
CREATE INDEX "hr_attendance_punch_import_id_idx" ON "hr_attendance_punch"("import_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_attendance_punch_file_unique" ON "hr_attendance_punch"("staff_id", "punched_at", "device_code") WHERE (source = 'DEVICE_FILE');

-- AddForeignKey
ALTER TABLE "hr_attendance_punch" ADD CONSTRAINT "hr_attendance_punch_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_attendance_punch" ADD CONSTRAINT "hr_attendance_punch_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "hr_attendance_import"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =====================================================================
-- Slice 30 (E4, E8), part 2: attendance. Hand-written SQL: shape CHECKs, audit, privileges, the SQL twins of the shared attendance rules (shared/src/attendance-rules.js)
-- and the guards (SQLSTATE HIS39). The services check each rule first and explain it (413 punch_file_too_large, 422 punch_not_allowed, 403 own_attendance ...); these are
-- the backstop for whatever path writes. A punch is never changed or deleted. A file punch is unique on (staff, instant, device): importing a file again adds none.
-- =====================================================================

-- 1. The SQL twins of the attendance rules (WF6 to WF8): the status of a rostered shift from its first matched punch, and the LEFT_EARLY mark. attendanceOf in the shared
-- rules is the one definition; a test compares both at exactly 15 and 30 minutes and across a NIGHT shift over midnight.
--   ON_LEAVE; PRESENT (first punch at most 15 minutes after the start); LATE (later); with no punch ABSENT from exactly 30 minutes after the start, else NOT_YET.
CREATE FUNCTION hr_attendance_status(p_entry_status hr_roster_entry_status, p_starts timestamptz, p_first timestamptz, p_now timestamptz) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN p_entry_status = 'ON_LEAVE' THEN 'ON_LEAVE'
    WHEN p_first IS NULL THEN CASE WHEN p_now >= p_starts + interval '30 minutes' THEN 'ABSENT' ELSE 'NOT_YET' END
    WHEN p_first - p_starts <= interval '15 minutes' THEN 'PRESENT'
    ELSE 'LATE' END
$$;
-- LEFT_EARLY: there is an out (more than one punch) and it is more than 15 minutes before the shift's end (exactly 15 is not early).
CREATE FUNCTION hr_attendance_left_early(p_ends timestamptz, p_last timestamptz, p_count integer) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT p_count > 1 AND p_ends - p_last > interval '15 minutes'
$$;
REVOKE ALL ON FUNCTION hr_attendance_status(hr_roster_entry_status, timestamptz, timestamptz, timestamptz), hr_attendance_left_early(timestamptz, timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hr_attendance_status(hr_roster_entry_status, timestamptz, timestamptz, timestamptz), hr_attendance_left_early(timestamptz, timestamptz, integer) TO his_app;

-- 2. Whether a user holds a permission from LIVE grants (any unit), as the permission loader counts them (SECURITY DEFINER: his_app cannot read the grant tables from a
-- trigger's caller). The system user (seeds) holds everything. The guards use it for the import and the manual punch; the service narrows to the scope of the person.
CREATE FUNCTION hr_user_holds_permission(p_user uuid, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p_user = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid
      OR EXISTS (
    SELECT 1
      FROM public.app_user u
      JOIN public.user_role ur ON ur.user_id = u.id AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now())
      JOIN public.role_permission rp ON rp.role_id = ur.role_id AND rp.permission = p_permission
     WHERE u.id = p_user AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())
       AND public.his_user_may_hold_role(u.id, ur.role_id) IS TRUE)
$$;
REVOKE ALL ON FUNCTION hr_user_holds_permission(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hr_user_holds_permission(uuid, text) TO his_app;

-- 3. Shapes.
ALTER TABLE hr_attendance_import
  ADD CONSTRAINT hr_attendance_import_name CHECK (his_is_clean_text(file_name) AND char_length(btrim(file_name)) >= 1),
  ADD CONSTRAINT hr_attendance_import_counts CHECK (added >= 0 AND already_there >= 0 AND refused >= 0),
  ADD CONSTRAINT hr_attendance_import_refused_rows CHECK (jsonb_typeof(refused_rows) = 'array');

ALTER TABLE hr_attendance_punch
  ADD CONSTRAINT hr_attendance_punch_device CHECK (device_code = '' OR device_code ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  ADD CONSTRAINT hr_attendance_punch_reason CHECK (reason IS NULL OR (his_is_clean_text(reason) AND char_length(btrim(reason)) BETWEEN 5 AND 200)),
  -- A file punch names its import and nothing else; a manual punch names its reason and who made it, and no file or device.
  ADD CONSTRAINT hr_attendance_punch_shape CHECK (
    (source = 'DEVICE_FILE' AND import_id IS NOT NULL AND reason IS NULL AND recorded_by_id IS NULL)
    OR (source = 'MANUAL' AND import_id IS NULL AND device_code = '' AND reason IS NOT NULL AND recorded_by_id IS NOT NULL));

-- 4. Audit and privileges. Nothing is changed or deleted. Punches are many (a file brings thousands), so a punch is stamped with who and when but not written to the audit
-- log row by row; the import row (who, when, counts) is fully audited, and every punch names its import. Reports count and total: never a reason.
SELECT his_enable_audit('hr_attendance_import', 'full');
SELECT his_enable_audit('hr_attendance_punch', 'stamp');
GRANT SELECT, INSERT ON hr_attendance_import, hr_attendance_punch TO his_app;
GRANT SELECT (id, added, already_there, refused, created_at) ON hr_attendance_import TO his_report;
GRANT SELECT (id, staff_id, punched_at, source, import_id, created_at) ON hr_attendance_punch TO his_report;

-- 5. Guards (SQLSTATE HIS39).
-- An import: made by someone who may import, never changed.
CREATE FUNCTION hr_attendance_import_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'an import is never changed' USING ERRCODE = 'HIS39';
  END IF;
  IF NOT public.hr_user_holds_permission(public.his_current_user_id(), 'hr.attendance.import') THEN
    RAISE EXCEPTION 'a punch file is imported by whoever may import punches' USING ERRCODE = 'HIS39';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hr_attendance_import_guard() FROM PUBLIC;
CREATE TRIGGER hr_attendance_import_guard BEFORE INSERT OR UPDATE ON hr_attendance_import FOR EACH ROW EXECUTE FUNCTION hr_attendance_import_guard();

-- A punch: never changed; never for someone after their last working date (the hospital date of the punch); a manual punch is made by the user named in recorded_by_id, who
-- may mark attendance, and NEVER for the person's own staff record; a file punch comes with an import, by someone who may import. The future and the 62 days are the
-- service's (they depend on the app's clock), the same rule for file rows and manual marks (punchProblem in the shared rules).
CREATE FUNCTION hr_attendance_punch_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  last_day date;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a punch is never changed' USING ERRCODE = 'HIS39';
  END IF;
  SELECT st.last_working_date INTO last_day FROM public.staff st WHERE st.id = NEW.staff_id;
  IF last_day IS NOT NULL AND (NEW.punched_at AT TIME ZONE 'Asia/Kolkata')::date > last_day THEN
    RAISE EXCEPTION 'no punch after the last working date' USING ERRCODE = 'HIS39';
  END IF;
  IF NEW.source = 'MANUAL' THEN
    IF NEW.recorded_by_id IS DISTINCT FROM uid THEN
      RAISE EXCEPTION 'a manual punch is recorded by the user who makes it' USING ERRCODE = 'HIS39';
    END IF;
    IF NEW.staff_id IS NOT DISTINCT FROM public.his_user_staff_id(uid) THEN
      RAISE EXCEPTION 'nobody marks their own attendance' USING ERRCODE = 'HIS39';
    END IF;
    IF NOT public.hr_user_holds_permission(uid, 'hr.attendance.mark') THEN
      RAISE EXCEPTION 'a manual punch is made by whoever may mark attendance' USING ERRCODE = 'HIS39';
    END IF;
  ELSIF NOT public.hr_user_holds_permission(uid, 'hr.attendance.import') THEN
    RAISE EXCEPTION 'a file punch is imported by whoever may import punches' USING ERRCODE = 'HIS39';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hr_attendance_punch_guard() FROM PUBLIC;
CREATE TRIGGER hr_attendance_punch_guard BEFORE INSERT OR UPDATE ON hr_attendance_punch FOR EACH ROW EXECUTE FUNCTION hr_attendance_punch_guard();

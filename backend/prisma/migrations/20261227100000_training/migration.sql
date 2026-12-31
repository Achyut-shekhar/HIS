-- CreateEnum
CREATE TYPE "hr_training_session_status" AS ENUM ('SCHEDULED', 'HELD', 'CANCELLED');

-- CreateEnum
CREATE TYPE "hr_training_attendance" AS ENUM ('NOT_MARKED', 'ATTENDED', 'ABSENT');

-- CreateEnum
CREATE TYPE "hr_training_result" AS ENUM ('PASSED', 'FAILED');

-- CreateEnum
CREATE TYPE "hr_completion_source" AS ENUM ('SESSION', 'EXTERNAL');

-- CreateTable
CREATE TABLE "hr_training_course" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "validity_months" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "starting_value" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_training_course_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_training_requirement" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "course_id" UUID NOT NULL,
    "designation_id" UUID,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "starting_value" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_training_requirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_training_session" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "course_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "place" VARCHAR(120) NOT NULL,
    "trainer" VARCHAR(120) NOT NULL,
    "capacity" INTEGER NOT NULL,
    "status" "hr_training_session_status" NOT NULL DEFAULT 'SCHEDULED',
    "cancel_reason" VARCHAR(300),
    "cancelled_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_training_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_training_attendee" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "session_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "attendance" "hr_training_attendance" NOT NULL DEFAULT 'NOT_MARKED',
    "result" "hr_training_result",
    "marked_by_id" UUID,
    "marked_at" TIMESTAMPTZ(6),
    "removed_at" TIMESTAMPTZ(6),
    "removed_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_training_attendee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_training_completion" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "staff_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "completed_on" DATE NOT NULL,
    "valid_until" DATE,
    "source" "hr_completion_source" NOT NULL,
    "session_id" UUID,
    "attendee_id" UUID,
    "issuer" VARCHAR(120),
    "certificate_no" VARCHAR(60),
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_training_completion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "hr_training_course_code_key" ON "hr_training_course"("code");

-- CreateIndex
CREATE INDEX "hr_training_requirement_designation_id_idx" ON "hr_training_requirement"("designation_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_training_requirement_pair" ON "hr_training_requirement"("course_id", "designation_id") WHERE (designation_id IS NOT NULL);

-- CreateIndex
CREATE UNIQUE INDEX "hr_training_requirement_everyone" ON "hr_training_requirement"("course_id") WHERE (designation_id IS NULL);

-- CreateIndex
CREATE INDEX "hr_training_session_starts_at_idx" ON "hr_training_session"("starts_at");

-- CreateIndex
CREATE INDEX "hr_training_session_course_id_starts_at_idx" ON "hr_training_session"("course_id", "starts_at");

-- CreateIndex
CREATE INDEX "hr_training_attendee_staff_id_idx" ON "hr_training_attendee"("staff_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_training_attendee_booked" ON "hr_training_attendee"("session_id", "staff_id") WHERE (removed_at IS NULL);

-- CreateIndex
CREATE INDEX "hr_training_completion_staff_id_course_id_completed_on_idx" ON "hr_training_completion"("staff_id", "course_id", "completed_on");

-- CreateIndex
CREATE UNIQUE INDEX "hr_training_completion_one_per_attendee" ON "hr_training_completion"("attendee_id") WHERE (attendee_id IS NOT NULL AND voided_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "hr_training_completion_external_once" ON "hr_training_completion"("staff_id", "course_id", "completed_on") WHERE (source = 'EXTERNAL'::hr_completion_source AND voided_at IS NULL);

-- AddForeignKey
ALTER TABLE "hr_training_requirement" ADD CONSTRAINT "hr_training_requirement_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "hr_training_course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_training_requirement" ADD CONSTRAINT "hr_training_requirement_designation_id_fkey" FOREIGN KEY ("designation_id") REFERENCES "designation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_training_session" ADD CONSTRAINT "hr_training_session_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "hr_training_course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_training_attendee" ADD CONSTRAINT "hr_training_attendee_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "hr_training_session"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_training_attendee" ADD CONSTRAINT "hr_training_attendee_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_training_completion" ADD CONSTRAINT "hr_training_completion_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_training_completion" ADD CONSTRAINT "hr_training_completion_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "hr_training_course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_training_completion" ADD CONSTRAINT "hr_training_completion_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "hr_training_session"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_training_completion" ADD CONSTRAINT "hr_training_completion_attendee_id_fkey" FOREIGN KEY ("attendee_id") REFERENCES "hr_training_attendee"("id") ON DELETE SET NULL ON UPDATE CASCADE;



-- =====================================================================
-- Slice 31 (E2, E6), part 1: training. Hand-written SQL: the two rules the due list needs (valid_until and the due status, mirroring shared/src/training-rules.js exactly, a test
-- proves both agree), shape CHECKs, audit, privileges and the guards (SQLSTATE HIS40). The services check each rule first and explain it (409 session_full, session_not_open,
-- attendance_window_closed, training_not_bookable, 403 own_record); these are the backstop for whatever path writes, and the only thing that makes two people booking the last seat at
-- once safe (the booking takes the session's row lock, then counts). Nothing is deleted. The system user (the seeds and the jobs) is not held to the clock or to its own record: it
-- plants past sessions and attendance for the demo data; every person is.
-- =====================================================================

-- 1. The rules.
-- valid_until: the last valid day = completed_on + N calendar months - 1 day (a day missing in the month reached becomes that month's last day first, as addMonths does); null when the
-- course never expires.
CREATE FUNCTION hr_training_valid_until(p_completed date, p_months integer) RETURNS date
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p_months IS NULL THEN NULL ELSE ((p_completed + make_interval(months => p_months))::date - 1) END
$$;
-- The due status of one mandatory course for one person on `p_today`: DUE (never done), CURRENT, EXPIRING (the last valid day within 30 days; on that day itself the certificate is still
-- valid), EXPIRED (the day after).
CREATE FUNCTION hr_training_due_status(p_has boolean, p_valid_until date, p_today date) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN NOT COALESCE(p_has, false) THEN 'DUE'
              WHEN p_valid_until IS NULL THEN 'CURRENT'
              WHEN p_valid_until < p_today THEN 'EXPIRED'
              WHEN p_valid_until - p_today <= 30 THEN 'EXPIRING'
              ELSE 'CURRENT' END
$$;
-- Attendance may be recorded from the start of a SCHEDULED or HELD session until 7 x 24 hours after its end (both ends inclusive).
CREATE FUNCTION hr_training_attendance_open(p_status hr_training_session_status, p_starts timestamptz, p_ends timestamptz, p_now timestamptz) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT p_status IN ('SCHEDULED', 'HELD') AND p_now >= p_starts AND p_now <= p_ends + interval '168 hours'
$$;
REVOKE ALL ON FUNCTION hr_training_valid_until(date, integer), hr_training_due_status(boolean, date, date), hr_training_attendance_open(hr_training_session_status, timestamptz, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hr_training_valid_until(date, integer), hr_training_due_status(boolean, date, date), hr_training_attendance_open(hr_training_session_status, timestamptz, timestamptz, timestamptz) TO his_app, his_report;

-- 2. Shapes.
ALTER TABLE hr_training_course
  ADD CONSTRAINT hr_training_course_code CHECK (code ~ '^[A-Z][A-Z0-9_]{1,19}$'),
  ADD CONSTRAINT hr_training_course_name CHECK (his_is_clean_text(name) AND char_length(name) >= 3),
  ADD CONSTRAINT hr_training_course_validity CHECK (validity_months IS NULL OR validity_months BETWEEN 1 AND 120);

ALTER TABLE hr_training_session
  ADD CONSTRAINT hr_training_session_times CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '12 hours'),
  ADD CONSTRAINT hr_training_session_capacity CHECK (capacity BETWEEN 1 AND 200),
  ADD CONSTRAINT hr_training_session_text CHECK (his_is_clean_text(place) AND his_is_clean_text(trainer) AND char_length(place) >= 2 AND char_length(trainer) >= 2),
  ADD CONSTRAINT hr_training_session_cancel CHECK (
    (status = 'CANCELLED') = (cancel_reason IS NOT NULL AND cancelled_at IS NOT NULL AND cancelled_by_id IS NOT NULL)
    AND (cancel_reason IS NULL OR (his_is_clean_text(cancel_reason) AND char_length(cancel_reason) >= 10)));

ALTER TABLE hr_training_attendee
  ADD CONSTRAINT hr_training_attendee_result CHECK (result IS NULL OR attendance = 'ATTENDED'),
  ADD CONSTRAINT hr_training_attendee_marked CHECK ((attendance = 'NOT_MARKED') = (marked_at IS NULL) AND (marked_at IS NULL) = (marked_by_id IS NULL)),
  ADD CONSTRAINT hr_training_attendee_removed CHECK ((removed_at IS NULL) = (removed_by_id IS NULL) AND (removed_at IS NULL OR attendance = 'NOT_MARKED'));

ALTER TABLE hr_training_completion
  ADD CONSTRAINT hr_training_completion_source CHECK (
    (source = 'SESSION' AND session_id IS NOT NULL AND attendee_id IS NOT NULL AND issuer IS NULL AND certificate_no IS NULL)
    OR (source = 'EXTERNAL' AND session_id IS NULL AND attendee_id IS NULL AND issuer IS NOT NULL AND certificate_no IS NOT NULL
        AND his_is_clean_text(issuer) AND his_is_clean_text(certificate_no))),
  ADD CONSTRAINT hr_training_completion_valid CHECK (valid_until IS NULL OR valid_until >= completed_on),
  ADD CONSTRAINT hr_training_completion_void CHECK (
    (voided_at IS NULL) = (voided_by_id IS NULL) AND (voided_at IS NULL) = (void_reason IS NULL)
    AND (void_reason IS NULL OR (his_is_clean_text(void_reason) AND char_length(void_reason) >= 3)));

-- 3. Audit and privileges. Nothing is deleted. Reports count and total: never a certificate number, an issuer or a void reason.
SELECT his_enable_audit('hr_training_course', 'full');
SELECT his_enable_audit('hr_training_requirement', 'full');
SELECT his_enable_audit('hr_training_session', 'full');
SELECT his_enable_audit('hr_training_attendee', 'full');
SELECT his_enable_audit('hr_training_completion', 'full');

REVOKE ALL ON hr_training_course, hr_training_requirement, hr_training_session, hr_training_attendee, hr_training_completion FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON hr_training_course, hr_training_requirement, hr_training_session, hr_training_attendee, hr_training_completion TO his_app;
GRANT UPDATE (name, validity_months, active, version) ON hr_training_course TO his_app;
GRANT UPDATE (active) ON hr_training_requirement TO his_app;
GRANT UPDATE (starts_at, ends_at, place, trainer, capacity, status, cancel_reason, cancelled_by_id, cancelled_at, version) ON hr_training_session TO his_app;
GRANT UPDATE (attendance, result, marked_by_id, marked_at, removed_at, removed_by_id) ON hr_training_attendee TO his_app;
GRANT UPDATE (voided_at, voided_by_id, void_reason) ON hr_training_completion TO his_app;
GRANT SELECT (id, code, name, validity_months, active) ON hr_training_course TO his_report;
GRANT SELECT (id, course_id, designation_id, active) ON hr_training_requirement TO his_report;
GRANT SELECT (id, course_id, starts_at, ends_at, capacity, status, created_at) ON hr_training_session TO his_report;
GRANT SELECT (id, session_id, staff_id, attendance, result, removed_at, created_at) ON hr_training_attendee TO his_report;
GRANT SELECT (id, staff_id, course_id, completed_on, valid_until, source, voided_at, created_at) ON hr_training_completion TO his_report;

-- 4. Guards (HIS40). `uid` is the caller; `own` the staff record of the caller's login. The system user holds every permission and is not held to the clock or to its own record.
-- 4a. A course and the mandatory list: written by a holder of hr.training.manage.
CREATE FUNCTION hr_training_course_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT public.hr_user_holds_permission(public.his_current_user_id(), 'hr.training.manage') THEN
    RAISE EXCEPTION 'courses and the mandatory list are kept by whoever manages training' USING ERRCODE = 'HIS40';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.code IS DISTINCT FROM OLD.code THEN
    RAISE EXCEPTION 'a course code never changes' USING ERRCODE = 'HIS40';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hr_training_course_guard BEFORE INSERT OR UPDATE ON hr_training_course FOR EACH ROW EXECUTE FUNCTION hr_training_course_guard();
CREATE FUNCTION hr_training_requirement_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT public.hr_user_holds_permission(public.his_current_user_id(), 'hr.training.manage') THEN
    RAISE EXCEPTION 'courses and the mandatory list are kept by whoever manages training' USING ERRCODE = 'HIS40';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hr_training_requirement_guard BEFORE INSERT OR UPDATE ON hr_training_requirement FOR EACH ROW EXECUTE FUNCTION hr_training_requirement_guard();

-- 4b. A session. INSERT: SCHEDULED, starting in the future, by a holder of hr.training.manage. UPDATE: a SCHEDULED session that has not started changes its place, trainer, times (to a
-- future start) and capacity (not below the people booked); SCHEDULED to HELD once the session has started and somebody is marked; SCHEDULED to CANCELLED before it starts, with a reason
-- and nobody marked. Anything else is refused.
CREATE FUNCTION hr_training_session_guard() RETURNS trigger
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
CREATE TRIGGER hr_training_session_guard BEFORE INSERT OR UPDATE ON hr_training_session FOR EACH ROW EXECUTE FUNCTION hr_training_session_guard();

-- 4c. An attendee. INSERT (booking): by a holder of hr.training.manage, for a person who works here (ACTIVE or NOTICE) and has not left before the session, on a SCHEDULED session that has
-- not started, within its seats: the session row is locked first, so two people booking the last seat at once are counted one after the other. UPDATE: a mark (ATTENDED or ABSENT with an
-- optional result) inside the attendance window, never for the caller's own record, stamped; or a removal before the session starts of a person not yet marked.
CREATE FUNCTION hr_training_attendee_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  sys boolean := uid = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid;
  own uuid := public.his_user_staff_id(public.his_current_user_id());
  s record;
  p record;
  ignore text[] := ARRAY['updated_at', 'updated_by_id'];
BEGIN
  IF NOT public.hr_user_holds_permission(uid, 'hr.training.manage') THEN
    RAISE EXCEPTION 'people are booked and marked by whoever manages training' USING ERRCODE = 'HIS40';
  END IF;
  SELECT * INTO s FROM public.hr_training_session x WHERE x.id = NEW.session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown session' USING ERRCODE = 'HIS40'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.attendance <> 'NOT_MARKED' OR NEW.result IS NOT NULL OR NEW.marked_at IS NOT NULL OR NEW.removed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a person is booked before attendance' USING ERRCODE = 'HIS40';
    END IF;
    IF s.status <> 'SCHEDULED' OR (NOT sys AND s.starts_at <= now()) THEN
      RAISE EXCEPTION 'people are booked on a scheduled session that has not started' USING ERRCODE = 'HIS40';
    END IF;
    SELECT st.status::text AS status, st.last_working_date INTO p FROM public.staff st WHERE st.id = NEW.staff_id;
    IF NOT FOUND OR p.status NOT IN ('ACTIVE', 'NOTICE') OR (p.last_working_date IS NOT NULL AND p.last_working_date < public.hospital_date(s.starts_at)) THEN
      RAISE EXCEPTION 'only a person who works here until the session is booked' USING ERRCODE = 'HIS40';
    END IF;
    IF (SELECT count(*) FROM public.hr_training_attendee a WHERE a.session_id = NEW.session_id AND a.removed_at IS NULL) >= s.capacity THEN
      RAISE EXCEPTION 'the session is full' USING ERRCODE = 'HIS40';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ignore - ARRAY['attendance', 'result', 'marked_by_id', 'marked_at', 'removed_at', 'removed_by_id'])
     IS DISTINCT FROM (to_jsonb(OLD) - ignore - ARRAY['attendance', 'result', 'marked_by_id', 'marked_at', 'removed_at', 'removed_by_id']) THEN
    RAISE EXCEPTION 'a booking changes only by its mark or its removal' USING ERRCODE = 'HIS40';
  END IF;
  IF OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a person taken off a session is not changed' USING ERRCODE = 'HIS40';
  END IF;
  IF NEW.removed_at IS NOT NULL THEN
    IF OLD.attendance <> 'NOT_MARKED' OR NEW.attendance <> 'NOT_MARKED' OR NEW.result IS NOT NULL THEN
      RAISE EXCEPTION 'a person already marked is not taken off' USING ERRCODE = 'HIS40';
    END IF;
    IF s.status <> 'SCHEDULED' OR (NOT sys AND s.starts_at <= now()) THEN
      RAISE EXCEPTION 'people are taken off a scheduled session before it starts' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.removed_by_id IS DISTINCT FROM uid OR NEW.removed_at IS DISTINCT FROM now() THEN
      RAISE EXCEPTION 'a removal stamps who and when' USING ERRCODE = 'HIS40';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.attendance = 'NOT_MARKED' THEN
    RAISE EXCEPTION 'a mark is Attended or Absent' USING ERRCODE = 'HIS40';
  END IF;
  IF NOT sys AND NOT public.hr_training_attendance_open(s.status, s.starts_at, s.ends_at, now()) THEN
    RAISE EXCEPTION 'attendance is recorded from the start of the session until 7 days after its end' USING ERRCODE = 'HIS40';
  END IF;
  IF s.status NOT IN ('SCHEDULED', 'HELD') THEN
    RAISE EXCEPTION 'attendance is recorded for a session that is held' USING ERRCODE = 'HIS40';
  END IF;
  IF NOT sys AND own IS NOT DISTINCT FROM NEW.staff_id THEN
    RAISE EXCEPTION 'nobody marks their own attendance' USING ERRCODE = 'HIS40';
  END IF;
  IF NEW.marked_by_id IS DISTINCT FROM uid OR NEW.marked_at IS DISTINCT FROM now() THEN
    RAISE EXCEPTION 'a mark stamps who and when' USING ERRCODE = 'HIS40';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hr_training_attendee_guard BEFORE INSERT OR UPDATE ON hr_training_attendee FOR EACH ROW EXECUTE FUNCTION hr_training_attendee_guard();

-- 4d. A completion is made from attendance by the database: ATTENDED with PASSED or no result makes one (completed on the session's hospital date, valid until the rule); a later FAILED or
-- ABSENT mark voids it (the row is kept).
-- (public stays on the search path: the insert evaluates the column default his_current_user_id() through it)
CREATE FUNCTION hr_training_attendee_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  s record;
  c record;
BEGIN
  IF NEW.attendance = 'NOT_MARKED' OR NEW.removed_at IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.attendance = 'ATTENDED' AND NEW.result IS DISTINCT FROM 'FAILED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.hr_training_completion k WHERE k.attendee_id = NEW.id AND k.voided_at IS NULL) THEN
      SELECT x.course_id, x.starts_at INTO s FROM public.hr_training_session x WHERE x.id = NEW.session_id;
      SELECT cc.validity_months INTO c FROM public.hr_training_course cc WHERE cc.id = s.course_id;
      INSERT INTO public.hr_training_completion (staff_id, course_id, completed_on, valid_until, source, session_id, attendee_id)
      VALUES (NEW.staff_id, s.course_id, public.hospital_date(s.starts_at), public.hr_training_valid_until(public.hospital_date(s.starts_at), c.validity_months), 'SESSION', NEW.session_id, NEW.id);
    END IF;
  ELSE
    UPDATE public.hr_training_completion k
       SET voided_at = now(), voided_by_id = public.his_current_user_id(), void_reason = 'Attendance corrected'
     WHERE k.attendee_id = NEW.id AND k.voided_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hr_training_attendee_complete AFTER INSERT OR UPDATE OF attendance, result ON hr_training_attendee FOR EACH ROW EXECUTE FUNCTION hr_training_attendee_complete();

-- 4e. A completion. INSERT: a SESSION completion only from an attendee marked ATTENDED (not FAILED) with the session's date and the rule's valid_until; an EXTERNAL certificate by a holder of
-- hr.training.manage, never for the caller's own record, not in the future, with the rule's valid_until. UPDATE: only to void (stamped, with a reason, never the caller's own, never twice).
CREATE FUNCTION hr_training_completion_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  sys boolean := uid = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid;
  own uuid := public.his_user_staff_id(public.his_current_user_id());
  months integer;
  a record;
  stat text;
BEGIN
  IF NOT public.hr_user_holds_permission(uid, 'hr.training.manage') THEN
    RAISE EXCEPTION 'completions are recorded by whoever manages training' USING ERRCODE = 'HIS40';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.voided_at IS NOT NULL THEN RAISE EXCEPTION 'a new completion stands' USING ERRCODE = 'HIS40'; END IF;
    SELECT c.validity_months INTO months FROM public.hr_training_course c WHERE c.id = NEW.course_id;
    IF NEW.valid_until IS DISTINCT FROM public.hr_training_valid_until(NEW.completed_on, months) THEN
      RAISE EXCEPTION 'valid_until is the completion date plus the validity, less a day' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.source = 'SESSION' THEN
      SELECT t.attendance, t.result, t.staff_id, t.session_id, t.removed_at, x.course_id, public.hospital_date(x.starts_at) AS held_on
        INTO a FROM public.hr_training_attendee t JOIN public.hr_training_session x ON x.id = t.session_id WHERE t.id = NEW.attendee_id;
      IF NOT FOUND OR a.attendance <> 'ATTENDED' OR a.result IS NOT DISTINCT FROM 'FAILED' OR a.removed_at IS NOT NULL
         OR a.staff_id <> NEW.staff_id OR a.session_id <> NEW.session_id OR a.course_id <> NEW.course_id OR a.held_on <> NEW.completed_on THEN
        RAISE EXCEPTION 'a session completion comes from a person who attended' USING ERRCODE = 'HIS40';
      END IF;
    ELSE
      IF NOT sys AND own IS NOT DISTINCT FROM NEW.staff_id THEN
        RAISE EXCEPTION 'nobody records their own certificate' USING ERRCODE = 'HIS40';
      END IF;
      IF NEW.completed_on > public.hospital_today() THEN
        RAISE EXCEPTION 'a certificate is not dated in the future' USING ERRCODE = 'HIS40';
      END IF;
      SELECT st.status::text INTO stat FROM public.staff st WHERE st.id = NEW.staff_id;
      IF stat IS NULL OR stat = 'EXITED' THEN
        RAISE EXCEPTION 'a certificate is recorded for a person who works here' USING ERRCODE = 'HIS40';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.voided_at IS NOT NULL OR NEW.voided_at IS NULL THEN
    RAISE EXCEPTION 'a completion is only voided, once' USING ERRCODE = 'HIS40';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['voided_at', 'voided_by_id', 'void_reason', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['voided_at', 'voided_by_id', 'void_reason', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'a completion is never edited' USING ERRCODE = 'HIS40';
  END IF;
  IF NEW.voided_by_id IS DISTINCT FROM uid OR NEW.voided_at IS DISTINCT FROM now() THEN
    RAISE EXCEPTION 'a void stamps who and when' USING ERRCODE = 'HIS40';
  END IF;
  IF NOT sys AND own IS NOT DISTINCT FROM NEW.staff_id THEN
    RAISE EXCEPTION 'nobody voids their own completion' USING ERRCODE = 'HIS40';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hr_training_completion_guard BEFORE INSERT OR UPDATE ON hr_training_completion FOR EACH ROW EXECUTE FUNCTION hr_training_completion_guard();

-- 5. A trigger function is called by its trigger only.
REVOKE ALL ON FUNCTION hr_training_course_guard(), hr_training_requirement_guard(), hr_training_session_guard(), hr_training_attendee_guard(), hr_training_attendee_complete(), hr_training_completion_guard() FROM PUBLIC;

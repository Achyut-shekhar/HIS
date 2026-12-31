-- Slice 31, Hospital HR 8: staff exit and clearance (decision 0035; spec E4, E6, E7). SQLSTATE HIS40 for every guard.

-- CreateEnum
CREATE TYPE "hr_exit_kind" AS ENUM ('RESIGNATION', 'RETIREMENT', 'TERMINATION', 'END_OF_CONTRACT', 'DEATH', 'OTHER');

-- CreateEnum
CREATE TYPE "hr_exit_status" AS ENUM ('OPEN', 'COMPLETED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "hr_clearance_item" AS ENUM ('DEPARTMENT', 'IT', 'STORES', 'ACCOUNTS', 'HR');

-- CreateEnum
CREATE TYPE "hr_clearance_outcome" AS ENUM ('CLEAR', 'DUES_NOTED');

-- CreateTable
CREATE TABLE "hr_staff_exit" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "staff_id" UUID NOT NULL,
    "kind" "hr_exit_kind" NOT NULL,
    "notice_given_on" DATE NOT NULL,
    "last_working_date" DATE NOT NULL,
    "note" VARCHAR(500),
    "status" "hr_exit_status" NOT NULL DEFAULT 'OPEN',
    "access_ends_at" TIMESTAMPTZ(6) NOT NULL,
    "access_ended_at" TIMESTAMPTZ(6),
    "ended_now_reason" VARCHAR(300),
    "change_reason" VARCHAR(300),
    "withdraw_reason" VARCHAR(300),
    "withdrawn_at" TIMESTAMPTZ(6),
    "withdrawn_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_staff_exit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_exit_clearance" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "exit_id" UUID NOT NULL,
    "item" "hr_clearance_item" NOT NULL,
    "cleared_at" TIMESTAMPTZ(6),
    "cleared_by_id" UUID,
    "outcome" "hr_clearance_outcome",
    "note" VARCHAR(300),
    "reopen_reason" VARCHAR(300),
    "reopened_at" TIMESTAMPTZ(6),
    "reopened_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_exit_clearance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hr_staff_exit_staff_id_idx" ON "hr_staff_exit"("staff_id");

-- CreateIndex
CREATE INDEX "hr_staff_exit_status_last_working_date_idx" ON "hr_staff_exit"("status", "last_working_date");

-- CreateIndex
CREATE UNIQUE INDEX "hr_staff_exit_one_open" ON "hr_staff_exit"("staff_id") WHERE (status = 'OPEN'::hr_exit_status);

-- CreateIndex
CREATE INDEX "hr_exit_clearance_item_cleared_at_idx" ON "hr_exit_clearance"("item", "cleared_at");

-- CreateIndex
CREATE UNIQUE INDEX "hr_exit_clearance_exit_id_item_key" ON "hr_exit_clearance"("exit_id", "item");

-- AddForeignKey
ALTER TABLE "hr_staff_exit" ADD CONSTRAINT "hr_staff_exit_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_exit_clearance" ADD CONSTRAINT "hr_exit_clearance_exit_id_fkey" FOREIGN KEY ("exit_id") REFERENCES "hr_staff_exit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 1. Shapes. The reasons are 10 to 300 characters, the note at most 500; free text is clean text (no control characters).
ALTER TABLE hr_staff_exit
  ADD CONSTRAINT hr_staff_exit_dates CHECK (last_working_date >= notice_given_on),
  ADD CONSTRAINT hr_staff_exit_note CHECK (note IS NULL OR (his_is_clean_text(note) AND char_length(btrim(note)) >= 1)),
  ADD CONSTRAINT hr_staff_exit_reasons CHECK (
    (ended_now_reason IS NULL OR (his_is_clean_text(ended_now_reason) AND char_length(btrim(ended_now_reason)) BETWEEN 10 AND 300))
    AND (change_reason IS NULL OR (his_is_clean_text(change_reason) AND char_length(btrim(change_reason)) BETWEEN 10 AND 300))
    AND (withdraw_reason IS NULL OR (his_is_clean_text(withdraw_reason) AND char_length(btrim(withdraw_reason)) BETWEEN 10 AND 300))),
  -- WITHDRAWN names who, when and why; COMPLETED has the instant access ended; an OPEN exit has access_ended_at only after End access now (which has its reason).
  ADD CONSTRAINT hr_staff_exit_withdrawn_shape CHECK ((status = 'WITHDRAWN') = (withdrawn_at IS NOT NULL AND withdrawn_by_id IS NOT NULL AND withdraw_reason IS NOT NULL)
                                                      AND (withdrawn_at IS NULL) = (withdrawn_by_id IS NULL)),
  ADD CONSTRAINT hr_staff_exit_ended_shape CHECK ((status <> 'COMPLETED' OR access_ended_at IS NOT NULL)
                                                  AND (status <> 'OPEN' OR (access_ended_at IS NULL) = (ended_now_reason IS NULL))
                                                  AND (status <> 'WITHDRAWN' OR (access_ended_at IS NULL AND ended_now_reason IS NULL))
                                                  AND (ended_now_reason IS NULL OR access_ended_at IS NOT NULL));

ALTER TABLE hr_exit_clearance
  ADD CONSTRAINT hr_exit_clearance_note CHECK (note IS NULL OR (his_is_clean_text(note) AND char_length(btrim(note)) BETWEEN 1 AND 300)),
  ADD CONSTRAINT hr_exit_clearance_cleared_shape CHECK ((cleared_at IS NULL) = (cleared_by_id IS NULL) AND (cleared_at IS NULL) = (outcome IS NULL) AND (cleared_at IS NOT NULL OR note IS NULL)),
  ADD CONSTRAINT hr_exit_clearance_dues_note CHECK (outcome IS DISTINCT FROM 'DUES_NOTED' OR (note IS NOT NULL AND char_length(btrim(note)) >= 5)),
  ADD CONSTRAINT hr_exit_clearance_reopen_shape CHECK ((reopened_at IS NULL) = (reopened_by_id IS NULL) AND (reopened_at IS NULL) = (reopen_reason IS NULL)
                                                       AND (reopen_reason IS NULL OR (his_is_clean_text(reopen_reason) AND char_length(btrim(reopen_reason)) BETWEEN 10 AND 300)));

-- 2. The rules in SQL, mirroring shared/src/exit-rules.js (a test proves they agree, for a last working day of 31 December too).
-- accessEndsAtFor: 00:00:00 Asia/Kolkata on the day AFTER the last working date (India has no daylight saving, so the date arithmetic is safe).
CREATE FUNCTION hr_exit_access_end(p_last_working_date date) RETURNS timestamptz
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT ((p_last_working_date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
$$;
-- The facts clearanceRoles needs: is the person nursing staff (their designation suggests a role with required_profession NURSING), and does their department have a head
-- (another ACTIVE or NOTICE person of the department who holds head_of_department hospital-wide with hr.exit.clear).
CREATE FUNCTION hr_staff_is_nursing(p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff st JOIN public.designation_role dr ON dr.designation_id = st.designation_id JOIN public.role r ON r.id = dr.role_id
                  WHERE st.id = p_staff AND r.required_profession = 'NURSING')
$$;
CREATE FUNCTION hr_staff_has_head(p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1
                   FROM public.staff st
                   JOIN public.staff hs ON hs.department_id = st.department_id AND hs.id <> st.id AND hs.status IN ('ACTIVE', 'NOTICE')
                   JOIN public.app_user u ON u.staff_id = hs.id
                  WHERE st.id = p_staff AND st.department_id IS NOT NULL
                    AND public.hr_user_holds_role_wide(u.id, 'head_of_department', 'hr.exit.clear'))
$$;
-- clearanceRoles(item, { nursing, hasHead }).
CREATE FUNCTION hr_clearance_roles(p_item text, p_staff uuid) RETURNS text[]
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  IF p_item = 'DEPARTMENT' THEN
    IF public.hr_staff_is_nursing(p_staff) THEN RETURN ARRAY['nursing_superintendent']; END IF;
    IF public.hr_staff_has_head(p_staff) THEN RETURN ARRAY['head_of_department']; END IF;
    RETURN ARRAY['hr_manager', 'hr_executive'];
  ELSIF p_item = 'IT' THEN RETURN ARRAY['it_admin'];
  ELSIF p_item = 'STORES' THEN RETURN ARRAY['store_keeper', 'materials_manager'];
  ELSIF p_item = 'ACCOUNTS' THEN RETURN ARRAY['billing_head'];
  ELSIF p_item = 'HR' THEN RETURN ARRAY['hr_manager', 'hr_executive'];
  END IF;
  RAISE EXCEPTION 'unknown clearance item' USING ERRCODE = 'HIS40';
END $$;
REVOKE ALL ON FUNCTION hr_exit_access_end(date), hr_staff_is_nursing(uuid), hr_staff_has_head(uuid), hr_clearance_roles(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hr_exit_access_end(date), hr_staff_is_nursing(uuid), hr_staff_has_head(uuid), hr_clearance_roles(text, uuid) TO his_app;

-- 3. Guards. They run after his_stamp (trigger name order). The system user (the job, seeds) holds every permission (hr_user_holds_permission) and is not held to the clock.
-- 3a. An exit. INSERT: by a holder of hr.exit.manage, never about oneself, OPEN, for a person who has not left, with a last working date of today or later and the access end the rule gives.
-- UPDATE (only an OPEN exit changes): the last working date moves (today or later, the access end follows, access not yet ended); the exit is withdrawn before access ends, with its
-- reason; End access now (access end = now, last working date no later than today, reason); or the job (the system user) completes it once its last working date is before today.
CREATE FUNCTION hr_staff_exit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  sys boolean := uid = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid;
  own uuid := public.his_user_staff_id(public.his_current_user_id());
  keep text[] := ARRAY['version', 'updated_at', 'updated_by_id'];
  st public.hr_staff_status;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT public.hr_user_holds_permission(uid, 'hr.exit.manage') THEN
      RAISE EXCEPTION 'exits are recorded by whoever manages exits' USING ERRCODE = 'HIS40';
    END IF;
    IF own IS NOT NULL AND own = NEW.staff_id THEN
      RAISE EXCEPTION 'nobody records their own exit' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.status <> 'OPEN' OR NEW.access_ended_at IS NOT NULL OR NEW.ended_now_reason IS NOT NULL OR NEW.change_reason IS NOT NULL OR NEW.withdrawn_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new exit is open' USING ERRCODE = 'HIS40';
    END IF;
    SELECT s.status INTO st FROM public.staff s WHERE s.id = NEW.staff_id;
    IF st IS NULL OR st NOT IN ('ACTIVE', 'NOTICE', 'SUSPENDED') THEN
      RAISE EXCEPTION 'an exit is recorded for a person who works here' USING ERRCODE = 'HIS40';
    END IF;
    IF NOT sys AND NEW.last_working_date < public.hospital_today() THEN
      RAISE EXCEPTION 'the last working day is today or later' USING ERRCODE = 'HIS40';
    END IF;
    IF NOT sys AND NEW.notice_given_on > public.hospital_today() THEN
      RAISE EXCEPTION 'a notice is not dated in the future' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.access_ends_at IS DISTINCT FROM public.hr_exit_access_end(NEW.last_working_date) THEN
      RAISE EXCEPTION 'access ends at the end of the last working day' USING ERRCODE = 'HIS40';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status <> 'OPEN' THEN
    RAISE EXCEPTION 'a completed or withdrawn exit is final' USING ERRCODE = 'HIS40';
  END IF;
  IF (to_jsonb(NEW) - keep - ARRAY['status', 'last_working_date', 'access_ends_at', 'access_ended_at', 'ended_now_reason', 'change_reason', 'withdraw_reason', 'withdrawn_at', 'withdrawn_by_id'])
     IS DISTINCT FROM (to_jsonb(OLD) - keep - ARRAY['status', 'last_working_date', 'access_ends_at', 'access_ended_at', 'ended_now_reason', 'change_reason', 'withdraw_reason', 'withdrawn_at', 'withdrawn_by_id']) THEN
    RAISE EXCEPTION 'an exit keeps its person, kind, notice date and note' USING ERRCODE = 'HIS40';
  END IF;

  IF NEW.status = 'COMPLETED' THEN
    IF NOT sys THEN RAISE EXCEPTION 'only the nightly job completes an exit' USING ERRCODE = 'HIS40'; END IF;
    IF OLD.last_working_date >= public.hospital_today() THEN
      RAISE EXCEPTION 'an exit is completed after its last working day' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.last_working_date IS DISTINCT FROM OLD.last_working_date OR NEW.access_ends_at IS DISTINCT FROM OLD.access_ends_at
       OR NEW.access_ended_at IS DISTINCT FROM COALESCE(OLD.access_ended_at, OLD.access_ends_at) OR NEW.ended_now_reason IS DISTINCT FROM OLD.ended_now_reason
       OR NEW.change_reason IS DISTINCT FROM OLD.change_reason OR NEW.withdrawn_at IS NOT NULL THEN
      RAISE EXCEPTION 'completing an exit changes its status and the instant access ended only' USING ERRCODE = 'HIS40';
    END IF;
    RETURN NEW;
  END IF;

  -- Every other change is made by a person who manages exits, never about themselves, and only before access has ended.
  IF NOT public.hr_user_holds_permission(uid, 'hr.exit.manage') THEN
    RAISE EXCEPTION 'exits are changed by whoever manages exits' USING ERRCODE = 'HIS40';
  END IF;
  IF own IS NOT NULL AND own = NEW.staff_id THEN
    RAISE EXCEPTION 'nobody changes their own exit' USING ERRCODE = 'HIS40';
  END IF;
  IF OLD.access_ended_at IS NOT NULL OR OLD.access_ends_at <= now() THEN
    RAISE EXCEPTION 'access has already ended' USING ERRCODE = 'HIS40';
  END IF;

  IF NEW.status = 'WITHDRAWN' THEN
    IF NEW.withdrawn_at IS DISTINCT FROM now() OR NEW.withdrawn_by_id IS DISTINCT FROM uid THEN
      RAISE EXCEPTION 'a withdrawal stamps who and when' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.last_working_date IS DISTINCT FROM OLD.last_working_date OR NEW.access_ends_at IS DISTINCT FROM OLD.access_ends_at OR NEW.access_ended_at IS NOT NULL OR NEW.ended_now_reason IS NOT NULL
       OR NEW.change_reason IS DISTINCT FROM OLD.change_reason THEN
      RAISE EXCEPTION 'a withdrawal changes nothing else' USING ERRCODE = 'HIS40';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.ended_now_reason IS NOT NULL AND OLD.ended_now_reason IS NULL THEN
    -- End access now.
    IF NEW.access_ended_at IS DISTINCT FROM now() OR NEW.access_ends_at IS DISTINCT FROM now() THEN
      RAISE EXCEPTION 'access ends now' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.last_working_date IS DISTINCT FROM LEAST(OLD.last_working_date, public.hospital_today()) OR NEW.change_reason IS DISTINCT FROM OLD.change_reason THEN
      RAISE EXCEPTION 'ending access now brings the last working day to today' USING ERRCODE = 'HIS40';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.last_working_date IS DISTINCT FROM OLD.last_working_date THEN
    -- Change the last working day.
    IF NEW.last_working_date < public.hospital_today() OR NEW.last_working_date < NEW.notice_given_on THEN
      RAISE EXCEPTION 'the last working day is today or later, and not before the notice' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.access_ends_at IS DISTINCT FROM public.hr_exit_access_end(NEW.last_working_date) OR NEW.access_ended_at IS NOT NULL OR NEW.ended_now_reason IS NOT NULL THEN
      RAISE EXCEPTION 'access ends at the end of the last working day' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.change_reason IS NULL THEN
      RAISE EXCEPTION 'a change of the last working day gives its reason' USING ERRCODE = 'HIS40';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'an exit changes by its last working day, its withdrawal or ending access now only' USING ERRCODE = 'HIS40';
END $$;
CREATE TRIGGER hr_staff_exit_guard BEFORE INSERT OR UPDATE ON hr_staff_exit FOR EACH ROW EXECUTE FUNCTION hr_staff_exit_guard();

-- 3b. A clearance item. INSERT with its exit (not cleared). UPDATE: cleared once, by a holder of hr.exit.clear who holds one of the item's roles hospital-wide, never the leaver, stamped;
-- or reopened by a holder of hr.exit.manage (never about themselves) with a reason. A withdrawn exit's items are not changed.
CREATE FUNCTION hr_exit_clearance_guard() RETURNS trigger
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
      IF public.hr_user_holds_permission(uid, 'hr.exit.clear') THEN
        FOREACH r IN ARRAY public.hr_clearance_roles(NEW.item::text, ex.staff_id) LOOP
          IF public.hr_user_holds_role_wide(uid, r, 'hr.exit.clear') THEN ok := true; END IF;
        END LOOP;
      END IF;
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
CREATE TRIGGER hr_exit_clearance_guard BEFORE INSERT OR UPDATE ON hr_exit_clearance FOR EACH ROW EXECUTE FUNCTION hr_exit_clearance_guard();

-- 3c. The staff record. Only the nightly job sets EXITED: the same transaction has completed the person's exit (its updated_at is this transaction's), after its last working day, and the
-- caller is the system user. A person who has left is never reopened (TE12). The last working date is set only with an OPEN exit of that date and cleared only when none is open (a withdrawal);
-- by a holder of hr.exit.manage, never about oneself. The owner role (migrations, operations at the console) is not an application path and is not held to this.
CREATE FUNCTION staff_exit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  sys boolean := uid = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid;
  own uuid := public.his_user_staff_id(public.his_current_user_id());
BEGIN
  IF current_user = 'his_owner' THEN RETURN NEW; END IF;
  IF NEW.status = 'EXITED' AND OLD.status <> 'EXITED' THEN
    IF NOT sys OR NOT EXISTS (SELECT 1 FROM public.hr_staff_exit e
                               WHERE e.staff_id = NEW.id AND e.status = 'COMPLETED' AND e.updated_at = now() AND e.last_working_date < public.hospital_today()) THEN
      RAISE EXCEPTION 'only the nightly job, completing the exit, sets a staff record to EXITED' USING ERRCODE = 'HIS40';
    END IF;
  ELSIF OLD.status = 'EXITED' AND NEW.status <> 'EXITED' THEN
    RAISE EXCEPTION 'a person who has left is not reopened' USING ERRCODE = 'HIS40';
  END IF;
  IF NEW.last_working_date IS DISTINCT FROM OLD.last_working_date THEN
    IF NOT public.hr_user_holds_permission(uid, 'hr.exit.manage') THEN
      RAISE EXCEPTION 'the last working date is set by whoever manages exits' USING ERRCODE = 'HIS40';
    END IF;
    IF own IS NOT NULL AND own = NEW.id THEN
      RAISE EXCEPTION 'nobody sets their own last working date' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.last_working_date IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.hr_staff_exit e WHERE e.staff_id = NEW.id AND e.status = 'OPEN' AND e.last_working_date = NEW.last_working_date) THEN
        RAISE EXCEPTION 'the last working date is that of an open exit' USING ERRCODE = 'HIS40';
      END IF;
    ELSIF EXISTS (SELECT 1 FROM public.hr_staff_exit e WHERE e.staff_id = NEW.id AND e.status = 'OPEN') THEN
      RAISE EXCEPTION 'the last working date stays while an exit is open' USING ERRCODE = 'HIS40';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER staff_exit_guard BEFORE UPDATE ON staff FOR EACH ROW EXECUTE FUNCTION staff_exit_guard();

-- 3d. The login's access end. It changes only along with an exit: to the access end of the person's OPEN exit (recorded, moved or ended now), or to nothing once the exit is withdrawn (in
-- this transaction); by a holder of hr.exit.manage, never about oneself. The owner role is not held to this.
CREATE FUNCTION app_user_access_end_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  own uuid := public.his_user_staff_id(public.his_current_user_id());
  ex_ends timestamptz;
BEGIN
  IF current_user = 'his_owner' OR NEW.access_ends_at IS NOT DISTINCT FROM OLD.access_ends_at THEN RETURN NEW; END IF;
  IF NEW.staff_id IS NULL OR NOT public.hr_user_holds_permission(uid, 'hr.exit.manage') THEN
    RAISE EXCEPTION 'the end of access follows an exit, kept by whoever manages exits' USING ERRCODE = 'HIS40';
  END IF;
  IF own IS NOT NULL AND own = NEW.staff_id THEN
    RAISE EXCEPTION 'nobody changes the end of their own access' USING ERRCODE = 'HIS40';
  END IF;
  SELECT e.access_ends_at INTO ex_ends FROM public.hr_staff_exit e WHERE e.staff_id = NEW.staff_id AND e.status = 'OPEN';
  IF FOUND THEN
    IF NEW.access_ends_at IS DISTINCT FROM ex_ends THEN
      RAISE EXCEPTION 'access ends as the open exit says' USING ERRCODE = 'HIS40';
    END IF;
  ELSIF NEW.access_ends_at IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.hr_staff_exit e WHERE e.staff_id = NEW.staff_id AND e.status = 'WITHDRAWN' AND e.updated_at = now()) THEN
    RAISE EXCEPTION 'the end of access is cleared only by withdrawing the exit' USING ERRCODE = 'HIS40';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_user_access_end_guard BEFORE UPDATE ON app_user FOR EACH ROW EXECUTE FUNCTION app_user_access_end_guard();

REVOKE ALL ON FUNCTION hr_staff_exit_guard(), hr_exit_clearance_guard(), staff_exit_guard(), app_user_access_end_guard() FROM PUBLIC;

-- 4. Audit and grants. The exit's note is read by the app only; reports never see a note or a reason.
SELECT his_enable_audit('hr_staff_exit', 'full');
SELECT his_enable_audit('hr_exit_clearance', 'full');

GRANT SELECT, INSERT ON hr_staff_exit, hr_exit_clearance TO his_app;
GRANT UPDATE (status, last_working_date, access_ends_at, access_ended_at, ended_now_reason, change_reason, withdraw_reason, withdrawn_at, withdrawn_by_id, version) ON hr_staff_exit TO his_app;
GRANT UPDATE (cleared_at, cleared_by_id, outcome, note, reopen_reason, reopened_at, reopened_by_id) ON hr_exit_clearance TO his_app;
GRANT SELECT (id, staff_id, kind, notice_given_on, last_working_date, status, access_ends_at, access_ended_at, created_at) ON hr_staff_exit TO his_report;
GRANT SELECT (id, exit_id, item, cleared_at, outcome, created_at) ON hr_exit_clearance TO his_report;
-- The two columns the exit moves (nothing else of the login or the staff record changes by this path).
GRANT UPDATE (access_ends_at) ON app_user TO his_app;
GRANT UPDATE (last_working_date) ON staff TO his_app;

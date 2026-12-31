-- CreateEnum
CREATE TYPE "hr_leave_type" AS ENUM ('CASUAL', 'SICK', 'EARNED', 'MATERNITY', 'OTHER');

-- CreateEnum
CREATE TYPE "hr_leave_status" AS ENUM ('WAITING', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'CANCELLED');

-- CreateEnum
CREATE TYPE "hr_swap_status" AS ENUM ('PROPOSED', 'AGREED', 'DECLINED', 'WITHDRAWN', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "hr_leave" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "staff_id" UUID NOT NULL,
    "type" "hr_leave_type" NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "reason" VARCHAR(500),
    "status" "hr_leave_status" NOT NULL DEFAULT 'WAITING',
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "cancel_reason" VARCHAR(200),
    "cancelled_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_leave_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_leave_cover" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "leave_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "cover_staff_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_leave_cover_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_shift_swap" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "give_entry_id" UUID NOT NULL,
    "take_entry_id" UUID,
    "proposer_staff_id" UUID NOT NULL,
    "partner_staff_id" UUID NOT NULL,
    "status" "hr_swap_status" NOT NULL DEFAULT 'PROPOSED',
    "decline_note" VARCHAR(200),
    "agreed_at" TIMESTAMPTZ(6),
    "agreed_by_id" UUID,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_shift_swap_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hr_leave_staff_id_from_date_idx" ON "hr_leave"("staff_id", "from_date");

-- CreateIndex
CREATE INDEX "hr_leave_status_idx" ON "hr_leave"("status");

-- CreateIndex
CREATE INDEX "hr_leave_cover_entry_id_idx" ON "hr_leave_cover"("entry_id");

-- CreateIndex
CREATE INDEX "hr_leave_cover_cover_staff_id_idx" ON "hr_leave_cover"("cover_staff_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_leave_cover_leave_id_entry_id_key" ON "hr_leave_cover"("leave_id", "entry_id");

-- CreateIndex
CREATE INDEX "hr_shift_swap_proposer_staff_id_created_at_idx" ON "hr_shift_swap"("proposer_staff_id", "created_at");

-- CreateIndex
CREATE INDEX "hr_shift_swap_partner_staff_id_created_at_idx" ON "hr_shift_swap"("partner_staff_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "hr_shift_swap_one_open_give" ON "hr_shift_swap"("give_entry_id") WHERE (status IN ('PROPOSED', 'AGREED'));

-- CreateIndex
CREATE UNIQUE INDEX "hr_shift_swap_one_open_take" ON "hr_shift_swap"("take_entry_id") WHERE (status IN ('PROPOSED', 'AGREED') AND take_entry_id IS NOT NULL);

-- AddForeignKey
ALTER TABLE "hr_leave" ADD CONSTRAINT "hr_leave_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_leave_cover" ADD CONSTRAINT "hr_leave_cover_leave_id_fkey" FOREIGN KEY ("leave_id") REFERENCES "hr_leave"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_leave_cover" ADD CONSTRAINT "hr_leave_cover_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "hr_roster_entry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_leave_cover" ADD CONSTRAINT "hr_leave_cover_cover_staff_id_fkey" FOREIGN KEY ("cover_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_shift_swap" ADD CONSTRAINT "hr_shift_swap_give_entry_id_fkey" FOREIGN KEY ("give_entry_id") REFERENCES "hr_roster_entry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_shift_swap" ADD CONSTRAINT "hr_shift_swap_take_entry_id_fkey" FOREIGN KEY ("take_entry_id") REFERENCES "hr_roster_entry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_shift_swap" ADD CONSTRAINT "hr_shift_swap_proposer_staff_id_fkey" FOREIGN KEY ("proposer_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_shift_swap" ADD CONSTRAINT "hr_shift_swap_partner_staff_id_fkey" FOREIGN KEY ("partner_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_roster_entry" ADD CONSTRAINT "hr_roster_entry_leave_id_fkey" FOREIGN KEY ("leave_id") REFERENCES "hr_leave"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- =====================================================================
-- Slice 30 (E5, E6, E8), part 3: leave and shift swaps. Hand-written SQL: who decides a leave (one definition for the service and the guards), the leave test of the
-- roster, shape CHECKs, the leave overlap exclusion, audit, privileges and the guards (SQLSTATE HIS39). The services check each rule first and explain it (409
-- leave_overlaps, cover_unavailable, swap_unavailable ...); these are the backstop for whatever path writes. Nothing is deleted. A leave's REASON and cancel reason are
-- read by the service only for the person, HR and the decider, and are not granted to reports.
-- =====================================================================

-- 1. Who decides a leave (WF14), from LIVE hospital-wide grants (the approvals engine counts only those): the nursing superintendent for a person with a nursing designation
-- (a designation that suggests a nursing role), otherwise the head of the person's department, otherwise the HR manager. A decider is never the person themself: when the person
-- is the only holder of the role (the superintendent's own leave, a head of department's own leave) the next level decides. The system user (seeds) decides anything.
CREATE FUNCTION hr_user_holds_role_wide(p_user uuid, p_role text, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.app_user u
      JOIN public.user_role ur ON ur.user_id = u.id AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now()) AND ur.unit_id IS NULL
      JOIN public.role r ON r.id = ur.role_id AND r.code = p_role
      JOIN public.role_permission rp ON rp.role_id = r.id AND rp.permission = p_permission
     WHERE u.id = p_user AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())
       AND public.his_user_may_hold_role(u.id, ur.role_id) IS TRUE)
$$;
CREATE FUNCTION hr_leave_decider(p_staff uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s record;
BEGIN
  SELECT st.department_id,
         EXISTS (SELECT 1 FROM public.designation_role dr JOIN public.role r ON r.id = dr.role_id
                  WHERE dr.designation_id = st.designation_id AND r.required_profession = 'NURSING') AS nurse
    INTO s FROM public.staff st WHERE st.id = p_staff;
  IF NOT FOUND THEN RETURN 'HR'; END IF;
  IF s.nurse AND EXISTS (SELECT 1 FROM public.app_user u
                          WHERE u.staff_id IS NOT NULL AND u.staff_id <> p_staff
                            AND public.hr_user_holds_role_wide(u.id, 'nursing_superintendent', 'hr.leave.approve')) THEN
    RETURN 'NS';
  END IF;
  IF s.department_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_user u JOIN public.staff hs ON hs.id = u.staff_id
                                              WHERE hs.department_id = s.department_id AND hs.id <> p_staff
                                                AND public.hr_user_holds_role_wide(u.id, 'head_of_department', 'hr.leave.approve')) THEN
    RETURN 'HOD';
  END IF;
  RETURN 'HR';
END $$;
CREATE FUNCTION hr_user_decides_leave(p_user uuid, p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p_user = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid
      OR (public.his_user_staff_id(p_user) IS DISTINCT FROM p_staff
          AND CASE public.hr_leave_decider(p_staff)
                WHEN 'NS' THEN public.hr_user_holds_role_wide(p_user, 'nursing_superintendent', 'hr.leave.approve')
                WHEN 'HOD' THEN public.hr_user_holds_role_wide(p_user, 'head_of_department', 'hr.leave.approve')
                                AND (SELECT hs.department_id FROM public.staff hs WHERE hs.id = public.his_user_staff_id(p_user))
                                    IS NOT DISTINCT FROM (SELECT st.department_id FROM public.staff st WHERE st.id = p_staff)
                ELSE public.hr_user_holds_role_wide(p_user, 'hr_manager', 'hr.leave.approve')
              END)
$$;
REVOKE ALL ON FUNCTION hr_user_holds_role_wide(uuid, text, text), hr_leave_decider(uuid), hr_user_decides_leave(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hr_user_holds_role_wide(uuid, text, text), hr_leave_decider(uuid), hr_user_decides_leave(uuid, uuid) TO his_app;

-- 2. The leave test of the roster: replaces the stub of 20261226100000 (it answered false). A person is on leave on a date when an APPROVED leave of theirs holds the date.
CREATE OR REPLACE FUNCTION hr_staff_on_leave(p_staff uuid, p_date date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.hr_leave l WHERE l.staff_id = p_staff AND l.status = 'APPROVED' AND p_date BETWEEN l.from_date AND l.to_date)
$$;

-- 3. Shape CHECKs, the overlap exclusion of leave (a person has at most one WAITING or APPROVED leave on any day), and the swap's shape.
ALTER TABLE hr_leave
  ADD CONSTRAINT hr_leave_dates CHECK (to_date >= from_date AND to_date - from_date + 1 <= 180),
  ADD CONSTRAINT hr_leave_reason CHECK (reason IS NULL OR (his_is_clean_text(reason) AND char_length(reason) <= 500 AND char_length(btrim(reason)) >= 1)),
  ADD CONSTRAINT hr_leave_cancel_reason CHECK (cancel_reason IS NULL OR (his_is_clean_text(cancel_reason) AND char_length(btrim(cancel_reason)) BETWEEN 5 AND 200)),
  ADD CONSTRAINT hr_leave_decided_shape CHECK ((decided_by_id IS NULL) = (decided_at IS NULL) AND ((status IN ('APPROVED', 'REJECTED', 'CANCELLED')) = (decided_by_id IS NOT NULL))),
  ADD CONSTRAINT hr_leave_cancelled_shape CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL AND cancelled_by_id IS NOT NULL AND cancel_reason IS NOT NULL)
                                                  AND (cancelled_at IS NULL) = (cancelled_by_id IS NULL)),
  ADD CONSTRAINT hr_leave_no_overlap EXCLUDE USING gist (staff_id WITH =, daterange(from_date, to_date, '[]') WITH &&) WHERE (status IN ('WAITING', 'APPROVED'));

ALTER TABLE hr_shift_swap
  ADD CONSTRAINT hr_shift_swap_two_people CHECK (proposer_staff_id <> partner_staff_id),
  ADD CONSTRAINT hr_shift_swap_two_shifts CHECK (take_entry_id IS NULL OR take_entry_id <> give_entry_id),
  ADD CONSTRAINT hr_shift_swap_note CHECK (decline_note IS NULL OR (his_is_clean_text(decline_note) AND char_length(decline_note) <= 200)),
  ADD CONSTRAINT hr_shift_swap_agreed_shape CHECK ((agreed_at IS NULL) = (agreed_by_id IS NULL) AND (status NOT IN ('AGREED', 'APPROVED', 'REJECTED') OR agreed_at IS NOT NULL)),
  ADD CONSTRAINT hr_shift_swap_decided_shape CHECK ((decided_at IS NULL) = (decided_by_id IS NULL) AND ((status IN ('APPROVED', 'REJECTED')) = (decided_by_id IS NOT NULL)));

-- 4. Audit and privileges. Nothing is deleted. A leave changes only by its decision, a swap only by its steps; a cover is inserted with the leave and never changed. Reports count
-- and total: never a leave's reason or cancel reason.
SELECT his_enable_audit('hr_leave', 'full');
SELECT his_enable_audit('hr_leave_cover', 'full');
SELECT his_enable_audit('hr_shift_swap', 'full');

REVOKE ALL ON hr_leave, hr_leave_cover, hr_shift_swap FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON hr_leave, hr_leave_cover, hr_shift_swap TO his_app;
GRANT UPDATE (status, decided_by_id, decided_at, cancel_reason, cancelled_by_id, cancelled_at) ON hr_leave TO his_app;
GRANT UPDATE (status, decline_note, agreed_at, agreed_by_id, decided_by_id, decided_at) ON hr_shift_swap TO his_app;
GRANT SELECT (id, staff_id, type, from_date, to_date, status, created_at) ON hr_leave TO his_report;
GRANT SELECT (id, leave_id, entry_id, cover_staff_id, created_at) ON hr_leave_cover TO his_report;
GRANT SELECT (id, give_entry_id, take_entry_id, proposer_staff_id, partner_staff_id, status, created_at) ON hr_shift_swap TO his_report;

-- 5. Guards (HIS39).
-- 5a. A leave. INSERT: WAITING, for a person who works here (ACTIVE or NOTICE), starting no earlier than the rule says (sick up to 7 days back, else today; a day's tolerance for
-- the clock moving between the service's check and this insert), asked by the person themself or by someone who may record leave. UPDATE: only the decision columns change.
-- WAITING to APPROVED or REJECTED: by the decider of that person's leave (hr_user_decides_leave: never the person), stamped now. WAITING to WITHDRAWN: by whoever asked. APPROVED to
-- CANCELLED: before the first day, with a reason, by someone who may record leave or keep a roster, never the person; the shifts are not restored here.
CREATE FUNCTION hr_leave_guard() RETURNS trigger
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
    IF own IS NOT DISTINCT FROM OLD.staff_id OR NOT (public.hr_user_holds_permission(uid, 'hr.leave.record') OR public.hr_user_holds_permission(uid, 'hr.roster.write')) THEN
      RAISE EXCEPTION 'a leave is cancelled by HR or the roster keeper, never by the person' USING ERRCODE = 'HIS39';
    END IF;
  ELSE
    RAISE EXCEPTION 'a leave does not move from % to %', OLD.status, NEW.status USING ERRCODE = 'HIS39';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hr_leave_guard() FROM PUBLIC;
CREATE TRIGGER hr_leave_guard BEFORE INSERT OR UPDATE ON hr_leave FOR EACH ROW EXECUTE FUNCTION hr_leave_guard();

-- 5b. A named cover: inserted with a WAITING leave by whoever asked for it, for a shift of the leave's person (ON_DUTY, inside the dates), the cover being another person. Never changed.
CREATE FUNCTION hr_leave_cover_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  l record;
  e record;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'a named cover is never changed' USING ERRCODE = 'HIS39'; END IF;
  SELECT x.staff_id, x.status::text AS status, x.from_date, x.to_date, x.created_by_id INTO l FROM public.hr_leave x WHERE x.id = NEW.leave_id;
  IF NOT FOUND OR l.status <> 'WAITING' OR l.created_by_id IS DISTINCT FROM public.his_current_user_id() THEN
    RAISE EXCEPTION 'covers are named with the leave, by whoever asked for it' USING ERRCODE = 'HIS39';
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
REVOKE ALL ON FUNCTION hr_leave_cover_guard() FROM PUBLIC;
CREATE TRIGGER hr_leave_cover_guard BEFORE INSERT OR UPDATE ON hr_leave_cover FOR EACH ROW EXECUTE FUNCTION hr_leave_cover_guard();

-- 5c. A shift swap. INSERT: PROPOSED, by the proposer themself, for their own ON_DUTY shift on a PUBLISHED roster starting more than 2 hours from now, with the partner's ON_DUTY shift on the SAME
-- roster (an exchange) or none (a take-over), both people working here, and no other open swap on either shift. UPDATE: only the steps. PROPOSED to AGREED or DECLINED: by the
-- partner only. PROPOSED to WITHDRAWN: by the proposer. AGREED to WITHDRAWN: by whoever agreed (the maker of the approval request). AGREED to APPROVED or REJECTED: by the keeper of
-- the roster (hr.swap.approve) who is neither person, and an approval only when the shifts have changed hands (the entry guard lets them change hands only under an AGREED swap).
CREATE FUNCTION hr_shift_swap_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  own uuid := public.his_user_staff_id(public.his_current_user_id());
  g record;
  t record;
  other text[] := ARRAY['status', 'decline_note', 'agreed_at', 'agreed_by_id', 'decided_by_id', 'decided_at', 'updated_at', 'updated_by_id'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PROPOSED' OR NEW.agreed_at IS NOT NULL OR NEW.decided_at IS NOT NULL OR NEW.decline_note IS NOT NULL THEN
      RAISE EXCEPTION 'a new swap is proposed' USING ERRCODE = 'HIS39';
    END IF;
    IF own IS DISTINCT FROM NEW.proposer_staff_id THEN
      RAISE EXCEPTION 'a swap is proposed by the person who gives the shift' USING ERRCODE = 'HIS39';
    END IF;
    IF (SELECT count(*) FROM public.staff s WHERE s.id IN (NEW.proposer_staff_id, NEW.partner_staff_id) AND s.status::text IN ('ACTIVE', 'NOTICE')) <> 2 THEN
      RAISE EXCEPTION 'both people in a swap work here' USING ERRCODE = 'HIS39';
    END IF;
    SELECT e.staff_id, e.roster_id, e.status::text AS status, e.removed_at, e.starts_at, ro.status::text AS rstatus INTO g
      FROM public.hr_roster_entry e JOIN public.hr_roster ro ON ro.id = e.roster_id WHERE e.id = NEW.give_entry_id;
    IF NOT FOUND OR g.staff_id <> NEW.proposer_staff_id OR g.status <> 'ON_DUTY' OR g.removed_at IS NOT NULL OR g.rstatus <> 'PUBLISHED' OR g.starts_at <= now() + interval '2 hours' THEN
      RAISE EXCEPTION 'a swap is for your own on-duty shift on a published roster, starting more than 2 hours from now' USING ERRCODE = 'HIS39';
    END IF;
    IF NEW.take_entry_id IS NOT NULL THEN
      SELECT e.staff_id, e.roster_id, e.status::text AS status, e.removed_at, e.starts_at INTO t FROM public.hr_roster_entry e WHERE e.id = NEW.take_entry_id;
      IF NOT FOUND OR t.staff_id <> NEW.partner_staff_id OR t.status <> 'ON_DUTY' OR t.removed_at IS NOT NULL OR t.roster_id <> g.roster_id OR t.starts_at <= now() + interval '2 hours' THEN
        RAISE EXCEPTION 'an exchange is for the other person''s on-duty shift on the same roster' USING ERRCODE = 'HIS39';
      END IF;
    END IF;
    IF EXISTS (SELECT 1 FROM public.hr_shift_swap x
                WHERE x.status IN ('PROPOSED', 'AGREED')
                  AND (x.give_entry_id IN (NEW.give_entry_id, NEW.take_entry_id) OR x.take_entry_id IN (NEW.give_entry_id, NEW.take_entry_id))) THEN
      RAISE EXCEPTION 'a shift is in one open swap at a time' USING ERRCODE = 'HIS39';
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - other) IS DISTINCT FROM (to_jsonb(OLD) - other) THEN
    RAISE EXCEPTION 'a swap changes only by its steps' USING ERRCODE = 'HIS39';
  END IF;
  IF OLD.status = 'PROPOSED' AND NEW.status = 'AGREED' THEN
    IF own IS DISTINCT FROM OLD.partner_staff_id OR NEW.agreed_by_id IS DISTINCT FROM uid OR NEW.agreed_at IS DISTINCT FROM now() OR NEW.decided_at IS NOT NULL THEN
      RAISE EXCEPTION 'a swap is agreed by the other person, who is stamped' USING ERRCODE = 'HIS39';
    END IF;
  ELSIF OLD.status = 'PROPOSED' AND NEW.status = 'DECLINED' THEN
    IF own IS DISTINCT FROM OLD.partner_staff_id OR NEW.agreed_at IS NOT NULL OR NEW.decided_at IS NOT NULL THEN
      RAISE EXCEPTION 'a swap is declined by the other person' USING ERRCODE = 'HIS39';
    END IF;
  ELSIF OLD.status = 'PROPOSED' AND NEW.status = 'WITHDRAWN' THEN
    IF own IS DISTINCT FROM OLD.proposer_staff_id OR NEW.agreed_at IS NOT NULL OR NEW.decided_at IS NOT NULL THEN
      RAISE EXCEPTION 'a proposed swap is withdrawn by the person who proposed it' USING ERRCODE = 'HIS39';
    END IF;
  ELSIF OLD.status = 'AGREED' AND NEW.status = 'WITHDRAWN' THEN
    IF OLD.agreed_by_id IS DISTINCT FROM uid OR NEW.decided_at IS NOT NULL THEN
      RAISE EXCEPTION 'an agreed swap is withdrawn by whoever agreed it, through its approval request' USING ERRCODE = 'HIS39';
    END IF;
  ELSIF OLD.status = 'AGREED' AND NEW.status IN ('APPROVED', 'REJECTED') THEN
    IF NEW.decided_by_id IS DISTINCT FROM uid OR NEW.decided_at IS DISTINCT FROM now() OR NEW.agreed_at IS DISTINCT FROM OLD.agreed_at OR NEW.agreed_by_id IS DISTINCT FROM OLD.agreed_by_id THEN
      RAISE EXCEPTION 'a decision stamps the decider and the time' USING ERRCODE = 'HIS39';
    END IF;
    SELECT e.roster_id, e.staff_id, ro.unit_id, ro.department_id INTO g
      FROM public.hr_roster_entry e JOIN public.hr_roster ro ON ro.id = e.roster_id WHERE e.id = OLD.give_entry_id;
    IF own IN (OLD.proposer_staff_id, OLD.partner_staff_id) OR NOT public.hr_user_keeps(uid, 'hr.swap.approve', g.unit_id, g.department_id) THEN
      RAISE EXCEPTION 'a swap is decided by the roster''s keeper and never by the two people in it' USING ERRCODE = 'HIS39';
    END IF;
    IF NEW.status = 'APPROVED' THEN
      IF g.staff_id <> OLD.partner_staff_id OR (OLD.take_entry_id IS NOT NULL AND (SELECT e.staff_id FROM public.hr_roster_entry e WHERE e.id = OLD.take_entry_id) <> OLD.proposer_staff_id) THEN
        RAISE EXCEPTION 'a swap is approved when the shifts have changed hands' USING ERRCODE = 'HIS39';
      END IF;
    END IF;
  ELSE
    RAISE EXCEPTION 'a swap does not move from % to %', OLD.status, NEW.status USING ERRCODE = 'HIS39';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hr_shift_swap_guard() FROM PUBLIC;
CREATE TRIGGER hr_shift_swap_guard BEFORE INSERT OR UPDATE ON hr_shift_swap FOR EACH ROW EXECUTE FUNCTION hr_shift_swap_guard();

-- 6. The roster entry guard, re-created from 20261226100000_workforce_rosters (its latest definition) with the leave and swap rules tightened now that their tables exist:
-- a COVER is inserted (on a draft or a published roster) only for the person a named cover of an APPROVED leave names, for the shift that cover was named for, by the leave's decider;
-- a shift goes ON_LEAVE only under an APPROVED leave of that person that holds the date, by the decider; a shift changes hands (SWAP) only under an AGREED swap that names the two
-- people, by the roster's keeper (hr.swap.approve).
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
  IF NOT public.hr_user_keeps(uid, 'hr.roster.write', r.unit_id, r.department_id) THEN
    RAISE EXCEPTION 'a note on a shift is written by the roster''s keeper' USING ERRCODE = 'HIS39';
  END IF;
  RETURN NEW;
END $$;

-- CreateEnum
CREATE TYPE "fac_risk_level" AS ENUM ('HIGH', 'MODERATE', 'LOW');

-- CreateEnum
CREATE TYPE "fac_clean_slot_kind" AS ENUM ('ROUTINE', 'DEEP');

-- CreateEnum
CREATE TYPE "fac_clean_round_kind" AS ENUM ('ROUTINE', 'DEEP', 'EXTRA', 'REDO');

-- CreateEnum
CREATE TYPE "fac_clean_round_state" AS ENUM ('DUE', 'DONE', 'PASSED', 'FAILED', 'MISSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "fac_clean_urgency" AS ENUM ('URGENT', 'NORMAL');

-- CreateTable
CREATE TABLE "fac_clean_area" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "unit_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "risk_level" "fac_risk_level" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_clean_area_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_clean_slot" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "area_id" UUID NOT NULL,
    "time_of_day" VARCHAR(5) NOT NULL,
    "kind" "fac_clean_slot_kind" NOT NULL,
    "weekday_mask" SMALLINT NOT NULL,
    "window_minutes" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "starts_on" DATE NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_clean_slot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_clean_round" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slot_id" UUID,
    "area_id" UUID NOT NULL,
    "kind" "fac_clean_round_kind" NOT NULL,
    "state" "fac_clean_round_state" NOT NULL DEFAULT 'DUE',
    "round_on" DATE NOT NULL,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "window_minutes" INTEGER NOT NULL,
    "done_at" TIMESTAMPTZ(6),
    "done_by_id" UUID,
    "done_note" VARCHAR(300),
    "inspected_at" TIMESTAMPTZ(6),
    "inspected_by_id" UUID,
    "inspection_reason" VARCHAR(300),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "cancel_reason" VARCHAR(300),
    "missed_at" TIMESTAMPTZ(6),
    "requested_at" TIMESTAMPTZ(6),
    "requested_by_id" UUID,
    "urgency" "fac_clean_urgency",
    "request_reason" VARCHAR(300),
    "redo_of_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_clean_round_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fac_clean_area_unit_id_idx" ON "fac_clean_area"("unit_id");

-- CreateIndex
CREATE INDEX "fac_clean_slot_area_id_idx" ON "fac_clean_slot"("area_id");

-- CreateIndex
CREATE UNIQUE INDEX "fac_clean_round_redo_of_id_key" ON "fac_clean_round"("redo_of_id");

-- CreateIndex
CREATE INDEX "fac_clean_round_round_on_state_idx" ON "fac_clean_round"("round_on", "state");

-- CreateIndex
CREATE INDEX "fac_clean_round_area_id_round_on_idx" ON "fac_clean_round"("area_id", "round_on");

-- CreateIndex
CREATE UNIQUE INDEX "fac_clean_round_slot_id_round_on_key" ON "fac_clean_round"("slot_id", "round_on");

-- AddForeignKey
ALTER TABLE "fac_clean_area" ADD CONSTRAINT "fac_clean_area_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_clean_slot" ADD CONSTRAINT "fac_clean_slot_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "fac_clean_area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_clean_round" ADD CONSTRAINT "fac_clean_round_slot_id_fkey" FOREIGN KEY ("slot_id") REFERENCES "fac_clean_slot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_clean_round" ADD CONSTRAINT "fac_clean_round_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "fac_clean_area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_clean_round" ADD CONSTRAINT "fac_clean_round_done_by_id_fkey" FOREIGN KEY ("done_by_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_clean_round" ADD CONSTRAINT "fac_clean_round_inspected_by_id_fkey" FOREIGN KEY ("inspected_by_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_clean_round" ADD CONSTRAINT "fac_clean_round_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_clean_round" ADD CONSTRAINT "fac_clean_round_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_clean_round" ADD CONSTRAINT "fac_clean_round_redo_of_id_fkey" FOREIGN KEY ("redo_of_id") REFERENCES "fac_clean_round"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ====================================================================================================================================================================
-- Hand-written part (slice 33, E2 and E7). The rules mirror shared/src/facilities-compliance-rules.js (the weekday mask, the due instant, the window, the state machine, the early start).
-- 1. Shapes. The name is 3..80 characters and unique within its unit (ignoring case and outer spaces); a slot is HH:MM on days 1..127 with a window of 15..720 minutes; a round carries only
-- the fields its state allows (a DUE round has none; DONE has who and when; PASSED and FAILED add the inspection; a Fail has its reason; MISSED has its time; CANCELLED who, when and why),
-- an EXTRA round carries its request, a REDO round the failed round it follows, and a ROUTINE or DEEP round its slot.
ALTER TABLE fac_clean_area
  ADD CONSTRAINT fac_clean_area_name CHECK (char_length(btrim(name)) BETWEEN 3 AND 80);
CREATE UNIQUE INDEX fac_clean_area_unit_name_key ON fac_clean_area (unit_id, lower(btrim(name)));
ALTER TABLE fac_clean_slot
  ADD CONSTRAINT fac_clean_slot_time CHECK (time_of_day ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT fac_clean_slot_mask CHECK (weekday_mask BETWEEN 1 AND 127),
  ADD CONSTRAINT fac_clean_slot_window CHECK (window_minutes BETWEEN 15 AND 720);
ALTER TABLE fac_clean_round
  ADD CONSTRAINT fac_clean_round_window CHECK (window_minutes BETWEEN 15 AND 720),
  ADD CONSTRAINT fac_clean_round_kind_slot CHECK ((kind IN ('ROUTINE', 'DEEP')) = (slot_id IS NOT NULL)),
  ADD CONSTRAINT fac_clean_round_kind_redo CHECK ((kind = 'REDO') = (redo_of_id IS NOT NULL)),
  ADD CONSTRAINT fac_clean_round_kind_extra CHECK (
    (kind = 'EXTRA' AND requested_at IS NOT NULL AND requested_by_id IS NOT NULL AND urgency IS NOT NULL AND request_reason IS NOT NULL AND char_length(btrim(request_reason)) >= 5)
    OR (kind <> 'EXTRA' AND requested_at IS NULL AND requested_by_id IS NULL AND urgency IS NULL AND request_reason IS NULL)),
  ADD CONSTRAINT fac_clean_round_day CHECK (kind IN ('ROUTINE', 'DEEP') OR round_on = public.hospital_date(due_at)),
  ADD CONSTRAINT fac_clean_round_notes CHECK ((done_note IS NULL OR char_length(btrim(done_note)) >= 3)
    AND (inspection_reason IS NULL OR char_length(btrim(inspection_reason)) >= 5) AND (cancel_reason IS NULL OR char_length(btrim(cancel_reason)) >= 5)),
  ADD CONSTRAINT fac_clean_round_state_shape CHECK (
    (state = 'DUE' AND done_at IS NULL AND done_by_id IS NULL AND done_note IS NULL AND inspected_at IS NULL AND inspected_by_id IS NULL AND inspection_reason IS NULL
      AND cancelled_at IS NULL AND cancelled_by_id IS NULL AND cancel_reason IS NULL AND missed_at IS NULL)
    OR (state = 'DONE' AND done_at IS NOT NULL AND done_by_id IS NOT NULL AND inspected_at IS NULL AND inspected_by_id IS NULL AND inspection_reason IS NULL
      AND cancelled_at IS NULL AND cancelled_by_id IS NULL AND cancel_reason IS NULL AND missed_at IS NULL)
    OR (state = 'PASSED' AND done_at IS NOT NULL AND done_by_id IS NOT NULL AND inspected_at IS NOT NULL AND inspected_by_id IS NOT NULL AND inspection_reason IS NULL
      AND cancelled_at IS NULL AND cancelled_by_id IS NULL AND cancel_reason IS NULL AND missed_at IS NULL)
    OR (state = 'FAILED' AND done_at IS NOT NULL AND done_by_id IS NOT NULL AND inspected_at IS NOT NULL AND inspected_by_id IS NOT NULL AND inspection_reason IS NOT NULL
      AND cancelled_at IS NULL AND cancelled_by_id IS NULL AND cancel_reason IS NULL AND missed_at IS NULL)
    OR (state = 'MISSED' AND missed_at IS NOT NULL AND done_at IS NULL AND done_by_id IS NULL AND done_note IS NULL AND inspected_at IS NULL AND inspected_by_id IS NULL
      AND inspection_reason IS NULL AND cancelled_at IS NULL AND cancelled_by_id IS NULL AND cancel_reason IS NULL)
    OR (state = 'CANCELLED' AND cancelled_at IS NOT NULL AND cancelled_by_id IS NOT NULL AND cancel_reason IS NOT NULL AND done_at IS NULL AND done_by_id IS NULL AND done_note IS NULL
      AND inspected_at IS NULL AND inspected_by_id IS NULL AND inspection_reason IS NULL AND missed_at IS NULL));

-- 2. Audit and privileges. No DELETE anywhere; only the columns that move can be updated.
SELECT his_enable_audit('fac_clean_area', 'full');
SELECT his_enable_audit('fac_clean_slot', 'full');
SELECT his_enable_audit('fac_clean_round', 'full');
GRANT SELECT, INSERT ON fac_clean_area, fac_clean_slot, fac_clean_round TO his_app;
GRANT UPDATE (name, risk_level, active, version) ON fac_clean_area TO his_app;
GRANT UPDATE (time_of_day, kind, weekday_mask, window_minutes, active, starts_on, version) ON fac_clean_slot TO his_app;
GRANT UPDATE (state, done_at, done_by_id, done_note, inspected_at, inspected_by_id, inspection_reason, cancelled_at, cancelled_by_id, cancel_reason, missed_at) ON fac_clean_round TO his_app;
GRANT SELECT ON fac_clean_area, fac_clean_slot, fac_clean_round TO his_report;

-- 3. The area guard (HIS41): added active and new; the unit never changes; every change bumps the version by one; never deleted.
CREATE FUNCTION fac_clean_area_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a cleaning area is made inactive, never deleted' USING ERRCODE = 'HIS41'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 0 OR NOT NEW.active THEN RAISE EXCEPTION 'a cleaning area is added active and new' USING ERRCODE = 'HIS41'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.unit_id IS DISTINCT FROM OLD.unit_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'the unit of a cleaning area never changes' USING ERRCODE = 'HIS41';
  END IF;
  IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN RAISE EXCEPTION 'a cleaning area change bumps the version by one' USING ERRCODE = 'HIS41'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_clean_area_guard() FROM PUBLIC;
CREATE TRIGGER fac_clean_area_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_clean_area FOR EACH ROW EXECUTE FUNCTION fac_clean_area_guard();

-- 4. The slot guard (HIS41): a slot added today (or made active again) makes its first rounds tomorrow (starts_on is at least tomorrow); an inactive area takes no new or re-activated slot and no
-- change but a deactivation; an area has at most 24 active slots (the area row is locked first, so two slots added together are counted one after the other); the area never changes.
CREATE FUNCTION fac_clean_slot_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  area_active boolean;
  n integer;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a cleaning slot is made inactive, never deleted' USING ERRCODE = 'HIS41'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 0 OR NOT NEW.active THEN RAISE EXCEPTION 'a cleaning slot is added active and new' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.starts_on < public.hospital_today() + 1 THEN RAISE EXCEPTION 'a slot added today makes its first round tomorrow' USING ERRCODE = 'HIS41'; END IF;
  ELSE
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.area_id IS DISTINCT FROM OLD.area_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'the area of a slot never changes' USING ERRCODE = 'HIS41';
    END IF;
    IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN RAISE EXCEPTION 'a slot change bumps the version by one' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.active AND NOT OLD.active THEN
      IF NEW.starts_on < public.hospital_today() + 1 THEN RAISE EXCEPTION 'a slot made active today makes its first round tomorrow' USING ERRCODE = 'HIS41'; END IF;
    ELSIF NEW.starts_on IS DISTINCT FROM OLD.starts_on THEN
      RAISE EXCEPTION 'the first day of a slot moves only when it is made active again' USING ERRCODE = 'HIS41';
    END IF;
    IF NOT NEW.active AND OLD.active AND (NEW.time_of_day, NEW.kind, NEW.weekday_mask, NEW.window_minutes) IS DISTINCT FROM (OLD.time_of_day, OLD.kind, OLD.weekday_mask, OLD.window_minutes) THEN
      RAISE EXCEPTION 'making a slot inactive changes nothing else' USING ERRCODE = 'HIS41';
    END IF;
    IF NOT NEW.active AND NOT OLD.active THEN RAISE EXCEPTION 'an inactive slot is changed only by making it active' USING ERRCODE = 'HIS41'; END IF;
  END IF;
  IF NEW.active THEN
    SELECT a.active INTO area_active FROM public.fac_clean_area a WHERE a.id = NEW.area_id FOR UPDATE;
    IF NOT FOUND OR NOT area_active THEN RAISE EXCEPTION 'an inactive area takes no slot' USING ERRCODE = 'HIS41'; END IF;
    SELECT count(*) INTO n FROM public.fac_clean_slot s WHERE s.area_id = NEW.area_id AND s.active AND s.id <> NEW.id;
    IF n >= 24 THEN RAISE EXCEPTION 'an area has at most 24 active slots' USING ERRCODE = 'HIS41'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_clean_slot_guard() FROM PUBLIC;
CREATE TRIGGER fac_clean_slot_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_clean_slot FOR EACH ROW EXECUTE FUNCTION fac_clean_slot_guard();

-- 5. The round guard (HIS41): the state machine of shared ROUND_TRANSITIONS and the separation rules of the spec (E2, E7).
--   Insert: DUE and untouched; for today or an earlier day; in an active area. ROUTINE and DEEP: of an active slot of that area whose first day has come and whose weekday matches, the slot's kind and
--   window, due at the slot's time of day on the round's hospital date (IST; shared roundDueAt). EXTRA: due now, asked for by the signed-in person, window 30 (URGENT) or 120 (NORMAL) minutes.
--   REDO: due now with a 60-minute window, following a FAILED round of the same area.
--   Update (the fields a round was made with never change; each state change moves exactly the fields of the new state; final states never change):
--     DUE -> DONE      by the signed-in person, now, from 30 minutes before the round is due (shared EARLY_START_MINUTES); it may be after the window (counted Late), or of an earlier day the job has
--                      not yet closed
--     DUE -> MISSED    only a round whose hospital date is before hospital_today() (the job; nobody is named)
--     DUE -> CANCELLED by the signed-in person, now, with a reason
--     DONE -> PASSED or FAILED   by the signed-in person, now, who is never the person who did the round; a Fail has its reason
CREATE FUNCTION fac_clean_round_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
  sl RECORD;
  orig RECORD;
  area_active boolean;
  win integer;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a cleaning round is never deleted' USING ERRCODE = 'HIS41'; END IF;
  actor := public.his_user_staff_id(public.his_current_user_id());
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'DUE' THEN RAISE EXCEPTION 'a round is made due' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.round_on > public.hospital_today() THEN RAISE EXCEPTION 'rounds are made for today or an earlier day' USING ERRCODE = 'HIS41'; END IF;
    SELECT a.active INTO area_active FROM public.fac_clean_area a WHERE a.id = NEW.area_id;
    IF NOT FOUND OR NOT area_active THEN RAISE EXCEPTION 'an inactive area takes no new round' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.kind IN ('ROUTINE', 'DEEP') THEN
      SELECT s.area_id, s.active, s.kind, s.starts_on, s.weekday_mask, s.window_minutes, s.time_of_day INTO sl FROM public.fac_clean_slot s WHERE s.id = NEW.slot_id;
      IF NOT FOUND OR sl.area_id <> NEW.area_id OR NOT sl.active THEN RAISE EXCEPTION 'a scheduled round follows an active slot of its area' USING ERRCODE = 'HIS41'; END IF;
      IF sl.kind::text <> NEW.kind::text THEN RAISE EXCEPTION 'a round has the kind of its slot' USING ERRCODE = 'HIS41'; END IF;
      IF sl.starts_on > NEW.round_on OR (sl.weekday_mask & (1 << (extract(isodow FROM NEW.round_on)::integer - 1))) = 0 THEN RAISE EXCEPTION 'the slot makes no round on this day' USING ERRCODE = 'HIS41'; END IF;
      IF NEW.window_minutes <> sl.window_minutes OR NEW.due_at <> ((NEW.round_on::timestamp + sl.time_of_day::time) AT TIME ZONE 'Asia/Kolkata') THEN
        RAISE EXCEPTION 'a round has the due time and window of its slot' USING ERRCODE = 'HIS41';
      END IF;
    ELSIF NEW.kind = 'EXTRA' THEN
      IF NEW.due_at <> now() OR NEW.requested_at <> now() THEN RAISE EXCEPTION 'an extra cleaning is due when it is asked for' USING ERRCODE = 'HIS41'; END IF;
      IF NEW.requested_by_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'an extra cleaning is asked for by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
      win := CASE NEW.urgency WHEN 'URGENT' THEN 30 ELSE 120 END;
      IF NEW.window_minutes <> win THEN RAISE EXCEPTION 'an extra cleaning has the window of its urgency' USING ERRCODE = 'HIS41'; END IF;
    ELSE
      IF NEW.due_at <> now() OR NEW.window_minutes <> 60 THEN RAISE EXCEPTION 'a redo round is due now with a 60-minute window' USING ERRCODE = 'HIS41'; END IF;
      SELECT r.state, r.area_id INTO orig FROM public.fac_clean_round r WHERE r.id = NEW.redo_of_id;
      IF NOT FOUND OR orig.state <> 'FAILED' OR orig.area_id <> NEW.area_id THEN RAISE EXCEPTION 'a redo round follows a failed round of the same area' USING ERRCODE = 'HIS41'; END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.slot_id IS DISTINCT FROM OLD.slot_id OR NEW.area_id IS DISTINCT FROM OLD.area_id OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.round_on IS DISTINCT FROM OLD.round_on OR NEW.due_at IS DISTINCT FROM OLD.due_at OR NEW.window_minutes IS DISTINCT FROM OLD.window_minutes
     OR NEW.requested_at IS DISTINCT FROM OLD.requested_at OR NEW.requested_by_id IS DISTINCT FROM OLD.requested_by_id OR NEW.urgency IS DISTINCT FROM OLD.urgency
     OR NEW.request_reason IS DISTINCT FROM OLD.request_reason OR NEW.redo_of_id IS DISTINCT FROM OLD.redo_of_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'what a round was made with never changes' USING ERRCODE = 'HIS41';
  END IF;
  IF OLD.state IN ('PASSED', 'FAILED', 'MISSED', 'CANCELLED') THEN RAISE EXCEPTION 'a finished round does not change' USING ERRCODE = 'HIS41'; END IF;
  IF OLD.state = 'DUE' AND NEW.state = 'DONE' THEN
    IF NEW.done_by_id IS DISTINCT FROM actor OR actor IS NULL THEN RAISE EXCEPTION 'a round is marked done by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.done_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a round is done now' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.done_at < OLD.due_at - interval '30 minutes' THEN RAISE EXCEPTION 'a round is marked done from 30 minutes before it is due' USING ERRCODE = 'HIS41'; END IF;
  ELSIF OLD.state = 'DUE' AND NEW.state = 'MISSED' THEN
    IF NOT (OLD.round_on < public.hospital_today()) THEN RAISE EXCEPTION 'a round is missed only when its day has passed' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.missed_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a round is missed now' USING ERRCODE = 'HIS41'; END IF;
  ELSIF OLD.state = 'DUE' AND NEW.state = 'CANCELLED' THEN
    IF NEW.cancelled_by_id IS DISTINCT FROM actor OR actor IS NULL THEN RAISE EXCEPTION 'a round is cancelled by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.cancelled_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a round is cancelled now' USING ERRCODE = 'HIS41'; END IF;
  ELSIF OLD.state = 'DONE' AND NEW.state IN ('PASSED', 'FAILED') THEN
    IF NEW.done_at IS DISTINCT FROM OLD.done_at OR NEW.done_by_id IS DISTINCT FROM OLD.done_by_id OR NEW.done_note IS DISTINCT FROM OLD.done_note THEN
      RAISE EXCEPTION 'an inspection changes nothing of what was done' USING ERRCODE = 'HIS41';
    END IF;
    IF NEW.inspected_by_id IS DISTINCT FROM actor OR actor IS NULL THEN RAISE EXCEPTION 'a round is inspected by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.inspected_by_id = OLD.done_by_id THEN RAISE EXCEPTION 'nobody inspects a round they did' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.inspected_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a round is inspected now' USING ERRCODE = 'HIS41'; END IF;
  ELSE
    RAISE EXCEPTION 'a round does not move from % to %', OLD.state, NEW.state USING ERRCODE = 'HIS41';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_clean_round_guard() FROM PUBLIC;
CREATE TRIGGER fac_clean_round_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_clean_round FOR EACH ROW EXECUTE FUNCTION fac_clean_round_guard();

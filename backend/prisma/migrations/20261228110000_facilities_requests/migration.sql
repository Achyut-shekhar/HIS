-- CreateEnum
CREATE TYPE "fac_request_state" AS ENUM ('NEW', 'ASSIGNED', 'IN_PROGRESS', 'DONE', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "fac_request_category" AS ENUM ('ELECTRICAL', 'PLUMBING', 'CIVIL', 'CARPENTRY', 'AIR_CONDITIONING', 'LIFT', 'MEDICAL_GAS', 'BIOMEDICAL', 'OTHER');

-- CreateEnum
CREATE TYPE "fac_request_event_kind" AS ENUM ('RAISED', 'ASSIGNED', 'REASSIGNED', 'STARTED', 'WAITING_FOR_PARTS', 'PARTS_RECEIVED', 'WORK_DONE', 'SIGNED_OFF', 'NOT_FIXED', 'CLOSED_WITHOUT_SIGN_OFF', 'CANCELLED', 'PHOTO_ADDED', 'ESCALATED', 'BREAKDOWN_LOGGED');

-- CreateEnum
CREATE TYPE "fac_overdue_kind" AS ENUM ('NOT_ASSIGNED', 'NOT_DONE');

-- CreateTable
CREATE TABLE "fac_request" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" VARCHAR(20) NOT NULL,
    "state" "fac_request_state" NOT NULL DEFAULT 'NEW',
    "priority" "fac_priority" NOT NULL,
    "suggested_priority" "fac_priority" NOT NULL,
    "category" "fac_request_category" NOT NULL,
    "unit_id" UUID NOT NULL,
    "place" VARCHAR(120) NOT NULL,
    "description" VARCHAR(1000) NOT NULL,
    "asset_id" UUID,
    "raised_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "raised_by_id" UUID NOT NULL,
    "assignee_id" UUID,
    "assigned_at" TIMESTAMPTZ(6),
    "started_at" TIMESTAMPTZ(6),
    "waiting_for_parts_since" TIMESTAMPTZ(6),
    "done_at" TIMESTAMPTZ(6),
    "done_by_id" UUID,
    "action_taken" VARCHAR(1000),
    "parts_note" VARCHAR(500),
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_id" UUID,
    "closed_without_sign_off" BOOLEAN NOT NULL DEFAULT false,
    "reopen_count" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_request_event" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "kind" "fac_request_event_kind" NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "by_id" UUID,
    "from_state" "fac_request_state",
    "to_state" "fac_request_state",
    "note" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_request_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_request_photo" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "media_type" VARCHAR(20) NOT NULL,
    "bytes" BYTEA NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_request_photo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_request_escalation" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "kind" "fac_overdue_kind" NOT NULL,
    "escalated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_request_escalation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fac_request_number_key" ON "fac_request"("number");

-- CreateIndex
CREATE INDEX "fac_request_state_raised_at_idx" ON "fac_request"("state", "raised_at");

-- CreateIndex
CREATE INDEX "fac_request_assignee_id_state_idx" ON "fac_request"("assignee_id", "state");

-- CreateIndex
CREATE INDEX "fac_request_raised_by_id_raised_at_idx" ON "fac_request"("raised_by_id", "raised_at");

-- CreateIndex
CREATE INDEX "fac_request_unit_id_state_idx" ON "fac_request"("unit_id", "state");

-- CreateIndex
CREATE INDEX "fac_request_asset_id_raised_at_idx" ON "fac_request"("asset_id", "raised_at");

-- CreateIndex
CREATE INDEX "fac_request_event_request_id_at_idx" ON "fac_request_event"("request_id", "at");

-- CreateIndex
CREATE UNIQUE INDEX "fac_request_photo_request_id_key" ON "fac_request_photo"("request_id");

-- CreateIndex
CREATE INDEX "fac_request_escalation_escalated_at_idx" ON "fac_request_escalation"("escalated_at");

-- CreateIndex
CREATE UNIQUE INDEX "fac_request_escalation_request_id_kind_key" ON "fac_request_escalation"("request_id", "kind");

-- AddForeignKey
ALTER TABLE "fac_request" ADD CONSTRAINT "fac_request_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_request" ADD CONSTRAINT "fac_request_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fac_asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_request" ADD CONSTRAINT "fac_request_raised_by_id_fkey" FOREIGN KEY ("raised_by_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_request" ADD CONSTRAINT "fac_request_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_request" ADD CONSTRAINT "fac_request_done_by_id_fkey" FOREIGN KEY ("done_by_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_request" ADD CONSTRAINT "fac_request_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_request_event" ADD CONSTRAINT "fac_request_event_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "fac_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_request_event" ADD CONSTRAINT "fac_request_event_by_id_fkey" FOREIGN KEY ("by_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_request_photo" ADD CONSTRAINT "fac_request_photo_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "fac_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_request_escalation" ADD CONSTRAINT "fac_request_escalation_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "fac_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ====================================================================================================================================================================
-- Hand-written part. 1. Shapes. The text lengths mirror the shared rules (place 3..120, description 10..1000, action taken 10..1000, a note 3..500); the number is MR-<financial year label>-<6+ digits>.
ALTER TABLE fac_request
  ADD CONSTRAINT fac_request_number_shape CHECK (number ~ '^MR-[0-9]{4}-[0-9]{6,}$'),
  ADD CONSTRAINT fac_request_text CHECK (char_length(btrim(place)) >= 3 AND char_length(btrim(description)) >= 10
    AND (action_taken IS NULL OR char_length(btrim(action_taken)) >= 10) AND (parts_note IS NULL OR char_length(btrim(parts_note)) >= 3)),
  ADD CONSTRAINT fac_request_assigned_whole CHECK ((assignee_id IS NULL) = (assigned_at IS NULL)),
  ADD CONSTRAINT fac_request_new_unassigned CHECK (state <> 'NEW' OR assignee_id IS NULL),
  ADD CONSTRAINT fac_request_started CHECK ((state = 'IN_PROGRESS' AND started_at IS NOT NULL) OR (state IN ('NEW', 'ASSIGNED') AND started_at IS NULL) OR state IN ('DONE', 'CLOSED', 'CANCELLED')),
  ADD CONSTRAINT fac_request_waiting CHECK (waiting_for_parts_since IS NULL OR state = 'IN_PROGRESS'),
  ADD CONSTRAINT fac_request_done_whole CHECK ((state = 'DONE' AND done_at IS NOT NULL AND done_by_id IS NOT NULL AND action_taken IS NOT NULL)
    OR (state = 'CLOSED' AND done_at IS NOT NULL AND done_by_id IS NOT NULL AND action_taken IS NOT NULL)
    OR (state IN ('NEW', 'ASSIGNED', 'IN_PROGRESS') AND done_at IS NULL AND done_by_id IS NULL AND action_taken IS NULL)
    OR state = 'CANCELLED'),
  ADD CONSTRAINT fac_request_closed_whole CHECK ((state IN ('CLOSED', 'CANCELLED') AND closed_at IS NOT NULL AND closed_by_id IS NOT NULL)
    OR (state NOT IN ('CLOSED', 'CANCELLED') AND closed_at IS NULL AND closed_by_id IS NULL)),
  ADD CONSTRAINT fac_request_without_sign_off CHECK (NOT closed_without_sign_off OR state = 'CLOSED'),
  ADD CONSTRAINT fac_request_reopen CHECK (reopen_count >= 0);
ALTER TABLE fac_request_event
  ADD CONSTRAINT fac_request_event_note CHECK (note IS NULL OR char_length(btrim(note)) >= 1);
ALTER TABLE fac_request_photo
  ADD CONSTRAINT fac_request_photo_shape CHECK (media_type IN ('image/jpeg', 'image/png', 'image/webp') AND byte_size = octet_length(bytes) AND byte_size BETWEEN 1 AND 2097152 AND sha256 ~ '^[0-9a-f]{64}$');

-- 2. Audit and privileges. No DELETE anywhere. The photo table is audited in mode stamp: its bytes never reach audit_event. Reports read the request, event and escalation tables, never the photo bytes.
SELECT his_enable_audit('fac_request', 'full');
SELECT his_enable_audit('fac_request_event', 'full');
SELECT his_enable_audit('fac_request_photo', 'stamp');
SELECT his_enable_audit('fac_request_escalation', 'full');
GRANT SELECT, INSERT ON fac_request, fac_request_event, fac_request_photo, fac_request_escalation TO his_app;
GRANT UPDATE (state, priority, assignee_id, assigned_at, started_at, waiting_for_parts_since, done_at, done_by_id, action_taken, parts_note, closed_at, closed_by_id, closed_without_sign_off, reopen_count, version) ON fac_request TO his_app;
GRANT SELECT ON fac_request, fac_request_event, fac_request_escalation TO his_report;

-- 3. The request guard (HIS41): the state machine of shared REQUEST_TRANSITIONS and the separation rules of the spec (E1, E2).
--   Raised: NEW, untouched, the suggested priority, now(), on an asset that is not retired (a biomedical asset makes the category BIOMEDICAL).
--   NEW -> ASSIGNED; ASSIGNED -> ASSIGNED (re-assign, another person); ASSIGNED -> IN_PROGRESS; IN_PROGRESS -> IN_PROGRESS (waiting for parts flag only); IN_PROGRESS -> ASSIGNED (re-assign);
--   IN_PROGRESS -> DONE (by the assignee); DONE -> CLOSED (sign-off, or closed without sign-off after MORE than 72 hours) or DONE -> ASSIGNED (Not fixed: the same technician, reopen count + 1);
--   NEW, ASSIGNED, IN_PROGRESS -> CANCELLED. CLOSED and CANCELLED are final.
--   Separation: the assignee is never the raiser; the person who signs off, closes or reopens a DONE request is the login's own staff record and is neither the assignee nor the person who marked it done
--   (nor anyone who has a WORK_DONE event on it). The actor is read from the transaction's user (app.user_id), so a service cannot name someone else.
CREATE FUNCTION fac_request_guard() RETURNS trigger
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
REVOKE ALL ON FUNCTION fac_request_guard() FROM PUBLIC;
CREATE TRIGGER fac_request_guard BEFORE INSERT OR UPDATE ON fac_request FOR EACH ROW EXECUTE FUNCTION fac_request_guard();

-- 4. Events: insert only; written as the signed-in person (or by nobody: the escalation job), now.
CREATE FUNCTION fac_request_event_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'the events of a request are never changed' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'an event is written when it happens' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.by_id IS NOT NULL AND NEW.by_id IS DISTINCT FROM public.his_user_staff_id(public.his_current_user_id()) THEN RAISE EXCEPTION 'an event is written by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_request_event_guard() FROM PUBLIC;
CREATE TRIGGER fac_request_event_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_request_event FOR EACH ROW EXECUTE FUNCTION fac_request_event_guard();

-- 5. The photo: insert only, only on a NEW request, by its raiser; the bytes must be what the media type says by their first bytes (the service has already parsed and stripped them) and the
-- size and hash must match.
CREATE FUNCTION fac_request_photo_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'the photo of a request is never changed' USING ERRCODE = 'HIS41'; END IF;
  SELECT q.state, q.raised_by_id INTO r FROM public.fac_request q WHERE q.id = NEW.request_id;
  IF NOT FOUND OR r.state <> 'NEW' THEN RAISE EXCEPTION 'a photo is added while the request is new' USING ERRCODE = 'HIS41'; END IF;
  IF r.raised_by_id IS DISTINCT FROM public.his_user_staff_id(public.his_current_user_id()) THEN RAISE EXCEPTION 'only the person who raised the request adds the photo' USING ERRCODE = 'HIS41'; END IF;
  IF NOT ((NEW.media_type = 'image/jpeg' AND substring(NEW.bytes from 1 for 3) = '\xffd8ff'::bytea)
       OR (NEW.media_type = 'image/png' AND substring(NEW.bytes from 1 for 8) = '\x89504e470d0a1a0a'::bytea)
       OR (NEW.media_type = 'image/webp' AND substring(NEW.bytes from 1 for 4) = '\x52494646'::bytea AND substring(NEW.bytes from 9 for 4) = '\x57454250'::bytea)) THEN
    RAISE EXCEPTION 'the bytes are not the image the media type says' USING ERRCODE = 'HIS41';
  END IF;
  IF NEW.sha256 <> encode(sha256(NEW.bytes), 'hex') THEN RAISE EXCEPTION 'the hash does not match the bytes' USING ERRCODE = 'HIS41'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_request_photo_guard() FROM PUBLIC;
CREATE TRIGGER fac_request_photo_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_request_photo FOR EACH ROW EXECUTE FUNCTION fac_request_photo_guard();

-- 6. Escalations: insert only, at most one per request and kind (the unique index), written now, for a request that is still waiting for what it is escalated for (NOT_ASSIGNED: NEW;
-- NOT_DONE: NEW, ASSIGNED or IN_PROGRESS).
CREATE FUNCTION fac_request_escalation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  st public.fac_request_state;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'an escalation is never changed' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.escalated_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'an escalation is written when it happens' USING ERRCODE = 'HIS41'; END IF;
  SELECT q.state INTO st FROM public.fac_request q WHERE q.id = NEW.request_id;
  IF NOT FOUND OR (NEW.kind = 'NOT_ASSIGNED' AND st <> 'NEW') OR (NEW.kind = 'NOT_DONE' AND st NOT IN ('NEW', 'ASSIGNED', 'IN_PROGRESS')) THEN
    RAISE EXCEPTION 'this request is not waiting for that any more' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_request_escalation_guard() FROM PUBLIC;
CREATE TRIGGER fac_request_escalation_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_request_escalation FOR EACH ROW EXECUTE FUNCTION fac_request_escalation_guard();

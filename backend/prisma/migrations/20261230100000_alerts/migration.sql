-- CreateTable
CREATE TABLE "alert" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" VARCHAR(40) NOT NULL,
    "severity" VARCHAR(8) NOT NULL,
    "source_kind" VARCHAR(40) NOT NULL,
    "source_id" UUID NOT NULL,
    "patient_id" UUID,
    "unit_id" UUID,
    "department_id" UUID,
    "named_staff_id" UUID,
    "title" VARCHAR(200) NOT NULL,
    "channel" VARCHAR(8) NOT NULL DEFAULT 'PORTAL',
    "raised_at" TIMESTAMPTZ(6) NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 1,
    "level_started_at" TIMESTAMPTZ(6) NOT NULL,
    "level_due_at" TIMESTAMPTZ(6),
    "status" VARCHAR(12) NOT NULL DEFAULT 'OPEN',
    "acknowledged_by_staff_id" UUID,
    "acknowledged_at" TIMESTAMPTZ(6),
    "ack_note" VARCHAR(500),
    "settled_at" TIMESTAMPTZ(6),
    "settled_reason" VARCHAR(20),
    "setting_version_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alert_recipient" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "alert_id" UUID NOT NULL,
    "level" INTEGER NOT NULL,
    "staff_id" UUID NOT NULL,
    "added_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "alert_recipient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alert_event" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "alert_id" UUID NOT NULL,
    "kind" VARCHAR(14) NOT NULL,
    "level" INTEGER,
    "at" TIMESTAMPTZ(6) NOT NULL,
    "by_staff_id" UUID,
    "note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "alert_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alert_ack_setting" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" VARCHAR(40) NOT NULL,
    "level" INTEGER NOT NULL,
    "minutes" INTEGER NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "set_by_staff_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "alert_ack_setting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "alert_status_level_due_at_idx" ON "alert"("status", "level_due_at");

-- CreateIndex
CREATE INDEX "alert_raised_at_idx" ON "alert"("raised_at");

-- CreateIndex
CREATE INDEX "alert_kind_source_id_idx" ON "alert"("kind", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "alert_open_source_key" ON "alert"("kind", "source_id") WHERE (status = 'OPEN');

-- CreateIndex
CREATE INDEX "alert_recipient_staff_id_idx" ON "alert_recipient"("staff_id");

-- CreateIndex
CREATE UNIQUE INDEX "alert_recipient_alert_id_staff_id_key" ON "alert_recipient"("alert_id", "staff_id");

-- CreateIndex
CREATE INDEX "alert_event_alert_id_at_idx" ON "alert_event"("alert_id", "at");

-- CreateIndex
CREATE INDEX "alert_ack_setting_kind_level_effective_from_idx" ON "alert_ack_setting"("kind", "level", "effective_from");

-- AddForeignKey
ALTER TABLE "alert" ADD CONSTRAINT "alert_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert" ADD CONSTRAINT "alert_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert" ADD CONSTRAINT "alert_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert" ADD CONSTRAINT "alert_named_staff_id_fkey" FOREIGN KEY ("named_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert" ADD CONSTRAINT "alert_acknowledged_by_staff_id_fkey" FOREIGN KEY ("acknowledged_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert" ADD CONSTRAINT "alert_setting_version_id_fkey" FOREIGN KEY ("setting_version_id") REFERENCES "alert_ack_setting"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_recipient" ADD CONSTRAINT "alert_recipient_alert_id_fkey" FOREIGN KEY ("alert_id") REFERENCES "alert"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_recipient" ADD CONSTRAINT "alert_recipient_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_event" ADD CONSTRAINT "alert_event_alert_id_fkey" FOREIGN KEY ("alert_id") REFERENCES "alert"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_event" ADD CONSTRAINT "alert_event_by_staff_id_fkey" FOREIGN KEY ("by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_ack_setting" ADD CONSTRAINT "alert_ack_setting_set_by_staff_id_fkey" FOREIGN KEY ("set_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
-- Slice 34: the alert engine. Rules the database enforces itself (HIS42), audit and privileges. No DELETE anywhere; only the columns that move can be updated.
-- ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

-- 1. Shape.
ALTER TABLE alert
  ADD CONSTRAINT alert_kind_shape CHECK (kind ~ '^[a-z][a-z0-9_.]{2,39}$'),
  ADD CONSTRAINT alert_source_kind_shape CHECK (source_kind ~ '^[a-z][a-z0-9_]{1,39}$'),
  ADD CONSTRAINT alert_severity CHECK (severity IN ('CRITICAL', 'HIGH', 'NORMAL')),
  ADD CONSTRAINT alert_title CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  ADD CONSTRAINT alert_channel CHECK (channel = 'PORTAL'),
  ADD CONSTRAINT alert_level CHECK (level >= 1),
  ADD CONSTRAINT alert_status CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'SETTLED', 'CANCELLED')),
  ADD CONSTRAINT alert_times CHECK (level_started_at >= raised_at AND (level_due_at IS NULL OR level_due_at > level_started_at)),
  ADD CONSTRAINT alert_acknowledged_whole CHECK (
    (status = 'ACKNOWLEDGED' AND acknowledged_by_staff_id IS NOT NULL AND acknowledged_at IS NOT NULL)
    OR (status <> 'ACKNOWLEDGED' AND acknowledged_by_staff_id IS NULL AND acknowledged_at IS NULL AND ack_note IS NULL)),
  ADD CONSTRAINT alert_ack_note CHECK (ack_note IS NULL OR char_length(btrim(ack_note)) BETWEEN 1 AND 500),
  ADD CONSTRAINT alert_settled_whole CHECK (
    (status IN ('SETTLED', 'CANCELLED') AND settled_at IS NOT NULL)
    OR (status IN ('OPEN', 'ACKNOWLEDGED') AND settled_at IS NULL AND settled_reason IS NULL)),
  ADD CONSTRAINT alert_settled_reason CHECK (settled_reason IS NULL OR settled_reason IN ('SOURCE_CLOSED', 'SOURCE_WITHDRAWN')),
  ADD CONSTRAINT alert_settled_has_reason CHECK (status <> 'SETTLED' OR settled_reason IS NOT NULL);
ALTER TABLE alert_recipient ADD CONSTRAINT alert_recipient_level CHECK (level >= 1);
ALTER TABLE alert_event
  ADD CONSTRAINT alert_event_kind CHECK (kind IN ('RAISED', 'ESCALATED', 'LEVEL_SKIPPED', 'ACKNOWLEDGED', 'SETTLED', 'CANCELLED')),
  ADD CONSTRAINT alert_event_level CHECK (level IS NULL OR level >= 1),
  ADD CONSTRAINT alert_event_note CHECK (note IS NULL OR char_length(btrim(note)) BETWEEN 1 AND 500);
ALTER TABLE alert_ack_setting
  ADD CONSTRAINT alert_ack_setting_kind_shape CHECK (kind ~ '^[a-z][a-z0-9_.]{2,39}$'),
  ADD CONSTRAINT alert_ack_setting_level CHECK (level BETWEEN 1 AND 9),
  ADD CONSTRAINT alert_ack_setting_minutes CHECK (minutes BETWEEN 5 AND 1440 AND minutes % 5 = 0),
  ADD CONSTRAINT alert_ack_setting_reason CHECK (char_length(btrim(reason)) BETWEEN 1 AND 300);

-- 2. Audit and privileges.
SELECT his_enable_audit('alert', 'full');
SELECT his_enable_audit('alert_recipient', 'full');
SELECT his_enable_audit('alert_event', 'full');
SELECT his_enable_audit('alert_ack_setting', 'full');
GRANT SELECT, INSERT ON alert, alert_recipient, alert_event, alert_ack_setting TO his_app;
GRANT UPDATE (level, level_started_at, level_due_at, status, acknowledged_by_staff_id, acknowledged_at, ack_note, settled_at, settled_reason, setting_version_id, version) ON alert TO his_app;
GRANT SELECT ON alert, alert_recipient, alert_event, alert_ack_setting TO his_report;

-- 3. The alert guard (HIS42). An alert is raised OPEN at level 1, untouched, never deleted. It then moves only along OPEN -> OPEN (the next level, one at a time), OPEN -> ACKNOWLEDGED (by a
-- staff member told of it at a level reached, who is the signed-in person), OPEN -> SETTLED or CANCELLED (the source closed or withdrawn: anyone who closes the source, or the system). Nothing
-- changes after it leaves OPEN. What it was about (kind, source, patient, place, named person, title, raise time) never changes.
CREATE FUNCTION alert_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'an alert is never deleted' USING ERRCODE = 'HIS42'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN' OR NEW.level <> 1 OR NEW.version <> 0 OR NEW.acknowledged_by_staff_id IS NOT NULL OR NEW.acknowledged_at IS NOT NULL OR NEW.ack_note IS NOT NULL
       OR NEW.settled_at IS NOT NULL OR NEW.settled_reason IS NOT NULL THEN
      RAISE EXCEPTION 'an alert is raised open, at level 1 and untouched' USING ERRCODE = 'HIS42';
    END IF;
    IF NEW.level_started_at IS DISTINCT FROM NEW.raised_at THEN RAISE EXCEPTION 'level 1 starts when the alert is raised' USING ERRCODE = 'HIS42'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'OPEN' THEN RAISE EXCEPTION 'an alert that is no longer open does not change' USING ERRCODE = 'HIS42'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.severity IS DISTINCT FROM OLD.severity OR NEW.source_kind IS DISTINCT FROM OLD.source_kind
     OR NEW.source_id IS DISTINCT FROM OLD.source_id OR NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
     OR NEW.department_id IS DISTINCT FROM OLD.department_id OR NEW.named_staff_id IS DISTINCT FROM OLD.named_staff_id OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.channel IS DISTINCT FROM OLD.channel OR NEW.raised_at IS DISTINCT FROM OLD.raised_at THEN
    RAISE EXCEPTION 'what an alert is about does not change' USING ERRCODE = 'HIS42';
  END IF;
  IF NEW.status = 'OPEN' THEN
    IF NEW.level <> OLD.level + 1 THEN RAISE EXCEPTION 'an alert moves up one level at a time' USING ERRCODE = 'HIS42'; END IF;
    IF NEW.level_started_at < OLD.level_started_at THEN RAISE EXCEPTION 'a level starts no earlier than the one before it' USING ERRCODE = 'HIS42'; END IF;
    RETURN NEW;
  END IF;
  -- Leaving OPEN: the level, its start and its deadline stay as they were.
  IF NEW.level IS DISTINCT FROM OLD.level OR NEW.level_started_at IS DISTINCT FROM OLD.level_started_at OR NEW.level_due_at IS DISTINCT FROM OLD.level_due_at
     OR NEW.setting_version_id IS DISTINCT FROM OLD.setting_version_id THEN
    RAISE EXCEPTION 'an alert that leaves open keeps its level and deadline' USING ERRCODE = 'HIS42';
  END IF;
  IF NEW.status = 'ACKNOWLEDGED' THEN
    actor := public.his_user_staff_id(public.his_current_user_id());
    IF actor IS NULL OR NEW.acknowledged_by_staff_id IS DISTINCT FROM actor THEN
      RAISE EXCEPTION 'an alert is acknowledged by the signed-in person' USING ERRCODE = 'HIS42';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.alert_recipient r WHERE r.alert_id = OLD.id AND r.staff_id = actor AND r.level <= OLD.level) THEN
      RAISE EXCEPTION 'only someone told of this alert, at a level reached, acknowledges it' USING ERRCODE = 'HIS42';
    END IF;
    IF NEW.settled_at IS NOT NULL OR NEW.settled_reason IS NOT NULL THEN RAISE EXCEPTION 'an acknowledged alert is not settled' USING ERRCODE = 'HIS42'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION alert_guard() FROM PUBLIC;
CREATE TRIGGER alert_guard BEFORE INSERT OR UPDATE OR DELETE ON alert FOR EACH ROW EXECUTE FUNCTION alert_guard();

-- 4. The recipients: insert only, for the level the open alert is at now, a member of staff who has not left. A recipient is never removed or changed (acknowledging later needs to be sure who was told).
CREATE FUNCTION alert_recipient_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  a RECORD;
  live boolean;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'a recipient of an alert never changes' USING ERRCODE = 'HIS42'; END IF;
  SELECT x.status, x.level INTO a FROM public.alert x WHERE x.id = NEW.alert_id;
  IF NOT FOUND OR a.status <> 'OPEN' OR a.level <> NEW.level THEN RAISE EXCEPTION 'a recipient is added for the level an open alert is at' USING ERRCODE = 'HIS42'; END IF;
  SELECT s.status IN ('ACTIVE', 'NOTICE') INTO live FROM public.staff s WHERE s.id = NEW.staff_id;
  IF live IS NOT TRUE THEN RAISE EXCEPTION 'a recipient is a member of staff who has not left' USING ERRCODE = 'HIS42'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION alert_recipient_guard() FROM PUBLIC;
CREATE TRIGGER alert_recipient_guard BEFORE INSERT OR UPDATE OR DELETE ON alert_recipient FOR EACH ROW EXECUTE FUNCTION alert_recipient_guard();

-- 5. The timeline: insert only.
CREATE FUNCTION alert_event_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'the timeline of an alert is only ever added to' USING ERRCODE = 'HIS42'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION alert_event_guard() FROM PUBLIC;
CREATE TRIGGER alert_event_guard BEFORE INSERT OR UPDATE OR DELETE ON alert_event FOR EACH ROW EXECUTE FUNCTION alert_event_guard();

-- 6. The acknowledgement times: insert only (a new dated version). A person sets one for the time from now on, as themselves (the effective time is not in the past, with a minute of leeway for the
-- clock of the server that wrote it); the system writes the starting values, with no person and any start.
CREATE FUNCTION alert_ack_setting_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'an acknowledgement time is never changed: a new version replaces it' USING ERRCODE = 'HIS42'; END IF;
  IF public.his_current_user_id() = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid THEN
    IF NEW.set_by_staff_id IS NOT NULL THEN RAISE EXCEPTION 'a starting value is set by no one' USING ERRCODE = 'HIS42'; END IF;
    RETURN NEW;
  END IF;
  actor := public.his_user_staff_id(public.his_current_user_id());
  IF actor IS NULL OR NEW.set_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'an acknowledgement time is set by the signed-in person' USING ERRCODE = 'HIS42'; END IF;
  IF NEW.effective_from < now() - interval '1 minute' THEN RAISE EXCEPTION 'an acknowledgement time takes effect from now on, not in the past' USING ERRCODE = 'HIS42'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION alert_ack_setting_guard() FROM PUBLIC;
CREATE TRIGGER alert_ack_setting_guard BEFORE INSERT OR UPDATE OR DELETE ON alert_ack_setting FOR EACH ROW EXECUTE FUNCTION alert_ack_setting_guard();

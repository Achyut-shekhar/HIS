-- CreateEnum
CREATE TYPE "fac_licence_kind" AS ENUM ('CLINICAL_ESTABLISHMENT', 'FIRE_SAFETY', 'POLLUTION_CONSENT', 'BMW_AUTHORISATION', 'RADIATION_AERB', 'DRUG_LICENCE', 'NDPS_LICENCE', 'PCPNDT', 'BLOOD_BANK', 'LIFT_LICENCE', 'FOOD_SAFETY', 'TRADE_LICENCE', 'OTHER');

-- CreateEnum
CREATE TYPE "fac_licence_state" AS ENUM ('ACTIVE', 'SURRENDERED');

-- CreateEnum
CREATE TYPE "fac_renewal_status" AS ENUM ('OPEN', 'RENEWED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "fac_duty_kind" AS ENUM ('INSPECTION', 'DRILL', 'TEST', 'RETURN', 'AUDIT', 'OTHER');

-- CreateEnum
CREATE TYPE "fac_duty_mode" AS ENUM ('FROM_DONE', 'FIXED');

-- CreateEnum
CREATE TYPE "fac_alert_subject" AS ENUM ('LICENCE', 'DUTY');

-- CreateEnum
CREATE TYPE "fac_alert_threshold" AS ENUM ('LEAD', 'DAYS_30', 'DAYS_7', 'EXPIRED', 'OVERDUE');

-- CreateTable
CREATE TABLE "fac_licence" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" "fac_licence_kind" NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "authority" VARCHAR(120) NOT NULL,
    "unit_id" UUID,
    "asset_id" UUID,
    "owner_id" UUID,
    "lead_days" INTEGER NOT NULL DEFAULT 90,
    "state" "fac_licence_state" NOT NULL DEFAULT 'ACTIVE',
    "surrendered_at" TIMESTAMPTZ(6),
    "surrendered_by_id" UUID,
    "surrender_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_licence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_licence_term" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "licence_id" UUID NOT NULL,
    "licence_number" VARCHAR(80) NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_until" DATE,
    "no_expiry_reason" VARCHAR(200),
    "filed_at" VARCHAR(200) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recorded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_licence_term_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_licence_renewal" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "licence_id" UUID NOT NULL,
    "status" "fac_renewal_status" NOT NULL DEFAULT 'OPEN',
    "applied_on" DATE NOT NULL,
    "application_ref" VARCHAR(80) NOT NULL,
    "note" VARCHAR(500),
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_by_id" UUID NOT NULL,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_id" UUID,
    "abandon_reason" VARCHAR(300),
    "term_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_licence_renewal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_statutory_duty" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(120) NOT NULL,
    "kind" "fac_duty_kind" NOT NULL,
    "unit_id" UUID,
    "asset_id" UUID,
    "owner_id" UUID,
    "lead_days" INTEGER NOT NULL DEFAULT 30,
    "frequency_months" INTEGER,
    "mode" "fac_duty_mode" NOT NULL DEFAULT 'FROM_DONE',
    "first_due_on" DATE NOT NULL,
    "due_on" DATE,
    "due_set_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "deactivated_at" TIMESTAMPTZ(6),
    "deactivated_by_id" UUID,
    "deactivated_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_statutory_duty_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_statutory_done" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "duty_id" UUID NOT NULL,
    "done_on" DATE NOT NULL,
    "reference" VARCHAR(120) NOT NULL,
    "note" VARCHAR(500),
    "filed_at" VARCHAR(200),
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recorded_by_id" UUID NOT NULL,
    "due_on_before" DATE NOT NULL,
    "due_on_after" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_statutory_done_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_compliance_alert" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "subject_kind" "fac_alert_subject" NOT NULL,
    "licence_id" UUID,
    "duty_id" UUID,
    "due_on" DATE NOT NULL,
    "threshold" "fac_alert_threshold" NOT NULL,
    "raised_on" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_compliance_alert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fac_licence_owner_id_idx" ON "fac_licence"("owner_id");

-- CreateIndex
CREATE INDEX "fac_licence_state_kind_idx" ON "fac_licence"("state", "kind");

-- CreateIndex
CREATE INDEX "fac_licence_term_licence_id_valid_from_idx" ON "fac_licence_term"("licence_id", "valid_from");

-- CreateIndex
CREATE INDEX "fac_licence_renewal_licence_id_idx" ON "fac_licence_renewal"("licence_id");

-- CreateIndex
CREATE INDEX "fac_statutory_duty_owner_id_idx" ON "fac_statutory_duty"("owner_id");

-- CreateIndex
CREATE INDEX "fac_statutory_duty_active_due_on_idx" ON "fac_statutory_duty"("active", "due_on");

-- CreateIndex
CREATE INDEX "fac_statutory_done_duty_id_done_on_idx" ON "fac_statutory_done"("duty_id", "done_on");

-- CreateIndex
CREATE INDEX "fac_compliance_alert_raised_on_idx" ON "fac_compliance_alert"("raised_on");

-- AddForeignKey
ALTER TABLE "fac_licence" ADD CONSTRAINT "fac_licence_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_licence" ADD CONSTRAINT "fac_licence_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fac_asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_licence" ADD CONSTRAINT "fac_licence_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_licence" ADD CONSTRAINT "fac_licence_surrendered_by_id_fkey" FOREIGN KEY ("surrendered_by_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_licence_term" ADD CONSTRAINT "fac_licence_term_licence_id_fkey" FOREIGN KEY ("licence_id") REFERENCES "fac_licence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_licence_term" ADD CONSTRAINT "fac_licence_term_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_licence_renewal" ADD CONSTRAINT "fac_licence_renewal_licence_id_fkey" FOREIGN KEY ("licence_id") REFERENCES "fac_licence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_licence_renewal" ADD CONSTRAINT "fac_licence_renewal_started_by_id_fkey" FOREIGN KEY ("started_by_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_licence_renewal" ADD CONSTRAINT "fac_licence_renewal_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_licence_renewal" ADD CONSTRAINT "fac_licence_renewal_term_id_fkey" FOREIGN KEY ("term_id") REFERENCES "fac_licence_term"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_statutory_duty" ADD CONSTRAINT "fac_statutory_duty_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_statutory_duty" ADD CONSTRAINT "fac_statutory_duty_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fac_asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_statutory_duty" ADD CONSTRAINT "fac_statutory_duty_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_statutory_duty" ADD CONSTRAINT "fac_statutory_duty_deactivated_by_id_fkey" FOREIGN KEY ("deactivated_by_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_statutory_done" ADD CONSTRAINT "fac_statutory_done_duty_id_fkey" FOREIGN KEY ("duty_id") REFERENCES "fac_statutory_duty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_statutory_done" ADD CONSTRAINT "fac_statutory_done_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_compliance_alert" ADD CONSTRAINT "fac_compliance_alert_licence_id_fkey" FOREIGN KEY ("licence_id") REFERENCES "fac_licence"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_compliance_alert" ADD CONSTRAINT "fac_compliance_alert_duty_id_fkey" FOREIGN KEY ("duty_id") REFERENCES "fac_statutory_duty"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ===================================================================================================================================================
-- Hand-written part (slice 33, backend 3: licences, statutory duties and their alerts, spec E4 to E7). The rules mirror shared/src/facilities-compliance-rules.js
-- (termsOverlap, licenceFlags, nextDueOn, alertsToWrite). The services compute the flags, the next due date and the alerts with the shared rules; the database says the same as a backstop.
-- ===================================================================================================================================================

-- 1. CHECKs.
ALTER TABLE fac_licence
  ADD CONSTRAINT fac_licence_shape CHECK (
    char_length(btrim(name)) BETWEEN 3 AND 120 AND char_length(btrim(authority)) BETWEEN 3 AND 120
    AND lead_days BETWEEN 15 AND 365 AND version >= 0
    AND ((state = 'ACTIVE' AND surrendered_at IS NULL AND surrendered_by_id IS NULL AND surrender_reason IS NULL)
      OR (state = 'SURRENDERED' AND surrendered_at IS NOT NULL AND surrendered_by_id IS NOT NULL AND char_length(btrim(surrender_reason)) BETWEEN 5 AND 300)));

ALTER TABLE fac_licence_term
  ADD CONSTRAINT fac_licence_term_shape CHECK (
    char_length(btrim(licence_number)) BETWEEN 1 AND 80 AND char_length(btrim(filed_at)) BETWEEN 3 AND 200
    AND ((valid_until IS NULL AND char_length(btrim(no_expiry_reason)) BETWEEN 5 AND 200)
      OR (valid_until IS NOT NULL AND valid_until >= valid_from AND no_expiry_reason IS NULL)));
-- Terms of one licence never overlap. The range is closed at both ends (a term starting on the day another ends overlaps it); no valid-until is open-ended.
ALTER TABLE fac_licence_term
  ADD CONSTRAINT fac_licence_term_no_overlap EXCLUDE USING gist (licence_id WITH =, daterange(valid_from, valid_until, '[]') WITH &&);

ALTER TABLE fac_licence_renewal
  ADD CONSTRAINT fac_licence_renewal_shape CHECK (
    char_length(btrim(application_ref)) BETWEEN 3 AND 80 AND (note IS NULL OR char_length(btrim(note)) >= 3)
    AND ((status = 'OPEN' AND closed_at IS NULL AND closed_by_id IS NULL AND abandon_reason IS NULL AND term_id IS NULL)
      OR (status = 'RENEWED' AND closed_at IS NOT NULL AND closed_by_id IS NOT NULL AND abandon_reason IS NULL AND term_id IS NOT NULL)
      OR (status = 'ABANDONED' AND closed_at IS NOT NULL AND closed_by_id IS NOT NULL AND char_length(btrim(abandon_reason)) BETWEEN 5 AND 300 AND term_id IS NULL)));
-- At most one open renewal per licence.
CREATE UNIQUE INDEX fac_licence_renewal_one_open ON fac_licence_renewal (licence_id) WHERE status = 'OPEN';

ALTER TABLE fac_statutory_duty
  ADD CONSTRAINT fac_statutory_duty_shape CHECK (
    char_length(btrim(name)) BETWEEN 3 AND 120 AND lead_days BETWEEN 7 AND 180 AND version >= 0
    AND (frequency_months IS NULL OR frequency_months BETWEEN 1 AND 60)
    AND (frequency_months IS NOT NULL OR mode = 'FROM_DONE')
    AND (due_on IS NOT NULL OR frequency_months IS NULL)
    AND ((active AND deactivated_at IS NULL AND deactivated_by_id IS NULL AND deactivated_reason IS NULL)
      OR (NOT active AND deactivated_at IS NOT NULL AND deactivated_by_id IS NOT NULL AND char_length(btrim(deactivated_reason)) BETWEEN 5 AND 300)));

ALTER TABLE fac_statutory_done
  ADD CONSTRAINT fac_statutory_done_shape CHECK (
    char_length(btrim(reference)) BETWEEN 3 AND 120 AND (note IS NULL OR char_length(btrim(note)) >= 3) AND (filed_at IS NULL OR char_length(btrim(filed_at)) >= 3)
    AND (due_on_after IS NULL OR due_on_after > done_on));

ALTER TABLE fac_compliance_alert
  ADD CONSTRAINT fac_compliance_alert_shape CHECK (
    (subject_kind = 'LICENCE' AND licence_id IS NOT NULL AND duty_id IS NULL AND threshold IN ('LEAD', 'DAYS_30', 'DAYS_7', 'EXPIRED'))
    OR (subject_kind = 'DUTY' AND duty_id IS NOT NULL AND licence_id IS NULL AND threshold IN ('LEAD', 'OVERDUE')));
-- One alert per subject, due date and threshold (a racing or repeated run writes it once).
CREATE UNIQUE INDEX fac_compliance_alert_licence_key ON fac_compliance_alert (licence_id, due_on, threshold) WHERE licence_id IS NOT NULL;
CREATE UNIQUE INDEX fac_compliance_alert_duty_key ON fac_compliance_alert (duty_id, due_on, threshold) WHERE duty_id IS NOT NULL;

-- 2. Audit and privileges. No DELETE anywhere; only the columns that move can be updated.
SELECT his_enable_audit('fac_licence', 'full');
SELECT his_enable_audit('fac_licence_term', 'full');
SELECT his_enable_audit('fac_licence_renewal', 'full');
SELECT his_enable_audit('fac_statutory_duty', 'full');
SELECT his_enable_audit('fac_statutory_done', 'full');
SELECT his_enable_audit('fac_compliance_alert', 'full');
GRANT SELECT, INSERT ON fac_licence, fac_licence_term, fac_licence_renewal, fac_statutory_duty, fac_statutory_done, fac_compliance_alert TO his_app;
GRANT UPDATE (kind, name, authority, unit_id, asset_id, owner_id, lead_days, state, surrendered_at, surrendered_by_id, surrender_reason, version) ON fac_licence TO his_app;
GRANT UPDATE (status, closed_at, closed_by_id, abandon_reason, term_id) ON fac_licence_renewal TO his_app;
GRANT UPDATE (name, kind, unit_id, asset_id, owner_id, lead_days, frequency_months, mode, first_due_on, due_on, active, deactivated_at, deactivated_by_id, deactivated_reason, version) ON fac_statutory_duty TO his_app;
GRANT SELECT ON fac_licence, fac_licence_term, fac_licence_renewal, fac_statutory_duty, fac_statutory_done, fac_compliance_alert TO his_report;

-- 3. The licence guard (HIS41). A licence is added active and new, never deleted. A SURRENDERED licence never changes again. Surrender (the only state change) is by the signed-in person and only
-- with no renewal open. A named owner is on the staff and not EXITED (checked when the owner is set or changed; the owner's permission is the service's rule).
CREATE FUNCTION fac_licence_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
  st text;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a licence is surrendered, never deleted' USING ERRCODE = 'HIS41'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 0 OR NEW.state <> 'ACTIVE' THEN RAISE EXCEPTION 'a licence is added active and new' USING ERRCODE = 'HIS41'; END IF;
  ELSE
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN RAISE EXCEPTION 'the identity of a licence never changes' USING ERRCODE = 'HIS41'; END IF;
    IF OLD.state = 'SURRENDERED' THEN RAISE EXCEPTION 'a surrendered licence never changes' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN RAISE EXCEPTION 'a licence change bumps the version by one' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.state = 'SURRENDERED' THEN
      actor := public.his_user_staff_id(public.his_current_user_id());
      IF actor IS NULL OR NEW.surrendered_by_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a licence is surrendered by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
      IF NEW.surrendered_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a licence is surrendered now' USING ERRCODE = 'HIS41'; END IF;
      IF EXISTS (SELECT 1 FROM public.fac_licence_renewal r WHERE r.licence_id = NEW.id AND r.status = 'OPEN') THEN
        RAISE EXCEPTION 'close the open renewal before surrendering the licence' USING ERRCODE = 'HIS41';
      END IF;
    END IF;
  END IF;
  IF NEW.owner_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.owner_id IS DISTINCT FROM OLD.owner_id) THEN
    SELECT s.status::text INTO st FROM public.staff s WHERE s.id = NEW.owner_id;
    IF st IS NULL OR st = 'EXITED' THEN RAISE EXCEPTION 'the owner of a licence is on the staff and has not left' USING ERRCODE = 'HIS41'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_licence_guard() FROM PUBLIC;
CREATE TRIGGER fac_licence_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_licence FOR EACH ROW EXECUTE FUNCTION fac_licence_guard();

-- 4. The term guard (HIS41): insert only, by the signed-in person, now, on an ACTIVE licence (the licence row is locked FOR SHARE, so a surrender queues behind it). The exclusion constraint keeps
-- the terms from overlapping.
CREATE FUNCTION fac_licence_term_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
  st text;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'a licence term never changes' USING ERRCODE = 'HIS41'; END IF;
  actor := public.his_user_staff_id(public.his_current_user_id());
  IF actor IS NULL OR NEW.recorded_by_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a term is recorded by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.recorded_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a term is recorded now' USING ERRCODE = 'HIS41'; END IF;
  SELECT l.state::text INTO st FROM public.fac_licence l WHERE l.id = NEW.licence_id FOR SHARE;
  IF st IS DISTINCT FROM 'ACTIVE' THEN RAISE EXCEPTION 'a surrendered licence takes no term' USING ERRCODE = 'HIS41'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_licence_term_guard() FROM PUBLIC;
CREATE TRIGGER fac_licence_term_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_licence_term FOR EACH ROW EXECUTE FUNCTION fac_licence_term_guard();

-- 5. The renewal guard (HIS41). Insert: OPEN, started now by the signed-in person, on an ACTIVE licence (locked FOR SHARE). Update: OPEN to RENEWED (with a term of this licence recorded in this
-- transaction, on an ACTIVE licence) or to ABANDONED, closed now by the signed-in person; nothing else moves, nothing moves twice.
CREATE FUNCTION fac_licence_renewal_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
  st text;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a renewal is never deleted' USING ERRCODE = 'HIS41'; END IF;
  actor := public.his_user_staff_id(public.his_current_user_id());
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN' THEN RAISE EXCEPTION 'a renewal starts open' USING ERRCODE = 'HIS41'; END IF;
    IF actor IS NULL OR NEW.started_by_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a renewal is started by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.started_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a renewal is started now' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.applied_on > public.hospital_today() THEN RAISE EXCEPTION 'the date applied is not in the future' USING ERRCODE = 'HIS41'; END IF;
    SELECT l.state::text INTO st FROM public.fac_licence l WHERE l.id = NEW.licence_id FOR SHARE;
    IF st IS DISTINCT FROM 'ACTIVE' THEN RAISE EXCEPTION 'a surrendered licence takes no renewal' USING ERRCODE = 'HIS41'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.licence_id IS DISTINCT FROM OLD.licence_id OR NEW.applied_on IS DISTINCT FROM OLD.applied_on OR NEW.application_ref IS DISTINCT FROM OLD.application_ref
     OR NEW.note IS DISTINCT FROM OLD.note OR NEW.started_at IS DISTINCT FROM OLD.started_at OR NEW.started_by_id IS DISTINCT FROM OLD.started_by_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a renewal never changes except to be closed' USING ERRCODE = 'HIS41';
  END IF;
  IF OLD.status <> 'OPEN' OR NEW.status = 'OPEN' THEN RAISE EXCEPTION 'a renewal is closed once' USING ERRCODE = 'HIS41'; END IF;
  IF actor IS NULL OR NEW.closed_by_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a renewal is closed by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.closed_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a renewal is closed now' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.status = 'RENEWED' THEN
    SELECT l.state::text INTO st FROM public.fac_licence l WHERE l.id = NEW.licence_id FOR SHARE;
    IF st IS DISTINCT FROM 'ACTIVE' THEN RAISE EXCEPTION 'a surrendered licence takes no renewal' USING ERRCODE = 'HIS41'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.fac_licence_term t WHERE t.id = NEW.term_id AND t.licence_id = NEW.licence_id AND t.recorded_at = now()) THEN
      RAISE EXCEPTION 'a renewal is closed with the term recorded for it' USING ERRCODE = 'HIS41';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_licence_renewal_guard() FROM PUBLIC;
CREATE TRIGGER fac_licence_renewal_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_licence_renewal FOR EACH ROW EXECUTE FUNCTION fac_licence_renewal_guard();

-- 6. The duty guard (HIS41). Added active and new, due on its first due date, never deleted. An INACTIVE duty never changes again. Making it inactive is by the signed-in person, now. A named owner
-- is on the staff and not EXITED. The next due date moves only to a date after the last done date, and when it moves the guard stamps due_set_at (the day the alerts of the new date start from).
CREATE FUNCTION fac_statutory_duty_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
  st text;
  last_done date;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a statutory duty is made inactive, never deleted' USING ERRCODE = 'HIS41'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 0 OR NOT NEW.active THEN RAISE EXCEPTION 'a duty is added active and new' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.due_on IS DISTINCT FROM NEW.first_due_on THEN RAISE EXCEPTION 'a new duty is due on its first due date' USING ERRCODE = 'HIS41'; END IF;
    NEW.due_set_at := now();
  ELSE
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN RAISE EXCEPTION 'the identity of a duty never changes' USING ERRCODE = 'HIS41'; END IF;
    IF NOT OLD.active THEN RAISE EXCEPTION 'an inactive duty never changes' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN RAISE EXCEPTION 'a duty change bumps the version by one' USING ERRCODE = 'HIS41'; END IF;
    IF NOT NEW.active THEN
      actor := public.his_user_staff_id(public.his_current_user_id());
      IF actor IS NULL OR NEW.deactivated_by_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a duty is made inactive by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
      IF NEW.deactivated_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a duty is made inactive now' USING ERRCODE = 'HIS41'; END IF;
    END IF;
    IF NEW.due_on IS DISTINCT FROM OLD.due_on THEN
      NEW.due_set_at := now();
      IF NEW.due_on IS NOT NULL THEN
        SELECT max(d.done_on) INTO last_done FROM public.fac_statutory_done d WHERE d.duty_id = NEW.id;
        IF last_done IS NOT NULL AND NEW.due_on <= last_done THEN RAISE EXCEPTION 'the next due date is after the last date done' USING ERRCODE = 'HIS41'; END IF;
      END IF;
    END IF;
  END IF;
  IF NEW.owner_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.owner_id IS DISTINCT FROM OLD.owner_id) THEN
    SELECT s.status::text INTO st FROM public.staff s WHERE s.id = NEW.owner_id;
    IF st IS NULL OR st = 'EXITED' THEN RAISE EXCEPTION 'the owner of a duty is on the staff and has not left' USING ERRCODE = 'HIS41'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_statutory_duty_guard() FROM PUBLIC;
CREATE TRIGGER fac_statutory_duty_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_statutory_duty FOR EACH ROW EXECUTE FUNCTION fac_statutory_duty_guard();

-- 7. The done guard (HIS41): insert only, by the signed-in person, now, on an ACTIVE duty that still has a next due date (locked FOR SHARE), for the due date the duty has now; the date done is not in
-- the future and not before the previous record.
CREATE FUNCTION fac_statutory_done_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
  duty RECORD;
  last_done date;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'a record of a duty done never changes' USING ERRCODE = 'HIS41'; END IF;
  actor := public.his_user_staff_id(public.his_current_user_id());
  IF actor IS NULL OR NEW.recorded_by_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a duty is recorded done by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.recorded_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a duty is recorded done now' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.done_on > public.hospital_today() THEN RAISE EXCEPTION 'a duty cannot be done in the future' USING ERRCODE = 'HIS41'; END IF;
  SELECT d.active, d.due_on INTO duty FROM public.fac_statutory_duty d WHERE d.id = NEW.duty_id FOR SHARE;
  IF NOT FOUND OR NOT duty.active OR duty.due_on IS NULL THEN RAISE EXCEPTION 'an inactive or complete duty takes no record done' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.due_on_before IS DISTINCT FROM duty.due_on THEN RAISE EXCEPTION 'the record is for the due date the duty has now' USING ERRCODE = 'HIS41'; END IF;
  SELECT max(d.done_on) INTO last_done FROM public.fac_statutory_done d WHERE d.duty_id = NEW.duty_id;
  IF last_done IS NOT NULL AND NEW.done_on < last_done THEN RAISE EXCEPTION 'a duty is not done before its previous record' USING ERRCODE = 'HIS41'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_statutory_done_guard() FROM PUBLIC;
CREATE TRIGGER fac_statutory_done_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_statutory_done FOR EACH ROW EXECUTE FUNCTION fac_statutory_done_guard();

-- 8. The alert guard (HIS41): insert only (the job writes it as the system, so no staff is needed), for an ACTIVE licence or an active duty (a surrendered licence takes nothing).
CREATE FUNCTION fac_compliance_alert_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  ok boolean;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'an alert never changes' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.subject_kind = 'LICENCE' THEN
    SELECT l.state = 'ACTIVE' INTO ok FROM public.fac_licence l WHERE l.id = NEW.licence_id;
  ELSE
    SELECT d.active INTO ok FROM public.fac_statutory_duty d WHERE d.id = NEW.duty_id;
  END IF;
  IF ok IS NOT TRUE THEN RAISE EXCEPTION 'an alert is raised for an active licence or duty' USING ERRCODE = 'HIS41'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_compliance_alert_guard() FROM PUBLIC;
CREATE TRIGGER fac_compliance_alert_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_compliance_alert FOR EACH ROW EXECUTE FUNCTION fac_compliance_alert_guard();

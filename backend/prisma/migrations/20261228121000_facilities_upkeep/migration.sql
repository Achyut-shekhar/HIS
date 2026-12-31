-- Facilities (slice 32, E4 and E5): preventive maintenance, calibration and breakdowns. Hand-written parts: the CHECKs, the partial unique index (one open breakdown per asset), the guards
-- (HIS41), the DEFERRED checks that keep an asset's status, its open breakdown and its radiology machine's out_of_service_since in step (checked at commit, so the service may change them in
-- any order inside its transaction), audit and grants. LOCK ORDER of every writer here: the Idempotency-Key, the asset row FOR UPDATE, radiology's machine row FOR UPDATE (when the asset is a
-- machine; the same lock bookings take FOR SHARE), the counter last (none here).

-- CreateEnum
CREATE TYPE "fac_done_by_kind" AS ENUM ('INTERNAL', 'VENDOR');

-- CreateEnum
CREATE TYPE "fac_pm_result" AS ENUM ('OK', 'NEEDS_REPAIR');

-- CreateEnum
CREATE TYPE "fac_calibration_result" AS ENUM ('PASS', 'FAIL');

-- CreateTable
CREATE TABLE "fac_pm_record" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "asset_id" UUID NOT NULL,
    "done_on" DATE NOT NULL,
    "done_by_kind" "fac_done_by_kind" NOT NULL,
    "done_by_staff_id" UUID,
    "vendor_name" VARCHAR(120),
    "notes" VARCHAR(1000) NOT NULL,
    "result" "fac_pm_result" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_pm_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_calibration" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "asset_id" UUID NOT NULL,
    "done_on" DATE NOT NULL,
    "agency" VARCHAR(120) NOT NULL,
    "certificate_no" VARCHAR(60) NOT NULL,
    "result" "fac_calibration_result" NOT NULL,
    "valid_until" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_calibration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_breakdown" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "asset_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "description" VARCHAR(1000) NOT NULL,
    "request_id" UUID,
    "calibration_id" UUID,
    "expected_back_at" TIMESTAMPTZ(6),
    "repaired_at" TIMESTAMPTZ(6),
    "action_taken" VARCHAR(1000),
    "done_by_kind" "fac_done_by_kind",
    "done_by_staff_id" UUID,
    "vendor_name" VARCHAR(120),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_breakdown_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fac_pm_record_asset_id_done_on_idx" ON "fac_pm_record"("asset_id", "done_on");

-- CreateIndex
CREATE INDEX "fac_calibration_asset_id_done_on_idx" ON "fac_calibration"("asset_id", "done_on");

-- CreateIndex
CREATE INDEX "fac_breakdown_asset_id_started_at_idx" ON "fac_breakdown"("asset_id", "started_at");

-- CreateIndex
CREATE INDEX "fac_breakdown_request_id_idx" ON "fac_breakdown"("request_id");

-- AddForeignKey
ALTER TABLE "fac_pm_record" ADD CONSTRAINT "fac_pm_record_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fac_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_pm_record" ADD CONSTRAINT "fac_pm_record_done_by_staff_id_fkey" FOREIGN KEY ("done_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_calibration" ADD CONSTRAINT "fac_calibration_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fac_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_breakdown" ADD CONSTRAINT "fac_breakdown_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fac_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_breakdown" ADD CONSTRAINT "fac_breakdown_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "fac_request"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_breakdown" ADD CONSTRAINT "fac_breakdown_calibration_id_fkey" FOREIGN KEY ("calibration_id") REFERENCES "fac_calibration"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_breakdown" ADD CONSTRAINT "fac_breakdown_done_by_staff_id_fkey" FOREIGN KEY ("done_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 1. Shapes. The 30-day and 24-hour windows mirror shared MAINTENANCE_BACKDATE_DAYS and BREAKDOWN_BACKDATE_HOURS (a test proves the guards and the rules agree).
ALTER TABLE fac_pm_record
  ADD CONSTRAINT fac_pm_record_done_by CHECK (
    (done_by_kind = 'INTERNAL' AND done_by_staff_id IS NOT NULL AND vendor_name IS NULL)
    OR (done_by_kind = 'VENDOR' AND done_by_staff_id IS NULL AND vendor_name IS NOT NULL AND char_length(btrim(vendor_name)) >= 2)),
  ADD CONSTRAINT fac_pm_record_notes CHECK (char_length(btrim(notes)) >= 3);
ALTER TABLE fac_calibration
  ADD CONSTRAINT fac_calibration_text CHECK (char_length(btrim(agency)) >= 2 AND char_length(btrim(certificate_no)) >= 1),
  ADD CONSTRAINT fac_calibration_valid_until CHECK (valid_until IS NULL OR (result = 'PASS' AND valid_until >= done_on));
ALTER TABLE fac_breakdown
  ADD CONSTRAINT fac_breakdown_text CHECK (char_length(btrim(description)) >= 10 AND (action_taken IS NULL OR char_length(btrim(action_taken)) >= 10)),
  ADD CONSTRAINT fac_breakdown_times CHECK ((repaired_at IS NULL OR repaired_at >= started_at) AND (expected_back_at IS NULL OR expected_back_at > started_at)),
  ADD CONSTRAINT fac_breakdown_repaired_whole CHECK (
    (repaired_at IS NULL AND action_taken IS NULL AND done_by_kind IS NULL AND done_by_staff_id IS NULL AND vendor_name IS NULL)
    OR (repaired_at IS NOT NULL AND action_taken IS NOT NULL AND (
         (done_by_kind = 'INTERNAL' AND done_by_staff_id IS NOT NULL AND vendor_name IS NULL)
         OR (done_by_kind = 'VENDOR' AND done_by_staff_id IS NULL AND vendor_name IS NOT NULL AND char_length(btrim(vendor_name)) >= 2)))),
  ADD CONSTRAINT fac_breakdown_one_source CHECK (request_id IS NULL OR calibration_id IS NULL);
-- One open breakdown per asset: the database, not the service, says so (a second one is 23505, which the service turns into breakdown_open).
CREATE UNIQUE INDEX fac_breakdown_one_open ON fac_breakdown (asset_id) WHERE repaired_at IS NULL;

-- 2. Audit and privileges. No DELETE anywhere. PM and calibration records are insert only; a breakdown moves from open to repaired (and an open one may change its expected back and description).
SELECT his_enable_audit('fac_pm_record', 'full');
SELECT his_enable_audit('fac_calibration', 'full');
SELECT his_enable_audit('fac_breakdown', 'full');
GRANT SELECT, INSERT ON fac_pm_record, fac_calibration, fac_breakdown TO his_app;
GRANT UPDATE (description, expected_back_at, repaired_at, action_taken, done_by_kind, done_by_staff_id, vendor_name, version) ON fac_breakdown TO his_app;
GRANT SELECT ON fac_pm_record, fac_calibration, fac_breakdown TO his_report;

-- 3. PM and calibration guards (HIS41): insert only, never for a retired asset, done on today or up to 30 days back, a calibration's valid-until is done on + the asset's interval (PASS) or none (FAIL).
CREATE FUNCTION fac_pm_record_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  st public.fac_asset_status;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'a maintenance record is never changed' USING ERRCODE = 'HIS41'; END IF;
  SELECT a.status INTO st FROM public.fac_asset a WHERE a.id = NEW.asset_id FOR SHARE;
  IF NOT FOUND OR st = 'RETIRED' THEN RAISE EXCEPTION 'a retired asset takes no maintenance' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.done_on > public.hospital_today() OR NEW.done_on < public.hospital_today() - 30 THEN
    RAISE EXCEPTION 'maintenance is done today or up to 30 days back' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_pm_record_guard() FROM PUBLIC;
CREATE TRIGGER fac_pm_record_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_pm_record FOR EACH ROW EXECUTE FUNCTION fac_pm_record_guard();

CREATE FUNCTION fac_calibration_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  a record;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'a calibration is never changed' USING ERRCODE = 'HIS41'; END IF;
  SELECT x.status, x.calibration_every_months AS every INTO a FROM public.fac_asset x WHERE x.id = NEW.asset_id FOR SHARE;
  IF NOT FOUND OR a.status = 'RETIRED' THEN RAISE EXCEPTION 'a retired asset takes no calibration' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.done_on > public.hospital_today() OR NEW.done_on < public.hospital_today() - 30 THEN
    RAISE EXCEPTION 'a calibration is done today or up to 30 days back' USING ERRCODE = 'HIS41';
  END IF;
  IF NEW.result = 'PASS' AND a.every IS NOT NULL THEN
    IF NEW.valid_until IS DISTINCT FROM (NEW.done_on + make_interval(months => a.every))::date THEN
      RAISE EXCEPTION 'a calibration is valid until its date plus the asset''s interval' USING ERRCODE = 'HIS41';
    END IF;
  ELSIF NEW.valid_until IS NOT NULL THEN
    RAISE EXCEPTION 'a failed calibration, or one of an asset with no interval, has no valid-until date' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_calibration_guard() FROM PUBLIC;
CREATE TRIGGER fac_calibration_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_calibration FOR EACH ROW EXECUTE FUNCTION fac_calibration_guard();

-- 4. The breakdown guard (HIS41). A breakdown is opened (never for a retired asset), starting now or up to 24 hours back (5 minutes of slack for the clock of the app server), never in the future;
-- its asset, start and source never change; an open one may change its expected back and description or be repaired once (not before it started, not in the future); a repaired one never changes;
-- every change bumps the version by one. One open per asset is the unique index; the asset's status follows the open breakdown (the deferred checks below).
CREATE FUNCTION fac_breakdown_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  st public.fac_asset_status;
  src_asset uuid;
  src_result text;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a breakdown is never deleted' USING ERRCODE = 'HIS41'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 0 OR NEW.repaired_at IS NOT NULL THEN RAISE EXCEPTION 'a breakdown is opened at version 0, not repaired' USING ERRCODE = 'HIS41'; END IF;
    SELECT a.status INTO st FROM public.fac_asset a WHERE a.id = NEW.asset_id FOR SHARE;
    IF NOT FOUND OR st = 'RETIRED' THEN RAISE EXCEPTION 'a retired asset takes no breakdown' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.started_at > now() OR NEW.started_at < now() - interval '24 hours 5 minutes' THEN
      RAISE EXCEPTION 'a breakdown starts now or up to 24 hours back' USING ERRCODE = 'HIS41';
    END IF;
    IF NEW.request_id IS NOT NULL THEN
      SELECT q.asset_id INTO src_asset FROM public.fac_request q WHERE q.id = NEW.request_id;
      IF src_asset IS DISTINCT FROM NEW.asset_id THEN RAISE EXCEPTION 'a breakdown reported by a request is of that request''s asset' USING ERRCODE = 'HIS41'; END IF;
    END IF;
    IF NEW.calibration_id IS NOT NULL THEN
      SELECT c.asset_id, c.result::text INTO src_asset, src_result FROM public.fac_calibration c WHERE c.id = NEW.calibration_id;
      IF src_asset IS DISTINCT FROM NEW.asset_id OR src_result IS DISTINCT FROM 'FAIL' THEN RAISE EXCEPTION 'a breakdown from a calibration is of its asset and a failed one' USING ERRCODE = 'HIS41'; END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.asset_id, NEW.started_at, NEW.request_id, NEW.calibration_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.asset_id, OLD.started_at, OLD.request_id, OLD.calibration_id, OLD.created_at) THEN
    RAISE EXCEPTION 'the asset, start and source of a breakdown never change' USING ERRCODE = 'HIS41';
  END IF;
  IF OLD.repaired_at IS NOT NULL THEN RAISE EXCEPTION 'a repaired breakdown does not change' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN RAISE EXCEPTION 'a breakdown change bumps the version by one' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.repaired_at IS NOT NULL THEN
    IF NEW.repaired_at > now() OR NEW.repaired_at < NEW.started_at THEN RAISE EXCEPTION 'repaired at is not before the start and not in the future' USING ERRCODE = 'HIS41'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_breakdown_guard() FROM PUBLIC;
CREATE TRIGGER fac_breakdown_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_breakdown FOR EACH ROW EXECUTE FUNCTION fac_breakdown_guard();

-- 5. The deferred checks (HIS41), at commit: an asset is OUT_OF_SERVICE exactly while it has an open breakdown (a retired asset has none), and the radiology machine linked to it has
-- out_of_service_since set exactly while that breakdown is open. Three triggers, because each fires on the table that changed; each function holds the whole check (no helper that his_app would
-- need EXECUTE on).
CREATE FUNCTION fac_breakdown_downtime_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  st public.fac_asset_status;
  is_open boolean;
BEGIN
  SELECT a.status INTO st FROM public.fac_asset a WHERE a.id = NEW.asset_id;
  is_open := EXISTS (SELECT 1 FROM public.fac_breakdown b WHERE b.asset_id = NEW.asset_id AND b.repaired_at IS NULL);
  IF (st = 'OUT_OF_SERVICE') IS DISTINCT FROM is_open THEN
    RAISE EXCEPTION 'an asset is out of service exactly while it has an open breakdown' USING ERRCODE = 'HIS41';
  END IF;
  IF EXISTS (SELECT 1 FROM public.rad_machine m WHERE m.asset_id = NEW.asset_id AND (m.out_of_service_since IS NOT NULL) IS DISTINCT FROM is_open) THEN
    RAISE EXCEPTION 'a machine is out of service exactly while its asset has an open breakdown' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION fac_breakdown_downtime_check() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER fac_breakdown_downtime_check AFTER INSERT OR UPDATE ON fac_breakdown DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fac_breakdown_downtime_check();

CREATE FUNCTION fac_asset_downtime_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  is_open boolean;
BEGIN
  is_open := EXISTS (SELECT 1 FROM public.fac_breakdown b WHERE b.asset_id = NEW.id AND b.repaired_at IS NULL);
  IF (NEW.status = 'OUT_OF_SERVICE') IS DISTINCT FROM is_open THEN
    RAISE EXCEPTION 'an asset is out of service exactly while it has an open breakdown' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION fac_asset_downtime_check() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER fac_asset_downtime_check AFTER UPDATE OF status ON fac_asset DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fac_asset_downtime_check();

CREATE FUNCTION rad_machine_downtime_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  is_open boolean;
BEGIN
  is_open := NEW.asset_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.fac_breakdown b WHERE b.asset_id = NEW.asset_id AND b.repaired_at IS NULL);
  IF (NEW.out_of_service_since IS NOT NULL) IS DISTINCT FROM is_open THEN
    RAISE EXCEPTION 'a machine is out of service exactly while its asset has an open breakdown' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION rad_machine_downtime_check() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER rad_machine_downtime_check AFTER INSERT OR UPDATE OF asset_id, out_of_service_since ON rad_machine DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION rad_machine_downtime_check();

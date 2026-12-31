-- Facilities (slice 32, Facilities 1 and 2): the priority limits and the asset register with its service contracts. Hand-written parts: the CHECKs, the expression
-- index on make and serial number, the guards (HIS41), audit and grants. The request, PM, calibration and breakdown tables come in later migrations of this slice.

-- CreateEnum
CREATE TYPE "fac_priority" AS ENUM ('CRITICAL', 'HIGH', 'NORMAL', 'LOW');

-- CreateEnum
CREATE TYPE "fac_asset_kind" AS ENUM ('BIOMEDICAL', 'FACILITY');

-- CreateEnum
CREATE TYPE "fac_criticality" AS ENUM ('LIFE_SUPPORT', 'HIGH', 'NORMAL');

-- CreateEnum
CREATE TYPE "fac_asset_status" AS ENUM ('IN_SERVICE', 'OUT_OF_SERVICE', 'RETIRED');

-- CreateEnum
CREATE TYPE "fac_contract_kind" AS ENUM ('WARRANTY', 'AMC', 'CMC');

-- CreateTable
CREATE TABLE "fac_priority_limit" (
    "priority" "fac_priority" NOT NULL,
    "assign_within_minutes" INTEGER NOT NULL,
    "done_within_minutes" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_priority_limit_pkey" PRIMARY KEY ("priority")
);

-- CreateTable
CREATE TABLE "fac_priority_limit_history" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "priority" "fac_priority" NOT NULL,
    "assign_within_minutes" INTEGER NOT NULL,
    "done_within_minutes" INTEGER NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_priority_limit_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_asset" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(12) NOT NULL,
    "kind" "fac_asset_kind" NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "category" VARCHAR(30) NOT NULL,
    "make" VARCHAR(80) NOT NULL,
    "model" VARCHAR(80),
    "serial_number" VARCHAR(80),
    "unit_id" UUID NOT NULL,
    "place" VARCHAR(120) NOT NULL,
    "criticality" "fac_criticality" NOT NULL DEFAULT 'NORMAL',
    "commissioned_on" DATE NOT NULL,
    "pm_every_months" INTEGER,
    "calibration_every_months" INTEGER,
    "status" "fac_asset_status" NOT NULL DEFAULT 'IN_SERVICE',
    "retired_on" DATE,
    "retired_reason" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_asset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_asset_contract" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "asset_id" UUID NOT NULL,
    "kind" "fac_contract_kind" NOT NULL,
    "vendor_id" UUID,
    "vendor_name" VARCHAR(120),
    "contract_number" VARCHAR(60),
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "notes" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_asset_contract_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fac_priority_limit_history_priority_effective_from_idx" ON "fac_priority_limit_history"("priority", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "fac_asset_code_key" ON "fac_asset"("code");

-- CreateIndex
CREATE INDEX "fac_asset_unit_id_idx" ON "fac_asset"("unit_id");

-- CreateIndex
CREATE INDEX "fac_asset_kind_status_idx" ON "fac_asset"("kind", "status");

-- CreateIndex
CREATE INDEX "fac_asset_contract_asset_id_idx" ON "fac_asset_contract"("asset_id");

-- CreateIndex
CREATE INDEX "fac_asset_contract_ends_on_idx" ON "fac_asset_contract"("ends_on");

-- AddForeignKey
ALTER TABLE "fac_asset" ADD CONSTRAINT "fac_asset_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_asset_contract" ADD CONSTRAINT "fac_asset_contract_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fac_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_asset_contract" ADD CONSTRAINT "fac_asset_contract_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 1. Shapes. The limits mirror shared LIMIT_MIN_MINUTES (1) .. LIMIT_MAX_MINUTES (43200); the category per kind mirrors shared ASSET_CATEGORIES (a test proves they agree).
ALTER TABLE fac_priority_limit
  ADD CONSTRAINT fac_priority_limit_range CHECK (assign_within_minutes BETWEEN 1 AND 43200 AND done_within_minutes BETWEEN 1 AND 43200),
  ADD CONSTRAINT fac_priority_limit_order CHECK (assign_within_minutes <= done_within_minutes);
ALTER TABLE fac_priority_limit_history
  ADD CONSTRAINT fac_priority_limit_history_range CHECK (assign_within_minutes BETWEEN 1 AND 43200 AND done_within_minutes BETWEEN 1 AND 43200),
  ADD CONSTRAINT fac_priority_limit_history_order CHECK (assign_within_minutes <= done_within_minutes),
  ADD CONSTRAINT fac_priority_limit_history_reason CHECK (reason IS NULL OR char_length(btrim(reason)) >= 10);
ALTER TABLE fac_asset
  ADD CONSTRAINT fac_asset_category_of_kind CHECK (
    (kind = 'BIOMEDICAL' AND category IN ('VENTILATOR', 'PATIENT_MONITOR', 'DEFIBRILLATOR', 'INFUSION_PUMP', 'SYRINGE_PUMP', 'ECG_MACHINE', 'X_RAY', 'CT', 'ULTRASOUND', 'LAB_ANALYSER', 'AUTOCLAVE', 'OTHER'))
    OR (kind = 'FACILITY' AND category IN ('AIR_CONDITIONER', 'GENERATOR', 'LIFT', 'UPS', 'MEDICAL_GAS', 'WATER_SYSTEM', 'OTHER'))),
  ADD CONSTRAINT fac_asset_code_shape CHECK ((kind = 'BIOMEDICAL' AND code ~ '^BME-[0-9]{5,}$') OR (kind = 'FACILITY' AND code ~ '^FAC-[0-9]{5,}$')),
  ADD CONSTRAINT fac_asset_text CHECK (char_length(btrim(name)) >= 2 AND char_length(btrim(make)) >= 1 AND char_length(btrim(place)) >= 3 AND (serial_number IS NULL OR char_length(btrim(serial_number)) >= 1)),
  ADD CONSTRAINT fac_asset_intervals CHECK ((pm_every_months IS NULL OR pm_every_months BETWEEN 1 AND 120) AND (calibration_every_months IS NULL OR calibration_every_months BETWEEN 1 AND 120)),
  ADD CONSTRAINT fac_asset_retired_whole CHECK ((status = 'RETIRED') = (retired_on IS NOT NULL AND retired_reason IS NOT NULL) AND (status = 'RETIRED' OR (retired_on IS NULL AND retired_reason IS NULL))),
  ADD CONSTRAINT fac_asset_retired_reason CHECK (retired_reason IS NULL OR char_length(btrim(retired_reason)) >= 10);
-- A serial number is unique per make (case and surrounding spaces ignored); an asset with none is not constrained.
CREATE UNIQUE INDEX fac_asset_make_serial_key ON fac_asset (lower(btrim(make)), lower(btrim(serial_number))) WHERE serial_number IS NOT NULL;
ALTER TABLE fac_asset_contract
  ADD CONSTRAINT fac_asset_contract_vendor_present CHECK (vendor_id IS NOT NULL OR (vendor_name IS NOT NULL AND char_length(btrim(vendor_name)) >= 2)),
  ADD CONSTRAINT fac_asset_contract_dates CHECK (ends_on >= starts_on);

-- 2. Audit and privileges. No DELETE anywhere. Limits and their history, assets and contracts are audited in full (a limit change and an asset move are what an inspector asks about).
SELECT his_enable_audit('fac_priority_limit', 'full');
SELECT his_enable_audit('fac_priority_limit_history', 'full');
SELECT his_enable_audit('fac_asset', 'full');
SELECT his_enable_audit('fac_asset_contract', 'full');
GRANT SELECT, INSERT ON fac_priority_limit, fac_priority_limit_history, fac_asset, fac_asset_contract TO his_app;
GRANT UPDATE (assign_within_minutes, done_within_minutes, version) ON fac_priority_limit TO his_app;
GRANT UPDATE (name, category, make, model, serial_number, unit_id, place, criticality, commissioned_on, pm_every_months, calibration_every_months, status, retired_on, retired_reason, version) ON fac_asset TO his_app;
GRANT UPDATE (kind, vendor_id, vendor_name, contract_number, starts_on, ends_on, notes, version) ON fac_asset_contract TO his_app;
GRANT SELECT ON fac_priority_limit, fac_priority_limit_history, fac_asset, fac_asset_contract TO his_report;

-- 3. The limit guard (HIS41). A change of a priority's limits always has its history row, written first in the same transaction (the row is what the request's limit in force is read from).
CREATE FUNCTION fac_priority_limit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.priority IS DISTINCT FROM OLD.priority OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'a priority is never changed' USING ERRCODE = 'HIS41';
    END IF;
    IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN RAISE EXCEPTION 'a limit change bumps the version by one' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.assign_within_minutes = OLD.assign_within_minutes AND NEW.done_within_minutes = OLD.done_within_minutes THEN
      RAISE EXCEPTION 'a limit change changes a limit' USING ERRCODE = 'HIS41';
    END IF;
  ELSIF NEW.version <> 0 THEN
    RAISE EXCEPTION 'a limit starts at version 0' USING ERRCODE = 'HIS41';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fac_priority_limit_history h
                  WHERE h.priority = NEW.priority AND h.assign_within_minutes = NEW.assign_within_minutes AND h.done_within_minutes = NEW.done_within_minutes AND h.effective_from = now()) THEN
    RAISE EXCEPTION 'a limit is kept with its history row' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_priority_limit_guard() FROM PUBLIC;
CREATE TRIGGER fac_priority_limit_guard BEFORE INSERT OR UPDATE ON fac_priority_limit FOR EACH ROW EXECUTE FUNCTION fac_priority_limit_guard();

CREATE FUNCTION fac_priority_limit_history_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'the history of the limits is never changed' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.effective_from IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a limit takes effect when it is written' USING ERRCODE = 'HIS41'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_priority_limit_history_guard() FROM PUBLIC;
CREATE TRIGGER fac_priority_limit_history_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_priority_limit_history FOR EACH ROW EXECUTE FUNCTION fac_priority_limit_history_guard();

-- 4. The asset guard (HIS41). An asset is made in service; the code, kind and creation never change; the status moves IN_SERVICE <-> OUT_OF_SERVICE (the breakdown code keeps it in step with
-- the open breakdown) or IN_SERVICE -> RETIRED once; a retired asset never changes again; every change bumps the version by one (the service takes the version it read).
CREATE FUNCTION fac_asset_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'IN_SERVICE' OR NEW.retired_on IS NOT NULL OR NEW.version <> 0 THEN RAISE EXCEPTION 'an asset is made in service' USING ERRCODE = 'HIS41'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.code IS DISTINCT FROM OLD.code OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'the code and kind of an asset never change' USING ERRCODE = 'HIS41';
  END IF;
  IF OLD.status = 'RETIRED' THEN RAISE EXCEPTION 'a retired asset does not change' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN RAISE EXCEPTION 'an asset change bumps the version by one' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.status = 'RETIRED' THEN
    IF OLD.status <> 'IN_SERVICE' THEN RAISE EXCEPTION 'only an asset in service is retired (an open breakdown comes first)' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.retired_on IS DISTINCT FROM public.hospital_today() THEN RAISE EXCEPTION 'an asset is retired today' USING ERRCODE = 'HIS41'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_asset_guard() FROM PUBLIC;
CREATE TRIGGER fac_asset_guard BEFORE INSERT OR UPDATE ON fac_asset FOR EACH ROW EXECUTE FUNCTION fac_asset_guard();

-- 5. The contract guard (HIS41): no contract is written for a retired asset, and a contract never moves to another asset.
CREATE FUNCTION fac_asset_contract_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  st public.fac_asset_status;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.asset_id IS DISTINCT FROM OLD.asset_id OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
    RAISE EXCEPTION 'a contract never moves to another asset' USING ERRCODE = 'HIS41';
  END IF;
  SELECT a.status INTO st FROM public.fac_asset a WHERE a.id = NEW.asset_id;
  IF st = 'RETIRED' THEN RAISE EXCEPTION 'a retired asset takes no contract' USING ERRCODE = 'HIS41'; END IF;
  IF TG_OP = 'UPDATE' AND NEW.version IS DISTINCT FROM OLD.version + 1 THEN RAISE EXCEPTION 'a contract change bumps the version by one' USING ERRCODE = 'HIS41'; END IF;
  IF TG_OP = 'INSERT' AND NEW.version <> 0 THEN RAISE EXCEPTION 'a contract starts at version 0' USING ERRCODE = 'HIS41'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_asset_contract_guard() FROM PUBLIC;
CREATE TRIGGER fac_asset_contract_guard BEFORE INSERT OR UPDATE ON fac_asset_contract FOR EACH ROW EXECUTE FUNCTION fac_asset_contract_guard();

-- Slice 27 (billing 1 and 4, E2 and E3): packages and the payer at admission. The package master (package, versions, inclusions, one price per payer list per
-- day), the proposals behind each change (a payer change, a package change, an attach or a remove: each row is the subject of one approval request), the package
-- on an admission, and the bill's package columns. Guard SQLSTATE HIS35. This migration holds the tables, shapes, audit, grants and the table guards; the
-- payer-change guards on admission and encounter come in 20261223101000, the coverage function and the bill guards in 20261223102000.
-- Generated DDL first (prisma migrate diff), then the hand-written SQL.

-- AlterTable
ALTER TABLE "ip_bill" ADD COLUMN     "admission_package_id" UUID,
ADD COLUMN     "covered_paise" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "package_price_paise" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "package_snapshot" JSONB;

-- AlterTable
ALTER TABLE "ip_bill_line" ADD COLUMN     "covered_paise" BIGINT NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "billing_package" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(24) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "description" VARCHAR(500),
    "status" VARCHAR(8) NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "billing_package_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_package_version" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "package_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "valid_from" DATE NOT NULL,
    "bed_days" INTEGER NOT NULL,
    "bed_class" VARCHAR(12) NOT NULL,
    "exclusions_note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "billing_package_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_package_inclusion" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version_id" UUID NOT NULL,
    "kind" VARCHAR(9) NOT NULL,
    "service_id" UUID,
    "category" VARCHAR(14),
    "limit_value" BIGINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "billing_package_inclusion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_package_price" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "package_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "price_paise" BIGINT NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "billing_package_price_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_package_change" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "op" VARCHAR(18) NOT NULL,
    "package_id" UUID,
    "code" VARCHAR(24),
    "package_version" INTEGER,
    "body" JSONB NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "status" VARCHAR(9) NOT NULL DEFAULT 'PENDING',
    "decided_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "billing_package_change_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_payer_change" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "from_price_list_id" UUID NOT NULL,
    "to_price_list_id" UUID NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "status" VARCHAR(9) NOT NULL DEFAULT 'PENDING',
    "decided_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_payer_change_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_admission_package" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "package_version_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "price_paise" BIGINT NOT NULL,
    "status" VARCHAR(8) NOT NULL DEFAULT 'PENDING',
    "reason" VARCHAR(300) NOT NULL,
    "activated_at" TIMESTAMPTZ(6),
    "ended_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_admission_package_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_package_change" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "operation" VARCHAR(6) NOT NULL,
    "admission_package_id" UUID NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "status" VARCHAR(9) NOT NULL DEFAULT 'PENDING',
    "decided_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_package_change_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_package_code_key" ON "billing_package"("code");

-- CreateIndex
CREATE INDEX "billing_package_version_package_id_valid_from_idx" ON "billing_package_version"("package_id", "valid_from");

-- CreateIndex
CREATE UNIQUE INDEX "billing_package_version_package_id_version_no_key" ON "billing_package_version"("package_id", "version_no");

-- CreateIndex
CREATE INDEX "billing_package_inclusion_version_id_idx" ON "billing_package_inclusion"("version_id");

-- CreateIndex
CREATE INDEX "billing_package_inclusion_service_id_idx" ON "billing_package_inclusion"("service_id");

-- CreateIndex
CREATE INDEX "billing_package_price_package_id_price_list_id_valid_from_idx" ON "billing_package_price"("package_id", "price_list_id", "valid_from");

-- CreateIndex
CREATE INDEX "billing_package_price_price_list_id_idx" ON "billing_package_price"("price_list_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_package_change_one_pending" ON "billing_package_change"("package_id") WHERE ((status)::text = 'PENDING'::text);

-- CreateIndex
CREATE UNIQUE INDEX "billing_package_change_one_pending_code" ON "billing_package_change"("code") WHERE (((status)::text = 'PENDING'::text) AND (code IS NOT NULL));

-- CreateIndex
CREATE INDEX "ip_payer_change_patient_id_idx" ON "ip_payer_change"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "ip_payer_change_one_pending" ON "ip_payer_change"("admission_id") WHERE ((status)::text = 'PENDING'::text);

-- CreateIndex
CREATE INDEX "ip_admission_package_patient_id_idx" ON "ip_admission_package"("patient_id");

-- CreateIndex
CREATE INDEX "ip_admission_package_package_id_idx" ON "ip_admission_package"("package_id");

-- CreateIndex
CREATE INDEX "ip_admission_package_package_version_id_idx" ON "ip_admission_package"("package_version_id");

-- CreateIndex
CREATE INDEX "ip_admission_package_price_list_id_idx" ON "ip_admission_package"("price_list_id");

-- CreateIndex
CREATE UNIQUE INDEX "ip_admission_package_one_live" ON "ip_admission_package"("admission_id") WHERE ((status)::text = ANY ((ARRAY['PENDING'::character varying, 'ACTIVE'::character varying])::text[]));

-- CreateIndex
CREATE INDEX "ip_package_change_admission_package_id_idx" ON "ip_package_change"("admission_package_id");

-- CreateIndex
CREATE INDEX "ip_package_change_patient_id_idx" ON "ip_package_change"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "ip_package_change_one_pending" ON "ip_package_change"("admission_id") WHERE ((status)::text = 'PENDING'::text);

-- CreateIndex
CREATE INDEX "ip_bill_admission_package_id_idx" ON "ip_bill"("admission_package_id");

-- AddForeignKey
ALTER TABLE "ip_bill" ADD CONSTRAINT "ip_bill_admission_package_id_fkey" FOREIGN KEY ("admission_package_id") REFERENCES "ip_admission_package"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_package_version" ADD CONSTRAINT "billing_package_version_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "billing_package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_package_inclusion" ADD CONSTRAINT "billing_package_inclusion_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "billing_package_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_package_inclusion" ADD CONSTRAINT "billing_package_inclusion_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "billable_service"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_package_price" ADD CONSTRAINT "billing_package_price_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "billing_package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_package_price" ADD CONSTRAINT "billing_package_price_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_package_change" ADD CONSTRAINT "billing_package_change_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "billing_package"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_payer_change" ADD CONSTRAINT "ip_payer_change_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_payer_change" ADD CONSTRAINT "ip_payer_change_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_payer_change" ADD CONSTRAINT "ip_payer_change_from_price_list_id_fkey" FOREIGN KEY ("from_price_list_id") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_payer_change" ADD CONSTRAINT "ip_payer_change_to_price_list_id_fkey" FOREIGN KEY ("to_price_list_id") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_admission_package" ADD CONSTRAINT "ip_admission_package_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_admission_package" ADD CONSTRAINT "ip_admission_package_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_admission_package" ADD CONSTRAINT "ip_admission_package_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "billing_package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_admission_package" ADD CONSTRAINT "ip_admission_package_package_version_id_fkey" FOREIGN KEY ("package_version_id") REFERENCES "billing_package_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_admission_package" ADD CONSTRAINT "ip_admission_package_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_package_change" ADD CONSTRAINT "ip_package_change_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_package_change" ADD CONSTRAINT "ip_package_change_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_package_change" ADD CONSTRAINT "ip_package_change_admission_package_id_fkey" FOREIGN KEY ("admission_package_id") REFERENCES "ip_admission_package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- =====================================================================
-- Hand-written SQL: shapes, exclusion constraints, audit, grants and the guards (HIS35).
-- =====================================================================
ALTER TABLE billing_package
  ADD CONSTRAINT billing_package_shape CHECK (
    code ~ '^[A-Z][A-Z0-9_-]{1,23}$' AND status IN ('ACTIVE', 'INACTIVE') AND version >= 0
    AND his_is_clean_text(name) AND name !~ '  ' AND name ~ '^[A-Za-z0-9]' AND char_length(name) BETWEEN 3 AND 80
    AND (description IS NULL OR (his_is_clean_text(description) AND char_length(description) BETWEEN 1 AND 500)));

ALTER TABLE billing_package_version
  ADD CONSTRAINT billing_package_version_shape CHECK (
    version_no BETWEEN 1 AND 1000 AND bed_days BETWEEN 1 AND 60
    AND bed_class IN ('GENERAL', 'SEMI_PRIVATE', 'PRIVATE', 'HDU', 'ICU')
    AND (exclusions_note IS NULL OR (his_is_clean_text(exclusions_note) AND char_length(exclusions_note) BETWEEN 1 AND 500)));

ALTER TABLE billing_package_inclusion
  ADD CONSTRAINT billing_package_inclusion_shape CHECK (
    (kind = 'SERVICE' AND service_id IS NOT NULL AND category IS NULL AND (limit_value IS NULL OR limit_value BETWEEN 1 AND 999))
    OR (kind = 'CATEGORY' AND service_id IS NULL AND category IN ('CONSULTATION', 'INVESTIGATION', 'PROCEDURE', 'ACCOMMODATION', 'OTHER') AND (limit_value IS NULL OR limit_value BETWEEN 1 AND 1000000000))
    OR (kind = 'MEDICINES' AND service_id IS NULL AND category IS NULL AND (limit_value IS NULL OR limit_value BETWEEN 1 AND 1000000000))
    OR (kind = 'BED_DAYS' AND service_id IS NULL AND category IS NULL AND limit_value BETWEEN 1 AND 60)),
  -- One inclusion per service, per category, per kind in a version (a null part is the nil uuid or the empty text, so two MEDICINES rows clash too).
  ADD CONSTRAINT billing_package_inclusion_no_duplicate EXCLUDE USING gist (
    version_id WITH =, kind WITH =,
    (coalesce(service_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
    (coalesce(category, '')) WITH =);

ALTER TABLE billing_package_price
  ADD CONSTRAINT billing_package_price_amount CHECK (price_paise BETWEEN 1 AND 1000000000),
  ADD CONSTRAINT billing_package_price_valid_order CHECK (valid_to IS NULL OR valid_to >= valid_from),
  -- No backdating (created_at is stamped before CHECKs run), as a tariff.
  ADD CONSTRAINT billing_package_price_valid_from_not_past CHECK (valid_from >= hospital_date(created_at)),
  -- One price per (package, list) on any day: the range is closed at both ends (valid_to is the last day), an open end is unbounded.
  ADD CONSTRAINT billing_package_price_no_overlap EXCLUDE USING gist (
    package_id WITH =, price_list_id WITH =, daterange(valid_from, valid_to, '[]') WITH &&);

ALTER TABLE billing_package_change
  ADD CONSTRAINT billing_package_change_shape CHECK (
    status IN ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN') AND version >= 0
    AND his_is_clean_text(reason) AND char_length(reason) BETWEEN 20 AND 300
    AND ((op = 'PACKAGE_CREATE' AND package_id IS NULL AND code ~ '^[A-Z][A-Z0-9_-]{1,23}$' AND package_version IS NULL)
      OR (op IN ('VERSION_ADD', 'PRICE_SET', 'PACKAGE_DEACTIVATE') AND package_id IS NOT NULL AND code IS NULL AND package_version >= 0))
    AND (status = 'PENDING') = (decided_at IS NULL));

ALTER TABLE ip_payer_change
  ADD CONSTRAINT ip_payer_change_shape CHECK (
    status IN ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN') AND version >= 0 AND from_price_list_id <> to_price_list_id
    AND his_is_clean_text(reason) AND char_length(reason) BETWEEN 20 AND 300
    AND (status = 'PENDING') = (decided_at IS NULL));

ALTER TABLE ip_admission_package
  ADD CONSTRAINT ip_admission_package_shape CHECK (
    status IN ('PENDING', 'ACTIVE', 'REMOVED', 'REJECTED') AND version >= 0 AND price_paise BETWEEN 1 AND 1000000000
    AND his_is_clean_text(reason) AND char_length(reason) BETWEEN 20 AND 300
    AND ((status IN ('PENDING', 'REJECTED') AND activated_at IS NULL AND ended_at IS NULL)
      OR (status = 'ACTIVE' AND activated_at IS NOT NULL AND ended_at IS NULL)
      OR (status = 'REMOVED' AND activated_at IS NOT NULL AND ended_at IS NOT NULL)));

ALTER TABLE ip_package_change
  ADD CONSTRAINT ip_package_change_shape CHECK (
    status IN ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN') AND operation IN ('ATTACH', 'REMOVE') AND version >= 0
    AND his_is_clean_text(reason) AND char_length(reason) BETWEEN 20 AND 300
    AND (status = 'PENDING') = (decided_at IS NULL));

SELECT his_enable_audit('billing_package', 'full');
SELECT his_enable_audit('billing_package_version', 'full');
SELECT his_enable_audit('billing_package_inclusion', 'full');
SELECT his_enable_audit('billing_package_price', 'full');
SELECT his_enable_audit('billing_package_change', 'full');
SELECT his_enable_audit('ip_payer_change', 'full');
SELECT his_enable_audit('ip_admission_package', 'full');
SELECT his_enable_audit('ip_package_change', 'full');

REVOKE ALL ON billing_package, billing_package_version, billing_package_inclusion, billing_package_price, billing_package_change, ip_payer_change, ip_admission_package, ip_package_change
  FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON billing_package, billing_package_version, billing_package_inclusion, billing_package_price, billing_package_change, ip_payer_change, ip_admission_package, ip_package_change TO his_app;
-- Never DELETE. A package changes only by an approved change (status and version); a price only has its end date set; a proposal only by the decision on it
-- (the guards stamp decided_at, activated_at and ended_at); a version and an inclusion never change.
GRANT UPDATE (status, version) ON billing_package, billing_package_change, ip_payer_change, ip_admission_package, ip_package_change TO his_app;
GRANT UPDATE (valid_to) ON billing_package_price TO his_app;

-- ---- The guards. Every write of the master and of an admission's package needs an APPROVED proposal decided in this very transaction (decided_at = now(): the
-- approvals engine runs the kind's apply in the approver's transaction), so no other path can write them.
CREATE FUNCTION billing_package_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 0 OR NEW.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'a new package is active, at version 0' USING ERRCODE = 'HIS35';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.billing_package_change c WHERE c.op = 'PACKAGE_CREATE' AND c.code = NEW.code AND c.status = 'APPROVED' AND c.decided_at = now()) THEN
      RAISE EXCEPTION 'a package is created by an approved package change' USING ERRCODE = 'HIS35';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'only the status and version of a package change' USING ERRCODE = 'HIS35';
  END IF;
  IF NEW.version <> OLD.version + 1 OR (NEW.status <> OLD.status AND NOT (OLD.status = 'ACTIVE' AND NEW.status = 'INACTIVE')) THEN
    RAISE EXCEPTION 'a package moves its version by one, and is only ever deactivated' USING ERRCODE = 'HIS35';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.billing_package_change c
                  WHERE c.package_id = NEW.id AND c.status = 'APPROVED' AND c.decided_at = now() AND c.package_version = OLD.version
                    AND ((c.op IN ('VERSION_ADD', 'PRICE_SET') AND NEW.status = OLD.status) OR (c.op = 'PACKAGE_DEACTIVATE' AND NEW.status = 'INACTIVE'))) THEN
    RAISE EXCEPTION 'a package changes by an approved package change that saw its current version' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing_package_guard() FROM PUBLIC;
CREATE TRIGGER billing_package_guard BEFORE INSERT OR UPDATE ON billing_package FOR EACH ROW EXECUTE FUNCTION billing_package_guard();

-- A version: written once, by an approved VERSION_ADD of its package or the PACKAGE_CREATE of its code, numbered one after the last.
CREATE FUNCTION billing_package_version_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  last_no integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a package version never changes: a new version is a new row' USING ERRCODE = 'HIS35';
  END IF;
  SELECT coalesce(max(v.version_no), 0) INTO last_no FROM public.billing_package_version v WHERE v.package_id = NEW.package_id;
  IF NEW.version_no <> last_no + 1 THEN
    RAISE EXCEPTION 'a package version is numbered one after the last' USING ERRCODE = 'HIS35';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.billing_package_change c
                  WHERE c.status = 'APPROVED' AND c.decided_at = now()
                    AND ((c.op = 'VERSION_ADD' AND c.package_id = NEW.package_id)
                      OR (c.op = 'PACKAGE_CREATE' AND last_no = 0 AND c.code = (SELECT p.code FROM public.billing_package p WHERE p.id = NEW.package_id)))) THEN
    RAISE EXCEPTION 'a package version is written by an approved package change' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing_package_version_guard() FROM PUBLIC;
CREATE TRIGGER billing_package_version_guard BEFORE INSERT OR UPDATE ON billing_package_version FOR EACH ROW EXECUTE FUNCTION billing_package_version_guard();

-- An inclusion: written with its version (in the transaction that wrote the version), never changed. The bed-days inclusion says the version's bed days.
CREATE FUNCTION billing_package_inclusion_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a package inclusion never changes' USING ERRCODE = 'HIS35';
  END IF;
  SELECT x.created_at, x.bed_days INTO v FROM public.billing_package_version x WHERE x.id = NEW.version_id;
  IF NOT FOUND OR v.created_at <> now() THEN
    RAISE EXCEPTION 'the inclusions of a package version are written with the version' USING ERRCODE = 'HIS35';
  END IF;
  IF NEW.kind = 'BED_DAYS' AND NEW.limit_value <> v.bed_days THEN
    RAISE EXCEPTION 'the bed-days inclusion is the version''s bed days' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing_package_inclusion_guard() FROM PUBLIC;
CREATE TRIGGER billing_package_inclusion_guard BEFORE INSERT OR UPDATE ON billing_package_inclusion FOR EACH ROW EXECUTE FUNCTION billing_package_inclusion_guard();

-- A price: written, or ended once (valid_to), by an approved PRICE_SET of its package.
CREATE FUNCTION billing_package_price_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.valid_to IS NOT NULL OR NEW.valid_to IS NULL OR (to_jsonb(NEW) - ARRAY['valid_to', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['valid_to', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a package price changes only by getting its end date, once' USING ERRCODE = 'HIS35';
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.billing_package_change c WHERE c.op = 'PRICE_SET' AND c.package_id = NEW.package_id AND c.status = 'APPROVED' AND c.decided_at = now()) THEN
    RAISE EXCEPTION 'a package price is written by an approved package change' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing_package_price_guard() FROM PUBLIC;
CREATE TRIGGER billing_package_price_guard BEFORE INSERT OR UPDATE ON billing_package_price FOR EACH ROW EXECUTE FUNCTION billing_package_price_guard();

-- The four proposal tables share their shape: a new row is PENDING; a decision moves PENDING to APPROVED, REJECTED or WITHDRAWN, as the approval request says, and
-- stamps decided_at; nothing else about the row changes.
CREATE FUNCTION billing_package_change_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  pkg record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'PENDING' OR NEW.status = 'PENDING' THEN
      RAISE EXCEPTION 'a decided package change is frozen' USING ERRCODE = 'HIS35';
    END IF;
    IF NEW.version <> OLD.version + 1 OR (to_jsonb(NEW) - ARRAY['status', 'version', 'decided_at', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'decided_at', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a decision changes only the status of a package change' USING ERRCODE = 'HIS35';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.kind = 'billing.package_change' AND a.subject_id = NEW.id AND a.status::text = NEW.status) THEN
      RAISE EXCEPTION 'a package change is decided as its approval request says' USING ERRCODE = 'HIS35';
    END IF;
    NEW.decided_at := now();
    RETURN NEW;
  END IF;
  IF NEW.status <> 'PENDING' OR NEW.version <> 0 OR NEW.decided_at IS NOT NULL THEN
    RAISE EXCEPTION 'a new package change is pending' USING ERRCODE = 'HIS35';
  END IF;
  IF NEW.op = 'PACKAGE_CREATE' AND EXISTS (SELECT 1 FROM public.billing_package p WHERE p.code = NEW.code) THEN
    RAISE EXCEPTION 'that package code is in use' USING ERRCODE = 'HIS35';
  END IF;
  IF NEW.op <> 'PACKAGE_CREATE' THEN
    SELECT p.version INTO pkg FROM public.billing_package p WHERE p.id = NEW.package_id;
    IF NOT FOUND OR pkg.version <> NEW.package_version THEN
      RAISE EXCEPTION 'a package change is proposed on the current version of its package' USING ERRCODE = 'HIS35';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing_package_change_guard() FROM PUBLIC;
CREATE TRIGGER billing_package_change_guard BEFORE INSERT OR UPDATE ON billing_package_change FOR EACH ROW EXECUTE FUNCTION billing_package_change_guard();

CREATE FUNCTION ip_payer_change_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'PENDING' OR NEW.status = 'PENDING' THEN
      RAISE EXCEPTION 'a decided payer change is frozen' USING ERRCODE = 'HIS35';
    END IF;
    IF NEW.version <> OLD.version + 1 OR (to_jsonb(NEW) - ARRAY['status', 'version', 'decided_at', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'decided_at', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a decision changes only the status of a payer change' USING ERRCODE = 'HIS35';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.kind = 'billing.payer_change' AND a.subject_id = NEW.id AND a.status::text = NEW.status) THEN
      RAISE EXCEPTION 'a payer change is decided as its approval request says' USING ERRCODE = 'HIS35';
    END IF;
    NEW.decided_at := now();
    RETURN NEW;
  END IF;
  IF NEW.status <> 'PENDING' OR NEW.version <> 0 OR NEW.decided_at IS NOT NULL THEN
    RAISE EXCEPTION 'a new payer change is pending' USING ERRCODE = 'HIS35';
  END IF;
  SELECT a.patient_id, a.status::text AS status, e.price_list_id, e.id AS encounter_id INTO adm
    FROM public.admission a JOIN public.encounter e ON e.id = a.encounter_id WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.patient_id <> NEW.patient_id OR adm.price_list_id <> NEW.from_price_list_id THEN
    RAISE EXCEPTION 'a payer change is from the payer the admission has now' USING ERRCODE = 'HIS35';
  END IF;
  IF adm.status NOT IN ('STARTED', 'ALLOTTED', 'IN_WARD')
     OR EXISTS (SELECT 1 FROM public.charge c WHERE c.encounter_id = adm.encounter_id)
     OR EXISTS (SELECT 1 FROM public.charge_exception x WHERE x.encounter_id = adm.encounter_id)
     OR EXISTS (SELECT 1 FROM public.ip_bill b WHERE b.admission_id = NEW.admission_id) THEN
    RAISE EXCEPTION 'the payer changes only before the first charge or bill' USING ERRCODE = 'HIS35';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.price_list p WHERE p.id = NEW.to_price_list_id AND p.active) THEN
    RAISE EXCEPTION 'a payer change is to an active payer' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_payer_change_guard() FROM PUBLIC;
CREATE TRIGGER ip_payer_change_guard BEFORE INSERT OR UPDATE ON ip_payer_change FOR EACH ROW EXECUTE FUNCTION ip_payer_change_guard();

-- The package on an admission. Insert: PENDING, for a live admission (not ended, no gate pass), of the admission's payer, the package's version in force on the
-- admission date and the payer's price in force that day (no cash fallback). Update: only by the decision on its ip_package_change.
CREATE FUNCTION ip_admission_package_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  on_date date;
  pkg_status text;
  chg record;
BEGIN
  SELECT a.patient_id, a.status::text AS status, e.price_list_id, public.hospital_date(a.started_at) AS admitted_on INTO adm
    FROM public.admission a JOIN public.encounter e ON e.id = a.encounter_id WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a package is of an admission''s patient' USING ERRCODE = 'HIS35';
  END IF;
  on_date := adm.admitted_on;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PENDING' OR NEW.version <> 0 OR NEW.activated_at IS NOT NULL OR NEW.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new admission package is pending' USING ERRCODE = 'HIS35';
    END IF;
    IF adm.status NOT IN ('STARTED', 'ALLOTTED', 'IN_WARD') OR public.ip_gate_pass_issued(NEW.admission_id) THEN
      RAISE EXCEPTION 'a package is attached to an admission that is not ended and has no gate pass' USING ERRCODE = 'HIS35';
    END IF;
    IF adm.price_list_id <> NEW.price_list_id THEN
      RAISE EXCEPTION 'a package is priced on the admission''s payer' USING ERRCODE = 'HIS35';
    END IF;
    SELECT p.status INTO pkg_status FROM public.billing_package p WHERE p.id = NEW.package_id;
    IF pkg_status IS DISTINCT FROM 'ACTIVE' THEN
      RAISE EXCEPTION 'only an active package is attached' USING ERRCODE = 'HIS35';
    END IF;
    IF NEW.package_version_id IS DISTINCT FROM (SELECT v.id FROM public.billing_package_version v WHERE v.package_id = NEW.package_id AND v.valid_from <= on_date ORDER BY v.version_no DESC LIMIT 1) THEN
      RAISE EXCEPTION 'the package version attached is the one in force on the admission date' USING ERRCODE = 'HIS35';
    END IF;
    IF NEW.price_paise IS DISTINCT FROM (SELECT p.price_paise FROM public.billing_package_price p
                                          WHERE p.package_id = NEW.package_id AND p.price_list_id = NEW.price_list_id AND p.valid_from <= on_date AND (p.valid_to IS NULL OR p.valid_to >= on_date)) THEN
      RAISE EXCEPTION 'the package price is the payer''s price in force on the admission date' USING ERRCODE = 'HIS35';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'activated_at', 'ended_at', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'activated_at', 'ended_at', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'what an admission package is never changes' USING ERRCODE = 'HIS35';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of an admission package moves its version by one' USING ERRCODE = 'HIS35';
  END IF;
  NEW.activated_at := OLD.activated_at;
  NEW.ended_at := OLD.ended_at;
  IF OLD.status = 'PENDING' AND NEW.status IN ('ACTIVE', 'REJECTED') THEN
    SELECT c.status INTO chg FROM public.ip_package_change c WHERE c.admission_package_id = NEW.id AND c.operation = 'ATTACH' AND c.decided_at = now();
    IF NOT FOUND OR (NEW.status = 'ACTIVE' AND chg.status <> 'APPROVED') OR (NEW.status = 'REJECTED' AND chg.status NOT IN ('REJECTED', 'WITHDRAWN')) THEN
      RAISE EXCEPTION 'an admission package follows the decision on its attach proposal' USING ERRCODE = 'HIS35';
    END IF;
    IF NEW.status = 'ACTIVE' THEN
      IF adm.status NOT IN ('STARTED', 'ALLOTTED', 'IN_WARD') OR public.ip_gate_pass_issued(NEW.admission_id) THEN
        RAISE EXCEPTION 'a package is attached to an admission that is not ended and has no gate pass' USING ERRCODE = 'HIS35';
      END IF;
      NEW.activated_at := now();
    END IF;
  ELSIF OLD.status = 'ACTIVE' AND NEW.status = 'REMOVED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.ip_package_change c WHERE c.admission_package_id = NEW.id AND c.operation = 'REMOVE' AND c.status = 'APPROVED' AND c.decided_at = now()) THEN
      RAISE EXCEPTION 'a package is removed by an approved remove proposal' USING ERRCODE = 'HIS35';
    END IF;
    IF adm.status NOT IN ('STARTED', 'ALLOTTED', 'IN_WARD') OR public.ip_gate_pass_issued(NEW.admission_id) THEN
      RAISE EXCEPTION 'a package is removed from an admission that is not ended and has no gate pass' USING ERRCODE = 'HIS35';
    END IF;
    NEW.ended_at := now();
  ELSE
    RAISE EXCEPTION 'this change of an admission package is not allowed' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_admission_package_guard() FROM PUBLIC;
CREATE TRIGGER ip_admission_package_guard BEFORE INSERT OR UPDATE ON ip_admission_package FOR EACH ROW EXECUTE FUNCTION ip_admission_package_guard();

CREATE FUNCTION ip_package_change_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  ap record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'PENDING' OR NEW.status = 'PENDING' THEN
      RAISE EXCEPTION 'a decided package proposal is frozen' USING ERRCODE = 'HIS35';
    END IF;
    IF NEW.version <> OLD.version + 1 OR (to_jsonb(NEW) - ARRAY['status', 'version', 'decided_at', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'decided_at', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a decision changes only the status of a package proposal' USING ERRCODE = 'HIS35';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.kind = 'billing.package_attach' AND a.subject_id = NEW.id AND a.status::text = NEW.status) THEN
      RAISE EXCEPTION 'a package proposal is decided as its approval request says' USING ERRCODE = 'HIS35';
    END IF;
    NEW.decided_at := now();
    RETURN NEW;
  END IF;
  IF NEW.status <> 'PENDING' OR NEW.version <> 0 OR NEW.decided_at IS NOT NULL THEN
    RAISE EXCEPTION 'a new package proposal is pending' USING ERRCODE = 'HIS35';
  END IF;
  SELECT p.admission_id, p.patient_id, p.status INTO ap FROM public.ip_admission_package p WHERE p.id = NEW.admission_package_id;
  IF NOT FOUND OR ap.admission_id <> NEW.admission_id OR ap.patient_id <> NEW.patient_id
     OR (NEW.operation = 'ATTACH' AND ap.status <> 'PENDING') OR (NEW.operation = 'REMOVE' AND ap.status <> 'ACTIVE') THEN
    RAISE EXCEPTION 'an attach is of a pending admission package, a remove of an active one' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_package_change_guard() FROM PUBLIC;
CREATE TRIGGER ip_package_change_guard BEFORE INSERT OR UPDATE ON ip_package_change FOR EACH ROW EXECUTE FUNCTION ip_package_change_guard();

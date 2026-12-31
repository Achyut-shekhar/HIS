-- Slice 28: the tables of Billing's controls (approval limits, limit changes, inpatient concessions). The rules, guards and functions follow in the next migrations.

-- AlterTable
ALTER TABLE "ip_bill" ADD COLUMN     "concessions_paise" BIGINT NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ip_bill_line" ADD COLUMN     "concession_id" UUID,
ALTER COLUMN "kind" SET DATA TYPE VARCHAR(10);

-- CreateTable
CREATE TABLE "billing_approval_limit" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "role_code" VARCHAR(40) NOT NULL,
    "scope" VARCHAR(10) NOT NULL,
    "max_paise" BIGINT,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "change_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "billing_approval_limit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_limit_change" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "role_code" VARCHAR(40) NOT NULL,
    "scope" VARCHAR(10) NOT NULL,
    "max_paise" BIGINT,
    "reason" VARCHAR(300) NOT NULL,
    "status" VARCHAR(9) NOT NULL DEFAULT 'PENDING',
    "decided_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "billing_limit_change_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_concession" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "amount_paise" BIGINT NOT NULL,
    "reason_code" VARCHAR(24) NOT NULL,
    "note" VARCHAR(300),
    "status" VARCHAR(9) NOT NULL DEFAULT 'PENDING',
    "decided_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_concession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_approval_limit_change_id_key" ON "billing_approval_limit"("change_id");

-- CreateIndex
CREATE INDEX "billing_approval_limit_role_code_scope_idx" ON "billing_approval_limit"("role_code", "scope");

-- CreateIndex
CREATE INDEX "ip_concession_admission_id_status_idx" ON "ip_concession"("admission_id", "status");

-- CreateIndex
CREATE INDEX "ip_concession_patient_id_idx" ON "ip_concession"("patient_id");

-- CreateIndex
CREATE INDEX "ip_concession_encounter_id_idx" ON "ip_concession"("encounter_id");

-- CreateIndex
CREATE INDEX "ip_concession_reason_code_idx" ON "ip_concession"("reason_code");

-- CreateIndex
CREATE UNIQUE INDEX "ip_concession_one_pending" ON "ip_concession"("admission_id") WHERE ((status)::text = 'PENDING'::text);

-- CreateIndex
CREATE INDEX "ip_bill_line_concession_id_idx" ON "ip_bill_line"("concession_id");

-- AddForeignKey
ALTER TABLE "ip_bill_line" ADD CONSTRAINT "ip_bill_line_concession_id_fkey" FOREIGN KEY ("concession_id") REFERENCES "ip_concession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_approval_limit" ADD CONSTRAINT "billing_approval_limit_change_id_fkey" FOREIGN KEY ("change_id") REFERENCES "billing_limit_change"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_concession" ADD CONSTRAINT "ip_concession_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_concession" ADD CONSTRAINT "ip_concession_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_concession" ADD CONSTRAINT "ip_concession_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_concession" ADD CONSTRAINT "ip_concession_reason_code_fkey" FOREIGN KEY ("reason_code") REFERENCES "billing_discount_reason"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- Shapes
ALTER TABLE billing_approval_limit
  ADD CONSTRAINT billing_approval_limit_shape CHECK (
    role_code ~ '^[a-z][a-z0-9_]{1,39}$' AND scope IN ('DISCOUNT', 'CONCESSION', 'WRITE_OFF')
    AND (max_paise IS NULL OR max_paise BETWEEN 1 AND 10000000000)
    AND (valid_to IS NULL OR valid_to >= valid_from - 1)),
  -- one limit at a time for one role and scope (the dates are inclusive: a limit ended on a day is gone the next day)
  ADD CONSTRAINT billing_approval_limit_one_at_a_time EXCLUDE USING gist (
    role_code WITH =, scope WITH =, daterange(valid_from, coalesce(valid_to + 1, 'infinity'::date), '[)') WITH &&);

ALTER TABLE billing_limit_change
  ADD CONSTRAINT billing_limit_change_shape CHECK (
    role_code ~ '^[a-z][a-z0-9_]{1,39}$' AND scope IN ('DISCOUNT', 'CONCESSION', 'WRITE_OFF')
    AND (max_paise IS NULL OR max_paise BETWEEN 1 AND 10000000000)
    AND status IN ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN') AND version >= 0
    AND his_is_clean_text(reason) AND char_length(btrim(reason)) BETWEEN 20 AND 300
    AND (status = 'PENDING') = (decided_at IS NULL));
CREATE UNIQUE INDEX billing_limit_change_one_pending ON billing_limit_change (role_code, scope) WHERE status = 'PENDING';

ALTER TABLE ip_concession
  ADD CONSTRAINT ip_concession_shape CHECK (
    amount_paise BETWEEN 1 AND 10000000000 AND status IN ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN') AND version >= 0
    AND (note IS NULL OR (his_is_clean_text(note) AND char_length(btrim(note)) BETWEEN 3 AND 300))
    AND (status = 'PENDING') = (decided_at IS NULL));

-- A bill line of a concession: the concession's share of the bill (negative), no charge and no credit.
ALTER TABLE ip_bill_line DROP CONSTRAINT ip_bill_line_shape;
ALTER TABLE ip_bill_line
  ADD CONSTRAINT ip_bill_line_shape CHECK (
    line_no BETWEEN 1 AND 100000 AND quantity >= 1
    AND category IN ('BED', 'MEDICINE', 'LAB', 'RADIOLOGY', 'OT', 'ANAESTHESIA', 'OT_TIME', 'OT_ITEM', 'OTHER', 'PACKAGE')
    AND (category = 'PACKAGE') = (kind = 'PACKAGE')
    AND his_is_clean_text(description) AND char_length(description) BETWEEN 1 AND 200
    AND (unit_price_paise IS NULL OR unit_price_paise >= 0) AND covered_paise >= 0
    AND (concession_id IS NOT NULL) = (kind = 'CONCESSION')
    AND ((kind = 'CHARGE' AND charge_id IS NOT NULL AND credit_id IS NULL AND amount_paise >= 0 AND covered_paise <= amount_paise)
      OR (kind = 'REVERSAL' AND charge_id IS NOT NULL AND credit_id IS NULL AND amount_paise <= 0 AND covered_paise = 0)
      OR (kind = 'CREDIT' AND charge_id IS NULL AND credit_id IS NOT NULL AND amount_paise <= 0 AND covered_paise = 0)
      OR (kind = 'PACKAGE' AND charge_id IS NULL AND credit_id IS NULL AND amount_paise >= 1 AND covered_paise = 0)
      OR (kind = 'CONCESSION' AND charge_id IS NULL AND credit_id IS NULL AND amount_paise <= -1 AND covered_paise = 0 AND category = 'OTHER')));

-- The bill's shape with concessions: net = package price + charges - reversals - credits - discounts - concessions - covered. What the package covers is still bounded by the
-- charges net of line discounts only (a concession never lowers what the package covers).
ALTER TABLE ip_bill DROP CONSTRAINT ip_bill_shape;
ALTER TABLE ip_bill
  ADD CONSTRAINT ip_bill_shape CHECK (
    version >= 0 AND kind IN ('INTERIM', 'FINAL') AND status IN ('LIVE', 'SUPERSEDED')
    AND charges_paise >= 0 AND reversals_paise >= 0 AND credits_paise >= 0 AND discounts_paise >= 0 AND concessions_paise >= 0 AND net_charges_paise >= 0
    AND deposits_paise >= 0 AND settlements_paise >= 0 AND deposit_refunds_paid_paise >= 0
    AND package_price_paise >= 0 AND covered_paise >= 0 AND covered_paise <= charges_paise - reversals_paise - credits_paise - discounts_paise
    AND (admission_package_id IS NULL) = (package_price_paise = 0) AND (package_snapshot IS NULL OR admission_package_id IS NOT NULL)
    AND net_charges_paise = package_price_paise + charges_paise - reversals_paise - credits_paise - discounts_paise - concessions_paise - covered_paise
    AND balance_paise = deposits_paise + settlements_paise - deposit_refunds_paid_paise - net_charges_paise
    AND ((kind = 'INTERIM' AND number ~ '^IB-[0-9]{4}-[0-9]{6,}$' AND status = 'LIVE' AND billed_through IS NULL AND supersedes_id IS NULL AND reason IS NULL)
      OR (kind = 'FINAL' AND number ~ '^FB-[0-9]{4}-[0-9]{6,}$' AND billed_through IS NOT NULL))
    AND ((supersedes_id IS NULL AND reason IS NULL)
      OR (supersedes_id IS NOT NULL AND reason IS NOT NULL AND his_is_clean_text(reason) AND char_length(reason) BETWEEN 10 AND 300)));

-- ---- Audit and grants. Limits and concessions are never deleted; a limit row changes only by ending it, a proposal only by the decision on it.
SELECT his_enable_audit('billing_approval_limit', 'full');
SELECT his_enable_audit('billing_limit_change', 'full');
SELECT his_enable_audit('ip_concession', 'full');

REVOKE ALL ON billing_approval_limit, billing_limit_change, ip_concession FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON billing_approval_limit, billing_limit_change, ip_concession TO his_app;
GRANT UPDATE (valid_to) ON billing_approval_limit TO his_app;
GRANT UPDATE (status, version) ON billing_limit_change TO his_app;
GRANT UPDATE (status, version) ON ip_concession TO his_app;

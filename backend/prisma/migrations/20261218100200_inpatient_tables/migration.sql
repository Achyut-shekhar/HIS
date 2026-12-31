-- CreateEnum
CREATE TYPE "billing_receipt_kind" AS ENUM ('CHARGES', 'DEPOSIT');

-- CreateEnum
CREATE TYPE "admission_status" AS ENUM ('STARTED', 'ALLOTTED', 'IN_WARD', 'CANCELLED');

-- CreateEnum
CREATE TYPE "bed_state" AS ENUM ('VACANT_CLEAN', 'RESERVED', 'OCCUPIED', 'VACANT_DIRTY', 'CLEANING', 'BLOCKED');

-- CreateEnum
CREATE TYPE "transfer_status" AS ENUM ('REQUESTED', 'BED_HELD', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "deposit_waiver_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- AlterTable
ALTER TABLE "receipt" ADD COLUMN     "kind" "billing_receipt_kind" NOT NULL DEFAULT 'CHARGES';

-- CreateTable
CREATE TABLE "bed_class" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" "inpatient_ward_type" NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "service_id" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "bed_class_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deposit_rule" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "bed_class_id" UUID NOT NULL,
    "minimum_paise" BIGINT NOT NULL,
    "low_balance_paise" BIGINT NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'PROVISIONAL',
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "deposit_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bed" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(20) NOT NULL,
    "unit_id" UUID NOT NULL,
    "bed_class_id" UUID NOT NULL,
    "state" "bed_state" NOT NULL DEFAULT 'VACANT_CLEAN',
    "state_since" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "blocked_reason" VARCHAR(200),
    "change_via" VARCHAR(16),
    "change_reason" VARCHAR(300),
    "change_admission_id" UUID,
    "change_transfer_id" UUID,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "bed_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bed_state_event" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "bed_id" UUID NOT NULL,
    "from_state" "bed_state",
    "to_state" "bed_state" NOT NULL,
    "via" VARCHAR(16) NOT NULL,
    "reason" VARCHAR(300),
    "admission_id" UUID,
    "transfer_id" UUID,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "bed_state_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admission" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_no" VARCHAR(20) NOT NULL,
    "admission_request_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "consultant_staff_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "payer_kind" "opd_payer_kind" NOT NULL,
    "panel_reference" VARCHAR(40),
    "is_emergency" BOOLEAN NOT NULL DEFAULT false,
    "requested_ward_type" "inpatient_ward_type" NOT NULL,
    "urgency" "inpatient_urgency" NOT NULL,
    "status" "admission_status" NOT NULL DEFAULT 'STARTED',
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "allotted_at" TIMESTAMPTZ(6),
    "ward_arrived_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "admission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admission_estimate" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "bed_class" "inpatient_ward_type" NOT NULL,
    "expected_days" INTEGER NOT NULL,
    "price_list_id" UUID NOT NULL,
    "total_paise" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "admission_estimate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admission_estimate_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "estimate_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "service_id" UUID NOT NULL,
    "kind" VARCHAR(5) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price_paise" BIGINT,
    "line_total_paise" BIGINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "admission_estimate_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admission_consent" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "kind" VARCHAR(12) NOT NULL DEFAULT 'GENERAL',
    "form_no" VARCHAR(30) NOT NULL,
    "signer_kind" VARCHAR(10) NOT NULL,
    "signer_name" VARCHAR(100),
    "signer_relationship" VARCHAR(40),
    "signer_phone" CHAR(10),
    "language" VARCHAR(10) NOT NULL,
    "signed_at" TIMESTAMPTZ(6) NOT NULL,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "admission_consent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bed_reservation" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "bed_id" UUID NOT NULL,
    "admission_id" UUID,
    "transfer_id" UUID,
    "reserved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6),
    "released_at" TIMESTAMPTZ(6),
    "release_reason" VARCHAR(12),
    "class_difference_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "bed_reservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bed_stay" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "bed_id" UUID NOT NULL,
    "bed_class_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),
    "voided_at" TIMESTAMPTZ(6),
    "void_reason" VARCHAR(300),
    "transfer_id" UUID,
    "class_difference_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "bed_stay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transfer" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "requested_ward_type" "inpatient_ward_type" NOT NULL,
    "unit_id" UUID,
    "reason" VARCHAR(300) NOT NULL,
    "urgency" "inpatient_urgency" NOT NULL,
    "status" "transfer_status" NOT NULL DEFAULT 'REQUESTED',
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requested_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "bed_held_at" TIMESTAMPTZ(6),
    "done_at" TIMESTAMPTZ(6),
    "done_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "transfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "nursing_assessment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "correction_reason" VARCHAR(300),
    "temperature_tenths" INTEGER,
    "pulse" INTEGER,
    "bp_systolic" INTEGER,
    "bp_diastolic" INTEGER,
    "respiratory_rate" INTEGER,
    "spo2" INTEGER,
    "pain" INTEGER,
    "flags" JSONB NOT NULL DEFAULT '{}',
    "consciousness" VARCHAR(12) NOT NULL,
    "mobility" VARCHAR(12) NOT NULL,
    "fall_risk" VARCHAR(4) NOT NULL,
    "pressure_risk" VARCHAR(4) NOT NULL,
    "diet" VARCHAR(12) NOT NULL,
    "diet_note" VARCHAR(200),
    "belongings" VARCHAR(300),
    "identity_checked" BOOLEAN NOT NULL,
    "allergies_reviewed" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "nursing_assessment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wristband_print" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "kind" VARCHAR(8) NOT NULL,
    "reason" VARCHAR(200),
    "printed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "wristband_print_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deposit_waiver" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "amount_paise" BIGINT NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "status" "deposit_waiver_status" NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "deposit_waiver_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bed_class_code_key" ON "bed_class"("code");

-- CreateIndex
CREATE UNIQUE INDEX "deposit_rule_bed_class_id_key" ON "deposit_rule"("bed_class_id");

-- CreateIndex
CREATE UNIQUE INDEX "bed_code_key" ON "bed"("code");

-- CreateIndex
CREATE INDEX "bed_unit_id_state_idx" ON "bed"("unit_id", "state");

-- CreateIndex
CREATE INDEX "bed_bed_class_id_idx" ON "bed"("bed_class_id");

-- CreateIndex
CREATE INDEX "bed_state_event_bed_id_at_idx" ON "bed_state_event"("bed_id", "at");

-- CreateIndex
CREATE INDEX "bed_state_event_at_idx" ON "bed_state_event"("at");

-- CreateIndex
CREATE UNIQUE INDEX "admission_admission_no_key" ON "admission"("admission_no");

-- CreateIndex
CREATE UNIQUE INDEX "admission_encounter_id_key" ON "admission"("encounter_id");

-- CreateIndex
CREATE INDEX "admission_status_started_at_idx" ON "admission"("status", "started_at");

-- CreateIndex
CREATE INDEX "admission_department_id_idx" ON "admission"("department_id");

-- CreateIndex
CREATE UNIQUE INDEX "admission_one_live_per_patient" ON "admission"("patient_id") WHERE (status <> 'CANCELLED');

-- CreateIndex
CREATE UNIQUE INDEX "admission_one_live_per_request" ON "admission"("admission_request_id") WHERE (status <> 'CANCELLED');

-- CreateIndex
CREATE UNIQUE INDEX "admission_estimate_admission_id_version_no_key" ON "admission_estimate"("admission_id", "version_no");

-- CreateIndex
CREATE UNIQUE INDEX "admission_estimate_line_estimate_id_line_no_key" ON "admission_estimate_line"("estimate_id", "line_no");

-- CreateIndex
CREATE INDEX "admission_consent_admission_id_idx" ON "admission_consent"("admission_id");

-- CreateIndex
CREATE UNIQUE INDEX "admission_consent_one_live" ON "admission_consent"("admission_id", "kind") WHERE (voided_at IS NULL);

-- CreateIndex
CREATE INDEX "bed_reservation_bed_id_idx" ON "bed_reservation"("bed_id");

-- CreateIndex
CREATE UNIQUE INDEX "bed_reservation_one_live" ON "bed_reservation"("bed_id") WHERE (released_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "bed_reservation_one_live_per_admission" ON "bed_reservation"("admission_id") WHERE (released_at IS NULL AND admission_id IS NOT NULL);

-- CreateIndex
CREATE UNIQUE INDEX "bed_reservation_one_live_per_transfer" ON "bed_reservation"("transfer_id") WHERE (released_at IS NULL AND transfer_id IS NOT NULL);

-- CreateIndex
CREATE INDEX "bed_stay_bed_id_idx" ON "bed_stay"("bed_id");

-- CreateIndex
CREATE INDEX "bed_stay_admission_id_idx" ON "bed_stay"("admission_id");

-- CreateIndex
CREATE UNIQUE INDEX "bed_stay_one_open_per_admission" ON "bed_stay"("admission_id") WHERE (ended_at IS NULL AND voided_at IS NULL);

-- CreateIndex
CREATE INDEX "transfer_status_requested_at_idx" ON "transfer"("status", "requested_at");

-- CreateIndex
CREATE UNIQUE INDEX "transfer_one_live" ON "transfer"("admission_id") WHERE (status <> 'DONE' AND status <> 'CANCELLED');

-- CreateIndex
CREATE UNIQUE INDEX "nursing_assessment_admission_id_version_no_key" ON "nursing_assessment"("admission_id", "version_no");

-- CreateIndex
CREATE INDEX "wristband_print_admission_id_idx" ON "wristband_print"("admission_id");

-- CreateIndex
CREATE UNIQUE INDEX "wristband_print_one_first" ON "wristband_print"("admission_id") WHERE (kind = 'FIRST');

-- CreateIndex
CREATE UNIQUE INDEX "deposit_waiver_one_live" ON "deposit_waiver"("admission_id") WHERE (status <> 'REJECTED' AND status <> 'WITHDRAWN');

-- AddForeignKey
ALTER TABLE "bed_class" ADD CONSTRAINT "bed_class_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "billable_service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deposit_rule" ADD CONSTRAINT "deposit_rule_bed_class_id_fkey" FOREIGN KEY ("bed_class_id") REFERENCES "bed_class"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed" ADD CONSTRAINT "bed_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed" ADD CONSTRAINT "bed_bed_class_id_fkey" FOREIGN KEY ("bed_class_id") REFERENCES "bed_class"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed_state_event" ADD CONSTRAINT "bed_state_event_bed_id_fkey" FOREIGN KEY ("bed_id") REFERENCES "bed"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_admission_request_id_fkey" FOREIGN KEY ("admission_request_id") REFERENCES "admission_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_consultant_staff_id_fkey" FOREIGN KEY ("consultant_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_estimate" ADD CONSTRAINT "admission_estimate_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_estimate" ADD CONSTRAINT "admission_estimate_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_estimate_line" ADD CONSTRAINT "admission_estimate_line_estimate_id_fkey" FOREIGN KEY ("estimate_id") REFERENCES "admission_estimate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_estimate_line" ADD CONSTRAINT "admission_estimate_line_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "billable_service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_consent" ADD CONSTRAINT "admission_consent_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed_reservation" ADD CONSTRAINT "bed_reservation_bed_id_fkey" FOREIGN KEY ("bed_id") REFERENCES "bed"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed_reservation" ADD CONSTRAINT "bed_reservation_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed_reservation" ADD CONSTRAINT "bed_reservation_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "transfer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed_stay" ADD CONSTRAINT "bed_stay_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed_stay" ADD CONSTRAINT "bed_stay_bed_id_fkey" FOREIGN KEY ("bed_id") REFERENCES "bed"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed_stay" ADD CONSTRAINT "bed_stay_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "transfer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nursing_assessment" ADD CONSTRAINT "nursing_assessment_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wristband_print" ADD CONSTRAINT "wristband_print_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deposit_waiver" ADD CONSTRAINT "deposit_waiver_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================================================================
-- Slice 16 (admission, beds and deposits): the rules in SQL (HIS23). The generated part above made the tables, the partial unique
-- indexes (one live admission per patient and per request, one live reservation per bed, one open stay per admission, ...) and
-- the foreign keys. Everything below is hand-written: checks, audit, grants, the exclusion constraint, the guards, and the
-- changes to the encounter, the admission request and the receipt.
-- ============================================================================================================================

-- 1. Checks.
ALTER TABLE bed_class ADD CONSTRAINT bed_class_shape CHECK (his_is_clean_text(name) AND char_length(name) >= 2 AND version >= 0);
ALTER TABLE deposit_rule ADD CONSTRAINT deposit_rule_shape CHECK (
  minimum_paise BETWEEN 0 AND 10000000000 AND low_balance_paise BETWEEN 0 AND 10000000000 AND status IN ('PROVISIONAL', 'APPROVED') AND version >= 0);
ALTER TABLE bed
  ADD CONSTRAINT bed_code_shape CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),
  ADD CONSTRAINT bed_version_nonneg CHECK (version >= 0),
  ADD CONSTRAINT bed_blocked_reason_shape CHECK (
    (state = 'BLOCKED') = (blocked_reason IS NOT NULL)
    AND (blocked_reason IS NULL OR (his_is_clean_text(blocked_reason) AND char_length(blocked_reason) >= 3 AND blocked_reason !~ '  '))),
  ADD CONSTRAINT bed_change_via_known CHECK (change_via IS NULL OR change_via IN
    ('RESERVE', 'RELEASE', 'EXPIRE', 'ALLOT', 'STAY_ENDED', 'STAY_VOIDED', 'START_CLEANING', 'MARK_READY', 'BLOCK', 'UNBLOCK')),
  ADD CONSTRAINT bed_change_reason_clean CHECK (change_reason IS NULL OR (his_is_clean_text(change_reason) AND char_length(change_reason) >= 3));
ALTER TABLE bed_state_event ADD CONSTRAINT bed_state_event_shape CHECK (
  from_state IS NOT NULL AND from_state <> to_state
  AND via IN ('RESERVE', 'RELEASE', 'EXPIRE', 'ALLOT', 'STAY_ENDED', 'STAY_VOIDED', 'START_CLEANING', 'MARK_READY', 'BLOCK', 'UNBLOCK')
  AND (reason IS NULL OR (his_is_clean_text(reason) AND char_length(reason) >= 3)));
ALTER TABLE admission
  ADD CONSTRAINT admission_no_shape CHECK (admission_no ~ '^IP-[0-9]{4}-[0-9]{6,}$'),
  ADD CONSTRAINT admission_version_nonneg CHECK (version >= 0),
  ADD CONSTRAINT admission_panel_reference CHECK ((payer_kind = 'PANEL') = (panel_reference IS NOT NULL)),
  ADD CONSTRAINT admission_status_shape CHECK (CASE status
    WHEN 'STARTED' THEN allotted_at IS NULL AND ward_arrived_at IS NULL AND cancelled_at IS NULL AND cancel_reason IS NULL
    WHEN 'ALLOTTED' THEN allotted_at IS NOT NULL AND ward_arrived_at IS NULL AND cancelled_at IS NULL AND cancel_reason IS NULL
    WHEN 'IN_WARD' THEN allotted_at IS NOT NULL AND ward_arrived_at IS NOT NULL AND cancelled_at IS NULL AND cancel_reason IS NULL
    WHEN 'CANCELLED' THEN ward_arrived_at IS NULL AND cancelled_at IS NOT NULL AND cancel_reason IS NOT NULL
                          AND his_is_clean_text(cancel_reason) AND char_length(cancel_reason) >= 3 AND cancel_reason !~ '  '
    ELSE false END),
  ADD CONSTRAINT admission_time_order CHECK (
    (allotted_at IS NULL OR allotted_at >= started_at) AND (ward_arrived_at IS NULL OR ward_arrived_at >= allotted_at)
    AND (cancelled_at IS NULL OR cancelled_at >= started_at));
ALTER TABLE admission_estimate ADD CONSTRAINT admission_estimate_shape CHECK (
  version_no >= 1 AND expected_days BETWEEN 1 AND 60 AND total_paise BETWEEN 0 AND 1000000000000);
ALTER TABLE admission_estimate_line ADD CONSTRAINT admission_estimate_line_shape CHECK (
  line_no >= 1 AND kind IN ('ROOM', 'EXTRA') AND quantity BETWEEN 1 AND 99
  AND ((unit_price_paise IS NULL) = (line_total_paise IS NULL))
  AND (unit_price_paise IS NULL OR (unit_price_paise >= 0 AND line_total_paise = unit_price_paise * quantity)));
ALTER TABLE admission_consent ADD CONSTRAINT admission_consent_shape CHECK (
  kind = 'GENERAL' AND language IN ('ENGLISH', 'HINDI', 'OTHER')
  AND his_is_clean_text(form_no) AND char_length(form_no) >= 1 AND form_no !~ '  '
  AND CASE signer_kind
        WHEN 'PATIENT' THEN signer_name IS NULL AND signer_relationship IS NULL AND signer_phone IS NULL
        WHEN 'RELATIVE' THEN signer_name IS NOT NULL AND his_is_clean_text(signer_name) AND char_length(signer_name) >= 2
                             AND signer_relationship IS NOT NULL AND his_is_clean_text(signer_relationship) AND char_length(signer_relationship) >= 2
                             AND signer_phone IS NOT NULL AND signer_phone ~ '^[0-9]{10}$'
        ELSE false END
  AND ((voided_at IS NULL) = (voided_by_id IS NULL)) AND ((voided_at IS NULL) = (void_reason IS NULL))
  AND (void_reason IS NULL OR (his_is_clean_text(void_reason) AND char_length(void_reason) >= 3 AND void_reason !~ '  ')));
ALTER TABLE bed_reservation ADD CONSTRAINT bed_reservation_shape CHECK (
  ((admission_id IS NULL) <> (transfer_id IS NULL))
  AND ((transfer_id IS NULL) = (expires_at IS NOT NULL))
  AND ((released_at IS NULL) = (release_reason IS NULL))
  AND (release_reason IS NULL OR release_reason IN ('RELEASED', 'EXPIRED', 'ALLOTTED', 'CANCELLED'))
  AND (expires_at IS NULL OR expires_at > reserved_at) AND (released_at IS NULL OR released_at >= reserved_at)
  AND (class_difference_reason IS NULL OR (his_is_clean_text(class_difference_reason) AND char_length(class_difference_reason) >= 3))
  AND version >= 0);
ALTER TABLE bed_stay ADD CONSTRAINT bed_stay_shape CHECK (
  (ended_at IS NULL OR voided_at IS NULL) AND (ended_at IS NULL OR ended_at >= started_at) AND (voided_at IS NULL OR voided_at >= started_at)
  AND ((voided_at IS NULL) = (void_reason IS NULL))
  AND (void_reason IS NULL OR (his_is_clean_text(void_reason) AND char_length(void_reason) >= 3))
  AND (class_difference_reason IS NULL OR (his_is_clean_text(class_difference_reason) AND char_length(class_difference_reason) >= 3)));
-- No bed holds two live stays at once (AD13.1). A voided stay (nobody slept in it) is not a stay.
ALTER TABLE bed_stay ADD CONSTRAINT bed_stay_no_overlap EXCLUDE USING gist (bed_id WITH =, tstzrange(started_at, ended_at, '[)') WITH &&) WHERE (voided_at IS NULL);
ALTER TABLE transfer ADD CONSTRAINT transfer_shape CHECK (
  version >= 0 AND his_is_clean_text(reason) AND char_length(reason) >= 3 AND reason !~ '  '
  AND CASE status
    WHEN 'REQUESTED' THEN bed_held_at IS NULL AND done_at IS NULL AND done_by_id IS NULL AND cancelled_at IS NULL AND cancel_reason IS NULL
    WHEN 'BED_HELD' THEN bed_held_at IS NOT NULL AND done_at IS NULL AND done_by_id IS NULL AND cancelled_at IS NULL AND cancel_reason IS NULL
    WHEN 'DONE' THEN bed_held_at IS NOT NULL AND done_at IS NOT NULL AND done_by_id IS NOT NULL AND cancelled_at IS NULL AND cancel_reason IS NULL
    WHEN 'CANCELLED' THEN done_at IS NULL AND done_by_id IS NULL AND cancelled_at IS NOT NULL AND cancel_reason IS NOT NULL
                          AND his_is_clean_text(cancel_reason) AND char_length(cancel_reason) >= 3 AND cancel_reason !~ '  '
    ELSE false END);
ALTER TABLE nursing_assessment ADD CONSTRAINT nursing_assessment_shape CHECK (
  version_no >= 1 AND ((version_no = 1) = (correction_reason IS NULL))
  AND (correction_reason IS NULL OR (his_is_clean_text(correction_reason) AND char_length(correction_reason) >= 3))
  AND (temperature_tenths IS NULL OR temperature_tenths BETWEEN 250 AND 450)
  AND (pulse IS NULL OR pulse BETWEEN 20 AND 300)
  AND ((bp_systolic IS NULL) = (bp_diastolic IS NULL))
  AND (bp_systolic IS NULL OR (bp_systolic BETWEEN 40 AND 300 AND bp_diastolic BETWEEN 20 AND 200 AND bp_diastolic < bp_systolic))
  AND (respiratory_rate IS NULL OR respiratory_rate BETWEEN 4 AND 80)
  AND (spo2 IS NULL OR spo2 BETWEEN 40 AND 100)
  AND (pain IS NULL OR pain BETWEEN 0 AND 10)
  AND (temperature_tenths IS NOT NULL OR pulse IS NOT NULL OR bp_systolic IS NOT NULL OR respiratory_rate IS NOT NULL OR spo2 IS NOT NULL)
  AND consciousness IN ('ALERT', 'VOICE', 'PAIN', 'UNRESPONSIVE') AND mobility IN ('INDEPENDENT', 'ASSISTED', 'BEDBOUND')
  AND fall_risk IN ('LOW', 'HIGH') AND pressure_risk IN ('LOW', 'HIGH') AND diet IN ('NORMAL', 'NIL_BY_MOUTH', 'SPECIAL')
  AND ((diet = 'SPECIAL') = (diet_note IS NOT NULL))
  AND (diet_note IS NULL OR (his_is_clean_text(diet_note) AND char_length(diet_note) >= 3))
  AND (belongings IS NULL OR (his_is_clean_text(belongings) AND char_length(belongings) >= 3))
  AND identity_checked
  AND jsonb_typeof(flags) = 'object');
ALTER TABLE wristband_print ADD CONSTRAINT wristband_print_shape CHECK (
  kind IN ('FIRST', 'REPRINT') AND ((kind = 'FIRST') = (reason IS NULL))
  AND (reason IS NULL OR (his_is_clean_text(reason) AND char_length(reason) >= 3)));
ALTER TABLE deposit_waiver ADD CONSTRAINT deposit_waiver_shape CHECK (
  amount_paise BETWEEN 1 AND 10000000000 AND version >= 0 AND his_is_clean_text(reason) AND char_length(reason) >= 3 AND reason !~ '  ');

-- 2. Audit and privileges. Nothing is deleted. Tables that change have column-level UPDATE only; the estimate and its lines, the
-- assessment, the wristband prints and the bed events are insert-only (no UPDATE grant, and a guard refuses an UPDATE from anyone).
SELECT his_enable_audit('bed_class', 'full');
SELECT his_enable_audit('deposit_rule', 'full');
SELECT his_enable_audit('bed', 'full');
SELECT his_enable_audit('bed_state_event', 'full');
SELECT his_enable_audit('admission', 'full');
SELECT his_enable_audit('admission_estimate', 'full');
SELECT his_enable_audit('admission_estimate_line', 'full');
SELECT his_enable_audit('admission_consent', 'full');
SELECT his_enable_audit('bed_reservation', 'full');
SELECT his_enable_audit('bed_stay', 'full');
SELECT his_enable_audit('transfer', 'full');
SELECT his_enable_audit('nursing_assessment', 'full');
SELECT his_enable_audit('wristband_print', 'full');
SELECT his_enable_audit('deposit_waiver', 'full');

REVOKE ALL ON bed_class, deposit_rule, bed, bed_state_event, admission, admission_estimate, admission_estimate_line, admission_consent,
  bed_reservation, bed_stay, transfer, nursing_assessment, wristband_print, deposit_waiver FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON bed_class, deposit_rule, bed, bed_state_event, admission, admission_estimate, admission_estimate_line, admission_consent,
  bed_reservation, bed_stay, transfer, nursing_assessment, wristband_print, deposit_waiver TO his_app;
GRANT UPDATE (state, state_since, blocked_reason, change_via, change_reason, change_admission_id, change_transfer_id, active, version) ON bed TO his_app;
GRANT UPDATE (status, cancel_reason, version) ON admission TO his_app; -- the guard stamps allotted_at, ward_arrived_at and cancelled_at
GRANT UPDATE (void_reason) ON admission_consent TO his_app; -- the guard stamps voided_at and voided_by_id
GRANT UPDATE (release_reason, version) ON bed_reservation TO his_app; -- the guard stamps released_at
GRANT UPDATE (ended_at, voided_at, void_reason) ON bed_stay TO his_app; -- the guard sets the times to now()
GRANT UPDATE (status, cancel_reason, version) ON transfer TO his_app; -- the guard stamps bed_held_at, done_at, done_by_id and cancelled_at
GRANT UPDATE (status, version) ON deposit_waiver TO his_app;
-- Reports: where beds are and how long they wait, never who is in them or why a bed is blocked or an admission cancelled.
GRANT SELECT ON bed_class, deposit_rule TO his_report;
GRANT SELECT (id, code, unit_id, bed_class_id, state, state_since, active, created_at) ON bed TO his_report;
GRANT SELECT (id, bed_id, from_state, to_state, via, at, created_at) ON bed_state_event TO his_report;
GRANT SELECT (kind) ON receipt TO his_report;

-- 3. Deposits read by the allotment guard (and by billing's balance): the deposit receipts of an admission less the deposit refunds
-- paid. receipt.kind is added by this migration; billing's deposit routes fill it in.
CREATE FUNCTION inpatient_deposit_paise(p_admission uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT sum(r.amount_paise) FROM public.receipt r JOIN public.admission a ON a.encounter_id = r.encounter_id
                    WHERE a.id = p_admission AND r.kind = 'DEPOSIT'), 0)
       - coalesce((SELECT sum(f.amount_paise) FROM public.billing_refund f
                     JOIN public.receipt r ON r.id = f.receipt_id JOIN public.admission a ON a.encounter_id = r.encounter_id
                    WHERE a.id = p_admission AND r.kind = 'DEPOSIT' AND f.status = 'PAID'), 0)
$$;
REVOKE ALL ON FUNCTION inpatient_deposit_paise(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inpatient_deposit_paise(uuid) TO his_app;

-- True when a bed of this class may be allotted to the admission as far as money goes: an emergency or panel admission needs no
-- deposit; a cash one needs deposits of at least the class's minimum, or an approved waiver that covers what is short.
CREATE FUNCTION inpatient_deposit_ok(p_admission uuid, p_bed_class uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  a record;
  minimum bigint;
  deposited bigint;
BEGIN
  SELECT x.payer_kind, x.is_emergency INTO a FROM public.admission x WHERE x.id = p_admission;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF a.is_emergency OR a.payer_kind <> 'CASH' THEN
    RETURN true;
  END IF;
  SELECT r.minimum_paise INTO minimum FROM public.deposit_rule r WHERE r.bed_class_id = p_bed_class;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  deposited := public.inpatient_deposit_paise(p_admission);
  IF deposited >= minimum THEN
    RETURN true;
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.deposit_waiver w WHERE w.admission_id = p_admission AND w.status = 'APPROVED' AND w.amount_paise >= minimum - deposited);
END $$;
REVOKE ALL ON FUNCTION inpatient_deposit_ok(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inpatient_deposit_ok(uuid, uuid) TO his_app;

-- 4. Insert-only tables: nobody changes a row (his_app has no UPDATE grant; this refuses the owner too).
CREATE FUNCTION inpatient_frozen_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'this record is frozen: a correction is a new row' USING ERRCODE = 'HIS23';
END $$;
REVOKE ALL ON FUNCTION inpatient_frozen_guard() FROM PUBLIC;
CREATE TRIGGER inpatient_frozen_guard BEFORE UPDATE ON bed_state_event FOR EACH ROW EXECUTE FUNCTION inpatient_frozen_guard();
CREATE TRIGGER inpatient_frozen_guard BEFORE UPDATE ON admission_estimate FOR EACH ROW EXECUTE FUNCTION inpatient_frozen_guard();
CREATE TRIGGER inpatient_frozen_guard BEFORE UPDATE ON admission_estimate_line FOR EACH ROW EXECUTE FUNCTION inpatient_frozen_guard();
CREATE TRIGGER inpatient_frozen_guard BEFORE UPDATE ON nursing_assessment FOR EACH ROW EXECUTE FUNCTION inpatient_frozen_guard();
CREATE TRIGGER inpatient_frozen_guard BEFORE UPDATE ON wristband_print FOR EACH ROW EXECUTE FUNCTION inpatient_frozen_guard();

-- 5. A bed class is of an active ACCOMMODATION service (its tariff is the room rate), made at seed time and never changed here.
CREATE FUNCTION bed_class_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a bed class is set up by the seed or a later setup screen, not changed here' USING ERRCODE = 'HIS23';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.billable_service s WHERE s.id = NEW.service_id AND s.active AND s.category = 'ACCOMMODATION') THEN
    RAISE EXCEPTION 'a bed class is priced by an active accommodation service' USING ERRCODE = 'HIS23';
  END IF;
  NEW.version := 0;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION bed_class_guard() FROM PUBLIC;
CREATE TRIGGER bed_class_guard BEFORE INSERT OR UPDATE ON bed_class FOR EACH ROW EXECUTE FUNCTION bed_class_guard();

-- 6. A bed (AD11). Its state moves only along the state machine (the same table as shared/src/inpatient-rules.js BED_TRANSITIONS),
-- with change_via (and the cause) set on the same UPDATE; every change writes its bed_state_event. A new bed is vacant and clean.
CREATE FUNCTION bed_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'VACANT_CLEAN' THEN
      RAISE EXCEPTION 'a new bed is vacant and clean' USING ERRCODE = 'HIS23';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.unit u WHERE u.id = NEW.unit_id AND u.kind IN ('WARD', 'ICU') AND u.active) THEN
      RAISE EXCEPTION 'a bed is in an active ward or ICU unit' USING ERRCODE = 'HIS23';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.bed_class c WHERE c.id = NEW.bed_class_id AND c.active) THEN
      RAISE EXCEPTION 'a bed is of an active bed class' USING ERRCODE = 'HIS23';
    END IF;
    NEW.version := 0;
    NEW.state_since := now();
    NEW.blocked_reason := NULL;
    NEW.change_via := NULL;
    NEW.change_reason := NULL;
    NEW.change_admission_id := NULL;
    NEW.change_transfer_id := NULL;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.code, NEW.unit_id, NEW.bed_class_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.code, OLD.unit_id, OLD.bed_class_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what a bed is never changes' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a bed moves its version by one' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state THEN
    IF NOT EXISTS (
      SELECT 1 FROM (VALUES
        ('VACANT_CLEAN', 'RESERVED', 'RESERVE'), ('VACANT_CLEAN', 'OCCUPIED', 'ALLOT'), ('VACANT_CLEAN', 'BLOCKED', 'BLOCK'),
        ('RESERVED', 'VACANT_CLEAN', 'RELEASE'), ('RESERVED', 'VACANT_CLEAN', 'EXPIRE'), ('RESERVED', 'OCCUPIED', 'ALLOT'),
        ('OCCUPIED', 'VACANT_DIRTY', 'STAY_ENDED'), ('OCCUPIED', 'VACANT_CLEAN', 'STAY_VOIDED'),
        ('VACANT_DIRTY', 'CLEANING', 'START_CLEANING'), ('VACANT_DIRTY', 'BLOCKED', 'BLOCK'),
        ('CLEANING', 'VACANT_CLEAN', 'MARK_READY'), ('CLEANING', 'BLOCKED', 'BLOCK'),
        ('BLOCKED', 'VACANT_DIRTY', 'UNBLOCK')) AS t(f, t, v)
       WHERE t.f = OLD.state::text AND t.t = NEW.state::text AND t.v = NEW.change_via) THEN
      RAISE EXCEPTION 'a bed does not move from % to % that way (bed_transition_refused)', OLD.state, NEW.state USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.change_via IN ('ALLOT', 'STAY_ENDED', 'STAY_VOIDED') AND NEW.change_admission_id IS NULL THEN
      RAISE EXCEPTION 'a bed taken or freed by a stay names the admission' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.change_via = 'BLOCK' THEN
      IF NEW.change_reason IS NULL THEN
        RAISE EXCEPTION 'a blocked bed has a reason' USING ERRCODE = 'HIS23';
      END IF;
      NEW.blocked_reason := NEW.change_reason;
    ELSE
      NEW.blocked_reason := NULL;
    END IF;
    INSERT INTO public.bed_state_event (bed_id, from_state, to_state, via, reason, admission_id, transfer_id)
    VALUES (NEW.id, OLD.state, NEW.state, NEW.change_via, NEW.change_reason, NEW.change_admission_id, NEW.change_transfer_id);
    NEW.state_since := now();
  ELSE
    NEW.state_since := OLD.state_since;
    NEW.blocked_reason := OLD.blocked_reason;
  END IF;
  NEW.change_via := NULL;
  NEW.change_reason := NULL;
  NEW.change_admission_id := NULL;
  NEW.change_transfer_id := NULL;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION bed_guard() FROM PUBLIC;
CREATE TRIGGER bed_guard BEFORE INSERT OR UPDATE ON bed FOR EACH ROW EXECUTE FUNCTION bed_guard();

-- At commit a bed is OCCUPIED exactly when it has one open, unvoided stay, and RESERVED exactly when it has one unreleased reservation
-- (an expired hold counts until someone releases it; the expiry itself is computed from expires_at). One function on three tables.
CREATE FUNCTION bed_consistent() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  b uuid := CASE TG_TABLE_NAME WHEN 'bed' THEN NEW.id ELSE NEW.bed_id END;
  st public.bed_state;
  open_stays integer;
  live_holds integer;
BEGIN
  SELECT x.state INTO st FROM public.bed x WHERE x.id = b;
  SELECT count(*) INTO open_stays FROM public.bed_stay s WHERE s.bed_id = b AND s.ended_at IS NULL AND s.voided_at IS NULL;
  SELECT count(*) INTO live_holds FROM public.bed_reservation r WHERE r.bed_id = b AND r.released_at IS NULL;
  IF open_stays > 1 OR live_holds > 1 OR (st = 'OCCUPIED') <> (open_stays = 1) OR (st = 'RESERVED') <> (live_holds = 1) THEN
    RAISE EXCEPTION 'a bed is occupied exactly when it has an open stay and reserved exactly when it has a live reservation' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION bed_consistent() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER bed_consistent AFTER INSERT OR UPDATE ON bed DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bed_consistent();
CREATE CONSTRAINT TRIGGER bed_consistent AFTER INSERT OR UPDATE ON bed_stay DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bed_consistent();
CREATE CONSTRAINT TRIGGER bed_consistent AFTER INSERT OR UPDATE ON bed_reservation DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bed_consistent();

-- 7. The admission (AD3, AD4, AD13). INSERT: STARTED, version 0, for a REQUESTED request's patient with the request's ward type and
-- urgency, an IPD encounter of the same patient, department, consultant and payer, a serving consultant of the department, no other
-- live admission in the patient's family, and the number its year's counter handed out. UPDATE moves along STARTED -> ALLOTTED
-- (a stay began in this transaction), ALLOTTED -> STARTED (the stay was voided: undo), ALLOTTED -> IN_WARD (an assessment with the band
-- checked exists) and STARTED or ALLOTTED -> CANCELLED (with a reason and no open stay); the times are the database's now().
CREATE FUNCTION admission_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  rq record;
  enc record;
  fy_start integer;
  label text;
  issued bigint;
  expected_no text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT q.status, q.patient_id, q.ward_type, q.urgency, e.type AS source_type INTO rq
      FROM public.admission_request q JOIN public.encounter e ON e.id = q.source_encounter_id WHERE q.id = NEW.admission_request_id;
    IF NOT FOUND OR rq.status <> 'REQUESTED' OR rq.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'an admission is started from a waiting request of the same patient (admission_not_startable)' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.requested_ward_type <> rq.ward_type OR NEW.urgency <> rq.urgency OR NEW.is_emergency IS DISTINCT FROM (rq.source_type = 'EMERGENCY') THEN
      RAISE EXCEPTION 'an admission repeats its request''s ward type, urgency and origin' USING ERRCODE = 'HIS23';
    END IF;
    SELECT e.type, e.status, e.patient_id, e.department_id, e.doctor_staff_id, e.payer_kind, e.price_list_id, e.panel_reference INTO enc
      FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF NOT FOUND OR enc.type <> 'IPD' OR enc.status <> 'WAITING' OR enc.patient_id <> NEW.patient_id OR enc.department_id <> NEW.department_id
       OR enc.doctor_staff_id <> NEW.consultant_staff_id OR enc.payer_kind <> NEW.payer_kind OR enc.price_list_id <> NEW.price_list_id
       OR enc.panel_reference IS DISTINCT FROM NEW.panel_reference THEN
      RAISE EXCEPTION 'an admission has a new inpatient encounter of its patient, department, consultant and payer' USING ERRCODE = 'HIS23';
    END IF;
    IF EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'MERGED') THEN
      RAISE EXCEPTION 'a merged record takes no new admission' USING ERRCODE = 'HIS22';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.staff st WHERE st.id = NEW.consultant_staff_id AND st.status IN ('ACTIVE', 'NOTICE') AND st.department_id = NEW.department_id) THEN
      RAISE EXCEPTION 'the consultant is serving staff of the department' USING ERRCODE = 'HIS23';
    END IF;
    IF EXISTS (SELECT 1 FROM public.admission a WHERE a.patient_id = ANY(public.patient_family_ids(NEW.patient_id)) AND a.status <> 'CANCELLED') THEN
      RAISE EXCEPTION 'this patient already has an admission in progress (admission_live_exists)' USING ERRCODE = 'HIS23';
    END IF;
    fy_start := extract(year FROM public.hospital_today())::integer - CASE WHEN extract(month FROM public.hospital_today()) < 4 THEN 1 ELSE 0 END;
    label := lpad((fy_start % 100)::text, 2, '0') || lpad(((fy_start + 1) % 100)::text, 2, '0');
    SELECT c.last_value INTO issued FROM public.number_series_counter c WHERE c.series = 'inpatient.admission' AND c.period = label;
    expected_no := 'IP-' || label || '-' || (CASE WHEN issued < 1000000 THEN lpad(issued::text, 6, '0') ELSE issued::text END);
    IF expected_no IS NULL OR NEW.admission_no <> expected_no THEN
      RAISE EXCEPTION 'an admission''s number is the one its year''s counter handed out' USING ERRCODE = 'HIS23';
    END IF;
    NEW.status := 'STARTED';
    NEW.version := 0;
    NEW.started_at := now();
    NEW.allotted_at := NULL;
    NEW.ward_arrived_at := NULL;
    NEW.cancelled_at := NULL;
    NEW.cancel_reason := NULL;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.admission_no, NEW.admission_request_id, NEW.patient_id, NEW.encounter_id, NEW.department_id, NEW.consultant_staff_id,
      NEW.price_list_id, NEW.payer_kind, NEW.panel_reference, NEW.is_emergency, NEW.requested_ward_type, NEW.urgency, NEW.started_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.admission_no, OLD.admission_request_id, OLD.patient_id, OLD.encounter_id, OLD.department_id, OLD.consultant_staff_id,
      OLD.price_list_id, OLD.payer_kind, OLD.panel_reference, OLD.is_emergency, OLD.requested_ward_type, OLD.urgency, OLD.started_at, OLD.created_at) THEN
    RAISE EXCEPTION 'what an admission is never changes' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of an admission moves its version by one' USING ERRCODE = 'HIS23';
  END IF;
  NEW.allotted_at := OLD.allotted_at;
  NEW.ward_arrived_at := OLD.ward_arrived_at;
  NEW.cancelled_at := OLD.cancelled_at;
  IF OLD.status = 'STARTED' AND NEW.status = 'ALLOTTED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = OLD.id AND s.ended_at IS NULL AND s.voided_at IS NULL AND s.started_at = now()) THEN
      RAISE EXCEPTION 'a bed is allotted in the transaction that starts its stay' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'an allotment changes only the status' USING ERRCODE = 'HIS23';
    END IF;
    NEW.allotted_at := now();
  ELSIF OLD.status = 'ALLOTTED' AND NEW.status = 'STARTED' THEN
    IF EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = OLD.id AND s.ended_at IS NULL AND s.voided_at IS NULL)
       OR NOT EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = OLD.id AND s.voided_at = now()) THEN
      RAISE EXCEPTION 'an allotment is undone in the transaction that voids its stay' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'an undone allotment changes only the status' USING ERRCODE = 'HIS23';
    END IF;
    NEW.allotted_at := NULL;
  ELSIF OLD.status = 'ALLOTTED' AND NEW.status = 'IN_WARD' THEN
    IF NOT EXISTS (SELECT 1 FROM public.nursing_assessment n WHERE n.admission_id = OLD.id AND n.identity_checked) THEN
      RAISE EXCEPTION 'the ward receives a patient with the initial assessment and the band checked' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'receiving the patient changes only the status' USING ERRCODE = 'HIS23';
    END IF;
    NEW.ward_arrived_at := now();
  ELSIF OLD.status IN ('STARTED', 'ALLOTTED') AND NEW.status = 'CANCELLED' THEN
    IF NEW.cancel_reason IS NULL THEN
      RAISE EXCEPTION 'a cancelled admission has a reason' USING ERRCODE = 'HIS23';
    END IF;
    IF EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = OLD.id AND s.ended_at IS NULL AND s.voided_at IS NULL) THEN
      RAISE EXCEPTION 'an admission is cancelled once its stay is voided' USING ERRCODE = 'HIS23';
    END IF;
    NEW.cancelled_at := now();
  ELSE
    RAISE EXCEPTION 'this change of an admission is not allowed' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.status <> 'CANCELLED' THEN
    NEW.cancel_reason := NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION admission_guard() FROM PUBLIC;
CREATE TRIGGER admission_guard BEFORE INSERT OR UPDATE ON admission FOR EACH ROW EXECUTE FUNCTION admission_guard();

-- At commit an admission agrees with its stay, its reservation, its encounter and its request: STARTED has no stay, an inpatient
-- encounter WAITING and a REQUESTED request; ALLOTTED has one open stay and no hold, WAITING and an ADMITTED request; IN_WARD is
-- the same with the encounter IN_CONSULTATION; CANCELLED has no stay and no hold, a CANCELLED encounter and a REQUESTED request.
-- (The encounter stays WAITING until the ward receives the patient: the encounter cannot step back, and undo and cancel never need it to.)
CREATE FUNCTION admission_consistent() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  a record;
  enc_status public.opd_visit_status;
  req_status public.inpatient_admission_status;
  open_stays integer;
  holds integer;
BEGIN
  SELECT x.id, x.status, x.encounter_id, x.admission_request_id INTO a FROM public.admission x
   WHERE x.id = CASE TG_TABLE_NAME WHEN 'admission' THEN NEW.id ELSE NEW.admission_id END;
  SELECT e.status INTO enc_status FROM public.encounter e WHERE e.id = a.encounter_id;
  SELECT q.status INTO req_status FROM public.admission_request q WHERE q.id = a.admission_request_id;
  SELECT count(*) INTO open_stays FROM public.bed_stay s WHERE s.admission_id = a.id AND s.ended_at IS NULL AND s.voided_at IS NULL;
  SELECT count(*) INTO holds FROM public.bed_reservation r WHERE r.admission_id = a.id AND r.released_at IS NULL;
  IF NOT (CASE a.status
        WHEN 'STARTED' THEN open_stays = 0 AND enc_status = 'WAITING' AND req_status = 'REQUESTED'
        WHEN 'ALLOTTED' THEN open_stays = 1 AND holds = 0 AND enc_status = 'WAITING' AND req_status = 'ADMITTED'
        WHEN 'IN_WARD' THEN open_stays = 1 AND holds = 0 AND enc_status = 'IN_CONSULTATION' AND req_status = 'ADMITTED'
        WHEN 'CANCELLED' THEN open_stays = 0 AND holds = 0 AND enc_status = 'CANCELLED' AND req_status = 'REQUESTED'
        ELSE false END) THEN
    RAISE EXCEPTION 'an admission agrees with its bed stay, hold, encounter and request' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION admission_consistent() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER admission_consistent AFTER INSERT OR UPDATE ON admission DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION admission_consistent();
CREATE CONSTRAINT TRIGGER admission_consistent AFTER INSERT OR UPDATE ON bed_stay DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION admission_consistent();

-- 8. A bed stay (AD3, AD13.1, 13.3, 13.7). INSERT locks the bed, and: an allotment (no transfer) is for a STARTED admission onto a bed
-- that is vacant and clean, or held for this admission, or held with an expired hold; the admission has a live general consent and,
-- for a cash admission that is not an emergency, the class's minimum deposit or an approved waiver; a bed of another class than was
-- asked for carries a reason. A transfer's stay (transfer_id) is for an IN_WARD admission onto the bed held for that transfer, while it
-- is BED_HELD (the old stay has ended first: one open stay per admission). The class is the bed's; the time is now().
-- UPDATE only ends a stay (a transfer is being received) or voids it (the admission is ALLOTTED and the ward has not received the patient).
CREATE FUNCTION bed_stay_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  bd record;
  a record;
  tr record;
  ward public.inpatient_ward_type;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT b.state, b.bed_class_id, b.active, c.code INTO bd FROM public.bed b JOIN public.bed_class c ON c.id = b.bed_class_id WHERE b.id = NEW.bed_id FOR UPDATE OF b;
    IF NOT FOUND OR NOT bd.active THEN
      RAISE EXCEPTION 'a stay is in an active bed' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.bed_class_id IS DISTINCT FROM bd.bed_class_id THEN
      RAISE EXCEPTION 'a stay copies the class of its bed' USING ERRCODE = 'HIS23';
    END IF;
    SELECT x.status, x.requested_ward_type INTO a FROM public.admission x WHERE x.id = NEW.admission_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'a stay is of an admission' USING ERRCODE = 'HIS23';
    END IF;
    NEW.started_at := now();
    NEW.ended_at := NULL;
    NEW.voided_at := NULL;
    NEW.void_reason := NULL;
    IF NEW.transfer_id IS NULL THEN
      IF a.status <> 'STARTED' THEN
        RAISE EXCEPTION 'a bed is allotted to an admission that has none (admission_state_changed)' USING ERRCODE = 'HIS23';
      END IF;
      IF NOT (bd.state = 'VACANT_CLEAN' OR (bd.state = 'RESERVED' AND EXISTS (
            SELECT 1 FROM public.bed_reservation r
             WHERE r.bed_id = NEW.bed_id AND r.released_at IS NULL AND r.transfer_id IS NULL
               AND (r.admission_id = NEW.admission_id OR r.expires_at <= now())))) THEN
        RAISE EXCEPTION 'this bed cannot be allotted now (bed_not_available)' USING ERRCODE = 'HIS23';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.admission_consent k WHERE k.admission_id = NEW.admission_id AND k.kind = 'GENERAL' AND k.voided_at IS NULL) THEN
        RAISE EXCEPTION 'a bed is allotted after the general consent is recorded (consent_required)' USING ERRCODE = 'HIS23';
      END IF;
      IF NOT public.inpatient_deposit_ok(NEW.admission_id, NEW.bed_class_id) THEN
        RAISE EXCEPTION 'a cash admission needs the minimum deposit or an approved waiver (deposit_short)' USING ERRCODE = 'HIS23';
      END IF;
      ward := a.requested_ward_type;
    ELSE
      SELECT t.status, t.admission_id, t.requested_ward_type INTO tr FROM public.transfer t WHERE t.id = NEW.transfer_id FOR UPDATE;
      IF NOT FOUND OR tr.status <> 'BED_HELD' OR tr.admission_id <> NEW.admission_id OR a.status <> 'IN_WARD' THEN
        RAISE EXCEPTION 'a transfer''s stay is for an admission in the ward, while the transfer holds a bed' USING ERRCODE = 'HIS23';
      END IF;
      IF NOT (bd.state = 'RESERVED' AND EXISTS (
            SELECT 1 FROM public.bed_reservation r WHERE r.bed_id = NEW.bed_id AND r.released_at IS NULL AND r.transfer_id = NEW.transfer_id)) THEN
        RAISE EXCEPTION 'a transfer''s stay is in the bed held for that transfer' USING ERRCODE = 'HIS23';
      END IF;
      ward := tr.requested_ward_type;
    END IF;
    IF bd.code <> ward AND NEW.class_difference_reason IS NULL THEN
      RAISE EXCEPTION 'a bed of another class than asked for needs a reason (bed_class_reason_required)' USING ERRCODE = 'HIS23';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.admission_id, NEW.bed_id, NEW.bed_class_id, NEW.started_at, NEW.transfer_id, NEW.class_difference_reason, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.admission_id, OLD.bed_id, OLD.bed_class_id, OLD.started_at, OLD.transfer_id, OLD.class_difference_reason, OLD.created_at) THEN
    RAISE EXCEPTION 'what a stay is never changes' USING ERRCODE = 'HIS23';
  END IF;
  IF OLD.ended_at IS NOT NULL OR OLD.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'a stay that has ended or been voided does not change' USING ERRCODE = 'HIS23';
  END IF;
  SELECT x.status INTO a FROM public.admission x WHERE x.id = OLD.admission_id FOR UPDATE;
  IF NEW.voided_at IS NOT NULL OR NEW.void_reason IS NOT NULL THEN
    IF a.status <> 'ALLOTTED' OR NEW.void_reason IS NULL OR NEW.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'a stay is voided, with a reason, while the admission is allotted and the ward has not received the patient' USING ERRCODE = 'HIS23';
    END IF;
    NEW.voided_at := now();
  ELSIF NEW.ended_at IS NOT NULL THEN
    IF a.status <> 'IN_WARD' OR NOT EXISTS (SELECT 1 FROM public.transfer t WHERE t.admission_id = OLD.admission_id AND t.status = 'BED_HELD') THEN
      RAISE EXCEPTION 'a stay ends, for now, only when the ward receives a transfer' USING ERRCODE = 'HIS23';
    END IF;
    NEW.ended_at := now();
  ELSE
    RAISE EXCEPTION 'this change of a stay is not allowed' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION bed_stay_guard() FROM PUBLIC;
CREATE TRIGGER bed_stay_guard BEFORE INSERT OR UPDATE ON bed_stay FOR EACH ROW EXECUTE FUNCTION bed_stay_guard();

-- 9. A reservation (AD4.5, AD9). INSERT locks the bed, which must be vacant and clean. For an admission: a STARTED admission, expiry
-- four hours from now. For a transfer: a REQUESTED transfer of an IN_WARD admission, no expiry, a bed of the ward the transfer asked
-- for (a bed of another class carries a reason), not the patient's own bed. UPDATE only releases it (EXPIRED only once expires_at has passed).
CREATE FUNCTION bed_reservation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  bd record;
  a record;
  tr record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT b.state, b.active, b.unit_id, c.code INTO bd FROM public.bed b JOIN public.bed_class c ON c.id = b.bed_class_id WHERE b.id = NEW.bed_id FOR UPDATE OF b;
    IF NOT FOUND OR NOT bd.active OR bd.state <> 'VACANT_CLEAN' THEN
      RAISE EXCEPTION 'only a vacant, clean bed is held (bed_not_available)' USING ERRCODE = 'HIS23';
    END IF;
    NEW.reserved_at := now();
    NEW.released_at := NULL;
    NEW.release_reason := NULL;
    NEW.version := 0;
    IF NEW.admission_id IS NOT NULL THEN
      SELECT x.status INTO a FROM public.admission x WHERE x.id = NEW.admission_id FOR UPDATE;
      IF NOT FOUND OR a.status <> 'STARTED' THEN
        RAISE EXCEPTION 'a bed is reserved for an admission that is started and has no bed yet' USING ERRCODE = 'HIS23';
      END IF;
      NEW.expires_at := now() + interval '4 hours';
    ELSE
      SELECT t.status, t.admission_id, t.requested_ward_type, t.unit_id INTO tr FROM public.transfer t WHERE t.id = NEW.transfer_id FOR UPDATE;
      IF NOT FOUND OR tr.status <> 'REQUESTED' THEN
        RAISE EXCEPTION 'a bed is held for a transfer that is waiting for one' USING ERRCODE = 'HIS23';
      END IF;
      IF tr.unit_id IS NOT NULL AND tr.unit_id <> bd.unit_id THEN
        RAISE EXCEPTION 'the transfer asked for another ward' USING ERRCODE = 'HIS23';
      END IF;
      IF bd.code <> tr.requested_ward_type AND NEW.class_difference_reason IS NULL THEN
        RAISE EXCEPTION 'a bed of another class than asked for needs a reason (bed_class_reason_required)' USING ERRCODE = 'HIS23';
      END IF;
      IF EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = tr.admission_id AND s.bed_id = NEW.bed_id AND s.ended_at IS NULL AND s.voided_at IS NULL) THEN
        RAISE EXCEPTION 'a transfer holds another bed than the patient''s own' USING ERRCODE = 'HIS23';
      END IF;
      NEW.expires_at := NULL;
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.bed_id, NEW.admission_id, NEW.transfer_id, NEW.reserved_at, NEW.expires_at, NEW.class_difference_reason, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.bed_id, OLD.admission_id, OLD.transfer_id, OLD.reserved_at, OLD.expires_at, OLD.class_difference_reason, OLD.created_at) THEN
    RAISE EXCEPTION 'what a reservation is never changes' USING ERRCODE = 'HIS23';
  END IF;
  IF OLD.released_at IS NOT NULL OR NEW.release_reason IS NULL OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a reservation is released once, with a reason (reservation_not_live)' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.release_reason = 'EXPIRED' AND (OLD.expires_at IS NULL OR OLD.expires_at > now()) THEN
    RAISE EXCEPTION 'a reservation expires only after its time' USING ERRCODE = 'HIS23';
  END IF;
  NEW.released_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION bed_reservation_guard() FROM PUBLIC;
CREATE TRIGGER bed_reservation_guard BEFORE INSERT OR UPDATE ON bed_reservation FOR EACH ROW EXECUTE FUNCTION bed_reservation_guard();

-- 10. A transfer (AD9, AD13.7). INSERT: REQUESTED, of an IN_WARD admission, by a doctor of its department. UPDATE: REQUESTED -> BED_HELD
-- (a live hold for it exists), BED_HELD -> REQUESTED (the hold is released), BED_HELD -> DONE (the ward received the patient) and
-- REQUESTED or BED_HELD -> CANCELLED (with a reason and no live hold).
CREATE FUNCTION transfer_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  a record;
  live_holds integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT x.status, x.department_id INTO a FROM public.admission x WHERE x.id = NEW.admission_id FOR UPDATE;
    IF NOT FOUND OR a.status <> 'IN_WARD' THEN
      RAISE EXCEPTION 'only a patient in the ward is transferred' USING ERRCODE = 'HIS23';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.app_user u JOIN public.staff s ON s.id = u.staff_id
                    WHERE u.id = public.his_current_user_id() AND s.department_id = a.department_id) THEN
      RAISE EXCEPTION 'a transfer is asked by a doctor of the admission''s department' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.unit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.unit u WHERE u.id = NEW.unit_id AND u.kind IN ('WARD', 'ICU') AND u.active) THEN
      RAISE EXCEPTION 'a transfer names an active ward or ICU' USING ERRCODE = 'HIS23';
    END IF;
    NEW.status := 'REQUESTED';
    NEW.version := 0;
    NEW.requested_at := now();
    NEW.requested_by_id := public.his_current_user_id();
    NEW.bed_held_at := NULL;
    NEW.done_at := NULL;
    NEW.done_by_id := NULL;
    NEW.cancelled_at := NULL;
    NEW.cancel_reason := NULL;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.admission_id, NEW.requested_ward_type, NEW.unit_id, NEW.reason, NEW.urgency, NEW.requested_at, NEW.requested_by_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.admission_id, OLD.requested_ward_type, OLD.unit_id, OLD.reason, OLD.urgency, OLD.requested_at, OLD.requested_by_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what a transfer is never changes' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a transfer moves its version by one' USING ERRCODE = 'HIS23';
  END IF;
  NEW.bed_held_at := OLD.bed_held_at;
  NEW.done_at := OLD.done_at;
  NEW.done_by_id := OLD.done_by_id;
  NEW.cancelled_at := OLD.cancelled_at;
  SELECT count(*) INTO live_holds FROM public.bed_reservation r WHERE r.transfer_id = OLD.id AND r.released_at IS NULL;
  IF OLD.status = 'REQUESTED' AND NEW.status = 'BED_HELD' THEN
    IF live_holds <> 1 THEN
      RAISE EXCEPTION 'a transfer holds a bed once its hold is written' USING ERRCODE = 'HIS23';
    END IF;
    NEW.bed_held_at := now();
  ELSIF OLD.status = 'BED_HELD' AND NEW.status = 'REQUESTED' THEN
    IF live_holds <> 0 THEN
      RAISE EXCEPTION 'a transfer goes back to waiting once its hold is released' USING ERRCODE = 'HIS23';
    END IF;
    NEW.bed_held_at := NULL;
  ELSIF OLD.status = 'BED_HELD' AND NEW.status = 'DONE' THEN
    IF live_holds <> 0 OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a transfer is done once its hold is used' USING ERRCODE = 'HIS23';
    END IF;
    NEW.done_at := now();
    NEW.done_by_id := public.his_current_user_id();
  ELSIF OLD.status IN ('REQUESTED', 'BED_HELD') AND NEW.status = 'CANCELLED' THEN
    IF live_holds <> 0 OR NEW.cancel_reason IS NULL THEN
      RAISE EXCEPTION 'a transfer is cancelled with a reason, after its hold is released' USING ERRCODE = 'HIS23';
    END IF;
    NEW.cancelled_at := now();
  ELSE
    RAISE EXCEPTION 'this change of a transfer is not allowed (transfer_state_changed)' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.status <> 'CANCELLED' THEN
    NEW.cancel_reason := NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION transfer_guard() FROM PUBLIC;
CREATE TRIGGER transfer_guard BEFORE INSERT OR UPDATE ON transfer FOR EACH ROW EXECUTE FUNCTION transfer_guard();

-- At commit: BED_HELD has one live hold and the others none; DONE has the stay it started in the held bed, the old stay ended at the
-- same instant, and exactly one open stay (the new one): one transaction ends the old stay and starts the new one.
CREATE FUNCTION transfer_consistent() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  live_holds integer;
  new_stays integer;
  ended_old integer;
  open_stays integer;
BEGIN
  SELECT count(*) INTO live_holds FROM public.bed_reservation r WHERE r.transfer_id = NEW.id AND r.released_at IS NULL;
  IF live_holds <> (CASE NEW.status WHEN 'BED_HELD' THEN 1 ELSE 0 END) THEN
    RAISE EXCEPTION 'a transfer holds a bed exactly while it is BED_HELD' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.status = 'DONE' THEN
    SELECT count(*) INTO new_stays FROM public.bed_stay s
     WHERE s.transfer_id = NEW.id AND s.admission_id = NEW.admission_id AND s.started_at = NEW.done_at AND s.voided_at IS NULL AND s.ended_at IS NULL;
    SELECT count(*) INTO ended_old FROM public.bed_stay s
     WHERE s.admission_id = NEW.admission_id AND s.ended_at = NEW.done_at AND s.voided_at IS NULL AND s.transfer_id IS DISTINCT FROM NEW.id;
    SELECT count(*) INTO open_stays FROM public.bed_stay s WHERE s.admission_id = NEW.admission_id AND s.ended_at IS NULL AND s.voided_at IS NULL;
    IF new_stays <> 1 OR ended_old <> 1 OR open_stays <> 1 THEN
      RAISE EXCEPTION 'a transfer ends the old stay and starts the new one in one transaction' USING ERRCODE = 'HIS23';
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION transfer_consistent() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER transfer_consistent AFTER INSERT OR UPDATE ON transfer DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION transfer_consistent();

-- 11. The consent (AD3, AD4.4): of a live admission, signed in the past; changed only by a void (once, by the acting user, with a reason).
CREATE FUNCTION admission_consent_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM public.admission a WHERE a.id = NEW.admission_id AND a.status <> 'CANCELLED') THEN
      RAISE EXCEPTION 'a consent is of a live admission' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.signed_at > now() THEN
      RAISE EXCEPTION 'a consent is signed in the past' USING ERRCODE = 'HIS23';
    END IF;
    NEW.voided_at := NULL;
    NEW.voided_by_id := NULL;
    NEW.void_reason := NULL;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.admission_id, NEW.kind, NEW.form_no, NEW.signer_kind, NEW.signer_name, NEW.signer_relationship, NEW.signer_phone, NEW.language, NEW.signed_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.admission_id, OLD.kind, OLD.form_no, OLD.signer_kind, OLD.signer_name, OLD.signer_relationship, OLD.signer_phone, OLD.language, OLD.signed_at, OLD.created_at) THEN
    RAISE EXCEPTION 'what a consent says never changes: a wrong one is voided' USING ERRCODE = 'HIS23';
  END IF;
  IF OLD.voided_at IS NOT NULL OR NEW.void_reason IS NULL THEN
    RAISE EXCEPTION 'a consent is voided once, with a reason' USING ERRCODE = 'HIS23';
  END IF;
  NEW.voided_at := now();
  NEW.voided_by_id := public.his_current_user_id();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION admission_consent_guard() FROM PUBLIC;
CREATE TRIGGER admission_consent_guard BEFORE INSERT OR UPDATE ON admission_consent FOR EACH ROW EXECUTE FUNCTION admission_consent_guard();

-- 12. An estimate (AD4.2): of a live admission, on its price list, the next version; its lines only in the transaction that wrote it,
-- the ROOM line the class's accommodation service; the total is the sum of the priced lines (checked at commit).
CREATE FUNCTION admission_estimate_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  a record;
BEGIN
  SELECT x.status, x.price_list_id INTO a FROM public.admission x WHERE x.id = NEW.admission_id FOR SHARE;
  IF NOT FOUND OR a.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'an estimate is of a live admission' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.price_list_id <> a.price_list_id THEN
    RAISE EXCEPTION 'an estimate is priced on the admission''s own price list' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.version_no <> coalesce((SELECT max(e.version_no) FROM public.admission_estimate e WHERE e.admission_id = NEW.admission_id), 0) + 1 THEN
    RAISE EXCEPTION 'an estimate is the next version' USING ERRCODE = 'HIS23';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.bed_class c WHERE c.code = NEW.bed_class AND c.active) THEN
    RAISE EXCEPTION 'an estimate is for an active bed class' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION admission_estimate_guard() FROM PUBLIC;
CREATE TRIGGER admission_estimate_guard BEFORE INSERT ON admission_estimate FOR EACH ROW EXECUTE FUNCTION admission_estimate_guard();

CREATE FUNCTION admission_estimate_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  e record;
BEGIN
  SELECT x.bed_class, x.created_at INTO e FROM public.admission_estimate x WHERE x.id = NEW.estimate_id;
  IF NOT FOUND OR e.created_at <> now() THEN
    RAISE EXCEPTION 'an estimate''s lines are written with the estimate' USING ERRCODE = 'HIS23';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.billable_service s WHERE s.id = NEW.service_id AND s.active) THEN
    RAISE EXCEPTION 'an estimate line is of an active service' USING ERRCODE = 'HIS23';
  END IF;
  IF (NEW.kind = 'ROOM') <> EXISTS (SELECT 1 FROM public.bed_class c WHERE c.code = e.bed_class AND c.service_id = NEW.service_id) THEN
    RAISE EXCEPTION 'the room line is the bed class''s accommodation service, and only that line' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION admission_estimate_line_guard() FROM PUBLIC;
CREATE TRIGGER admission_estimate_line_guard BEFORE INSERT ON admission_estimate_line FOR EACH ROW EXECUTE FUNCTION admission_estimate_line_guard();

CREATE FUNCTION admission_estimate_total() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.total_paise <> (SELECT coalesce(sum(l.line_total_paise), 0) FROM public.admission_estimate_line l WHERE l.estimate_id = NEW.id)
     OR NOT EXISTS (SELECT 1 FROM public.admission_estimate_line l WHERE l.estimate_id = NEW.id AND l.kind = 'ROOM') THEN
    RAISE EXCEPTION 'an estimate has its room line and a total that is the sum of its priced lines' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION admission_estimate_total() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER admission_estimate_total AFTER INSERT ON admission_estimate DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION admission_estimate_total();

-- 13. The initial assessment (AD3, AD8): of an ALLOTTED admission for version 1 (the ward receives the patient), a correction (a later
-- version) of an IN_WARD one; the next version number. The vitals are kept here: the vitals table is OPD-shaped.
CREATE FUNCTION nursing_assessment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  st public.admission_status;
BEGIN
  SELECT x.status INTO st FROM public.admission x WHERE x.id = NEW.admission_id FOR SHARE;
  IF NOT FOUND OR NOT (st = 'ALLOTTED' AND NEW.version_no = 1 OR st = 'IN_WARD' AND NEW.version_no > 1) THEN
    RAISE EXCEPTION 'the first assessment is written as the ward receives an allotted patient; a correction while the patient is in the ward' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.version_no <> coalesce((SELECT max(n.version_no) FROM public.nursing_assessment n WHERE n.admission_id = NEW.admission_id), 0) + 1 THEN
    RAISE EXCEPTION 'an assessment is the next version' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION nursing_assessment_guard() FROM PUBLIC;
CREATE TRIGGER nursing_assessment_guard BEFORE INSERT ON nursing_assessment FOR EACH ROW EXECUTE FUNCTION nursing_assessment_guard();

-- 14. A wristband print (AD7): of an ALLOTTED or IN_WARD admission; the first is FIRST, every later one a REPRINT with a reason.
CREATE FUNCTION wristband_print_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  st public.admission_status;
BEGIN
  SELECT x.status INTO st FROM public.admission x WHERE x.id = NEW.admission_id FOR SHARE;
  IF NOT FOUND OR st NOT IN ('ALLOTTED', 'IN_WARD') THEN
    RAISE EXCEPTION 'a wristband is printed once a bed is allotted' USING ERRCODE = 'HIS23';
  END IF;
  IF (NEW.kind = 'FIRST') = EXISTS (SELECT 1 FROM public.wristband_print w WHERE w.admission_id = NEW.admission_id) THEN
    RAISE EXCEPTION 'the first print is FIRST and every later one a REPRINT (reprint_reason_required)' USING ERRCODE = 'HIS23';
  END IF;
  NEW.printed_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION wristband_print_guard() FROM PUBLIC;
CREATE TRIGGER wristband_print_guard BEFORE INSERT ON wristband_print FOR EACH ROW EXECUTE FUNCTION wristband_print_guard();

-- 15. A deposit waiver (AD5): PENDING, for a STARTED cash admission that is not an emergency; decided once as its approval request says
-- (billing's builder registers the approval kind inpatient.deposit_waiver and writes the rows).
CREATE FUNCTION deposit_waiver_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PENDING' THEN
      RAISE EXCEPTION 'a new waiver is pending' USING ERRCODE = 'HIS23';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.admission a WHERE a.id = NEW.admission_id AND a.status = 'STARTED' AND a.payer_kind = 'CASH' AND NOT a.is_emergency) THEN
      RAISE EXCEPTION 'a deposit waiver is for a started cash admission that is not an emergency (waiver_not_allowed)' USING ERRCODE = 'HIS23';
    END IF;
    NEW.version := 0;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.admission_id, NEW.amount_paise, NEW.reason, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.admission_id, OLD.amount_paise, OLD.reason, OLD.created_at) THEN
    RAISE EXCEPTION 'what a waiver is never changes' USING ERRCODE = 'HIS23';
  END IF;
  IF OLD.status <> 'PENDING' OR NEW.status NOT IN ('APPROVED', 'REJECTED', 'WITHDRAWN') OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a pending waiver is decided once, and the version moves by one' USING ERRCODE = 'HIS23';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.approval_request r WHERE r.kind = 'inpatient.deposit_waiver' AND r.subject_id = NEW.id AND r.status::text = NEW.status::text) THEN
    RAISE EXCEPTION 'a waiver is decided as its approval request says' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION deposit_waiver_guard() FROM PUBLIC;
CREATE TRIGGER deposit_waiver_guard BEFORE INSERT OR UPDATE ON deposit_waiver FOR EACH ROW EXECUTE FUNCTION deposit_waiver_guard();

-- 16. The encounter (AD3). An inpatient encounter (type IPD) follows its admission: WAITING from the start (no token) until the ward
-- receives the patient (IN_CONSULTATION), or CANCELLED with a cancelled admission. It posts no consultation fee, so encounter_charged
-- applies to OPD and EMERGENCY only. encounter_guard is replaced: an IPD insert is WAITING with no token or referral, its consultation
-- is an active consultation service (the department's own is not required), its consultant is serving staff of the department; its updates
-- are the two moves above; a deposit receipt does not stop a cancel. Nothing changes for OPD and EMERGENCY.
ALTER TABLE encounter DROP CONSTRAINT encounter_state_times;
ALTER TABLE encounter ADD CONSTRAINT encounter_state_times CHECK (
  CASE WHEN type = 'EMERGENCY' THEN
    token_no IS NULL AND cancelled_at IS NULL AND not_seen_at IS NULL AND (
      CASE status
        WHEN 'WAITING' THEN doctor_staff_id IS NULL AND called_at IS NULL AND completed_at IS NULL
        WHEN 'IN_CONSULTATION' THEN doctor_staff_id IS NOT NULL AND called_at IS NOT NULL AND completed_at IS NULL
        WHEN 'COMPLETED' THEN doctor_staff_id IS NOT NULL AND called_at IS NOT NULL AND completed_at IS NOT NULL
        ELSE false
      END)
  WHEN type = 'IPD' THEN
    token_no IS NULL AND not_seen_at IS NULL AND completed_at IS NULL AND (
      CASE status
        WHEN 'WAITING' THEN called_at IS NULL AND cancelled_at IS NULL
        WHEN 'IN_CONSULTATION' THEN called_at IS NOT NULL AND cancelled_at IS NULL
        WHEN 'CANCELLED' THEN called_at IS NULL AND cancelled_at IS NOT NULL
        ELSE false
      END)
  ELSE
    CASE status
      WHEN 'REGISTERED' THEN token_no IS NULL AND called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NULL AND payer_kind = 'CASH'
      WHEN 'WAITING' THEN token_no IS NOT NULL AND called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NULL
      WHEN 'IN_CONSULTATION' THEN token_no IS NOT NULL AND called_at IS NOT NULL AND completed_at IS NULL AND cancelled_at IS NULL
      WHEN 'COMPLETED' THEN token_no IS NOT NULL AND called_at IS NOT NULL AND completed_at IS NOT NULL AND cancelled_at IS NULL
      WHEN 'CANCELLED' THEN called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NOT NULL
      WHEN 'NOT_SEEN' THEN called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NULL
      ELSE false
    END
  END);

DROP TRIGGER encounter_charged ON encounter;
CREATE CONSTRAINT TRIGGER encounter_charged AFTER INSERT ON encounter
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.type <> 'IPD') EXECUTE FUNCTION encounter_charged();


-- encounter_guard (replaced): see section 16.
CREATE OR REPLACE FUNCTION public.encounter_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  acting_staff uuid;
  issued bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('REGISTERED', 'WAITING') THEN
      RAISE EXCEPTION 'a new visit is REGISTERED or WAITING' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a new visit is not cancelled' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.type = 'EMERGENCY' AND (NEW.status <> 'WAITING' OR NEW.token_no IS NOT NULL OR NEW.doctor_staff_id IS NOT NULL OR NEW.referral_id IS NOT NULL) THEN
      RAISE EXCEPTION 'a new emergency case is WAITING, with no token, no doctor and no referral' USING ERRCODE = 'HIS21';
    END IF;
    IF NEW.type = 'IPD' AND (NEW.status <> 'WAITING' OR NEW.token_no IS NOT NULL OR NEW.referral_id IS NOT NULL) THEN
      RAISE EXCEPTION 'a new inpatient encounter is WAITING, with no token and no referral' USING ERRCODE = 'HIS23';
    END IF;
    NEW.version := 0;
    NEW.token_issued_at := CASE WHEN NEW.status = 'WAITING' AND NEW.type = 'OPD' THEN now() END;
    NEW.called_at := NULL;
    NEW.completed_at := NULL;
    NEW.cancelled_at := NULL;
    IF EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'MERGED') THEN
      RAISE EXCEPTION 'a merged record takes no new visit (it is read through its survivor)' USING ERRCODE = 'HIS22';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'a visit is for an active patient record (a merged one is read through its survivor)' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.department d WHERE d.id = NEW.department_id AND d.active) THEN
      RAISE EXCEPTION 'a visit is to an active department' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.billable_service s
                    WHERE s.id = NEW.consultation_service_id AND s.active AND s.category = 'CONSULTATION'
                      AND (s.department_id = NEW.department_id OR NEW.type = 'IPD')) THEN
      RAISE EXCEPTION 'a visit''s consultation is an active consultation of its department' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.type IN ('OPD', 'IPD') AND NOT EXISTS (SELECT 1 FROM public.staff st
                    WHERE st.id = NEW.doctor_staff_id AND st.status IN ('ACTIVE', 'NOTICE')
                      AND st.department_id = NEW.department_id) THEN
      RAISE EXCEPTION 'a visit''s doctor is serving staff of its department' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.price_list p
                    WHERE p.id = NEW.price_list_id
                      AND ((NEW.payer_kind = 'CASH' AND p.payer_type = 'CASH')
                        OR (NEW.payer_kind = 'PANEL' AND p.payer_type <> 'CASH' AND p.active))) THEN
      RAISE EXCEPTION 'a cash visit is on the CASH list, a panel visit on an active panel' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.referral_id IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.opd_referral r
                      WHERE r.id = NEW.referral_id AND r.status = 'OPEN' AND r.patient_id = ANY(public.patient_family_ids(NEW.patient_id))
                        AND r.to_department_id = NEW.department_id) THEN
        RAISE EXCEPTION 'a visit made from a referral is for its patient, in its department, while it is open' USING ERRCODE = 'HIS11';
      END IF;
    END IF;
    IF NEW.token_no IS NOT NULL THEN
      SELECT c.last_value INTO issued FROM public.number_series_counter c
       WHERE c.series = 'opd.token.' || NEW.doctor_staff_id::text AND c.period = to_char(NEW.service_date, 'YYYY-MM-DD');
      IF issued IS DISTINCT FROM NEW.token_no::bigint THEN
        RAISE EXCEPTION 'a token is the value its doctor''s counter for the day handed out' USING ERRCODE = 'HIS11';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.visit_no, NEW.type, NEW.patient_id, NEW.department_id, NEW.consultation_service_id,
      NEW.visit_type, NEW.payer_kind, NEW.price_list_id, NEW.panel_reference, NEW.service_date, NEW.referral_id)
     IS DISTINCT FROM
     (OLD.id, OLD.visit_no, OLD.type, OLD.patient_id, OLD.department_id, OLD.consultation_service_id,
      OLD.visit_type, OLD.payer_kind, OLD.price_list_id, OLD.panel_reference, OLD.service_date, OLD.referral_id)
     OR (NEW.type IN ('OPD', 'IPD') AND NEW.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id) THEN
    RAISE EXCEPTION 'what a visit is never changes' USING ERRCODE = 'HIS11';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a visit moves its version by one' USING ERRCODE = 'HIS11';
  END IF;
  NEW.token_issued_at := OLD.token_issued_at;
  NEW.called_at := OLD.called_at;
  NEW.completed_at := OLD.completed_at;
  NEW.cancelled_at := OLD.cancelled_at;
  NEW.not_seen_at := OLD.not_seen_at;

  IF NEW.type = 'EMERGENCY' THEN
    IF NEW.token_no IS NOT NULL OR NEW.cancel_reason IS NOT NULL OR NEW.status NOT IN ('WAITING', 'IN_CONSULTATION', 'COMPLETED') THEN
      RAISE EXCEPTION 'an emergency case has no token and is never cancelled or closed as not seen' USING ERRCODE = 'HIS21';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ed_case c WHERE c.encounter_id = OLD.id AND c.departed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'the emergency case has been handed over: nothing about it changes' USING ERRCODE = 'HIS21';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF NEW.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id THEN
      IF NEW.doctor_staff_id IS NULL OR acting_staff IS DISTINCT FROM NEW.doctor_staff_id OR NOT EXISTS (
           SELECT 1 FROM public.ed_doctor_assignment a JOIN public.ed_case c ON c.id = a.ed_case_id
            WHERE c.encounter_id = OLD.id AND a.doctor_staff_id = NEW.doctor_staff_id AND a.previous_staff_id IS NOT DISTINCT FROM OLD.doctor_staff_id
              AND a.assigned_at = now()) THEN
        RAISE EXCEPTION 'a case changes doctor only when that doctor takes it (the assignment is written in the same transaction)' USING ERRCODE = 'HIS21';
      END IF;
    END IF;
    IF OLD.status = 'WAITING' AND NEW.status = 'IN_CONSULTATION' THEN
      IF OLD.doctor_staff_id IS NOT NULL OR NEW.doctor_staff_id IS NULL THEN
        RAISE EXCEPTION 'a waiting case is taken by a doctor' USING ERRCODE = 'HIS21';
      END IF;
      NEW.called_at := now();
    ELSIF OLD.status = 'IN_CONSULTATION' AND NEW.status = 'IN_CONSULTATION' THEN
      IF NEW.doctor_staff_id IS NOT DISTINCT FROM OLD.doctor_staff_id THEN
        RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS21';
      END IF;
    ELSIF OLD.status = 'IN_CONSULTATION' AND NEW.status = 'COMPLETED' THEN
      IF NEW.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id OR acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
        RAISE EXCEPTION 'only the case''s doctor finishes it' USING ERRCODE = 'HIS21';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.consultation_note n WHERE n.encounter_id = OLD.id AND n.current_version >= 1) THEN
        RAISE EXCEPTION 'a case cannot be finished without a signed consultation note' USING ERRCODE = 'HIS21';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.ed_case c JOIN public.ed_disposition d ON d.ed_case_id = c.id WHERE c.encounter_id = OLD.id) THEN
        RAISE EXCEPTION 'a case cannot be finished without its disposition' USING ERRCODE = 'HIS21';
      END IF;
      NEW.completed_at := now();
    ELSE
      RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS21';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.type = 'IPD' THEN
    -- An inpatient encounter follows its admission (admission_consistent checks the pair at commit): WAITING while the admission is
    -- started or has a bed, IN_CONSULTATION once the ward received the patient, CANCELLED with a cancelled admission. No token, no
    -- fee, no doctor call-in, and a deposit receipt does not stop the cancel (the deposit is refunded).
    IF NEW.token_no IS NOT NULL OR NEW.referral_id IS NOT NULL OR NEW.not_seen_reason IS NOT NULL THEN
      RAISE EXCEPTION 'an inpatient encounter has no token, referral or not-seen close' USING ERRCODE = 'HIS23';
    END IF;
    IF OLD.status = 'WAITING' AND NEW.status = 'IN_CONSULTATION' THEN
      IF NEW.cancel_reason IS NOT NULL THEN
        RAISE EXCEPTION 'the ward receives the patient: nothing else changes' USING ERRCODE = 'HIS23';
      END IF;
      NEW.called_at := now();
    ELSIF OLD.status = 'WAITING' AND NEW.status = 'CANCELLED' THEN
      IF NEW.cancel_reason IS NULL THEN
        RAISE EXCEPTION 'a cancelled admission has a reason' USING ERRCODE = 'HIS23';
      END IF;
      NEW.cancelled_at := now();
    ELSE
      RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS23';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'REGISTERED' AND NEW.status = 'WAITING' THEN
    IF NEW.token_no IS NULL OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a visit gets its token as it starts waiting' USING ERRCODE = 'HIS11';
    END IF;
    IF OLD.service_date < public.hospital_today() THEN
      RAISE EXCEPTION 'the day of this visit has ended: its fee is no longer collected' USING ERRCODE = 'HIS11';
    END IF;
    IF EXISTS (SELECT 1 FROM public.charge c JOIN public.price_list p ON p.id = c.price_list_id
                WHERE c.encounter_id = OLD.id AND c.entry_type = 'CHARGE' AND p.payer_type = 'CASH' AND c.amount_paise > 0
                  AND public.charge_payable_paise(c.id) > 0
                  AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id)) THEN
      RAISE EXCEPTION 'the token comes after the payment: a cash fee of this visit is unpaid' USING ERRCODE = 'HIS11';
    END IF;
    SELECT c.last_value INTO issued FROM public.number_series_counter c
     WHERE c.series = 'opd.token.' || OLD.doctor_staff_id::text AND c.period = to_char(OLD.service_date, 'YYYY-MM-DD');
    IF issued IS DISTINCT FROM NEW.token_no::bigint THEN
      RAISE EXCEPTION 'a token is the value its doctor''s counter for the day handed out' USING ERRCODE = 'HIS11';
    END IF;
    NEW.token_issued_at := now();
  ELSIF OLD.status IN ('REGISTERED', 'WAITING') AND NEW.status = 'CANCELLED' THEN
    IF NEW.cancel_reason IS NULL OR NEW.token_no IS DISTINCT FROM OLD.token_no THEN
      RAISE EXCEPTION 'a cancelled visit has a reason and keeps the token it had' USING ERRCODE = 'HIS11';
    END IF;
    IF EXISTS (SELECT 1 FROM public.receipt r WHERE r.encounter_id = OLD.id) THEN
      RAISE EXCEPTION 'a paid visit is not cancelled: it needs a refund' USING ERRCODE = 'HIS11';
    END IF;
    NEW.cancelled_at := now();
  ELSIF OLD.status IN ('REGISTERED', 'WAITING') AND NEW.status = 'NOT_SEEN' THEN
    IF OLD.service_date >= public.hospital_today() THEN
      RAISE EXCEPTION 'a visit is closed as not seen only after its day has ended' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL OR NEW.not_seen_reason IS NULL
       OR NEW.not_seen_by_id IS DISTINCT FROM public.his_current_user_id() THEN
      RAISE EXCEPTION 'a visit closed as not seen has a reason, the person who closed it and the token it had' USING ERRCODE = 'HIS11';
    END IF;
    NEW.not_seen_at := now();
  ELSIF OLD.status = 'WAITING' AND NEW.status = 'IN_CONSULTATION' THEN
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'calling in and finishing change only the status' USING ERRCODE = 'HIS11';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor calls the patient in and finishes the visit' USING ERRCODE = 'HIS11';
    END IF;
    IF OLD.service_date < public.hospital_today() THEN
      RAISE EXCEPTION 'a patient is called in only on the visit''s own day' USING ERRCODE = 'HIS11';
    END IF;
    NEW.called_at := now();
  ELSIF OLD.status = 'IN_CONSULTATION' AND NEW.status = 'COMPLETED' THEN
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'calling in and finishing change only the status' USING ERRCODE = 'HIS11';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor calls the patient in and finishes the visit' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.consultation_note n WHERE n.encounter_id = OLD.id AND n.current_version >= 1) THEN
      RAISE EXCEPTION 'a visit cannot be finished without a signed consultation note' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.visit_outcome o WHERE o.encounter_id = OLD.id) THEN
      RAISE EXCEPTION 'a visit cannot be finished without its outcome' USING ERRCODE = 'HIS11';
    END IF;
    NEW.completed_at := now();
  ELSE
    RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS11';
  END IF;
  RETURN NEW;
END $function$;

-- 17. The admission request (HIS16, replaced). Adds ADMITTED: REQUESTED -> ADMITTED when a bed is allotted (an ALLOTTED or IN_WARD admission
-- exists) and back to REQUESTED when that admission is undone or cancelled (the handling stamps are cleared). While a live portal
-- admission exists the request is not handled on the current process (ADMITTED_EXTERNALLY) and not cancelled (HIS23). The rest is as before.
ALTER TABLE admission_request DROP CONSTRAINT admission_request_status_shape;
ALTER TABLE admission_request ADD CONSTRAINT admission_request_status_shape CHECK (CASE status
    WHEN 'REQUESTED' THEN handled_at IS NULL AND handled_by_id IS NULL AND external_ip_number IS NULL AND cancel_reason IS NULL
    WHEN 'ADMITTED' THEN handled_at IS NOT NULL AND handled_by_id IS NOT NULL AND external_ip_number IS NULL AND cancel_reason IS NULL
    WHEN 'ADMITTED_EXTERNALLY' THEN handled_at IS NOT NULL AND handled_by_id IS NOT NULL AND cancel_reason IS NULL
    WHEN 'CANCELLED' THEN handled_at IS NOT NULL AND handled_by_id IS NOT NULL AND external_ip_number IS NULL
                          AND cancel_reason IS NOT NULL AND his_is_clean_text(cancel_reason) AND char_length(cancel_reason) >= 3 AND cancel_reason !~ '  '
    ELSE false END);

CREATE OR REPLACE FUNCTION admission_request_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  acting uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT e.patient_id, e.doctor_staff_id, e.status INTO enc FROM public.encounter e WHERE e.id = NEW.source_encounter_id;
    IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'an admission request is for its visit''s patient' USING ERRCODE = 'HIS16';
    END IF;
    SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF acting IS DISTINCT FROM enc.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor requests an admission' USING ERRCODE = 'HIS16';
    END IF;
    IF enc.status <> 'IN_CONSULTATION' THEN
      RAISE EXCEPTION 'an admission is requested only while the patient is with the doctor' USING ERRCODE = 'HIS16';
    END IF;
    IF NEW.status <> 'REQUESTED' OR NEW.handled_at IS NOT NULL OR NEW.handled_by_id IS NOT NULL
       OR NEW.external_ip_number IS NOT NULL OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a new admission request is REQUESTED' USING ERRCODE = 'HIS16';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.department d WHERE d.id = NEW.department_id AND d.active) THEN
      RAISE EXCEPTION 'an admission is requested to an active department' USING ERRCODE = 'HIS16';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.staff st
                    WHERE st.id = NEW.consultant_staff_id AND st.status IN ('ACTIVE', 'NOTICE') AND st.department_id = NEW.department_id) THEN
      RAISE EXCEPTION 'the consultant is serving staff of the department' USING ERRCODE = 'HIS16';
    END IF;
    NEW.version := 0;
    NEW.requested_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.patient_id, NEW.source_encounter_id, NEW.department_id, NEW.consultant_staff_id, NEW.ward_type, NEW.urgency,
      NEW.diagnosis_code, NEW.diagnosis_text, NEW.note, NEW.requested_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.patient_id, OLD.source_encounter_id, OLD.department_id, OLD.consultant_staff_id, OLD.ward_type, OLD.urgency,
      OLD.diagnosis_code, OLD.diagnosis_text, OLD.note, OLD.requested_at, OLD.created_at) THEN
    RAISE EXCEPTION 'what an admission request is never changes' USING ERRCODE = 'HIS16';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of an admission request moves its version by one' USING ERRCODE = 'HIS16';
  END IF;
  IF OLD.status = 'REQUESTED' AND NEW.status IN ('ADMITTED_EXTERNALLY', 'CANCELLED') THEN
    IF EXISTS (SELECT 1 FROM public.admission a WHERE a.admission_request_id = OLD.id AND a.status <> 'CANCELLED') THEN
      RAISE EXCEPTION 'a request with an admission in progress is not handled or cancelled on its own (admission_live_exists)' USING ERRCODE = 'HIS23';
    END IF;
    NEW.handled_at := now();
    NEW.handled_by_id := public.his_current_user_id();
  ELSIF OLD.status = 'REQUESTED' AND NEW.status = 'ADMITTED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.admission a WHERE a.admission_request_id = OLD.id AND a.status IN ('ALLOTTED', 'IN_WARD')) THEN
      RAISE EXCEPTION 'a request is ADMITTED when a bed is allotted to its admission' USING ERRCODE = 'HIS23';
    END IF;
    NEW.handled_at := now();
    NEW.handled_by_id := public.his_current_user_id();
  ELSIF OLD.status = 'ADMITTED' AND NEW.status = 'REQUESTED' THEN
    IF EXISTS (SELECT 1 FROM public.admission a WHERE a.admission_request_id = OLD.id AND a.status IN ('ALLOTTED', 'IN_WARD')) THEN
      RAISE EXCEPTION 'a request waits again only once its admission has no bed' USING ERRCODE = 'HIS23';
    END IF;
    NEW.handled_at := NULL;
    NEW.handled_by_id := NULL;
    NEW.external_ip_number := NULL;
    NEW.cancel_reason := NULL;
  ELSE
    RAISE EXCEPTION 'an admission request moves from REQUESTED to ADMITTED, ADMITTED_EXTERNALLY or CANCELLED, and from ADMITTED back to REQUESTED' USING ERRCODE = 'HIS16';
  END IF;
  RETURN NEW;
END $$;

-- 18. Admission numbers are handed out only with their admission (HIS13, at commit), as receipt and refund numbers are.
CREATE OR REPLACE FUNCTION number_series_counter_used() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.series = 'billing.receipt' THEN
    IF NOT EXISTS (SELECT 1 FROM public.receipt r
                    WHERE r.receipt_no = 'RC-' || NEW.period || '-'
                                         || (CASE WHEN NEW.last_value < 1000000 THEN lpad(NEW.last_value::text, 6, '0') ELSE NEW.last_value::text END)) THEN
      RAISE EXCEPTION 'a receipt number is handed out only with its receipt' USING ERRCODE = 'HIS13';
    END IF;
  ELSIF NEW.series = 'billing.refund' THEN
    IF NOT EXISTS (SELECT 1 FROM public.billing_refund f
                    WHERE f.refund_no = 'RF-' || NEW.period || '-'
                                        || (CASE WHEN NEW.last_value < 1000000 THEN lpad(NEW.last_value::text, 6, '0') ELSE NEW.last_value::text END)) THEN
      RAISE EXCEPTION 'a refund number is handed out only with its refund' USING ERRCODE = 'HIS13';
    END IF;
  ELSIF NEW.series = 'inpatient.admission' THEN
    IF NOT EXISTS (SELECT 1 FROM public.admission a
                    WHERE a.admission_no = 'IP-' || NEW.period || '-'
                                           || (CASE WHEN NEW.last_value < 1000000 THEN lpad(NEW.last_value::text, 6, '0') ELSE NEW.last_value::text END)) THEN
      RAISE EXCEPTION 'an admission number is handed out only with its admission' USING ERRCODE = 'HIS13';
    END IF;
  ELSIF NEW.series LIKE 'opd.token.%' THEN
    IF NEW.series !~ '^opd\.token\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR NEW.period !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      RAISE EXCEPTION 'an OPD token series names a doctor''s staff id and a hospital date' USING ERRCODE = 'HIS13';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.encounter e
                    WHERE e.doctor_staff_id = substr(NEW.series, 11)::uuid AND e.service_date = NEW.period::date
                      AND e.token_no = NEW.last_value) THEN
      RAISE EXCEPTION 'a token is handed out only with its visit' USING ERRCODE = 'HIS13';
    END IF;
  END IF;
  RETURN NULL;
END $$;

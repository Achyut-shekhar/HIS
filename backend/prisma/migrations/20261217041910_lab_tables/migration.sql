-- CreateEnum
CREATE TYPE "lab_container" AS ENUM ('EDTA', 'FLUORIDE', 'PLAIN', 'URINE');

-- CreateEnum
CREATE TYPE "lab_parameter_kind" AS ENUM ('NUMERIC', 'TEXT');

-- CreateEnum
CREATE TYPE "lab_range_set_status" AS ENUM ('PROVISIONAL', 'APPROVED');

-- CreateEnum
CREATE TYPE "lab_range_sex" AS ENUM ('ANY', 'MALE', 'FEMALE');

-- CreateEnum
CREATE TYPE "lab_delta_kind" AS ENUM ('ABSOLUTE', 'PERCENT');

-- CreateEnum
CREATE TYPE "lab_sample_status" AS ENUM ('AWAITING_COLLECTION', 'COLLECTED', 'RECEIVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "lab_reject_reason" AS ENUM ('CLOTTED', 'HAEMOLYSED', 'MISLABELLED', 'INSUFFICIENT', 'OTHER');

-- CreateEnum
CREATE TYPE "lab_result_status" AS ENUM ('RESULTED', 'VERIFIED', 'RELEASED');

-- CreateEnum
CREATE TYPE "lab_result_flag" AS ENUM ('NORMAL', 'LOW', 'HIGH', 'CRITICAL_LOW', 'CRITICAL_HIGH', 'NO_RANGE');

-- CreateEnum
CREATE TYPE "lab_closure_kind" AS ENUM ('COMMUNICATION', 'ACKNOWLEDGED');

-- CreateEnum
CREATE TYPE "lab_communication_how" AS ENUM ('PHONE', 'IN_PERSON');

-- CreateTable
CREATE TABLE "lab_test_definition" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "service_id" UUID NOT NULL,
    "container" "lab_container" NOT NULL,
    "needs_pathologist" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "lab_test_definition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_test_parameter" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "definition_id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "unit" VARCHAR(30),
    "kind" "lab_parameter_kind" NOT NULL,
    "decimals" INTEGER NOT NULL DEFAULT 0,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "lab_test_parameter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_range_set" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "definition_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "lab_range_set_status" NOT NULL DEFAULT 'PROVISIONAL',
    "effective_from" DATE NOT NULL,
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "lab_range_set_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_parameter_rule" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "set_id" UUID NOT NULL,
    "parameter_id" UUID NOT NULL,
    "critical_low" DECIMAL(14,4),
    "critical_high" DECIMAL(14,4),
    "delta_kind" "lab_delta_kind",
    "delta_threshold" DECIMAL(14,4),
    "delta_window_days" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "lab_parameter_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_range" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "set_id" UUID NOT NULL,
    "parameter_id" UUID NOT NULL,
    "sex" "lab_range_sex" NOT NULL,
    "age_min_days" INTEGER NOT NULL,
    "age_max_days" INTEGER,
    "low" DECIMAL(14,4),
    "high" DECIMAL(14,4),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "lab_range_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_sample" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sample_no" VARCHAR(15),
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "container" "lab_container" NOT NULL,
    "status" "lab_sample_status" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "recollect_of_id" UUID,
    "patient_age_days" INTEGER,
    "patient_sex" VARCHAR(10),
    "collected_at" TIMESTAMPTZ(6),
    "collected_by_id" UUID,
    "id_checked_at" TIMESTAMPTZ(6),
    "id_checked_by_id" UUID,
    "received_at" TIMESTAMPTZ(6),
    "received_by_id" UUID,
    "rejected_at" TIMESTAMPTZ(6),
    "rejected_by_id" UUID,
    "reject_reason" "lab_reject_reason",
    "reject_note" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "lab_sample_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_sample_item" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sample_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "lab_sample_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_result" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_item_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "sample_id" UUID NOT NULL,
    "range_set_id" UUID NOT NULL,
    "status" "lab_result_status" NOT NULL DEFAULT 'RESULTED',
    "version" INTEGER NOT NULL DEFAULT 0,
    "report_version" INTEGER NOT NULL DEFAULT 0,
    "entered_by_id" UUID NOT NULL,
    "entered_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verified_by_id" UUID,
    "verified_at" TIMESTAMPTZ(6),
    "released_by_id" UUID,
    "released_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "lab_result_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_result_value" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "result_id" UUID NOT NULL,
    "parameter_id" UUID NOT NULL,
    "value_text" VARCHAR(200) NOT NULL,
    "value_num" DECIMAL(14,4),
    "flag" "lab_result_flag",
    "delta" BOOLEAN NOT NULL DEFAULT false,
    "previous_value" VARCHAR(200),
    "previous_at" DATE,
    "range_low" DECIMAL(14,4),
    "range_high" DECIMAL(14,4),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "lab_result_value_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_report_version" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "result_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "reason" VARCHAR(200),
    "range_set_id" UUID NOT NULL,
    "entered_by_id" UUID NOT NULL,
    "verified_by_id" UUID NOT NULL,
    "released_by_id" UUID NOT NULL,
    "released_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "lab_report_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_report_value" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "report_id" UUID NOT NULL,
    "parameter_id" UUID NOT NULL,
    "value_text" VARCHAR(200) NOT NULL,
    "value_num" DECIMAL(14,4),
    "flag" "lab_result_flag",
    "delta" BOOLEAN NOT NULL DEFAULT false,
    "previous_value" VARCHAR(200),
    "previous_at" DATE,
    "range_low" DECIMAL(14,4),
    "range_high" DECIMAL(14,4),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "lab_report_value_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_critical_entry" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "result_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "ordering_doctor_staff_id" UUID NOT NULL,
    "verified_by_id" UUID NOT NULL,
    "parameter_code" VARCHAR(30) NOT NULL,
    "flag" "lab_result_flag" NOT NULL,
    "value_text" VARCHAR(200) NOT NULL,
    "opened_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_id" UUID,
    "closed_how" "lab_closure_kind",
    "to_name" VARCHAR(80),
    "to_role" VARCHAR(60),
    "how" "lab_communication_how",
    "told_at" TIMESTAMPTZ(6),
    "read_back" BOOLEAN,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "lab_critical_entry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lab_test_definition_service_id_key" ON "lab_test_definition"("service_id");

-- CreateIndex
CREATE INDEX "lab_test_parameter_definition_id_position_idx" ON "lab_test_parameter"("definition_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "lab_test_parameter_definition_id_code_key" ON "lab_test_parameter"("definition_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "lab_range_set_definition_id_version_key" ON "lab_range_set"("definition_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "lab_parameter_rule_set_id_parameter_id_key" ON "lab_parameter_rule"("set_id", "parameter_id");

-- CreateIndex
CREATE INDEX "lab_range_set_id_parameter_id_idx" ON "lab_range"("set_id", "parameter_id");

-- CreateIndex
CREATE UNIQUE INDEX "lab_sample_sample_no_key" ON "lab_sample"("sample_no");

-- CreateIndex
CREATE INDEX "lab_sample_status_collected_at_idx" ON "lab_sample"("status", "collected_at");

-- CreateIndex
CREATE INDEX "lab_sample_encounter_id_idx" ON "lab_sample"("encounter_id");

-- CreateIndex
CREATE INDEX "lab_sample_patient_id_idx" ON "lab_sample"("patient_id");

-- CreateIndex
CREATE INDEX "lab_sample_recollect_of_id_idx" ON "lab_sample"("recollect_of_id");

-- CreateIndex
CREATE INDEX "lab_sample_item_order_item_id_idx" ON "lab_sample_item"("order_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "lab_sample_item_sample_id_order_item_id_key" ON "lab_sample_item"("sample_id", "order_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "lab_result_order_item_id_key" ON "lab_result"("order_item_id");

-- CreateIndex
CREATE INDEX "lab_result_status_idx" ON "lab_result"("status");

-- CreateIndex
CREATE INDEX "lab_result_encounter_id_idx" ON "lab_result"("encounter_id");

-- CreateIndex
CREATE INDEX "lab_result_patient_id_idx" ON "lab_result"("patient_id");

-- CreateIndex
CREATE INDEX "lab_result_sample_id_idx" ON "lab_result"("sample_id");

-- CreateIndex
CREATE UNIQUE INDEX "lab_result_value_result_id_parameter_id_key" ON "lab_result_value"("result_id", "parameter_id");

-- CreateIndex
CREATE UNIQUE INDEX "lab_report_version_result_id_version_no_key" ON "lab_report_version"("result_id", "version_no");

-- CreateIndex
CREATE INDEX "lab_report_value_parameter_id_idx" ON "lab_report_value"("parameter_id");

-- CreateIndex
CREATE UNIQUE INDEX "lab_report_value_report_id_parameter_id_key" ON "lab_report_value"("report_id", "parameter_id");

-- CreateIndex
CREATE INDEX "lab_critical_entry_opened_at_idx" ON "lab_critical_entry"("opened_at");

-- CreateIndex
CREATE INDEX "lab_critical_entry_patient_id_idx" ON "lab_critical_entry"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "lab_critical_one_open" ON "lab_critical_entry"("result_id") WHERE (closed_at IS NULL);

-- AddForeignKey
ALTER TABLE "lab_test_definition" ADD CONSTRAINT "lab_test_definition_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "billable_service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_test_parameter" ADD CONSTRAINT "lab_test_parameter_definition_id_fkey" FOREIGN KEY ("definition_id") REFERENCES "lab_test_definition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_range_set" ADD CONSTRAINT "lab_range_set_definition_id_fkey" FOREIGN KEY ("definition_id") REFERENCES "lab_test_definition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_parameter_rule" ADD CONSTRAINT "lab_parameter_rule_set_id_fkey" FOREIGN KEY ("set_id") REFERENCES "lab_range_set"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_parameter_rule" ADD CONSTRAINT "lab_parameter_rule_parameter_id_fkey" FOREIGN KEY ("parameter_id") REFERENCES "lab_test_parameter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_range" ADD CONSTRAINT "lab_range_set_id_fkey" FOREIGN KEY ("set_id") REFERENCES "lab_range_set"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_range" ADD CONSTRAINT "lab_range_parameter_id_fkey" FOREIGN KEY ("parameter_id") REFERENCES "lab_test_parameter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_sample" ADD CONSTRAINT "lab_sample_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_sample" ADD CONSTRAINT "lab_sample_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_sample" ADD CONSTRAINT "lab_sample_recollect_of_id_fkey" FOREIGN KEY ("recollect_of_id") REFERENCES "lab_sample"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_sample_item" ADD CONSTRAINT "lab_sample_item_sample_id_fkey" FOREIGN KEY ("sample_id") REFERENCES "lab_sample"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_sample_item" ADD CONSTRAINT "lab_sample_item_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "clinical_order_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_result" ADD CONSTRAINT "lab_result_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "clinical_order_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_result" ADD CONSTRAINT "lab_result_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_result" ADD CONSTRAINT "lab_result_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_result" ADD CONSTRAINT "lab_result_sample_id_fkey" FOREIGN KEY ("sample_id") REFERENCES "lab_sample"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_result" ADD CONSTRAINT "lab_result_range_set_id_fkey" FOREIGN KEY ("range_set_id") REFERENCES "lab_range_set"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_result_value" ADD CONSTRAINT "lab_result_value_result_id_fkey" FOREIGN KEY ("result_id") REFERENCES "lab_result"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_result_value" ADD CONSTRAINT "lab_result_value_parameter_id_fkey" FOREIGN KEY ("parameter_id") REFERENCES "lab_test_parameter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_report_version" ADD CONSTRAINT "lab_report_version_result_id_fkey" FOREIGN KEY ("result_id") REFERENCES "lab_result"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_report_version" ADD CONSTRAINT "lab_report_version_range_set_id_fkey" FOREIGN KEY ("range_set_id") REFERENCES "lab_range_set"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_report_value" ADD CONSTRAINT "lab_report_value_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "lab_report_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_report_value" ADD CONSTRAINT "lab_report_value_parameter_id_fkey" FOREIGN KEY ("parameter_id") REFERENCES "lab_test_parameter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_critical_entry" ADD CONSTRAINT "lab_critical_entry_result_id_fkey" FOREIGN KEY ("result_id") REFERENCES "lab_result"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_critical_entry" ADD CONSTRAINT "lab_critical_entry_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================
-- Slice 11: the laboratory. Hand-written rules for the tables above: shapes, full audit, grants (nothing
-- is deleted; masters, report versions and sample items are insert-only), and the guards. They raise HIS18
-- (bugs or attacks, as the API refuses each case first, so a 500, logged). Each guard runs with
-- search_path = pg_catalog, is not SECURITY DEFINER, and nobody may call it directly.
-- =====================================================================

-- 1. Shapes.
ALTER TABLE lab_test_parameter
  ADD CONSTRAINT lab_parameter_code_shape CHECK (code ~ '^[A-Z][A-Z0-9_]{0,29}$'),
  ADD CONSTRAINT lab_parameter_name_clean CHECK (his_is_clean_text(name) AND char_length(name) >= 1 AND name !~ '  '),
  ADD CONSTRAINT lab_parameter_unit_clean CHECK (unit IS NULL OR (his_is_clean_text(unit) AND char_length(unit) >= 1)),
  ADD CONSTRAINT lab_parameter_decimals CHECK (CASE kind WHEN 'NUMERIC' THEN decimals BETWEEN 0 AND 4 ELSE decimals = 0 END),
  ADD CONSTRAINT lab_parameter_position CHECK ("position" BETWEEN 1 AND 100);
ALTER TABLE lab_range_set
  ADD CONSTRAINT lab_range_set_version CHECK (version >= 1),
  ADD CONSTRAINT lab_range_set_note_clean CHECK (note IS NULL OR (his_is_clean_text(note) AND char_length(note) >= 3));
ALTER TABLE lab_parameter_rule
  ADD CONSTRAINT lab_rule_critical CHECK (critical_low IS NULL OR critical_high IS NULL OR critical_low < critical_high),
  ADD CONSTRAINT lab_rule_delta CHECK (
    (delta_kind IS NULL AND delta_threshold IS NULL AND delta_window_days IS NULL)
    OR (delta_kind IS NOT NULL AND delta_threshold > 0 AND delta_window_days BETWEEN 1 AND 3650));
ALTER TABLE lab_range
  ADD CONSTRAINT lab_range_age CHECK (age_min_days >= 0 AND (age_max_days IS NULL OR age_max_days > age_min_days)),
  ADD CONSTRAINT lab_range_limits CHECK ((low IS NOT NULL OR high IS NOT NULL) AND (low IS NULL OR high IS NULL OR low <= high));
ALTER TABLE lab_sample
  ADD CONSTRAINT lab_sample_no_shape CHECK (sample_no IS NULL OR sample_no ~ '^SM-[0-9]{4}-[0-9]{6}$'),
  ADD CONSTRAINT lab_sample_version CHECK (version >= 0),
  ADD CONSTRAINT lab_sample_age CHECK (patient_age_days IS NULL OR patient_age_days BETWEEN 0 AND 60000),
  ADD CONSTRAINT lab_sample_sex CHECK (patient_sex IS NULL OR patient_sex IN ('FEMALE', 'MALE', 'OTHER')),
  ADD CONSTRAINT lab_sample_note_clean CHECK (reject_note IS NULL OR (his_is_clean_text(reject_note) AND char_length(reject_note) BETWEEN 3 AND 200 AND reject_note !~ '  ')),
  ADD CONSTRAINT lab_sample_state_shape CHECK (CASE status
    WHEN 'AWAITING_COLLECTION' THEN recollect_of_id IS NOT NULL AND sample_no IS NULL AND collected_at IS NULL AND collected_by_id IS NULL
         AND id_checked_at IS NULL AND id_checked_by_id IS NULL AND received_at IS NULL AND received_by_id IS NULL
         AND rejected_at IS NULL AND rejected_by_id IS NULL AND reject_reason IS NULL AND reject_note IS NULL
         AND patient_age_days IS NULL AND patient_sex IS NULL
    WHEN 'COLLECTED' THEN sample_no IS NOT NULL AND collected_at IS NOT NULL AND collected_by_id IS NOT NULL
         AND id_checked_at IS NOT NULL AND id_checked_by_id IS NOT NULL AND received_at IS NULL AND received_by_id IS NULL
         AND rejected_at IS NULL AND rejected_by_id IS NULL AND reject_reason IS NULL AND reject_note IS NULL
         AND patient_age_days IS NOT NULL AND patient_sex IS NOT NULL
    WHEN 'RECEIVED' THEN sample_no IS NOT NULL AND collected_at IS NOT NULL AND collected_by_id IS NOT NULL
         AND id_checked_at IS NOT NULL AND id_checked_by_id IS NOT NULL AND received_at IS NOT NULL AND received_by_id IS NOT NULL
         AND rejected_at IS NULL AND rejected_by_id IS NULL AND reject_reason IS NULL AND reject_note IS NULL
         AND patient_age_days IS NOT NULL AND patient_sex IS NOT NULL
    WHEN 'REJECTED' THEN sample_no IS NOT NULL AND collected_at IS NOT NULL AND collected_by_id IS NOT NULL
         AND id_checked_at IS NOT NULL AND id_checked_by_id IS NOT NULL AND received_at IS NULL AND received_by_id IS NULL
         AND rejected_at IS NOT NULL AND rejected_by_id IS NOT NULL AND reject_reason IS NOT NULL
         AND (reject_reason <> 'OTHER' OR reject_note IS NOT NULL)
         AND patient_age_days IS NOT NULL AND patient_sex IS NOT NULL
    ELSE false END);
ALTER TABLE lab_result
  ADD CONSTRAINT lab_result_versions CHECK (version >= 0 AND report_version >= 0),
  ADD CONSTRAINT lab_result_state_shape CHECK (CASE status
    WHEN 'RESULTED' THEN verified_by_id IS NULL AND verified_at IS NULL AND released_by_id IS NULL AND released_at IS NULL AND report_version = 0
    WHEN 'VERIFIED' THEN verified_by_id IS NOT NULL AND verified_at IS NOT NULL AND released_by_id IS NULL AND released_at IS NULL AND report_version = 0
    WHEN 'RELEASED' THEN verified_by_id IS NOT NULL AND verified_at IS NOT NULL AND released_by_id IS NOT NULL AND released_at IS NOT NULL AND report_version >= 1
    ELSE false END);
ALTER TABLE lab_result_value
  ADD CONSTRAINT lab_result_value_text CHECK (his_is_clean_text(value_text) AND char_length(value_text) BETWEEN 1 AND 200),
  ADD CONSTRAINT lab_result_value_previous CHECK ((previous_value IS NULL) = (previous_at IS NULL) AND (delta = false OR previous_value IS NOT NULL));
ALTER TABLE lab_report_version
  ADD CONSTRAINT lab_report_version_no CHECK (version_no BETWEEN 1 AND 1000),
  ADD CONSTRAINT lab_report_version_reason CHECK (
    (version_no = 1 AND reason IS NULL)
    OR (version_no > 1 AND reason IS NOT NULL AND his_is_clean_text(reason) AND char_length(reason) BETWEEN 5 AND 200 AND reason !~ '  '));
ALTER TABLE lab_report_value
  ADD CONSTRAINT lab_report_value_text CHECK (his_is_clean_text(value_text) AND char_length(value_text) BETWEEN 1 AND 200),
  ADD CONSTRAINT lab_report_value_previous CHECK ((previous_value IS NULL) = (previous_at IS NULL) AND (delta = false OR previous_value IS NOT NULL));
ALTER TABLE lab_critical_entry
  ADD CONSTRAINT lab_critical_flag CHECK (flag IN ('CRITICAL_LOW', 'CRITICAL_HIGH')),
  ADD CONSTRAINT lab_critical_value_text CHECK (his_is_clean_text(value_text) AND char_length(value_text) BETWEEN 1 AND 200),
  -- Closed only with a named recipient: who was told (a name, a role, how, when, a confirmed read-back) or the ordering doctor.
  ADD CONSTRAINT lab_critical_closure_shape CHECK (CASE
    WHEN closed_at IS NULL THEN closed_by_id IS NULL AND closed_how IS NULL AND to_name IS NULL AND to_role IS NULL AND how IS NULL AND told_at IS NULL AND read_back IS NULL
    WHEN closed_how = 'COMMUNICATION' THEN closed_by_id IS NOT NULL AND to_name IS NOT NULL AND to_role IS NOT NULL AND how IS NOT NULL AND told_at IS NOT NULL AND read_back = true
         AND his_is_clean_text(to_name) AND char_length(to_name) BETWEEN 2 AND 80 AND his_is_clean_text(to_role) AND char_length(to_role) BETWEEN 2 AND 60
    WHEN closed_how = 'ACKNOWLEDGED' THEN closed_by_id IS NOT NULL AND to_name IS NULL AND to_role IS NULL AND how IS NULL AND told_at IS NULL AND read_back IS NULL
    ELSE false END);

-- 2. Audit and privileges. Nothing is deleted.
SELECT his_enable_audit('lab_test_definition', 'full');
SELECT his_enable_audit('lab_test_parameter', 'full');
SELECT his_enable_audit('lab_range_set', 'full');
SELECT his_enable_audit('lab_parameter_rule', 'full');
SELECT his_enable_audit('lab_range', 'full');
SELECT his_enable_audit('lab_sample', 'full');
SELECT his_enable_audit('lab_sample_item', 'full');
SELECT his_enable_audit('lab_result', 'full');
SELECT his_enable_audit('lab_result_value', 'full');
SELECT his_enable_audit('lab_report_version', 'full');
SELECT his_enable_audit('lab_report_value', 'full');
SELECT his_enable_audit('lab_critical_entry', 'full');

REVOKE ALL ON lab_test_definition, lab_test_parameter, lab_range_set, lab_parameter_rule, lab_range, lab_sample, lab_sample_item,
              lab_result, lab_result_value, lab_report_version, lab_report_value, lab_critical_entry
  FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON lab_test_definition, lab_test_parameter, lab_range_set, lab_parameter_rule, lab_range, lab_sample, lab_sample_item,
                        lab_result, lab_result_value, lab_report_version, lab_report_value, lab_critical_entry TO his_app;
GRANT UPDATE (sample_no, status, version, patient_age_days, patient_sex, collected_at, collected_by_id, id_checked_at, id_checked_by_id,
              received_at, received_by_id, rejected_at, rejected_by_id, reject_reason, reject_note) ON lab_sample TO his_app;
GRANT UPDATE (status, version, report_version, entered_by_id, entered_at, verified_by_id, verified_at, released_by_id, released_at) ON lab_result TO his_app;
GRANT UPDATE (value_text, value_num, flag, delta, previous_value, previous_at, range_low, range_high) ON lab_result_value TO his_app;
GRANT UPDATE (closed_at, closed_by_id, closed_how, to_name, to_role, how, told_at, read_back) ON lab_critical_entry TO his_app;
-- Reports: the definitions and ranges, and counts of samples; never a result, a value or a person's critical entry.
GRANT SELECT ON lab_test_definition, lab_test_parameter, lab_range_set, lab_parameter_rule, lab_range TO his_report;
GRANT SELECT (id, encounter_id, patient_id, container, status, collected_at, received_at, rejected_at, reject_reason, created_at, created_by_id)
  ON lab_sample TO his_report;

-- 3. Is an ordered test ready to be collected (spec L2)? An ORDERED item of a service that has a definition whose
-- charge has nothing left to pay: no unpaid cash charge above zero with something payable. A panel's, a free test's
-- and a charge exception's (no charge row) are ready.
CREATE FUNCTION lab_item_collectable(p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.clinical_order_item i JOIN public.lab_test_definition d ON d.service_id = i.service_id
                  WHERE i.id = p_item AND i.status = 'ORDERED')
     AND NOT EXISTS (
       SELECT 1 FROM public.charge c JOIN public.price_list pl ON pl.id = c.price_list_id
        WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = p_item AND c.entry_type = 'CHARGE'
          AND pl.payer_type = 'CASH' AND c.amount_paise > 0 AND public.charge_payable_paise(c.id) > 0
          AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id))
$$;
REVOKE ALL ON FUNCTION lab_item_collectable(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lab_item_collectable(uuid) TO his_app;

-- 4. Masters (HIS18): insert only. A definition is of an INVESTIGATION service of the LABORATORY department; its
-- parameters and each range set's rules and ranges are written in the transaction that writes their parent; a new
-- range set starts PROVISIONAL.
CREATE FUNCTION lab_test_definition_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a lab test definition never changes: its ranges are versioned sets' USING ERRCODE = 'HIS18';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.billable_service s JOIN public.department d ON d.id = s.department_id
                  WHERE s.id = NEW.service_id AND s.category = 'INVESTIGATION' AND d.code = 'LABORATORY') THEN
    RAISE EXCEPTION 'a lab test is defined for an investigation of the Laboratory department' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lab_test_definition_guard() FROM PUBLIC;
CREATE TRIGGER lab_test_definition_guard BEFORE INSERT OR UPDATE ON lab_test_definition
  FOR EACH ROW EXECUTE FUNCTION lab_test_definition_guard();

CREATE FUNCTION lab_test_parameter_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a lab test parameter never changes' USING ERRCODE = 'HIS18';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.lab_test_definition d WHERE d.id = NEW.definition_id AND d.created_at = now()) THEN
    RAISE EXCEPTION 'parameters are added only in the transaction that defines their test' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lab_test_parameter_guard() FROM PUBLIC;
CREATE TRIGGER lab_test_parameter_guard BEFORE INSERT OR UPDATE ON lab_test_parameter
  FOR EACH ROW EXECUTE FUNCTION lab_test_parameter_guard();

CREATE FUNCTION lab_range_set_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a lab range set is frozen once written: write a new version' USING ERRCODE = 'HIS18';
  END IF;
  IF NEW.status <> 'PROVISIONAL' THEN
    RAISE EXCEPTION 'a new lab range set starts PROVISIONAL' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lab_range_set_guard() FROM PUBLIC;
CREATE TRIGGER lab_range_set_guard BEFORE INSERT OR UPDATE ON lab_range_set
  FOR EACH ROW EXECUTE FUNCTION lab_range_set_guard();

CREATE FUNCTION lab_parameter_rule_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a lab parameter rule never changes: write a new range set' USING ERRCODE = 'HIS18';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.lab_range_set s JOIN public.lab_test_parameter p ON p.definition_id = s.definition_id
                  WHERE s.id = NEW.set_id AND p.id = NEW.parameter_id AND s.created_at = now()) THEN
    RAISE EXCEPTION 'a rule is of a parameter of its set''s test, written in the transaction that writes the set' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lab_parameter_rule_guard() FROM PUBLIC;
CREATE TRIGGER lab_parameter_rule_guard BEFORE INSERT OR UPDATE ON lab_parameter_rule
  FOR EACH ROW EXECUTE FUNCTION lab_parameter_rule_guard();

CREATE FUNCTION lab_range_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a lab range never changes: write a new range set' USING ERRCODE = 'HIS18';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.lab_range_set s JOIN public.lab_test_parameter p ON p.definition_id = s.definition_id
                  WHERE s.id = NEW.set_id AND p.id = NEW.parameter_id AND s.created_at = now()) THEN
    RAISE EXCEPTION 'a range is of a parameter of its set''s test, written in the transaction that writes the set' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lab_range_guard() FROM PUBLIC;
CREATE TRIGGER lab_range_guard BEFORE INSERT OR UPDATE ON lab_range
  FOR EACH ROW EXECUTE FUNCTION lab_range_guard();

-- 5. The sample (HIS18). INSERT: of the visit's patient, version 0, either COLLECTED (the collector confirmed the
-- patient's identity: the database stamps who and when; the number is a value of the gap-free counter lab.sample for
-- its financial year) or AWAITING_COLLECTION (a recollection of a REJECTED sample of the same visit and container, no
-- number yet). UPDATE: what it is never changes; the version moves by one; only AWAITING_COLLECTION -> COLLECTED
-- (numbered then, every test still ready to collect), COLLECTED -> RECEIVED, COLLECTED -> REJECTED (a reason); the
-- people and times are the acting user and now().
CREATE FUNCTION lab_sample_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  parent record;
  me uuid := public.his_current_user_id();
  counter_value bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT e.patient_id INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a sample is of its visit''s patient' USING ERRCODE = 'HIS18';
    END IF;
    IF NEW.version <> 0 OR NEW.status NOT IN ('COLLECTED', 'AWAITING_COLLECTION') THEN
      RAISE EXCEPTION 'a new sample is COLLECTED or AWAITING_COLLECTION, version 0' USING ERRCODE = 'HIS18';
    END IF;
    IF NEW.status = 'AWAITING_COLLECTION' THEN
      SELECT s.status, s.encounter_id, s.container INTO parent FROM public.lab_sample s WHERE s.id = NEW.recollect_of_id;
      IF NOT FOUND OR parent.status <> 'REJECTED' OR parent.encounter_id <> NEW.encounter_id OR parent.container <> NEW.container THEN
        RAISE EXCEPTION 'a recollection replaces a rejected sample of the same visit and container' USING ERRCODE = 'HIS18';
      END IF;
    ELSE
      IF NEW.sample_no IS NULL OR NEW.sample_no !~ '^SM-[0-9]{4}-[0-9]{6}$' THEN
        RAISE EXCEPTION 'a collected sample has a sample number' USING ERRCODE = 'HIS18';
      END IF;
      SELECT c.last_value INTO counter_value FROM public.number_series_counter c
       WHERE c.series = 'lab.sample' AND c.period = substring(NEW.sample_no from 4 for 4);
      IF NOT FOUND OR substring(NEW.sample_no from 9 for 6)::bigint NOT BETWEEN 1 AND counter_value THEN
        RAISE EXCEPTION 'a sample number is a value of the gap-free sample counter' USING ERRCODE = 'HIS18';
      END IF;
      NEW.collected_at := now();
      NEW.collected_by_id := me;
      NEW.id_checked_at := now();
      NEW.id_checked_by_id := me;
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.encounter_id, NEW.patient_id, NEW.container, NEW.recollect_of_id, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.encounter_id, OLD.patient_id, OLD.container, OLD.recollect_of_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what a sample is never changes' USING ERRCODE = 'HIS18';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a sample moves its version by one' USING ERRCODE = 'HIS18';
  END IF;
  IF OLD.sample_no IS NOT NULL AND NEW.sample_no IS DISTINCT FROM OLD.sample_no THEN
    RAISE EXCEPTION 'a sample number never changes' USING ERRCODE = 'HIS18';
  END IF;
  IF OLD.status = 'AWAITING_COLLECTION' AND NEW.status = 'COLLECTED' THEN
    IF NEW.sample_no IS NULL OR NEW.sample_no !~ '^SM-[0-9]{4}-[0-9]{6}$' THEN
      RAISE EXCEPTION 'a collected sample has a sample number' USING ERRCODE = 'HIS18';
    END IF;
    SELECT c.last_value INTO counter_value FROM public.number_series_counter c
     WHERE c.series = 'lab.sample' AND c.period = substring(NEW.sample_no from 4 for 4);
    IF NOT FOUND OR substring(NEW.sample_no from 9 for 6)::bigint NOT BETWEEN 1 AND counter_value THEN
      RAISE EXCEPTION 'a sample number is a value of the gap-free sample counter' USING ERRCODE = 'HIS18';
    END IF;
    IF EXISTS (SELECT 1 FROM public.lab_sample_item x WHERE x.sample_id = OLD.id AND NOT public.lab_item_collectable(x.order_item_id)) THEN
      RAISE EXCEPTION 'a test is collected only while it is ordered and paid for (or owes nothing)' USING ERRCODE = 'HIS18';
    END IF;
    NEW.collected_at := now();
    NEW.collected_by_id := me;
    NEW.id_checked_at := now();
    NEW.id_checked_by_id := me;
  ELSIF OLD.status = 'COLLECTED' AND NEW.status = 'RECEIVED' THEN
    NEW.received_at := now();
    NEW.received_by_id := me;
  ELSIF OLD.status = 'COLLECTED' AND NEW.status = 'REJECTED' THEN
    NEW.rejected_at := now();
    NEW.rejected_by_id := me;
  ELSE
    RAISE EXCEPTION 'a sample moves only AWAITING_COLLECTION -> COLLECTED, COLLECTED -> RECEIVED or REJECTED' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lab_sample_guard() FROM PUBLIC;
CREATE TRIGGER lab_sample_guard BEFORE INSERT OR UPDATE ON lab_sample
  FOR EACH ROW EXECUTE FUNCTION lab_sample_guard();

-- A sample has at least one test, in the transaction that writes it.
CREATE FUNCTION lab_sample_has_items() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.lab_sample_item x WHERE x.sample_id = NEW.id) THEN
    RAISE EXCEPTION 'a sample has at least one test' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION lab_sample_has_items() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER lab_sample_has_items AFTER INSERT ON lab_sample
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lab_sample_has_items();

-- 6. A test on a sample (HIS18): insert only. An ORDERED item of the sample's visit and patient whose definition's
-- container is the sample's; held by no other live sample; and, unless the sample is a recollection (which was
-- paid before), ready to collect (paid, or owing nothing): an unpaid cash test is refused here, whatever the writer.
CREATE FUNCTION lab_sample_item_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  s record;
  i record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a sample''s test never changes' USING ERRCODE = 'HIS18';
  END IF;
  SELECT x.status, x.encounter_id, x.patient_id, x.container INTO s FROM public.lab_sample x WHERE x.id = NEW.sample_id FOR SHARE;
  IF NOT FOUND OR s.status NOT IN ('COLLECTED', 'AWAITING_COLLECTION') THEN
    RAISE EXCEPTION 'tests are added to a sample only while it is collected or awaiting collection' USING ERRCODE = 'HIS18';
  END IF;
  SELECT it.encounter_id, it.patient_id, it.status, d.container INTO i
    FROM public.clinical_order_item it JOIN public.lab_test_definition d ON d.service_id = it.service_id
   WHERE it.id = NEW.order_item_id;
  IF NOT FOUND OR i.encounter_id <> s.encounter_id OR i.patient_id <> s.patient_id OR i.status <> 'ORDERED' THEN
    RAISE EXCEPTION 'a sample holds ordered lab tests of its own visit and patient' USING ERRCODE = 'HIS18';
  END IF;
  IF i.container <> s.container THEN
    RAISE EXCEPTION 'a test goes in the container its definition names' USING ERRCODE = 'HIS18';
  END IF;
  IF s.status = 'COLLECTED' AND NOT public.lab_item_collectable(NEW.order_item_id) THEN
    RAISE EXCEPTION 'a test is collected only once it is paid for (or owes nothing)' USING ERRCODE = 'HIS18';
  END IF;
  IF EXISTS (SELECT 1 FROM public.lab_sample_item o JOIN public.lab_sample os ON os.id = o.sample_id
              WHERE o.order_item_id = NEW.order_item_id AND o.sample_id <> NEW.sample_id AND os.status <> 'REJECTED') THEN
    RAISE EXCEPTION 'a test is on one live sample at a time' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lab_sample_item_guard() FROM PUBLIC;
CREATE TRIGGER lab_sample_item_guard BEFORE INSERT OR UPDATE ON lab_sample_item
  FOR EACH ROW EXECUTE FUNCTION lab_sample_item_guard();

-- 7. The result of a test (HIS18). INSERT: RESULTED, version 0, on an ORDERED item held by a RECEIVED sample of its
-- visit and patient, against a range set of the item's own test; the database stamps who entered it and when.
-- UPDATE: what it is never changes; the version moves by one; RESULTED -> RESULTED (a save: the enterer is the acting
-- user), RESULTED -> VERIFIED (every parameter has a value; the acting user verifies), VERIFIED -> RELEASED (the
-- acting user releases: for a test that needs a pathologist, never the person who entered or verified it, nor anyone
-- who typed one of its values; otherwise the verifier, at the moment of verifying) and RELEASED -> RELEASED (an
-- amendment: only report_version moves, by one).
CREATE FUNCTION lab_result_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  me uuid := public.his_current_user_id();
  it record;
  needs boolean;
  wanted int;
  have int;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT i.encounter_id, i.patient_id, i.status, i.service_id INTO it FROM public.clinical_order_item i WHERE i.id = NEW.order_item_id;
    IF NOT FOUND OR it.status <> 'ORDERED' OR it.encounter_id <> NEW.encounter_id OR it.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a result is of an ordered test of its visit and patient' USING ERRCODE = 'HIS18';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.lab_sample_item x JOIN public.lab_sample s ON s.id = x.sample_id
                    WHERE x.order_item_id = NEW.order_item_id AND s.id = NEW.sample_id AND s.status = 'RECEIVED') THEN
      RAISE EXCEPTION 'results are entered only on a received sample that holds the test' USING ERRCODE = 'HIS18';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.lab_range_set rs JOIN public.lab_test_definition d ON d.id = rs.definition_id
                    WHERE rs.id = NEW.range_set_id AND d.service_id = it.service_id) THEN
      RAISE EXCEPTION 'a result is checked against a range set of its own test' USING ERRCODE = 'HIS18';
    END IF;
    IF NEW.status <> 'RESULTED' OR NEW.version <> 0 OR NEW.report_version <> 0 THEN
      RAISE EXCEPTION 'a new result is RESULTED, version 0' USING ERRCODE = 'HIS18';
    END IF;
    NEW.entered_by_id := me;
    NEW.entered_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.order_item_id, NEW.encounter_id, NEW.patient_id, NEW.sample_id, NEW.range_set_id, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.order_item_id, OLD.encounter_id, OLD.patient_id, OLD.sample_id, OLD.range_set_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what a result is never changes' USING ERRCODE = 'HIS18';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a result moves its version by one' USING ERRCODE = 'HIS18';
  END IF;
  SELECT d.needs_pathologist INTO needs
    FROM public.clinical_order_item i JOIN public.lab_test_definition d ON d.service_id = i.service_id WHERE i.id = OLD.order_item_id;
  IF OLD.status = 'RESULTED' AND NEW.status = 'RESULTED' THEN
    IF (NEW.verified_by_id, NEW.released_by_id, NEW.report_version) IS DISTINCT FROM (OLD.verified_by_id, OLD.released_by_id, OLD.report_version) THEN
      RAISE EXCEPTION 'a save changes only the values' USING ERRCODE = 'HIS18';
    END IF;
    NEW.entered_by_id := me;
    NEW.entered_at := now();
  ELSIF OLD.status = 'RESULTED' AND NEW.status = 'VERIFIED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.clinical_order_item i WHERE i.id = OLD.order_item_id AND i.status = 'ORDERED') THEN
      RAISE EXCEPTION 'a cancelled test is not verified' USING ERRCODE = 'HIS18';
    END IF;
    SELECT count(*) INTO wanted FROM public.lab_test_parameter p
      JOIN public.lab_range_set rs ON rs.definition_id = p.definition_id WHERE rs.id = OLD.range_set_id;
    SELECT count(*) INTO have FROM public.lab_result_value v WHERE v.result_id = OLD.id;
    IF have <> wanted THEN
      RAISE EXCEPTION 'every parameter has a value before a result is verified' USING ERRCODE = 'HIS18';
    END IF;
    NEW.entered_by_id := OLD.entered_by_id;
    NEW.entered_at := OLD.entered_at;
    NEW.verified_by_id := me;
    NEW.verified_at := now();
  ELSIF OLD.status = 'VERIFIED' AND NEW.status = 'RELEASED' THEN
    IF needs THEN
      IF me IN (OLD.entered_by_id, OLD.verified_by_id)
         OR EXISTS (SELECT 1 FROM public.lab_result_value v WHERE v.result_id = OLD.id AND me IN (v.created_by_id, v.updated_by_id)) THEN
        RAISE EXCEPTION 'a pathologist release is by someone other than the person who entered or verified the result' USING ERRCODE = 'HIS18';
      END IF;
    ELSIF me <> OLD.verified_by_id THEN
      RAISE EXCEPTION 'a test that needs no pathologist is released by the person who verified it' USING ERRCODE = 'HIS18';
    END IF;
    IF NEW.report_version <> 1 THEN
      RAISE EXCEPTION 'a release writes report version 1' USING ERRCODE = 'HIS18';
    END IF;
    NEW.entered_by_id := OLD.entered_by_id;
    NEW.entered_at := OLD.entered_at;
    NEW.verified_by_id := OLD.verified_by_id;
    NEW.verified_at := OLD.verified_at;
    NEW.released_by_id := me;
    NEW.released_at := now();
  ELSIF OLD.status = 'RELEASED' AND NEW.status = 'RELEASED' THEN
    IF NEW.report_version <> OLD.report_version + 1
       OR (NEW.entered_by_id, NEW.entered_at, NEW.verified_by_id, NEW.verified_at, NEW.released_by_id, NEW.released_at)
          IS DISTINCT FROM (OLD.entered_by_id, OLD.entered_at, OLD.verified_by_id, OLD.verified_at, OLD.released_by_id, OLD.released_at) THEN
      RAISE EXCEPTION 'an amendment moves only the report version, by one' USING ERRCODE = 'HIS18';
    END IF;
  ELSE
    RAISE EXCEPTION 'a result moves only RESULTED -> VERIFIED -> RELEASED (a save and an amendment keep their status)' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lab_result_guard() FROM PUBLIC;
CREATE TRIGGER lab_result_guard BEFORE INSERT OR UPDATE ON lab_result
  FOR EACH ROW EXECUTE FUNCTION lab_result_guard();

-- A released result has its newest report version.
CREATE FUNCTION lab_result_report_matches() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status = 'RELEASED'
     AND NEW.report_version IS DISTINCT FROM (SELECT max(r.version_no) FROM public.lab_report_version r WHERE r.result_id = NEW.id) THEN
    RAISE EXCEPTION 'a released result''s report version is the newest report version written for it' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION lab_result_report_matches() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER lab_result_report_matches AFTER INSERT OR UPDATE ON lab_result
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lab_result_report_matches();

-- 8. The values of a result (HIS18): of a parameter of the result's test, written only while the result is RESULTED
-- (the result row is held FOR SHARE, so a verification waits for the save, or the save sees VERIFIED): frozen after.
CREATE FUNCTION lab_result_value_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r record;
BEGIN
  SELECT x.status, x.range_set_id INTO r FROM public.lab_result x WHERE x.id = NEW.result_id FOR SHARE;
  IF NOT FOUND OR r.status <> 'RESULTED' THEN
    RAISE EXCEPTION 'result values are frozen once the result is verified' USING ERRCODE = 'HIS18';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.lab_test_parameter p JOIN public.lab_range_set rs ON rs.definition_id = p.definition_id
                  WHERE p.id = NEW.parameter_id AND rs.id = r.range_set_id) THEN
    RAISE EXCEPTION 'a value is of a parameter of the result''s test' USING ERRCODE = 'HIS18';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.id, NEW.result_id, NEW.parameter_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.result_id, OLD.parameter_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what a result value is never changes' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lab_result_value_guard() FROM PUBLIC;
CREATE TRIGGER lab_result_value_guard BEFORE INSERT OR UPDATE ON lab_result_value
  FOR EACH ROW EXECUTE FUNCTION lab_result_value_guard();

-- 9. Report versions (HIS18): insert only, never changed or deleted. Version 1 is the release (no reason), a later one
-- an amendment (a reason, by the acting user). The writer is the acting user; the result row is held FOR SHARE and
-- already says RELEASED with this version number; the people are the result's. A test that needs a pathologist is never
-- released by its enterer or verifier. The database stamps the time.
CREATE FUNCTION lab_report_version_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r record;
  needs boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a report version never changes: amend it with a new version' USING ERRCODE = 'HIS18';
  END IF;
  SELECT x.status, x.report_version, x.range_set_id, x.entered_by_id, x.verified_by_id, x.released_by_id, x.order_item_id INTO r
    FROM public.lab_result x WHERE x.id = NEW.result_id FOR SHARE;
  IF NOT FOUND OR r.status <> 'RELEASED' OR r.report_version <> NEW.version_no OR r.range_set_id <> NEW.range_set_id THEN
    RAISE EXCEPTION 'a report version is written for a released result, with its next version number and range set' USING ERRCODE = 'HIS18';
  END IF;
  IF NEW.released_by_id <> public.his_current_user_id() OR NEW.entered_by_id <> r.entered_by_id OR NEW.verified_by_id <> r.verified_by_id THEN
    RAISE EXCEPTION 'a report version names the acting user as its releaser and the result''s enterer and verifier' USING ERRCODE = 'HIS18';
  END IF;
  IF NEW.version_no = 1 AND NEW.released_by_id <> r.released_by_id THEN
    RAISE EXCEPTION 'version 1 is written by the person who released the result' USING ERRCODE = 'HIS18';
  END IF;
  SELECT d.needs_pathologist INTO needs
    FROM public.clinical_order_item i JOIN public.lab_test_definition d ON d.service_id = i.service_id WHERE i.id = r.order_item_id;
  IF needs AND NEW.version_no = 1 AND NEW.released_by_id IN (NEW.entered_by_id, NEW.verified_by_id) THEN
    RAISE EXCEPTION 'a pathologist release is by someone other than the person who entered or verified the result' USING ERRCODE = 'HIS18';
  END IF;
  NEW.released_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lab_report_version_guard() FROM PUBLIC;
CREATE TRIGGER lab_report_version_guard BEFORE INSERT OR UPDATE ON lab_report_version
  FOR EACH ROW EXECUTE FUNCTION lab_report_version_guard();

CREATE FUNCTION lab_report_value_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a report value never changes' USING ERRCODE = 'HIS18';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.lab_report_version v
                   JOIN public.lab_range_set rs ON rs.id = v.range_set_id
                   JOIN public.lab_test_parameter p ON p.definition_id = rs.definition_id
                  WHERE v.id = NEW.report_id AND p.id = NEW.parameter_id AND v.created_at = now()) THEN
    RAISE EXCEPTION 'a report value is of a parameter of the report''s test, written in the transaction that writes the report' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lab_report_value_guard() FROM PUBLIC;
CREATE TRIGGER lab_report_value_guard BEFORE INSERT OR UPDATE ON lab_report_value
  FOR EACH ROW EXECUTE FUNCTION lab_report_value_guard();

CREATE FUNCTION lab_report_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (SELECT count(*) FROM public.lab_report_value v WHERE v.report_id = NEW.id)
     <> (SELECT count(*) FROM public.lab_test_parameter p JOIN public.lab_range_set rs ON rs.definition_id = p.definition_id WHERE rs.id = NEW.range_set_id) THEN
    RAISE EXCEPTION 'a report version has a value for every parameter of its test' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION lab_report_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER lab_report_complete AFTER INSERT ON lab_report_version
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lab_report_complete();

-- 10. Critical values (HIS18). INSERT: open, on a VERIFIED or RELEASED result of its visit and patient, for the visit's
-- doctor and the result's verifier, with a critical flag. UPDATE: only the closing, once: by a named recipient
-- (a name, a role, how, when, with a read-back) or by the ordering doctor's acknowledgement; the closer is the acting
-- user and the time the database's now(). A told_at the writer left empty is now(); it is never before the entry opened.
CREATE FUNCTION lab_critical_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r record;
  enc record;
  me uuid := public.his_current_user_id();
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT x.status, x.encounter_id, x.patient_id, x.verified_by_id INTO r FROM public.lab_result x WHERE x.id = NEW.result_id FOR SHARE;
    IF NOT FOUND OR r.status NOT IN ('VERIFIED', 'RELEASED') OR r.encounter_id <> NEW.encounter_id OR r.patient_id <> NEW.patient_id
       OR r.verified_by_id <> NEW.verified_by_id THEN
      RAISE EXCEPTION 'a critical value is of a verified result, with its visit, patient and verifier' USING ERRCODE = 'HIS18';
    END IF;
    SELECT e.doctor_staff_id INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF NOT FOUND OR enc.doctor_staff_id <> NEW.ordering_doctor_staff_id THEN
      RAISE EXCEPTION 'a critical value names the visit''s doctor' USING ERRCODE = 'HIS18';
    END IF;
    IF NEW.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a critical value opens open' USING ERRCODE = 'HIS18';
    END IF;
    NEW.opened_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.result_id, NEW.encounter_id, NEW.patient_id, NEW.ordering_doctor_staff_id, NEW.verified_by_id, NEW.parameter_code, NEW.flag, NEW.value_text, NEW.opened_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.result_id, OLD.encounter_id, OLD.patient_id, OLD.ordering_doctor_staff_id, OLD.verified_by_id, OLD.parameter_code, OLD.flag, OLD.value_text, OLD.opened_at, OLD.created_at) THEN
    RAISE EXCEPTION 'what a critical value is never changes' USING ERRCODE = 'HIS18';
  END IF;
  IF OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a closed critical value never changes' USING ERRCODE = 'HIS18';
  END IF;
  IF NEW.closed_how IS NULL THEN
    RAISE EXCEPTION 'a critical value is closed with a named recipient' USING ERRCODE = 'HIS18';
  END IF;
  IF NEW.closed_how = 'COMMUNICATION' THEN
    IF NEW.to_name IS NULL OR NEW.to_role IS NULL OR NEW.how IS NULL OR NEW.read_back IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'a critical value is closed with a named recipient: a name, a role, how, and a read-back' USING ERRCODE = 'HIS18';
    END IF;
    NEW.told_at := coalesce(NEW.told_at, now());
    IF NEW.told_at < OLD.opened_at THEN
      RAISE EXCEPTION 'the recipient cannot have been told before the critical value opened' USING ERRCODE = 'HIS18';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.app_user u WHERE u.id = me AND u.staff_id = OLD.ordering_doctor_staff_id) THEN
      RAISE EXCEPTION 'only the ordering doctor acknowledges a critical value' USING ERRCODE = 'HIS18';
    END IF;
  END IF;
  NEW.closed_at := now();
  NEW.closed_by_id := me;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lab_critical_entry_guard() FROM PUBLIC;
CREATE TRIGGER lab_critical_entry_guard BEFORE INSERT OR UPDATE ON lab_critical_entry
  FOR EACH ROW EXECUTE FUNCTION lab_critical_entry_guard();

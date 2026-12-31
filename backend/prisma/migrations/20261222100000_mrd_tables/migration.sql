-- Slice 26 (E2, E3, E5, E8): the medical record (chart) of an ended stay, its closing history, its coding, the procedure master, the items accepted as missing and the
-- retention rules. Rules in SQL: migration mrd_guards (HIS34).

-- CreateTable
CREATE TABLE "mrd_chart" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "status" VARCHAR(8) NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 0,
    "file_received_on" DATE,
    "file_received_by_staff_id" UUID,
    "paper_pages_filed" BOOLEAN NOT NULL DEFAULT false,
    "closure_no" INTEGER NOT NULL DEFAULT 0,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_staff_id" UUID,
    "retention_class" VARCHAR(7),
    "retain_until" DATE,
    "retention_rule_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mrd_chart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mrd_chart_event" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "chart_id" UUID NOT NULL,
    "kind" VARCHAR(8) NOT NULL,
    "closure_no" INTEGER NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "by_staff_id" UUID NOT NULL,
    "reason" VARCHAR(500),
    "approval_request_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mrd_chart_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mrd_chart_diagnosis" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "chart_id" UUID NOT NULL,
    "role" VARCHAR(16) NOT NULL,
    "icd10_code" VARCHAR(16) NOT NULL,
    "position" SMALLINT NOT NULL,
    "superseded_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mrd_chart_diagnosis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "procedure_code" (
    "code" VARCHAR(16) NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "system" VARCHAR(30) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "procedure_code_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "mrd_chart_procedure" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "chart_id" UUID NOT NULL,
    "procedure_code" VARCHAR(16) NOT NULL,
    "done_on" DATE NOT NULL,
    "ot_case_id" UUID,
    "position" SMALLINT NOT NULL,
    "superseded_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mrd_chart_procedure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mrd_chart_exception" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "chart_id" UUID NOT NULL,
    "item_id" VARCHAR(30) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "by_staff_id" UUID NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mrd_chart_exception_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mrd_retention_rule" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "class" VARCHAR(7) NOT NULL,
    "years" INTEGER,
    "minor_until_age" INTEGER,
    "hold" BOOLEAN NOT NULL DEFAULT false,
    "effective_from" DATE NOT NULL,
    "approval_request_id" UUID,
    "approved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_by_staff_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mrd_retention_rule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mrd_chart_admission_id_key" ON "mrd_chart"("admission_id");

-- CreateIndex
CREATE INDEX "mrd_chart_patient_id_idx" ON "mrd_chart"("patient_id");

-- CreateIndex
CREATE INDEX "mrd_chart_status_closed_at_idx" ON "mrd_chart"("status", "closed_at");

-- CreateIndex
CREATE UNIQUE INDEX "mrd_chart_event_chart_id_closure_no_kind_key" ON "mrd_chart_event"("chart_id", "closure_no", "kind");

-- CreateIndex
CREATE INDEX "mrd_chart_diagnosis_chart_id_idx" ON "mrd_chart_diagnosis"("chart_id");

-- CreateIndex
CREATE UNIQUE INDEX "mrd_chart_diagnosis_live_position" ON "mrd_chart_diagnosis"("chart_id", "role", "position") WHERE (superseded_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "mrd_chart_diagnosis_live_code" ON "mrd_chart_diagnosis"("chart_id", "icd10_code") WHERE ((superseded_at IS NULL) AND ((role)::text = ANY ((ARRAY['PRINCIPAL'::character varying, 'SECONDARY'::character varying])::text[])));

-- CreateIndex
CREATE INDEX "mrd_chart_procedure_chart_id_idx" ON "mrd_chart_procedure"("chart_id");

-- CreateIndex
CREATE UNIQUE INDEX "mrd_chart_procedure_live_position" ON "mrd_chart_procedure"("chart_id", "position") WHERE (superseded_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "mrd_chart_procedure_live_day" ON "mrd_chart_procedure"("chart_id", "procedure_code", "done_on") WHERE (superseded_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "mrd_chart_exception_chart_id_item_id_key" ON "mrd_chart_exception"("chart_id", "item_id");

-- CreateIndex
CREATE UNIQUE INDEX "mrd_retention_rule_class_effective_from_key" ON "mrd_retention_rule"("class", "effective_from");

-- AddForeignKey
ALTER TABLE "mrd_chart" ADD CONSTRAINT "mrd_chart_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_chart" ADD CONSTRAINT "mrd_chart_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_chart" ADD CONSTRAINT "mrd_chart_file_received_by_staff_id_fkey" FOREIGN KEY ("file_received_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_chart" ADD CONSTRAINT "mrd_chart_closed_by_staff_id_fkey" FOREIGN KEY ("closed_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_chart" ADD CONSTRAINT "mrd_chart_retention_rule_id_fkey" FOREIGN KEY ("retention_rule_id") REFERENCES "mrd_retention_rule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_chart_event" ADD CONSTRAINT "mrd_chart_event_chart_id_fkey" FOREIGN KEY ("chart_id") REFERENCES "mrd_chart"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_chart_event" ADD CONSTRAINT "mrd_chart_event_by_staff_id_fkey" FOREIGN KEY ("by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_chart_diagnosis" ADD CONSTRAINT "mrd_chart_diagnosis_chart_id_fkey" FOREIGN KEY ("chart_id") REFERENCES "mrd_chart"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_chart_diagnosis" ADD CONSTRAINT "mrd_chart_diagnosis_icd10_code_fkey" FOREIGN KEY ("icd10_code") REFERENCES "icd10_code"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_chart_procedure" ADD CONSTRAINT "mrd_chart_procedure_chart_id_fkey" FOREIGN KEY ("chart_id") REFERENCES "mrd_chart"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_chart_procedure" ADD CONSTRAINT "mrd_chart_procedure_procedure_code_fkey" FOREIGN KEY ("procedure_code") REFERENCES "procedure_code"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_chart_procedure" ADD CONSTRAINT "mrd_chart_procedure_ot_case_id_fkey" FOREIGN KEY ("ot_case_id") REFERENCES "ot_case"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_chart_exception" ADD CONSTRAINT "mrd_chart_exception_chart_id_fkey" FOREIGN KEY ("chart_id") REFERENCES "mrd_chart"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_chart_exception" ADD CONSTRAINT "mrd_chart_exception_by_staff_id_fkey" FOREIGN KEY ("by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_retention_rule" ADD CONSTRAINT "mrd_retention_rule_approved_by_staff_id_fkey" FOREIGN KEY ("approved_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---- Shapes
ALTER TABLE mrd_chart ADD CONSTRAINT mrd_chart_shape CHECK (
  status IN ('OPEN', 'CLOSED', 'REOPENED') AND version >= 0 AND closure_no >= 0
  AND (retention_class IS NULL OR retention_class IN ('MLC', 'DEATH', 'MINOR', 'GENERAL'))
  AND (file_received_on IS NULL) = (file_received_by_staff_id IS NULL)
  AND CASE status
        WHEN 'OPEN' THEN closure_no = 0 AND closed_at IS NULL AND closed_by_staff_id IS NULL AND retention_class IS NULL AND retain_until IS NULL AND retention_rule_id IS NULL
        WHEN 'REOPENED' THEN closure_no >= 1
        ELSE closure_no >= 1 AND closed_at IS NOT NULL AND closed_by_staff_id IS NOT NULL AND retention_class IS NOT NULL AND retention_rule_id IS NOT NULL END);
ALTER TABLE mrd_chart_event ADD CONSTRAINT mrd_chart_event_shape CHECK (
  kind IN ('CLOSED', 'REOPENED') AND closure_no >= 1 AND (reason IS NULL OR char_length(btrim(reason)) >= 20)
  AND ((kind = 'REOPENED') = (approval_request_id IS NOT NULL)) AND ((kind = 'REOPENED') = (reason IS NOT NULL)));
ALTER TABLE mrd_chart_diagnosis ADD CONSTRAINT mrd_chart_diagnosis_shape CHECK (
  role IN ('PRINCIPAL', 'SECONDARY', 'EXTERNAL_CAUSE', 'UNDERLYING_DEATH')
  AND CASE role WHEN 'SECONDARY' THEN position BETWEEN 1 AND 20 ELSE position = 0 END
  AND (role <> 'EXTERNAL_CAUSE' OR substring(icd10_code from 1 for 3) BETWEEN 'V01' AND 'Y98'));
ALTER TABLE procedure_code ADD CONSTRAINT procedure_code_shape CHECK (code ~ '^[A-Z0-9][A-Z0-9.-]{1,15}$' AND char_length(btrim(title)) >= 2 AND char_length(btrim(system)) >= 2);
ALTER TABLE mrd_chart_procedure ADD CONSTRAINT mrd_chart_procedure_shape CHECK (position BETWEEN 1 AND 20);
ALTER TABLE mrd_chart_exception ADD CONSTRAINT mrd_chart_exception_shape CHECK (
  item_id IN ('GENERAL_CONSENT', 'NURSING_ASSESSMENT', 'ROUND_NOTE_SIGNED', 'NO_UNSIGNED_DRAFTS', 'ORDERS_RESOLVED', 'OT_CHECKLIST', 'OT_NOTE_SIGNED', 'OT_CONSENT',
              'DISCHARGE_SUMMARY_SIGNED', 'LAMA_RECORD', 'PATIENT_LEFT', 'REFERRAL_SUMMARY_SIGNED', 'REFERRAL_LETTER', 'DEATH_CERTIFICATE_SIGNED', 'DEATH_SUMMARY_SIGNED',
              'RELATIVES_INFORMED', 'BODY_HANDED_OVER', 'REGISTRAR_REPORT', 'MS_ACKNOWLEDGED', 'MLC_REGISTER_COMPLETE', 'FILE_RECEIVED', 'PAPER_FILED')
  AND char_length(btrim(reason)) >= 20);
ALTER TABLE mrd_retention_rule ADD CONSTRAINT mrd_retention_rule_shape CHECK (
  class IN ('MLC', 'DEATH', 'MINOR', 'GENERAL')
  AND CASE WHEN hold THEN years IS NULL AND minor_until_age IS NULL
           ELSE years BETWEEN 1 AND 100 AND (minor_until_age IS NULL OR (class = 'MINOR' AND minor_until_age BETWEEN 18 AND 30)) END);

-- ---- Audit and grants. Nothing is ever deleted: a save of the coding supersedes the old rows.
SELECT his_enable_audit('mrd_chart', 'full');
SELECT his_enable_audit('mrd_chart_event', 'stamp');
SELECT his_enable_audit('mrd_chart_diagnosis', 'full');
SELECT his_enable_audit('procedure_code', 'full');
SELECT his_enable_audit('mrd_chart_procedure', 'full');
SELECT his_enable_audit('mrd_chart_exception', 'full');
SELECT his_enable_audit('mrd_retention_rule', 'full');
REVOKE ALL ON mrd_chart, mrd_chart_event, mrd_chart_diagnosis, procedure_code, mrd_chart_procedure, mrd_chart_exception, mrd_retention_rule FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON mrd_chart, mrd_chart_event, mrd_chart_diagnosis, procedure_code, mrd_chart_procedure, mrd_chart_exception, mrd_retention_rule TO his_app;
GRANT UPDATE (status, version, file_received_on, file_received_by_staff_id, paper_pages_filed, closure_no, closed_at, closed_by_staff_id, retention_class, retain_until, retention_rule_id)
  ON mrd_chart TO his_app;
GRANT UPDATE (superseded_at) ON mrd_chart_diagnosis TO his_app;
GRANT UPDATE (superseded_at) ON mrd_chart_procedure TO his_app;
GRANT UPDATE (title, active) ON procedure_code TO his_app;

-- ---- The four default retention rules (MR11: placeholders the medical records office must confirm against the rules that apply), in force from 2026-01-01.
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);
INSERT INTO mrd_retention_rule (class, years, minor_until_age, hold, effective_from) VALUES
  ('GENERAL', 10, NULL, false, DATE '2026-01-01'),
  ('MINOR', 10, 21, false, DATE '2026-01-01'),
  ('DEATH', 10, NULL, false, DATE '2026-01-01'),
  ('MLC', NULL, NULL, true, DATE '2026-01-01');
SELECT set_config('app.user_id', '', false);

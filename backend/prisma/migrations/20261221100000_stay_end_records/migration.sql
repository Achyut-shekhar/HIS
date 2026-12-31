-- Slice 25 (E2 to E5, E12): the other ways a stay ends. `ip_end_record` is the one record of how a stay ended other than by a planned discharge (kind LAMA, DEATH,
-- REFERRED or ABSCONDED), one live record per admission, with a detail table per kind (LAMA, referral and absconding here; death's detail tables come with the death
-- part of the slice). `admission_end.end_record_id` points to it. The guards (HIS33) are in the next migration, stay_end_guards. Never DELETE.

-- AlterTable
ALTER TABLE "admission_end" ADD COLUMN     "end_record_id" UUID;

-- CreateTable
CREATE TABLE "ip_end_record" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "kind" VARCHAR(9) NOT NULL,
    "status" VARCHAR(9) NOT NULL DEFAULT 'RECORDED',
    "version" INTEGER NOT NULL DEFAULT 0,
    "event_at" TIMESTAMPTZ(6) NOT NULL,
    "recorded_by_staff_id" UUID NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),
    "balance_paise" BIGINT NOT NULL,
    "dues_status" VARCHAR(11) NOT NULL,
    "withdrawn_at" TIMESTAMPTZ(6),
    "withdrawn_by_staff_id" UUID,
    "withdraw_reason" VARCHAR(300),
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_staff_id" UUID,
    "void_reason" VARCHAR(500),
    "void_approval_request_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_end_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_lama_detail" (
    "end_record_id" UUID NOT NULL,
    "counselling_done" BOOLEAN NOT NULL,
    "counselled_by_staff_id" UUID NOT NULL,
    "risks_explained" VARCHAR(1000) NOT NULL,
    "reason_category" VARCHAR(20) NOT NULL,
    "reason_text" VARCHAR(500) NOT NULL,
    "form_signed_by" VARCHAR(8) NOT NULL,
    "patient_unable_to_sign" BOOLEAN NOT NULL,
    "signer_name" VARCHAR(100),
    "signer_relation" VARCHAR(40),
    "patient_age_years" SMALLINT NOT NULL,
    "witness_staff_id" UUID NOT NULL,
    "form_signed_at" TIMESTAMPTZ(6) NOT NULL,
    "paper_form_no" VARCHAR(40),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_lama_detail_pkey" PRIMARY KEY ("end_record_id")
);

-- CreateTable
CREATE TABLE "ip_referral_detail" (
    "end_record_id" UUID NOT NULL,
    "reason_category" VARCHAR(14) NOT NULL,
    "reason_text" VARCHAR(500) NOT NULL,
    "receiving_hospital" VARCHAR(200) NOT NULL,
    "accepted_by_name" VARCHAR(100) NOT NULL,
    "accepted_by_department" VARCHAR(100) NOT NULL,
    "accepted_by_phone" VARCHAR(20),
    "acceptance_confirmed" BOOLEAN NOT NULL,
    "acceptance_confirmed_at" TIMESTAMPTZ(6),
    "summary_sent_via" VARCHAR(12) NOT NULL,
    "transport" VARCHAR(18) NOT NULL,
    "escort" VARCHAR(6) NOT NULL,
    "condition" VARCHAR(8) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_referral_detail_pkey" PRIMARY KEY ("end_record_id")
);

-- CreateTable
CREATE TABLE "ip_abscond_detail" (
    "end_record_id" UUID NOT NULL,
    "noticed_at" TIMESTAMPTZ(6) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL,
    "search_done" VARCHAR(1000) NOT NULL,
    "ms_informed_at" TIMESTAMPTZ(6) NOT NULL,
    "relatives_informed" BOOLEAN NOT NULL,
    "relative_name" VARCHAR(100),
    "relative_relation" VARCHAR(40),
    "relative_informed_at" TIMESTAMPTZ(6),
    "security_informed" BOOLEAN NOT NULL,
    "police_informed" BOOLEAN NOT NULL,
    "police_station" VARCHAR(100),
    "police_reference" VARCHAR(60),
    "police_not_informed_reason" VARCHAR(300),
    "acknowledged_at" TIMESTAMPTZ(6),
    "acknowledged_by_staff_id" UUID,
    "acknowledge_note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_abscond_detail_pkey" PRIMARY KEY ("end_record_id")
);

-- CreateIndex
CREATE INDEX "ip_end_record_admission_id_idx" ON "ip_end_record"("admission_id");

-- CreateIndex
CREATE INDEX "ip_end_record_patient_id_idx" ON "ip_end_record"("patient_id");

-- CreateIndex
CREATE INDEX "ip_end_record_kind_recorded_at_idx" ON "ip_end_record"("kind", "recorded_at");

-- CreateIndex
CREATE UNIQUE INDEX "ip_end_record_one_live" ON "ip_end_record"("admission_id") WHERE (((status)::text = 'RECORDED'::text) OR ((status)::text = 'ENDED'::text));

-- CreateIndex
CREATE UNIQUE INDEX "admission_end_end_record_id_key" ON "admission_end"("end_record_id");

-- AddForeignKey
ALTER TABLE "admission_end" ADD CONSTRAINT "admission_end_end_record_id_fkey" FOREIGN KEY ("end_record_id") REFERENCES "ip_end_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_end_record" ADD CONSTRAINT "ip_end_record_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_end_record" ADD CONSTRAINT "ip_end_record_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_end_record" ADD CONSTRAINT "ip_end_record_recorded_by_staff_id_fkey" FOREIGN KEY ("recorded_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_end_record" ADD CONSTRAINT "ip_end_record_withdrawn_by_staff_id_fkey" FOREIGN KEY ("withdrawn_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_end_record" ADD CONSTRAINT "ip_end_record_voided_by_staff_id_fkey" FOREIGN KEY ("voided_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_lama_detail" ADD CONSTRAINT "ip_lama_detail_end_record_id_fkey" FOREIGN KEY ("end_record_id") REFERENCES "ip_end_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_lama_detail" ADD CONSTRAINT "ip_lama_detail_counselled_by_staff_id_fkey" FOREIGN KEY ("counselled_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_lama_detail" ADD CONSTRAINT "ip_lama_detail_witness_staff_id_fkey" FOREIGN KEY ("witness_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_referral_detail" ADD CONSTRAINT "ip_referral_detail_end_record_id_fkey" FOREIGN KEY ("end_record_id") REFERENCES "ip_end_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_abscond_detail" ADD CONSTRAINT "ip_abscond_detail_end_record_id_fkey" FOREIGN KEY ("end_record_id") REFERENCES "ip_end_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_abscond_detail" ADD CONSTRAINT "ip_abscond_detail_acknowledged_by_staff_id_fkey" FOREIGN KEY ("acknowledged_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- Shapes
ALTER TABLE ip_end_record ADD CONSTRAINT ip_end_record_shape CHECK (
  kind IN ('LAMA', 'DEATH', 'REFERRED', 'ABSCONDED') AND status IN ('RECORDED', 'ENDED', 'WITHDRAWN', 'VOIDED') AND version >= 0
  AND dues_status IN ('SETTLED', 'OUTSTANDING', 'PANEL')
  AND (dues_status = 'PANEL' OR ((balance_paise >= 0) = (dues_status = 'SETTLED')))
  AND ((withdrawn_at IS NULL) = (withdrawn_by_staff_id IS NULL)) AND ((withdrawn_at IS NULL) = (withdraw_reason IS NULL))
  AND ((voided_at IS NULL) = (voided_by_staff_id IS NULL)) AND ((voided_at IS NULL) = (void_reason IS NULL)) AND ((voided_at IS NULL) = (void_approval_request_id IS NULL))
  AND CASE status
        WHEN 'RECORDED' THEN ended_at IS NULL AND withdrawn_at IS NULL AND voided_at IS NULL
        WHEN 'ENDED' THEN ended_at IS NOT NULL AND withdrawn_at IS NULL AND voided_at IS NULL
        WHEN 'WITHDRAWN' THEN kind IN ('LAMA', 'REFERRED') AND ended_at IS NULL AND withdrawn_at IS NOT NULL AND char_length(btrim(withdraw_reason)) >= 10 AND voided_at IS NULL
        WHEN 'VOIDED' THEN kind = 'DEATH' AND ended_at IS NULL AND voided_at IS NOT NULL AND char_length(btrim(void_reason)) >= 20 AND withdrawn_at IS NULL
        ELSE false END);
ALTER TABLE ip_lama_detail ADD CONSTRAINT ip_lama_detail_shape CHECK (
  counselling_done AND char_length(btrim(risks_explained)) >= 20 AND char_length(btrim(reason_text)) >= 3
  AND reason_category IN ('FINANCIAL', 'WANTS_OTHER_HOSPITAL', 'NOT_SATISFIED', 'FAMILY_REASONS', 'FEELS_BETTER', 'OTHER')
  AND form_signed_by IN ('PATIENT', 'RELATIVE') AND patient_age_years BETWEEN 0 AND 150
  AND ((form_signed_by = 'RELATIVE') = (signer_name IS NOT NULL AND signer_relation IS NOT NULL))
  AND (form_signed_by = 'RELATIVE' OR (signer_name IS NULL AND signer_relation IS NULL))
  AND NOT (form_signed_by = 'PATIENT' AND (patient_unable_to_sign OR patient_age_years < 18)));
ALTER TABLE ip_referral_detail ADD CONSTRAINT ip_referral_detail_shape CHECK (
  reason_category IN ('NO_BED', 'NO_ICU_BED', 'NO_SPECIALIST', 'NO_FACILITY', 'PATIENT_WISH', 'OTHER') AND char_length(btrim(reason_text)) >= 3
  AND char_length(btrim(receiving_hospital)) >= 2 AND char_length(btrim(accepted_by_name)) >= 2 AND char_length(btrim(accepted_by_department)) >= 2
  AND summary_sent_via IN ('WITH_PATIENT', 'EMAIL', 'BOTH') AND transport IN ('HOSPITAL_AMBULANCE', 'OTHER_AMBULANCE', 'OWN')
  AND escort IN ('DOCTOR', 'NURSE', 'NONE') AND condition IN ('STABLE', 'SERIOUS', 'CRITICAL')
  AND (acceptance_confirmed = (acceptance_confirmed_at IS NOT NULL)));
ALTER TABLE ip_abscond_detail ADD CONSTRAINT ip_abscond_detail_shape CHECK (
  last_seen_at <= noticed_at AND char_length(btrim(search_done)) >= 20
  AND (relatives_informed = (relative_name IS NOT NULL AND relative_relation IS NOT NULL AND relative_informed_at IS NOT NULL))
  AND (relatives_informed OR (relative_name IS NULL AND relative_relation IS NULL AND relative_informed_at IS NULL))
  AND (CASE WHEN police_informed THEN police_station IS NOT NULL AND police_not_informed_reason IS NULL
            ELSE police_station IS NULL AND police_reference IS NULL AND police_not_informed_reason IS NOT NULL AND char_length(btrim(police_not_informed_reason)) >= 10 END)
  AND ((acknowledged_at IS NULL) = (acknowledged_by_staff_id IS NULL)));

-- A stay ends either by a planned discharge (a gate pass, no end record) or by one of the other ways (an end record of the same kind, no gate pass).
ALTER TABLE admission_end DROP CONSTRAINT admission_end_shape;
ALTER TABLE admission_end ADD CONSTRAINT admission_end_shape CHECK (
  (kind = 'DISCHARGED' AND gate_pass_id IS NOT NULL AND end_record_id IS NULL)
  OR (kind <> 'DISCHARGED' AND end_record_id IS NOT NULL AND gate_pass_id IS NULL));

-- ---- Audit and grants
SELECT his_enable_audit('ip_end_record', 'full');
SELECT his_enable_audit('ip_lama_detail', 'full', ARRAY['end_record_id']);
SELECT his_enable_audit('ip_referral_detail', 'full', ARRAY['end_record_id']);
SELECT his_enable_audit('ip_abscond_detail', 'full', ARRAY['end_record_id']);
REVOKE ALL ON ip_end_record, ip_lama_detail, ip_referral_detail, ip_abscond_detail FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ip_end_record, ip_lama_detail, ip_referral_detail, ip_abscond_detail TO his_app;
-- Never DELETE. A record moves RECORDED -> ENDED, WITHDRAWN or VOIDED; the details are frozen but for the medical superintendent's acknowledgement of an absconding.
GRANT UPDATE (status, version, ended_at, withdrawn_at, withdrawn_by_staff_id, withdraw_reason, voided_at, voided_by_staff_id, void_reason, void_approval_request_id) ON ip_end_record TO his_app;
GRANT UPDATE (acknowledged_at, acknowledged_by_staff_id, acknowledge_note) ON ip_abscond_detail TO his_app;

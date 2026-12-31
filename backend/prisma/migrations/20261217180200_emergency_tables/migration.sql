-- CreateEnum
CREATE TYPE "ed_arrival_mode" AS ENUM ('WALK_IN', 'AMBULANCE', 'POLICE', 'REFERRED_IN');

-- CreateEnum
CREATE TYPE "ed_triage_category" AS ENUM ('RED', 'YELLOW', 'GREEN');

-- CreateEnum
CREATE TYPE "ed_scale_status" AS ENUM ('PROVISIONAL', 'APPROVED');

-- CreateEnum
CREATE TYPE "ed_disposition_kind" AS ENUM ('ADMIT', 'HOME', 'OPD', 'LAMA', 'DEATH', 'REFERRED_OUT');

-- CreateEnum
CREATE TYPE "ed_dues_status" AS ENUM ('SETTLED', 'OUTSTANDING', 'PANEL');

-- CreateEnum
CREATE TYPE "ed_medication_outcome" AS ENUM ('GIVEN', 'NOT_GIVEN');

-- DropIndex
DROP INDEX "encounter_one_per_doctor_day";

-- AlterTable
ALTER TABLE "encounter" ALTER COLUMN "doctor_staff_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "patient" ADD COLUMN     "is_unknown" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ed_case" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "arrived_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "arrival_mode" "ed_arrival_mode" NOT NULL,
    "brought_by_name" VARCHAR(100),
    "brought_by_phone" CHAR(10),
    "brought_by_relation" VARCHAR(40),
    "chief_complaint" VARCHAR(500),
    "first_triaged_at" TIMESTAMPTZ(6),
    "doctor_first_seen_at" TIMESTAMPTZ(6),
    "disposed_at" TIMESTAMPTZ(6),
    "departed_at" TIMESTAMPTZ(6),
    "is_mlc" BOOLEAN NOT NULL DEFAULT false,
    "noted_existing_uhid" CHAR(11),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ed_case_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ed_triage_scale_version" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version_no" INTEGER NOT NULL,
    "status" "ed_scale_status" NOT NULL,
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ed_triage_scale_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ed_triage_scale_category" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "scale_version_id" UUID NOT NULL,
    "category" "ed_triage_category" NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "target_minutes" INTEGER NOT NULL,
    "rank" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ed_triage_scale_category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ed_triage" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ed_case_id" UUID NOT NULL,
    "category" "ed_triage_category" NOT NULL,
    "scale_version_id" UUID NOT NULL,
    "chief_complaint" VARCHAR(500) NOT NULL,
    "triaged_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "triaged_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ed_triage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ed_doctor_assignment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ed_case_id" UUID NOT NULL,
    "doctor_staff_id" UUID NOT NULL,
    "previous_staff_id" UUID,
    "reason" VARCHAR(500),
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ed_doctor_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ed_medication_given" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ed_case_id" UUID NOT NULL,
    "prescription_line_id" UUID NOT NULL,
    "outcome" "ed_medication_outcome" NOT NULL,
    "given_at" TIMESTAMPTZ(6) NOT NULL,
    "dose_given" VARCHAR(60),
    "route" VARCHAR(12),
    "not_given_reason" VARCHAR(200),
    "recorded_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ed_medication_given_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ed_disposition" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ed_case_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "kind" "ed_disposition_kind" NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "disposed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disposed_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "disposed_by_staff_id" UUID NOT NULL,
    "age_years_at_disposition" SMALLINT NOT NULL,
    "dues_paise_at_disposition" BIGINT NOT NULL,
    "dues_status" "ed_dues_status" NOT NULL,
    "admission_request_id" UUID,
    "opd_referral_id" UUID,
    "lama_signed_by_name" VARCHAR(100),
    "lama_signed_by_relation" VARCHAR(20),
    "lama_witness_staff_id" UUID,
    "death_at" TIMESTAMPTZ(6),
    "death_cause" VARCHAR(300),
    "brought_dead" BOOLEAN,
    "referred_to" VARCHAR(200),
    "transport" VARCHAR(24),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ed_disposition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ed_handover" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ed_case_id" UUID NOT NULL,
    "departed_at" TIMESTAMPTZ(6) NOT NULL,
    "handed_over_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "handed_over_by_staff_id" UUID NOT NULL,
    "note" VARCHAR(500),
    "lama_form_signed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ed_handover_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ed_case_encounter_id_key" ON "ed_case"("encounter_id");

-- CreateIndex
CREATE INDEX "ed_case_patient_id_idx" ON "ed_case"("patient_id");

-- CreateIndex
CREATE INDEX "ed_case_unit_id_arrived_at_idx" ON "ed_case"("unit_id", "arrived_at");

-- CreateIndex
CREATE INDEX "ed_case_arrived_at_idx" ON "ed_case"("arrived_at");

-- CreateIndex
CREATE UNIQUE INDEX "ed_case_one_open_per_patient" ON "ed_case"("patient_id") WHERE (departed_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "ed_triage_scale_version_version_no_key" ON "ed_triage_scale_version"("version_no");

-- CreateIndex
CREATE UNIQUE INDEX "ed_triage_scale_category_scale_version_id_category_key" ON "ed_triage_scale_category"("scale_version_id", "category");

-- CreateIndex
CREATE INDEX "ed_triage_ed_case_id_triaged_at_idx" ON "ed_triage"("ed_case_id", "triaged_at");

-- CreateIndex
CREATE INDEX "ed_doctor_assignment_ed_case_id_assigned_at_idx" ON "ed_doctor_assignment"("ed_case_id", "assigned_at");

-- CreateIndex
CREATE INDEX "ed_medication_given_ed_case_id_given_at_idx" ON "ed_medication_given"("ed_case_id", "given_at");

-- CreateIndex
CREATE INDEX "ed_medication_given_prescription_line_id_idx" ON "ed_medication_given"("prescription_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "ed_disposition_ed_case_id_key" ON "ed_disposition"("ed_case_id");

-- CreateIndex
CREATE UNIQUE INDEX "ed_disposition_admission_request_id_key" ON "ed_disposition"("admission_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "ed_disposition_opd_referral_id_key" ON "ed_disposition"("opd_referral_id");

-- CreateIndex
CREATE INDEX "ed_disposition_patient_id_idx" ON "ed_disposition"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "ed_handover_ed_case_id_key" ON "ed_handover"("ed_case_id");

-- CreateIndex
CREATE UNIQUE INDEX "encounter_one_per_doctor_day" ON "encounter"("patient_id", "doctor_staff_id", "service_date") WHERE (status <> 'CANCELLED' AND type = 'OPD');

-- AddForeignKey
ALTER TABLE "ed_case" ADD CONSTRAINT "ed_case_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_case" ADD CONSTRAINT "ed_case_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_case" ADD CONSTRAINT "ed_case_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_triage_scale_category" ADD CONSTRAINT "ed_triage_scale_category_scale_version_id_fkey" FOREIGN KEY ("scale_version_id") REFERENCES "ed_triage_scale_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_triage" ADD CONSTRAINT "ed_triage_ed_case_id_fkey" FOREIGN KEY ("ed_case_id") REFERENCES "ed_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_triage" ADD CONSTRAINT "ed_triage_scale_version_id_fkey" FOREIGN KEY ("scale_version_id") REFERENCES "ed_triage_scale_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_doctor_assignment" ADD CONSTRAINT "ed_doctor_assignment_ed_case_id_fkey" FOREIGN KEY ("ed_case_id") REFERENCES "ed_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_doctor_assignment" ADD CONSTRAINT "ed_doctor_assignment_doctor_staff_id_fkey" FOREIGN KEY ("doctor_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_doctor_assignment" ADD CONSTRAINT "ed_doctor_assignment_previous_staff_id_fkey" FOREIGN KEY ("previous_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_medication_given" ADD CONSTRAINT "ed_medication_given_ed_case_id_fkey" FOREIGN KEY ("ed_case_id") REFERENCES "ed_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_medication_given" ADD CONSTRAINT "ed_medication_given_prescription_line_id_fkey" FOREIGN KEY ("prescription_line_id") REFERENCES "prescription_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_disposition" ADD CONSTRAINT "ed_disposition_ed_case_id_fkey" FOREIGN KEY ("ed_case_id") REFERENCES "ed_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_disposition" ADD CONSTRAINT "ed_disposition_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_disposition" ADD CONSTRAINT "ed_disposition_disposed_by_staff_id_fkey" FOREIGN KEY ("disposed_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_disposition" ADD CONSTRAINT "ed_disposition_admission_request_id_fkey" FOREIGN KEY ("admission_request_id") REFERENCES "admission_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_disposition" ADD CONSTRAINT "ed_disposition_opd_referral_id_fkey" FOREIGN KEY ("opd_referral_id") REFERENCES "opd_referral"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_disposition" ADD CONSTRAINT "ed_disposition_lama_witness_staff_id_fkey" FOREIGN KEY ("lama_witness_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_handover" ADD CONSTRAINT "ed_handover_ed_case_id_fkey" FOREIGN KEY ("ed_case_id") REFERENCES "ed_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ed_handover" ADD CONSTRAINT "ed_handover_handed_over_by_staff_id_fkey" FOREIGN KEY ("handed_over_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ===========================================================================================================
-- Slice 14 (emergency): hand-written rules. Guards raise HIS21 for the emergency state rules; the existing
-- guards that assumed a day-bound OPD visit with its own doctor are replaced further down (section 6).
-- ===========================================================================================================

-- 1. patient: an unknown patient. UNKNOWN is a sex only while is_unknown; is_unknown never goes back to true.
ALTER TABLE patient ADD CONSTRAINT patient_unknown_shape
  CHECK ((sex <> 'UNKNOWN' OR is_unknown) AND (NOT is_unknown OR birth_date_estimated));

CREATE FUNCTION patient_unknown_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.is_unknown AND NOT OLD.is_unknown THEN
    RAISE EXCEPTION 'a patient record never becomes an unknown one' USING ERRCODE = 'HIS21';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER patient_unknown_guard BEFORE UPDATE ON patient
  FOR EACH ROW WHEN (NEW.is_unknown IS DISTINCT FROM OLD.is_unknown) EXECUTE FUNCTION patient_unknown_guard();

-- A sample of an unknown-sex patient (the lab keeps the sex as text): UNKNOWN is allowed; a range then matches ANY only.
ALTER TABLE lab_sample DROP CONSTRAINT lab_sample_sex;
ALTER TABLE lab_sample ADD CONSTRAINT lab_sample_sex CHECK (patient_sex IS NULL OR patient_sex IN ('FEMALE', 'MALE', 'OTHER', 'UNKNOWN'));

-- 2. encounter of type EMERGENCY: the doctor is null until a doctor takes the case (and for no other type), no token,
-- and its states are WAITING (arrived or triaged), IN_CONSULTATION (a doctor has it) and COMPLETED (disposed).
ALTER TABLE encounter ADD CONSTRAINT encounter_doctor_required CHECK (type = 'EMERGENCY' OR doctor_staff_id IS NOT NULL);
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
GRANT UPDATE (doctor_staff_id) ON encounter TO his_app; -- a take or take-over: encounter_guard demands the matching ed_doctor_assignment row

-- 3. The emergency tables.
ALTER TABLE ed_case ADD CONSTRAINT ed_case_version_nonneg CHECK (version >= 0);
ALTER TABLE ed_case ADD CONSTRAINT ed_case_text CHECK (
  (brought_by_name IS NULL OR (his_is_clean_text(brought_by_name) AND char_length(brought_by_name) >= 2))
  AND (brought_by_phone IS NULL OR brought_by_phone ~ '^[6-9][0-9]{9}$')
  AND (brought_by_relation IS NULL OR (his_is_clean_text(brought_by_relation) AND char_length(brought_by_relation) >= 2))
  AND (chief_complaint IS NULL OR (his_is_clean_text(chief_complaint) AND char_length(chief_complaint) >= 3))
  AND (noted_existing_uhid IS NULL OR noted_existing_uhid ~ '^[1-9][0-9]{10}$'));
-- The times move forward only. A doctor may take a RED case before it is triaged, so first_triaged_at is not ordered against the take.
ALTER TABLE ed_case ADD CONSTRAINT ed_case_time_order CHECK (
  (first_triaged_at IS NULL OR first_triaged_at >= arrived_at)
  AND (doctor_first_seen_at IS NULL OR doctor_first_seen_at >= arrived_at)
  AND (disposed_at IS NULL OR (doctor_first_seen_at IS NOT NULL AND disposed_at >= doctor_first_seen_at AND (first_triaged_at IS NULL OR disposed_at >= first_triaged_at)))
  AND (departed_at IS NULL OR (disposed_at IS NOT NULL AND departed_at >= disposed_at)));

ALTER TABLE ed_triage_scale_version ADD CONSTRAINT ed_scale_version_no CHECK (version_no >= 1);
ALTER TABLE ed_triage_scale_category ADD CONSTRAINT ed_scale_category_shape CHECK (
  his_is_clean_text(name) AND char_length(name) >= 2 AND target_minutes BETWEEN 0 AND 1440 AND rank BETWEEN 0 AND 9);
ALTER TABLE ed_triage ADD CONSTRAINT ed_triage_complaint CHECK (his_is_clean_text(chief_complaint) AND char_length(chief_complaint) >= 3);
ALTER TABLE ed_doctor_assignment ADD CONSTRAINT ed_assignment_shape CHECK (
  (previous_staff_id IS NULL OR (previous_staff_id <> doctor_staff_id AND reason IS NOT NULL))
  AND (reason IS NULL OR (his_is_clean_text(reason) AND char_length(reason) >= 3)));
ALTER TABLE ed_medication_given ADD CONSTRAINT ed_medication_shape CHECK (
  CASE outcome
    WHEN 'GIVEN' THEN dose_given IS NOT NULL AND route IS NOT NULL AND not_given_reason IS NULL
                      AND his_is_clean_text(dose_given) AND char_length(dose_given) BETWEEN 1 AND 60
                      AND route IN ('ORAL', 'IV', 'IM', 'SC', 'SL', 'TOPICAL', 'INHALED', 'RECTAL', 'OTHER')
    WHEN 'NOT_GIVEN' THEN dose_given IS NULL AND route IS NULL AND not_given_reason IS NOT NULL
                          AND his_is_clean_text(not_given_reason) AND char_length(not_given_reason) >= 3
    ELSE false
  END);
ALTER TABLE ed_disposition ADD CONSTRAINT ed_disposition_shape CHECK (
  his_is_clean_text(reason) AND char_length(reason) >= 3
  AND age_years_at_disposition BETWEEN 0 AND 130 AND dues_paise_at_disposition >= 0
  AND (dues_status <> 'SETTLED' OR dues_paise_at_disposition = 0)
  AND (dues_status <> 'PANEL' OR dues_paise_at_disposition = 0)
  AND (admission_request_id IS NULL OR kind = 'ADMIT') AND (opd_referral_id IS NULL OR kind = 'OPD')
  AND (kind IN ('LAMA') OR (lama_signed_by_name IS NULL AND lama_signed_by_relation IS NULL AND lama_witness_staff_id IS NULL))
  AND (kind = 'DEATH' OR (death_at IS NULL AND death_cause IS NULL AND brought_dead IS NULL))
  AND (kind = 'REFERRED_OUT' OR (referred_to IS NULL AND transport IS NULL))
  AND CASE kind
    WHEN 'ADMIT' THEN admission_request_id IS NOT NULL
    WHEN 'OPD' THEN opd_referral_id IS NOT NULL
    WHEN 'HOME' THEN true
    WHEN 'LAMA' THEN lama_signed_by_name IS NOT NULL AND his_is_clean_text(lama_signed_by_name) AND char_length(lama_signed_by_name) >= 2
                     AND lama_signed_by_relation IN ('SELF', 'FATHER', 'MOTHER', 'HUSBAND', 'WIFE', 'GUARDIAN', 'OTHER') AND lama_witness_staff_id IS NOT NULL
    WHEN 'DEATH' THEN death_at IS NOT NULL AND death_cause IS NOT NULL AND his_is_clean_text(death_cause) AND char_length(death_cause) >= 3 AND brought_dead IS NOT NULL
    WHEN 'REFERRED_OUT' THEN referred_to IS NOT NULL AND his_is_clean_text(referred_to) AND char_length(referred_to) >= 2
                             AND transport IN ('HOSPITAL_AMBULANCE', 'PRIVATE_AMBULANCE', 'OWN_VEHICLE', 'OTHER')
    ELSE false
  END);
ALTER TABLE ed_handover ADD CONSTRAINT ed_handover_note CHECK (note IS NULL OR (his_is_clean_text(note) AND char_length(note) >= 3));

-- 4. Audit and privileges. Nothing is deleted; the tables that change have column-level UPDATE only.
SELECT his_enable_audit('ed_case', 'full');
SELECT his_enable_audit('ed_triage_scale_version', 'full');
SELECT his_enable_audit('ed_triage_scale_category', 'full');
SELECT his_enable_audit('ed_triage', 'full');
SELECT his_enable_audit('ed_doctor_assignment', 'full');
SELECT his_enable_audit('ed_medication_given', 'full');
SELECT his_enable_audit('ed_disposition', 'full');
SELECT his_enable_audit('ed_handover', 'full');

REVOKE ALL ON ed_case, ed_triage_scale_version, ed_triage_scale_category, ed_triage, ed_doctor_assignment, ed_medication_given, ed_disposition, ed_handover
  FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ed_case, ed_triage_scale_version, ed_triage_scale_category, ed_triage, ed_doctor_assignment, ed_medication_given, ed_disposition, ed_handover TO his_app;
GRANT UPDATE (version, first_triaged_at, doctor_first_seen_at, disposed_at, departed_at, is_mlc, noted_existing_uhid) ON ed_case TO his_app;
-- Reports: the scale and the times of a case (waiting times); never a patient, a complaint, a disposition's reason or a medication.
GRANT SELECT ON ed_triage_scale_version, ed_triage_scale_category TO his_report;
GRANT SELECT (id, unit_id, arrived_at, arrival_mode, first_triaged_at, doctor_first_seen_at, disposed_at, departed_at, created_at) ON ed_case TO his_report;
GRANT SELECT (id, ed_case_id, kind, disposed_at, created_at) ON ed_disposition TO his_report;

-- 5. The rules of the emergency tables (HIS21).

-- 5a. A case: a WAITING EMERGENCY encounter of the same patient, in the ED unit's department; the times only move forward,
-- each set once and matching the row that proves it; is_mlc never goes back; a departed case never changes.
CREATE FUNCTION ed_case_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT e.type, e.status, e.patient_id, e.department_id INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF NOT FOUND OR enc.type <> 'EMERGENCY' OR enc.status <> 'WAITING' OR enc.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'an emergency case is of a new emergency encounter of the same patient' USING ERRCODE = 'HIS21';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.unit u WHERE u.id = NEW.unit_id AND u.kind = 'EMERGENCY' AND u.active AND u.department_id = enc.department_id) THEN
      RAISE EXCEPTION 'an emergency case belongs to an active emergency unit of the encounter''s department' USING ERRCODE = 'HIS21';
    END IF;
    IF NEW.arrived_at > now() OR NEW.arrived_at < now() - interval '3 days' THEN
      RAISE EXCEPTION 'a case arrives now (or within the last three days, for a late entry)' USING ERRCODE = 'HIS21';
    END IF;
    IF NEW.first_triaged_at IS NOT NULL OR NEW.doctor_first_seen_at IS NOT NULL OR NEW.disposed_at IS NOT NULL OR NEW.departed_at IS NOT NULL
       OR NEW.is_mlc OR NEW.noted_existing_uhid IS NOT NULL THEN
      RAISE EXCEPTION 'a new emergency case has no triage, doctor, disposition or hand-over yet' USING ERRCODE = 'HIS21';
    END IF;
    NEW.version := 0;
    RETURN NEW;
  END IF;
  IF OLD.departed_at IS NOT NULL THEN
    RAISE EXCEPTION 'the emergency case has been handed over: nothing about it changes' USING ERRCODE = 'HIS21';
  END IF;
  IF (NEW.id, NEW.encounter_id, NEW.patient_id, NEW.unit_id, NEW.arrived_at, NEW.arrival_mode, NEW.brought_by_name, NEW.brought_by_phone,
      NEW.brought_by_relation, NEW.chief_complaint, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.encounter_id, OLD.patient_id, OLD.unit_id, OLD.arrived_at, OLD.arrival_mode, OLD.brought_by_name, OLD.brought_by_phone,
      OLD.brought_by_relation, OLD.chief_complaint, OLD.created_at) THEN
    RAISE EXCEPTION 'what an emergency case is never changes' USING ERRCODE = 'HIS21';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of an emergency case moves its version by one' USING ERRCODE = 'HIS21';
  END IF;
  IF OLD.is_mlc AND NOT NEW.is_mlc THEN
    RAISE EXCEPTION 'a medico-legal case is never un-marked' USING ERRCODE = 'HIS21';
  END IF;
  IF (OLD.first_triaged_at IS NOT NULL AND NEW.first_triaged_at IS DISTINCT FROM OLD.first_triaged_at)
     OR (OLD.doctor_first_seen_at IS NOT NULL AND NEW.doctor_first_seen_at IS DISTINCT FROM OLD.doctor_first_seen_at)
     OR (OLD.disposed_at IS NOT NULL AND NEW.disposed_at IS DISTINCT FROM OLD.disposed_at)
     OR (OLD.noted_existing_uhid IS NOT NULL AND NEW.noted_existing_uhid IS DISTINCT FROM OLD.noted_existing_uhid) THEN
    RAISE EXCEPTION 'a time or a noted record of a case is set once and never changes' USING ERRCODE = 'HIS21';
  END IF;
  IF OLD.first_triaged_at IS NULL AND NEW.first_triaged_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.ed_triage t WHERE t.ed_case_id = OLD.id AND t.triaged_at = NEW.first_triaged_at) THEN
    RAISE EXCEPTION 'a case is first triaged at the time of its first triage' USING ERRCODE = 'HIS21';
  END IF;
  IF OLD.doctor_first_seen_at IS NULL AND NEW.doctor_first_seen_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.ed_doctor_assignment a WHERE a.ed_case_id = OLD.id AND a.assigned_at = NEW.doctor_first_seen_at) THEN
    RAISE EXCEPTION 'a doctor first sees a case when the doctor takes it' USING ERRCODE = 'HIS21';
  END IF;
  IF OLD.disposed_at IS NULL AND NEW.disposed_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.ed_disposition d WHERE d.ed_case_id = OLD.id AND d.disposed_at = NEW.disposed_at) THEN
    RAISE EXCEPTION 'a case is disposed when its disposition is recorded' USING ERRCODE = 'HIS21';
  END IF;
  IF OLD.departed_at IS NULL AND NEW.departed_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.ed_handover h WHERE h.ed_case_id = OLD.id AND h.departed_at = NEW.departed_at) THEN
    RAISE EXCEPTION 'a case departs when its hand-over is recorded' USING ERRCODE = 'HIS21';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ed_case_guard BEFORE INSERT OR UPDATE ON ed_case FOR EACH ROW EXECUTE FUNCTION ed_case_guard();

-- An emergency encounter has its case in the same transaction; a case is only of an emergency encounter (ed_case_guard).
CREATE FUNCTION encounter_ed_case_exists() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.type = 'EMERGENCY' AND NOT EXISTS (SELECT 1 FROM public.ed_case c WHERE c.encounter_id = NEW.id) THEN
    RAISE EXCEPTION 'an emergency encounter has its emergency case, written in the transaction that creates it' USING ERRCODE = 'HIS21';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER encounter_ed_case_exists AFTER INSERT ON encounter DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.type = 'EMERGENCY') EXECUTE FUNCTION encounter_ed_case_exists();

-- Frozen after hand-over: new orders, vitals, notes, allergy reviews, prescriptions, medication rows and triages of a
-- departed case are refused (the named trigger runs first, so the refusal is the same whichever table is written).
CREATE FUNCTION ed_frozen_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.ed_case c WHERE c.encounter_id = NEW.encounter_id AND c.departed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'the emergency case has been handed over: nothing is added to it' USING ERRCODE = 'HIS21';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aa_ed_frozen BEFORE INSERT ON clinical_order FOR EACH ROW EXECUTE FUNCTION ed_frozen_guard();
CREATE TRIGGER aa_ed_frozen BEFORE INSERT ON clinical_order_item FOR EACH ROW EXECUTE FUNCTION ed_frozen_guard();
CREATE TRIGGER aa_ed_frozen BEFORE INSERT ON vitals FOR EACH ROW EXECUTE FUNCTION ed_frozen_guard();
CREATE TRIGGER aa_ed_frozen BEFORE INSERT OR UPDATE ON consultation_note FOR EACH ROW EXECUTE FUNCTION ed_frozen_guard();
CREATE TRIGGER aa_ed_frozen BEFORE INSERT ON allergy_review FOR EACH ROW EXECUTE FUNCTION ed_frozen_guard();
CREATE TRIGGER aa_ed_frozen BEFORE INSERT ON prescription FOR EACH ROW EXECUTE FUNCTION ed_frozen_guard();

CREATE FUNCTION ed_frozen_by_case_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.ed_case c WHERE c.id = NEW.ed_case_id AND c.departed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'the emergency case has been handed over: nothing is added to it' USING ERRCODE = 'HIS21';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aa_ed_frozen BEFORE INSERT ON ed_triage FOR EACH ROW EXECUTE FUNCTION ed_frozen_by_case_guard();
CREATE TRIGGER aa_ed_frozen BEFORE INSERT ON ed_doctor_assignment FOR EACH ROW EXECUTE FUNCTION ed_frozen_by_case_guard();
CREATE TRIGGER aa_ed_frozen BEFORE INSERT ON ed_medication_given FOR EACH ROW EXECUTE FUNCTION ed_frozen_by_case_guard();
CREATE TRIGGER aa_ed_frozen BEFORE INSERT ON ed_disposition FOR EACH ROW EXECUTE FUNCTION ed_frozen_by_case_guard();

-- 5b. Triage: insert-only; a category of the scale version it is made under; not on a disposed case.
CREATE FUNCTION ed_triage_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.ed_case c WHERE c.id = NEW.ed_case_id AND c.disposed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'a disposed case is not triaged again' USING ERRCODE = 'HIS21';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ed_triage_scale_category k WHERE k.scale_version_id = NEW.scale_version_id AND k.category = NEW.category) THEN
    RAISE EXCEPTION 'a triage category is one of its scale version''s' USING ERRCODE = 'HIS21';
  END IF;
  NEW.triaged_at := now();
  NEW.triaged_by_id := public.his_current_user_id();
  RETURN NEW;
END $$;
CREATE TRIGGER ed_triage_guard BEFORE INSERT ON ed_triage FOR EACH ROW EXECUTE FUNCTION ed_triage_guard();

-- 5c. Doctor assignment: a serving doctor takes the case for themselves; the first row is the take, a later row a
-- take-over from the current doctor with a reason; never on a disposed case.
CREATE FUNCTION ed_doctor_assignment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  acting uuid;
BEGIN
  SELECT e.id, e.doctor_staff_id, c.disposed_at INTO enc FROM public.ed_case c JOIN public.encounter e ON e.id = c.encounter_id WHERE c.id = NEW.ed_case_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'an assignment is for an emergency case' USING ERRCODE = 'HIS21';
  END IF;
  IF enc.disposed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a disposed case is not taken or taken over' USING ERRCODE = 'HIS21';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS DISTINCT FROM NEW.doctor_staff_id THEN
    RAISE EXCEPTION 'a doctor takes a case for themselves' USING ERRCODE = 'HIS21';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff st WHERE st.id = NEW.doctor_staff_id AND st.status IN ('ACTIVE', 'NOTICE')) THEN
    RAISE EXCEPTION 'the doctor of a case is serving staff' USING ERRCODE = 'HIS21';
  END IF;
  IF NEW.previous_staff_id IS DISTINCT FROM enc.doctor_staff_id THEN
    RAISE EXCEPTION 'a take-over is from the case''s current doctor' USING ERRCODE = 'HIS21';
  END IF;
  NEW.assigned_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER ed_doctor_assignment_guard BEFORE INSERT ON ed_doctor_assignment FOR EACH ROW EXECUTE FUNCTION ed_doctor_assignment_guard();

-- 5d. Medication given: only against a signed, not cancelled prescription line of this case's encounter, within the case's
-- open period and never in the future.
CREATE FUNCTION ed_medication_given_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  line record;
  cs record;
BEGIN
  SELECT c.encounter_id, c.arrived_at, c.departed_at INTO cs FROM public.ed_case c WHERE c.id = NEW.ed_case_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a medication entry is for an emergency case' USING ERRCODE = 'HIS21';
  END IF;
  SELECT l.encounter_id, p.status INTO line FROM public.prescription_line l JOIN public.prescription p ON p.id = l.prescription_id
   WHERE l.id = NEW.prescription_line_id;
  IF NOT FOUND OR line.encounter_id <> cs.encounter_id OR line.status <> 'SIGNED' THEN
    RAISE EXCEPTION 'medicine is charted only against a signed line of this case''s prescription' USING ERRCODE = 'HIS21';
  END IF;
  IF NEW.given_at > now() OR NEW.given_at < cs.arrived_at THEN
    RAISE EXCEPTION 'medicine is charted between the arrival and now' USING ERRCODE = 'HIS21';
  END IF;
  NEW.recorded_at := now();
  NEW.recorded_by_id := public.his_current_user_id();
  RETURN NEW;
END $$;
CREATE TRIGGER ed_medication_given_guard BEFORE INSERT ON ed_medication_given FOR EACH ROW EXECUTE FUNCTION ed_medication_given_guard();

-- 5e. Disposition: one per case, by the case's doctor while the patient is with them, after a signed note; the kind's own
-- row (its admission request or referral) belongs to this encounter; a death is not before the arrival or in the future.
CREATE FUNCTION ed_disposition_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  cs record;
  acting uuid;
BEGIN
  SELECT c.encounter_id, c.patient_id, c.arrived_at, c.disposed_at, e.status, e.doctor_staff_id INTO cs
    FROM public.ed_case c JOIN public.encounter e ON e.id = c.encounter_id WHERE c.id = NEW.ed_case_id;
  IF NOT FOUND OR cs.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a disposition is for its case''s patient' USING ERRCODE = 'HIS21';
  END IF;
  IF cs.disposed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a case has one disposition' USING ERRCODE = 'HIS21';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF cs.status <> 'IN_CONSULTATION' OR cs.doctor_staff_id IS NULL OR acting IS DISTINCT FROM cs.doctor_staff_id OR NEW.disposed_by_staff_id <> cs.doctor_staff_id THEN
    RAISE EXCEPTION 'only the case''s doctor disposes of it, while the patient is with them' USING ERRCODE = 'HIS21';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.consultation_note n WHERE n.encounter_id = cs.encounter_id AND n.current_version >= 1) THEN
    RAISE EXCEPTION 'a case is disposed only after its consultation note is signed' USING ERRCODE = 'HIS21';
  END IF;
  IF NEW.admission_request_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.admission_request r WHERE r.id = NEW.admission_request_id AND r.source_encounter_id = cs.encounter_id AND r.patient_id = NEW.patient_id) THEN
    RAISE EXCEPTION 'an admit disposition names the admission request of this case' USING ERRCODE = 'HIS21';
  END IF;
  IF NEW.opd_referral_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.opd_referral r WHERE r.id = NEW.opd_referral_id AND r.from_encounter_id = cs.encounter_id AND r.patient_id = NEW.patient_id) THEN
    RAISE EXCEPTION 'a to-OPD disposition names the referral of this case' USING ERRCODE = 'HIS21';
  END IF;
  IF NEW.lama_witness_staff_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.staff st WHERE st.id = NEW.lama_witness_staff_id AND st.status IN ('ACTIVE', 'NOTICE')) THEN
    RAISE EXCEPTION 'the witness of a LAMA is serving staff' USING ERRCODE = 'HIS21';
  END IF;
  IF NEW.death_at IS NOT NULL AND (NEW.death_at > now() OR NEW.death_at < cs.arrived_at - interval '1 day') THEN
    RAISE EXCEPTION 'a death is recorded between the day before arrival and now' USING ERRCODE = 'HIS21';
  END IF;
  NEW.disposed_at := now();
  NEW.disposed_by_id := public.his_current_user_id();
  RETURN NEW;
END $$;
CREATE TRIGGER ed_disposition_guard BEFORE INSERT ON ed_disposition FOR EACH ROW EXECUTE FUNCTION ed_disposition_guard();

-- 5f. Hand-over: one per case, by a nurse for themselves, after the disposition; a LAMA case needs its form signed.
CREATE FUNCTION ed_handover_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  cs record;
  acting uuid;
BEGIN
  SELECT c.disposed_at, c.departed_at, d.kind INTO cs FROM public.ed_case c LEFT JOIN public.ed_disposition d ON d.ed_case_id = c.id WHERE c.id = NEW.ed_case_id;
  IF NOT FOUND OR cs.disposed_at IS NULL THEN
    RAISE EXCEPTION 'a case is handed over only after its disposition' USING ERRCODE = 'HIS21';
  END IF;
  IF cs.departed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a case is handed over once' USING ERRCODE = 'HIS21';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS NULL OR acting <> NEW.handed_over_by_staff_id THEN
    RAISE EXCEPTION 'a nurse hands over a case for themselves' USING ERRCODE = 'HIS21';
  END IF;
  IF NEW.departed_at < cs.disposed_at OR NEW.departed_at > now() THEN
    RAISE EXCEPTION 'a patient leaves between the disposition and now' USING ERRCODE = 'HIS21';
  END IF;
  IF (cs.kind = 'LAMA') <> NEW.lama_form_signed THEN
    RAISE EXCEPTION 'the LAMA form is signed for a LAMA case, and only for one' USING ERRCODE = 'HIS21';
  END IF;
  NEW.handed_over_by_id := public.his_current_user_id();
  RETURN NEW;
END $$;
CREATE TRIGGER ed_handover_guard BEFORE INSERT ON ed_handover FOR EACH ROW EXECUTE FUNCTION ed_handover_guard();

-- The scale: insert-only rows of a version; seeded in this slice.

-- 6. The existing guards that assumed a day-bound OPD visit with its own doctor, each with an EMERGENCY branch. OPD is unchanged.

-- 6a. encounter_guard: an emergency case is created WAITING with no doctor and no token, is taken (null -> doctor, then a take-over
-- changes the doctor) only with the matching ed_doctor_assignment row of the same transaction, finishes only with a disposition, and is
-- never cancelled, closed as not seen or moved after hand-over. Nothing about it depends on the day.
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
    NEW.version := 0;
    NEW.token_issued_at := CASE WHEN NEW.status = 'WAITING' AND NEW.type = 'OPD' THEN now() END;
    NEW.called_at := NULL;
    NEW.completed_at := NULL;
    NEW.cancelled_at := NULL;
    IF NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'a visit is for an active patient record (a merged one is read through its survivor)' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.department d WHERE d.id = NEW.department_id AND d.active) THEN
      RAISE EXCEPTION 'a visit is to an active department' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.billable_service s
                    WHERE s.id = NEW.consultation_service_id AND s.active AND s.category = 'CONSULTATION'
                      AND s.department_id = NEW.department_id) THEN
      RAISE EXCEPTION 'a visit''s consultation is an active consultation of its department' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.type = 'OPD' AND NOT EXISTS (SELECT 1 FROM public.staff st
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
                      WHERE r.id = NEW.referral_id AND r.status = 'OPEN' AND r.patient_id = NEW.patient_id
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
     OR (NEW.type = 'OPD' AND NEW.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id) THEN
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

-- 6b. charge_guard: the emergency consultation is charged at arrival (the case is WAITING, not REGISTERED), never per doctor.
CREATE OR REPLACE FUNCTION public.charge_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  enc record;
  list record;
  item record;
  med record;
  med_amount bigint;
  orig record;
  falls_back boolean;
  asked_doctor uuid;
  used_rank integer;
  ex record;
  resolving boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a charge never changes: a reversal is a new row' USING ERRCODE = 'HIS12';
  END IF;
  SELECT e.patient_id, e.price_list_id, e.service_date, e.consultation_service_id, e.doctor_staff_id, e.status, e.type
    INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a charge is for an existing visit' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.entry_type = 'REVERSAL' THEN
    IF NEW.source_type NOT IN ('OPD_ORDER_ITEM', 'PHARMACY_DISPENSE_LINE', 'OPD_CONSULTATION') THEN
      RAISE EXCEPTION 'only an order item''s, a medicine''s or a not-seen visit''s fee charge is reversed here' USING ERRCODE = 'HIS12';
    END IF;
    SELECT o.* INTO orig FROM public.charge o
     WHERE o.source_type = NEW.source_type AND o.source_id = NEW.source_id AND o.entry_type = 'CHARGE';
    IF NOT FOUND
       OR (NEW.patient_id, NEW.encounter_id, NEW.service_id, NEW.doctor_staff_id, NEW.price_list_id, NEW.tariff_id, NEW.amount_paise, NEW.service_date, NEW.description, NEW.quantity)
          IS DISTINCT FROM
          (orig.patient_id, orig.encounter_id, orig.service_id, orig.doctor_staff_id, orig.price_list_id, orig.tariff_id, orig.amount_paise, orig.service_date, orig.description, orig.quantity) THEN
      RAISE EXCEPTION 'a reversal repeats the charge it reverses' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.source_type = 'OPD_ORDER_ITEM'
       AND NOT EXISTS (SELECT 1 FROM public.clinical_order_item i WHERE i.id = NEW.source_id AND i.status = 'CANCELLED') THEN
      RAISE EXCEPTION 'a charge is reversed only for a cancelled order item' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.source_type = 'OPD_CONSULTATION' AND enc.status NOT IN ('NOT_SEEN', 'CANCELLED') THEN
      RAISE EXCEPTION 'a consultation fee is reversed only for a visit closed as not seen or cancelled' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.source_type = 'PHARMACY_DISPENSE_LINE'
       AND NOT EXISTS (SELECT 1 FROM public.dispense_line l JOIN public.dispense d ON d.id = l.dispense_id
                        WHERE l.id = NEW.source_id AND d.status = 'CANCELLED') THEN
      RAISE EXCEPTION 'a medicine charge is reversed only for a cancelled dispense' USING ERRCODE = 'HIS12';
    END IF;
    IF EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = orig.id)
       AND NOT EXISTS (SELECT 1 FROM public.billing_refund r JOIN public.receipt_allocation a ON a.charge_id = r.charge_id
                        WHERE r.charge_id = orig.id AND r.status = 'APPROVED' AND r.amount_paise = a.amount_paise) THEN
      RAISE EXCEPTION 'a paid charge is reversed only by an approved refund' USING ERRCODE = 'HIS12';
    END IF;
    RETURN NEW;
  END IF;
  -- A charge for a source that has a charge exception prices that exception (slice 10b): the exception may still be
  -- unresolved (it is resolved in the same transaction: charge_exception_priced checks it at commit).
  SELECT x.service_date, x.charge_id INTO ex FROM public.charge_exception x WHERE x.source_type = NEW.source_type AND x.source_id = NEW.source_id;
  IF FOUND THEN
    IF ex.charge_id IS NOT NULL THEN
      RAISE EXCEPTION 'this source already has a charge exception' USING ERRCODE = 'HIS12';
    END IF;
    IF enc.status IN ('CANCELLED', 'NOT_SEEN') THEN
      RAISE EXCEPTION 'an exception is priced only for a visit that is still open' USING ERRCODE = 'HIS12';
    END IF;
    resolving := true;
  END IF;
  IF NEW.source_type = 'PHARMACY_DISPENSE_LINE' THEN
    -- A medicine: no service and no tariff. Its amount is what the batches' MRP says, floor(quantity x MRP per pack / pack size)
    -- summed over the batches the line was taken from; it is the visit's payer's, dated the day it was prepared.
    SELECT d.patient_id, d.encounter_id, d.status, l.quantity, g.name || ' ' || i.strength AS what
      INTO med
      FROM public.dispense_line l
      JOIN public.dispense d ON d.id = l.dispense_id
      JOIN public.drug_item i ON i.id = l.item_id
      JOIN public.drug_generic g ON g.id = i.generic_id
     WHERE l.id = NEW.source_id;
    IF NOT FOUND OR med.status <> 'PREPARED' OR med.patient_id <> NEW.patient_id OR med.encounter_id <> NEW.encounter_id
       OR med.quantity <> NEW.quantity OR med.what IS DISTINCT FROM NEW.description THEN
      RAISE EXCEPTION 'a medicine charge is for its prepared dispense line''s patient, visit, quantity and drug' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.price_list_id <> enc.price_list_id OR NEW.service_date <> public.hospital_today()
       OR enc.status NOT IN ('IN_CONSULTATION', 'COMPLETED') THEN
      RAISE EXCEPTION 'a medicine charge is on the visit''s list, dated today, for a visit with the doctor or finished' USING ERRCODE = 'HIS12';
    END IF;
    SELECT coalesce(sum((x.quantity::bigint * b.mrp_pack_paise) / b.pack_size), 0) INTO med_amount
      FROM public.dispense_line_batch x JOIN public.drug_batch b ON b.id = x.batch_id
     WHERE x.line_id = NEW.source_id;
    IF NEW.amount_paise <> med_amount THEN
      RAISE EXCEPTION 'a medicine charge is the batches'' MRP price: floor(quantity x MRP per pack / pack size) summed over the batches' USING ERRCODE = 'HIS12';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.source_type = 'OPD_ORDER_ITEM' THEN
    SELECT i.patient_id, i.encounter_id, i.service_id, i.status INTO item FROM public.clinical_order_item i WHERE i.id = NEW.source_id;
    IF NOT FOUND OR item.patient_id <> NEW.patient_id OR item.encounter_id <> NEW.encounter_id OR item.service_id <> NEW.service_id
       OR item.status <> 'ORDERED' THEN
      RAISE EXCEPTION 'an order item''s charge is for its ordered item''s patient, visit and service' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.service_date <> public.hospital_today() AND NOT (resolving AND NEW.service_date = ex.service_date) THEN
      RAISE EXCEPTION 'an order item is charged on the hospital date of ordering' USING ERRCODE = 'HIS12';
    END IF;
  ELSIF NEW.service_date <> enc.service_date AND NOT (resolving AND NEW.service_date IN (ex.service_date, public.hospital_today())) THEN
    RAISE EXCEPTION 'a charge is for its visit''s date' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.patient_id <> enc.patient_id OR NEW.price_list_id <> enc.price_list_id
     OR (NEW.source_type = 'OPD_CONSULTATION' AND NEW.service_id <> enc.consultation_service_id)
     OR (NEW.doctor_staff_id IS NOT NULL AND NEW.doctor_staff_id <> enc.doctor_staff_id) THEN
    RAISE EXCEPTION 'a charge is for its visit''s patient, list, date, consultation and doctor' USING ERRCODE = 'HIS12';
  END IF;
  SELECT CASE WHEN s.doctor_pricing AND NOT (enc.type = 'EMERGENCY' AND NEW.source_type = 'OPD_CONSULTATION') THEN enc.doctor_staff_id END INTO asked_doctor FROM public.billable_service s WHERE s.id = NEW.service_id;
  IF NEW.doctor_staff_id IS DISTINCT FROM asked_doctor THEN
    RAISE EXCEPTION 'a charge names the visit''s doctor exactly when its service is priced per doctor' USING ERRCODE = 'HIS12';
  END IF;
  SELECT p.payer_type, p.fallback_to_cash INTO list FROM public.price_list p WHERE p.id = NEW.price_list_id;
  falls_back := list.payer_type <> 'CASH' AND list.fallback_to_cash;
  -- The rank of a row: 1 the doctor's on the list, 2 the generic on the list, 3 the doctor's on CASH, 4 the generic on CASH.
  SELECT (CASE WHEN t.price_list_id = NEW.price_list_id THEN 1 ELSE 3 END) + (CASE WHEN t.doctor_id IS NULL THEN 1 ELSE 0 END)
    INTO used_rank
    FROM public.tariff t JOIN public.price_list tl ON tl.id = t.price_list_id
   WHERE t.id = NEW.tariff_id AND t.service_id = NEW.service_id AND t.amount_paise = NEW.amount_paise
     AND (t.doctor_id IS NULL OR t.doctor_id = NEW.doctor_staff_id)
     AND t.valid_from <= NEW.service_date AND (t.valid_to IS NULL OR t.valid_to > NEW.service_date)
     AND (t.price_list_id = NEW.price_list_id OR (falls_back AND tl.payer_type = 'CASH'));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a charge says what its tariff row says, in force on its date' USING ERRCODE = 'HIS12';
  END IF;
  -- A late price is the tariff of the service date, or today's only where none was in force then (M11).
  IF resolving AND NEW.service_date <> ex.service_date AND EXISTS (
    SELECT 1 FROM public.tariff t JOIN public.price_list tl ON tl.id = t.price_list_id
     WHERE t.service_id = NEW.service_id
       AND (t.doctor_id IS NULL OR t.doctor_id = NEW.doctor_staff_id)
       AND t.valid_from <= ex.service_date AND (t.valid_to IS NULL OR t.valid_to > ex.service_date)
       AND (t.price_list_id = NEW.price_list_id OR (falls_back AND tl.payer_type = 'CASH'))) THEN
    RAISE EXCEPTION 'a price was in force on the service date: the exception is priced on that date' USING ERRCODE = 'HIS12';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tariff o JOIN public.price_list ol ON ol.id = o.price_list_id
     WHERE o.service_id = NEW.service_id
       AND (o.doctor_id IS NULL OR o.doctor_id = NEW.doctor_staff_id)
       AND o.valid_from <= NEW.service_date AND (o.valid_to IS NULL OR o.valid_to > NEW.service_date)
       AND (o.price_list_id = NEW.price_list_id OR (falls_back AND ol.payer_type = 'CASH'))
       AND (CASE WHEN o.price_list_id = NEW.price_list_id THEN 1 ELSE 3 END) + (CASE WHEN o.doctor_id IS NULL THEN 1 ELSE 0 END) < used_rank) THEN
    RAISE EXCEPTION 'a charge uses the first price in force, in resolvePrices'' order' USING ERRCODE = 'HIS12';
  END IF;
  IF list.payer_type = 'CASH' AND NEW.amount_paise > 0 AND NOT resolving
     AND NOT (enc.type = 'EMERGENCY' AND NEW.source_type = 'OPD_CONSULTATION')
     AND enc.status <> (CASE WHEN NEW.source_type = 'OPD_ORDER_ITEM' THEN 'IN_CONSULTATION' ELSE 'REGISTERED' END)::public.opd_visit_status THEN
    RAISE EXCEPTION 'a cash fee is charged only on a visit waiting for it (an order: on a visit with the doctor)' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.charge_exception_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  enc record;
  list record;
  item record;
  ch record;
  falls_back boolean;
  asked_doctor uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.resolved_at IS NOT NULL THEN
      RAISE EXCEPTION 'a priced charge exception never changes' USING ERRCODE = 'HIS12';
    END IF;
    IF (NEW.id, NEW.patient_id, NEW.encounter_id, NEW.source_type, NEW.source_id, NEW.service_id, NEW.doctor_staff_id, NEW.price_list_id, NEW.service_date, NEW.reason, NEW.created_at, NEW.created_by_id)
       IS DISTINCT FROM
       (OLD.id, OLD.patient_id, OLD.encounter_id, OLD.source_type, OLD.source_id, OLD.service_id, OLD.doctor_staff_id, OLD.price_list_id, OLD.service_date, OLD.reason, OLD.created_at, OLD.created_by_id) THEN
      RAISE EXCEPTION 'pricing an exception changes only who priced it, when, and the charge' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.charge_id IS NULL OR NEW.resolved_by_id IS DISTINCT FROM public.his_current_user_id() THEN
      RAISE EXCEPTION 'an exception is priced with the charge it posted, by the user pricing it' USING ERRCODE = 'HIS12';
    END IF;
    SELECT c.id INTO ch FROM public.charge c
     WHERE c.id = NEW.charge_id AND c.entry_type = 'CHARGE' AND c.source_type = NEW.source_type AND c.source_id = NEW.source_id
       AND c.patient_id = NEW.patient_id AND c.encounter_id = NEW.encounter_id AND c.service_id IS NOT DISTINCT FROM NEW.service_id
       AND c.doctor_staff_id IS NOT DISTINCT FROM NEW.doctor_staff_id AND c.price_list_id = NEW.price_list_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'an exception is priced by the charge of its own source, service, doctor and list' USING ERRCODE = 'HIS12';
    END IF;
    NEW.resolved_at := now();
    RETURN NEW;
  END IF;
  IF NEW.resolved_at IS NOT NULL OR NEW.resolved_by_id IS NOT NULL OR NEW.charge_id IS NOT NULL THEN
    RAISE EXCEPTION 'a new charge exception is not priced yet' USING ERRCODE = 'HIS12';
  END IF;
  SELECT e.patient_id, e.price_list_id, e.service_date, e.consultation_service_id, e.doctor_staff_id, e.type
    INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a charge exception is for an existing visit' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.source_type = 'OPD_ORDER_ITEM' THEN
    SELECT i.patient_id, i.encounter_id, i.service_id, i.status INTO item FROM public.clinical_order_item i WHERE i.id = NEW.source_id;
    IF NOT FOUND OR item.patient_id <> NEW.patient_id OR item.encounter_id <> NEW.encounter_id OR item.service_id <> NEW.service_id
       OR item.status <> 'ORDERED' THEN
      RAISE EXCEPTION 'an order item''s charge exception is for its ordered item''s patient, visit and service' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.service_date <> public.hospital_today() THEN
      RAISE EXCEPTION 'an order item is charged on the hospital date of ordering' USING ERRCODE = 'HIS12';
    END IF;
  ELSIF NEW.service_date <> enc.service_date THEN
    RAISE EXCEPTION 'a charge exception is for its visit''s date' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.patient_id <> enc.patient_id OR NEW.price_list_id <> enc.price_list_id
     OR (NEW.source_type = 'OPD_CONSULTATION' AND NEW.service_id <> enc.consultation_service_id)
     OR (NEW.doctor_staff_id IS NOT NULL AND NEW.doctor_staff_id <> enc.doctor_staff_id) THEN
    RAISE EXCEPTION 'a charge exception is for its visit''s patient, list, date, consultation and doctor' USING ERRCODE = 'HIS12';
  END IF;
  SELECT CASE WHEN s.doctor_pricing AND NOT (enc.type = 'EMERGENCY' AND NEW.source_type = 'OPD_CONSULTATION') THEN enc.doctor_staff_id END INTO asked_doctor FROM public.billable_service s WHERE s.id = NEW.service_id;
  IF NEW.doctor_staff_id IS DISTINCT FROM asked_doctor THEN
    RAISE EXCEPTION 'a charge exception names the visit''s doctor exactly when its service is priced per doctor' USING ERRCODE = 'HIS12';
  END IF;
  SELECT p.payer_type, p.fallback_to_cash INTO list FROM public.price_list p WHERE p.id = NEW.price_list_id;
  falls_back := list.payer_type <> 'CASH' AND list.fallback_to_cash;
  IF NEW.reason <> (CASE WHEN falls_back THEN 'NOT_IN_LIST_OR_CASH' ELSE 'NOT_IN_LIST' END)::public.billing_no_tariff_reason THEN
    RAISE EXCEPTION 'a charge exception''s reason says which lists were tried' USING ERRCODE = 'HIS12';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tariff t JOIN public.price_list tl ON tl.id = t.price_list_id
     WHERE t.service_id = NEW.service_id
       AND (t.doctor_id IS NULL OR t.doctor_id = NEW.doctor_staff_id)
       AND t.valid_from <= NEW.service_date AND (t.valid_to IS NULL OR t.valid_to > NEW.service_date)
       AND (t.price_list_id = NEW.price_list_id OR (falls_back AND tl.payer_type = 'CASH'))) THEN
    RAISE EXCEPTION 'a charge exception only where no price is in force' USING ERRCODE = 'HIS12';
  END IF;
  IF EXISTS (SELECT 1 FROM public.charge c WHERE c.source_type = NEW.source_type AND c.source_id = NEW.source_id) THEN
    RAISE EXCEPTION 'this source already has a charge' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $function$;

-- 6c. A receipt may pay an emergency case's consultation fee while the case is WAITING or with the doctor (never held for payment).
CREATE OR REPLACE FUNCTION public.receipt_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  sess record;
  enc record;
  fy_start integer;
  label text;
  issued bigint;
  expected_no text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a receipt never changes: a refund is a new row' USING ERRCODE = 'HIS12';
  END IF;
  SELECT s.status, s.cashier_user_id, s.business_date INTO sess
    FROM public.cashier_session s WHERE s.id = NEW.cashier_session_id FOR SHARE;
  IF NOT FOUND OR sess.status <> 'OPEN' OR sess.cashier_user_id IS DISTINCT FROM public.his_current_user_id() THEN
    RAISE EXCEPTION 'a receipt is written only in the writer''s own open session' USING ERRCODE = 'HIS12';
  END IF;
  IF sess.business_date <> public.hospital_today() THEN
    RAISE EXCEPTION 'a receipt is written only in a session of today: close the earlier day''s session' USING ERRCODE = 'HIS12';
  END IF;
  SELECT e.patient_id, e.status, e.type INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id FOR SHARE;
  IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a receipt is for its visit''s patient' USING ERRCODE = 'HIS12';
  END IF;
  IF enc.status NOT IN ('REGISTERED', 'IN_CONSULTATION', 'COMPLETED') AND NOT (enc.type = 'EMERGENCY' AND enc.status = 'WAITING') THEN
    RAISE EXCEPTION 'a receipt pays a visit waiting for its fee or with orders (never a cancelled one)' USING ERRCODE = 'HIS12';
  END IF;
  fy_start := extract(year FROM sess.business_date)::integer - CASE WHEN extract(month FROM sess.business_date) < 4 THEN 1 ELSE 0 END;
  label := lpad((fy_start % 100)::text, 2, '0') || lpad(((fy_start + 1) % 100)::text, 2, '0');
  SELECT c.last_value INTO issued FROM public.number_series_counter c WHERE c.series = 'billing.receipt' AND c.period = label;
  expected_no := 'RC-' || label || '-' || (CASE WHEN issued < 1000000 THEN lpad(issued::text, 6, '0') ELSE issued::text END);
  IF expected_no IS NULL OR NEW.receipt_no <> expected_no THEN
    RAISE EXCEPTION 'a receipt''s number is the one its year''s counter handed out' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.receipt_allocation_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  ch record;
  enc_status public.opd_visit_status;
  enc_type public.opd_encounter_type;
  item_status public.opd_order_item_status;
  disp_status public.pharmacy_dispense_status;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'an allocation never changes' USING ERRCODE = 'HIS12';
  END IF;
  PERFORM 1 FROM public.billing_discount d WHERE d.charge_id = NEW.charge_id AND d.status IN ('PENDING', 'APPROVED') FOR SHARE;
  IF EXISTS (SELECT 1 FROM public.billing_discount d WHERE d.charge_id = NEW.charge_id AND d.status = 'PENDING') THEN
    RAISE EXCEPTION 'a charge with a discount awaiting approval is not paid' USING ERRCODE = 'HIS12';
  END IF;
  SELECT c.source_type, c.source_id INTO ch
    FROM public.charge c
    JOIN public.price_list p ON p.id = c.price_list_id
    JOIN public.receipt r ON r.id = NEW.receipt_id
   WHERE c.id = NEW.charge_id AND c.entry_type = 'CHARGE' AND p.payer_type = 'CASH'
     AND c.patient_id = r.patient_id AND c.encounter_id = r.encounter_id
     AND NEW.amount_paise >= 1 AND public.charge_payable_paise(c.id) = NEW.amount_paise;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'an allocation pays a cash charge of its receipt''s visit, for the charge''s payable amount' USING ERRCODE = 'HIS12';
  END IF;
  IF ch.source_type = 'OPD_ORDER_ITEM' THEN
    SELECT i.status INTO item_status FROM public.clinical_order_item i WHERE i.id = ch.source_id FOR SHARE;
    IF item_status IS DISTINCT FROM 'ORDERED' THEN
      RAISE EXCEPTION 'an allocation pays an item that is still ordered, not a cancelled one' USING ERRCODE = 'HIS12';
    END IF;
  END IF;
  IF ch.source_type = 'PHARMACY_DISPENSE_LINE' THEN
    SELECT d.status INTO disp_status
      FROM public.dispense_line l JOIN public.dispense d ON d.id = l.dispense_id
     WHERE l.id = ch.source_id FOR SHARE OF d;
    IF disp_status IS DISTINCT FROM 'PREPARED' THEN
      RAISE EXCEPTION 'an allocation pays a prepared dispense, not a cancelled or handed-over one' USING ERRCODE = 'HIS12';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.charge x WHERE x.source_type = ch.source_type AND x.source_id = ch.source_id AND x.entry_type = 'REVERSAL') THEN
    RAISE EXCEPTION 'a reversed charge is not paid' USING ERRCODE = 'HIS12';
  END IF;
  SELECT e.status, e.type INTO enc_status, enc_type FROM public.receipt r JOIN public.encounter e ON e.id = r.encounter_id WHERE r.id = NEW.receipt_id;
  IF ch.source_type = 'OPD_CONSULTATION' AND enc_status <> 'REGISTERED' AND enc_type <> 'EMERGENCY'
     AND NOT (enc_status IN ('IN_CONSULTATION', 'COMPLETED')
              AND EXISTS (SELECT 1 FROM public.charge_exception x WHERE x.charge_id = NEW.charge_id)) THEN
    RAISE EXCEPTION 'a consultation fee is paid only while the visit waits for it (a late-priced one: once the patient is with the doctor)' USING ERRCODE = 'HIS12';
  END IF;
  IF ch.source_type = 'OPD_ORDER_ITEM' AND enc_status NOT IN ('IN_CONSULTATION', 'COMPLETED') THEN
    RAISE EXCEPTION 'an order item is paid on a visit with the doctor or finished' USING ERRCODE = 'HIS12';
  END IF;
  IF ch.source_type = 'PHARMACY_DISPENSE_LINE' AND enc_status NOT IN ('IN_CONSULTATION', 'COMPLETED') THEN
    RAISE EXCEPTION 'a medicine is paid on a visit with the doctor or finished' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $function$;

-- 6d. Care is never held for payment on an emergency encounter: an emergency item is collectable and bookable unpaid, and an
-- emergency dispense is handed over unpaid (its charges stay due at the cashier). OPD is unchanged.
CREATE OR REPLACE FUNCTION public.lab_item_collectable(p_item uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.clinical_order_item i JOIN public.lab_test_definition d ON d.service_id = i.service_id
                  WHERE i.id = p_item AND i.status = 'ORDERED')
     AND (
       EXISTS (SELECT 1 FROM public.clinical_order_item i JOIN public.encounter e ON e.id = i.encounter_id WHERE i.id = p_item AND e.type = 'EMERGENCY')
       OR NOT EXISTS (
       SELECT 1 FROM public.charge c JOIN public.price_list pl ON pl.id = c.price_list_id
        WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = p_item AND c.entry_type = 'CHARGE'
          AND pl.payer_type = 'CASH' AND c.amount_paise > 0 AND public.charge_payable_paise(c.id) > 0
          AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id)))
$function$;

CREATE OR REPLACE FUNCTION public.rad_item_bookable(p_item uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.clinical_order_item i JOIN public.rad_study_definition d ON d.service_id = i.service_id
                  WHERE i.id = p_item AND i.status = 'ORDERED')
     AND (
       EXISTS (SELECT 1 FROM public.clinical_order_item i JOIN public.encounter e ON e.id = i.encounter_id WHERE i.id = p_item AND e.type = 'EMERGENCY')
       OR NOT EXISTS (
       SELECT 1 FROM public.charge c JOIN public.price_list pl ON pl.id = c.price_list_id
        WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = p_item AND c.entry_type = 'CHARGE'
          AND pl.payer_type = 'CASH' AND c.amount_paise > 0 AND public.charge_payable_paise(c.id) > 0
          AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id)))
$function$;

CREATE OR REPLACE FUNCTION public.dispense_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  rx record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT p.encounter_id, p.patient_id, p.status INTO rx FROM public.prescription p WHERE p.id = NEW.prescription_id FOR SHARE;
    IF NOT FOUND OR rx.status <> 'SIGNED' OR rx.encounter_id <> NEW.encounter_id OR rx.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a dispense is of a signed prescription, for its visit and patient' USING ERRCODE = 'HIS17';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.pharmacy_store s WHERE s.id = NEW.store_id AND s.active) THEN
      RAISE EXCEPTION 'a dispense is from an active store' USING ERRCODE = 'HIS17';
    END IF;
    IF NEW.status <> 'PREPARED' OR NEW.version <> 0 THEN
      RAISE EXCEPTION 'a new dispense is PREPARED, version 0' USING ERRCODE = 'HIS17';
    END IF;
    NEW.prepared_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.prescription_id, NEW.encounter_id, NEW.patient_id, NEW.store_id, NEW.prepared_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.prescription_id, OLD.encounter_id, OLD.patient_id, OLD.store_id, OLD.prepared_at, OLD.created_at) THEN
    RAISE EXCEPTION 'what a dispense is never changes' USING ERRCODE = 'HIS17';
  END IF;
  IF OLD.status <> 'PREPARED' OR NEW.status NOT IN ('HANDED_OVER', 'CANCELLED') THEN
    RAISE EXCEPTION 'a dispense moves only from PREPARED to HANDED_OVER or CANCELLED' USING ERRCODE = 'HIS17';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a dispense moves its version by one' USING ERRCODE = 'HIS17';
  END IF;
  IF NEW.status = 'HANDED_OVER' THEN
    IF NOT EXISTS (SELECT 1 FROM public.encounter e WHERE e.id = OLD.encounter_id AND e.type = 'EMERGENCY') AND EXISTS (
      SELECT 1 FROM public.charge c
        JOIN public.dispense_line l ON l.id = c.source_id
        JOIN public.price_list p ON p.id = c.price_list_id
       WHERE c.source_type = 'PHARMACY_DISPENSE_LINE' AND c.entry_type = 'CHARGE' AND l.dispense_id = OLD.id
         AND p.payer_type = 'CASH' AND c.amount_paise > 0
         AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id)) THEN
      RAISE EXCEPTION 'a dispense is handed over only once its cash charges are paid' USING ERRCODE = 'HIS17';
    END IF;
    NEW.handed_over_at := now();
    NEW.handed_over_by_id := public.his_current_user_id();
  ELSE
    IF EXISTS (
      SELECT 1 FROM public.charge c
        JOIN public.dispense_line l ON l.id = c.source_id
        JOIN public.receipt_allocation a ON a.charge_id = c.id
       WHERE c.source_type = 'PHARMACY_DISPENSE_LINE' AND c.entry_type = 'CHARGE' AND l.dispense_id = OLD.id) THEN
      RAISE EXCEPTION 'a paid dispense is not cancelled: it needs a refund' USING ERRCODE = 'HIS17';
    END IF;
    NEW.cancelled_at := now();
    NEW.cancelled_by_id := public.his_current_user_id();
  END IF;
  RETURN NEW;
END $function$;

-- 6e. The consultation note of an emergency case follows the case's current doctor: after a take-over the new doctor writes and
-- signs it (the note's doctor is set to the case's current doctor, by this trigger, when that doctor writes).
CREATE OR REPLACE FUNCTION public.consultation_note_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_doc uuid;
  v_status public.opd_visit_status;
  v_acting uuid;
  v_type public.opd_encounter_type;
BEGIN
  SELECT e.doctor_staff_id, e.status, e.type INTO v_doc, v_status, v_type FROM public.encounter e WHERE e.id = NEW.encounter_id;
  SELECT u.staff_id INTO v_acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF v_type = 'EMERGENCY' AND v_doc IS NOT NULL AND v_acting IS NOT DISTINCT FROM v_doc THEN
    NEW.doctor_staff_id := v_doc;
  END IF;
  IF v_doc IS NULL OR v_acting IS DISTINCT FROM v_doc OR NEW.doctor_staff_id IS DISTINCT FROM v_doc THEN
    RAISE EXCEPTION 'only the visit''s own doctor writes the consultation note' USING ERRCODE = 'HIS14';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF v_status <> 'IN_CONSULTATION' THEN
      RAISE EXCEPTION 'a consultation note starts only while the patient is with the doctor' USING ERRCODE = 'HIS14';
    END IF;
    IF NEW.status <> 'DRAFT' OR NEW.current_version <> 0 THEN
      RAISE EXCEPTION 'a new consultation note starts as DRAFT with version 0' USING ERRCODE = 'HIS14';
    END IF;
    NEW.version := 1; -- a new note starts at 1: the client's "no note yet" is 0, so a stale save is a conflict
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.encounter_id) IS DISTINCT FROM (OLD.id, OLD.encounter_id) OR (v_type = 'OPD' AND NEW.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id) THEN
    RAISE EXCEPTION 'a consultation note keeps its visit and doctor' USING ERRCODE = 'HIS14';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a consultation note moves its version by one' USING ERRCODE = 'HIS14';
  END IF;
  IF OLD.current_version = 0 AND v_status <> 'IN_CONSULTATION' THEN
    RAISE EXCEPTION 'an unsigned consultation note can be edited or signed only while with the doctor' USING ERRCODE = 'HIS14';
  END IF;
  IF OLD.current_version >= 1 AND v_status NOT IN ('IN_CONSULTATION', 'COMPLETED') THEN
    RAISE EXCEPTION 'this visit cannot carry a note in its current status' USING ERRCODE = 'HIS14';
  END IF;
  IF OLD.status = 'DRAFT' AND NEW.status = 'DRAFT' THEN
    IF NEW.current_version IS DISTINCT FROM OLD.current_version THEN
      RAISE EXCEPTION 'saving a draft keeps current_version fixed' USING ERRCODE = 'HIS14';
    END IF;
  ELSIF OLD.status = 'DRAFT' AND NEW.status = 'SIGNED' THEN
    IF NEW.current_version IS DISTINCT FROM OLD.current_version + 1 THEN
      RAISE EXCEPTION 'signing advances current_version by one' USING ERRCODE = 'HIS14';
    END IF;
  ELSIF OLD.status = 'SIGNED' AND NEW.status = 'DRAFT' THEN
    IF NEW.current_version IS DISTINCT FROM OLD.current_version THEN
      RAISE EXCEPTION 'amending opens a draft without changing current_version' USING ERRCODE = 'HIS14';
    END IF;
  ELSE
    RAISE EXCEPTION 'a consultation note moves only DRAFT->DRAFT, DRAFT->SIGNED or SIGNED->DRAFT' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NEW;
END $function$;

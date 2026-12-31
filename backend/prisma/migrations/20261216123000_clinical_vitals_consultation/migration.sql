-- CreateEnum
CREATE TYPE "opd_vital_range_set_status" AS ENUM ('PROVISIONAL', 'APPROVED');

-- CreateEnum
CREATE TYPE "opd_vital_measure" AS ENUM ('BMI', 'SYSTOLIC', 'DIASTOLIC', 'PULSE', 'TEMPERATURE', 'SPO2');

-- CreateEnum
CREATE TYPE "opd_vital_status" AS ENUM ('ACTIVE', 'ENTERED_IN_ERROR');

-- CreateEnum
CREATE TYPE "opd_note_status" AS ENUM ('DRAFT', 'SIGNED');

-- CreateEnum
CREATE TYPE "patient_allergy_severity" AS ENUM ('MILD', 'MODERATE', 'SEVERE', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "patient_allergy_status" AS ENUM ('ACTIVE', 'ENTERED_IN_ERROR');

-- CreateEnum
CREATE TYPE "patient_allergy_state_kind" AS ENUM ('UNKNOWN', 'NONE_KNOWN', 'HAS_ALLERGIES');

-- CreateTable
CREATE TABLE "vital_range_set" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version" INTEGER NOT NULL,
    "status" "opd_vital_range_set_status" NOT NULL DEFAULT 'PROVISIONAL',
    "effective_from" DATE NOT NULL,
    "note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "vital_range_set_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vital_range" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "range_set_id" UUID NOT NULL,
    "measure" "opd_vital_measure" NOT NULL,
    "age_min_years" INTEGER NOT NULL,
    "age_max_years" INTEGER,
    "low_scaled" INTEGER NOT NULL,
    "high_scaled" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "vital_range_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vitals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "encounter_id" UUID NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "height_mm" INTEGER,
    "weight_g" INTEGER,
    "bmi_tenths" INTEGER,
    "systolic" INTEGER,
    "diastolic" INTEGER,
    "pulse" INTEGER,
    "temperature_c_tenths" INTEGER,
    "spo2" INTEGER,
    "age_years" INTEGER,
    "vital_range_set_id" UUID,
    "flags" JSONB NOT NULL,
    "status" "opd_vital_status" NOT NULL DEFAULT 'ACTIVE',
    "error_reason" VARCHAR(200),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "vitals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "allergy_review" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "encounter_id" UUID NOT NULL,
    "reviewed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "list_digest" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "allergy_review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "icd10_code" (
    "code" VARCHAR(16) NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "icd10_code_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "consultation_note" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "encounter_id" UUID NOT NULL,
    "doctor_staff_id" UUID NOT NULL,
    "status" "opd_note_status" NOT NULL DEFAULT 'DRAFT',
    "draft_complaints" VARCHAR(2000),
    "draft_history" VARCHAR(4000),
    "draft_examination" VARCHAR(4000),
    "draft_advice" VARCHAR(2000),
    "draft_diagnoses" JSONB NOT NULL DEFAULT '[]',
    "current_version" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "consultation_note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consultation_note_version" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "note_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "complaints" VARCHAR(2000),
    "history" VARCHAR(4000),
    "examination" VARCHAR(4000),
    "advice" VARCHAR(2000),
    "signed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "signed_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "amendment_reason" VARCHAR(500),
    "allergy_review_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "consultation_note_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consultation_diagnosis" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "note_version_id" UUID NOT NULL,
    "icd10_code" VARCHAR(16) NOT NULL,
    "qualifier" VARCHAR(200),
    "is_principal" BOOLEAN NOT NULL,
    "line_no" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "consultation_diagnosis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_allergy" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "patient_id" UUID NOT NULL,
    "substance" VARCHAR(100) NOT NULL,
    "reaction" VARCHAR(200),
    "severity" "patient_allergy_severity" NOT NULL,
    "status" "patient_allergy_status" NOT NULL DEFAULT 'ACTIVE',
    "error_reason" VARCHAR(200),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "patient_allergy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_allergy_state" (
    "patient_id" UUID NOT NULL,
    "state" "patient_allergy_state_kind" NOT NULL DEFAULT 'UNKNOWN',
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "patient_allergy_state_pkey" PRIMARY KEY ("patient_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vital_range_set_version_key" ON "vital_range_set"("version");

-- CreateIndex
CREATE UNIQUE INDEX "vital_range_range_set_id_measure_age_min_years_key" ON "vital_range"("range_set_id", "measure", "age_min_years");

-- CreateIndex
CREATE INDEX "vitals_encounter_id_recorded_at_idx" ON "vitals"("encounter_id", "recorded_at" DESC);

-- CreateIndex
CREATE INDEX "allergy_review_encounter_id_reviewed_at_idx" ON "allergy_review"("encounter_id", "reviewed_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "consultation_note_encounter_id_key" ON "consultation_note"("encounter_id");

-- CreateIndex
CREATE INDEX "consultation_note_version_allergy_review_id_idx" ON "consultation_note_version"("allergy_review_id");

-- CreateIndex
CREATE UNIQUE INDEX "consultation_note_version_note_id_version_no_key" ON "consultation_note_version"("note_id", "version_no");

-- CreateIndex
CREATE UNIQUE INDEX "consultation_diagnosis_note_version_id_icd10_code_key" ON "consultation_diagnosis"("note_version_id", "icd10_code");

-- CreateIndex
CREATE UNIQUE INDEX "consultation_diagnosis_note_version_id_line_no_key" ON "consultation_diagnosis"("note_version_id", "line_no");

-- CreateIndex
CREATE INDEX "patient_allergy_patient_id_status_idx" ON "patient_allergy"("patient_id", "status");

-- AddForeignKey
ALTER TABLE "vital_range" ADD CONSTRAINT "vital_range_range_set_id_fkey" FOREIGN KEY ("range_set_id") REFERENCES "vital_range_set"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vitals" ADD CONSTRAINT "vitals_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vitals" ADD CONSTRAINT "vitals_vital_range_set_id_fkey" FOREIGN KEY ("vital_range_set_id") REFERENCES "vital_range_set"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allergy_review" ADD CONSTRAINT "allergy_review_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_note" ADD CONSTRAINT "consultation_note_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_note" ADD CONSTRAINT "consultation_note_doctor_staff_id_fkey" FOREIGN KEY ("doctor_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_note_version" ADD CONSTRAINT "consultation_note_version_note_id_fkey" FOREIGN KEY ("note_id") REFERENCES "consultation_note"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_note_version" ADD CONSTRAINT "consultation_note_version_allergy_review_id_fkey" FOREIGN KEY ("allergy_review_id") REFERENCES "allergy_review"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_diagnosis" ADD CONSTRAINT "consultation_diagnosis_note_version_id_fkey" FOREIGN KEY ("note_version_id") REFERENCES "consultation_note_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_diagnosis" ADD CONSTRAINT "consultation_diagnosis_icd10_code_fkey" FOREIGN KEY ("icd10_code") REFERENCES "icd10_code"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_allergy" ADD CONSTRAINT "patient_allergy_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_allergy_state" ADD CONSTRAINT "patient_allergy_state_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- =====================================================================
-- Hand-written clinical rules (Phase 1 slice 4,
-- docs/specs/phase-1-slice-4-vitals-consultation.md):
-- allergies, vitals & versioned ranges, allergy reviews, ICD-10 diagnoses,
-- consultation notes & immutable signed versions, and finish-requires-signed-note.
-- Codes: HIS11 (encounter), HIS14 (clinical/allergy integrity).
-- =====================================================================

-- ---- 1. Audit and privileges

SELECT his_enable_audit('patient_allergy', 'full');
SELECT his_enable_audit('patient_allergy_state', 'full', ARRAY['patient_id']);
SELECT his_enable_audit('vital_range_set', 'full');
SELECT his_enable_audit('vital_range', 'full');
SELECT his_enable_audit('vitals', 'full');
SELECT his_enable_audit('allergy_review', 'full');
SELECT his_enable_audit('icd10_code', 'full', ARRAY['code']);
SELECT his_enable_audit('consultation_note', 'full');
SELECT his_enable_audit('consultation_note_version', 'full');
SELECT his_enable_audit('consultation_diagnosis', 'full');

REVOKE ALL ON
  patient_allergy, patient_allergy_state,
  vital_range_set, vital_range, vitals,
  allergy_review, icd10_code,
  consultation_note, consultation_note_version, consultation_diagnosis
  FROM PUBLIC, his_app, his_report;

GRANT SELECT, INSERT ON
  vital_range, allergy_review, consultation_note_version, consultation_diagnosis
  TO his_app;

GRANT SELECT, INSERT ON patient_allergy TO his_app;
GRANT UPDATE (status, error_reason, version) ON patient_allergy TO his_app;

GRANT SELECT, INSERT ON patient_allergy_state TO his_app;
GRANT UPDATE (state, version) ON patient_allergy_state TO his_app;

GRANT SELECT, INSERT ON vital_range_set TO his_app;
GRANT UPDATE (status, note) ON vital_range_set TO his_app;

GRANT SELECT, INSERT ON vitals TO his_app;
GRANT UPDATE (status, error_reason, version) ON vitals TO his_app;

GRANT SELECT, INSERT ON icd10_code TO his_app;
GRANT UPDATE (title, active) ON icd10_code TO his_app;

GRANT SELECT, INSERT ON consultation_note TO his_app;
GRANT UPDATE (status, draft_complaints, draft_history, draft_examination, draft_advice, draft_diagnoses, current_version, version) ON consultation_note TO his_app;

-- Reports may inspect reference masters (ranges and diagnosis codes), never patient clinical text or allergy details.
GRANT SELECT ON vital_range_set, vital_range, icd10_code TO his_report;

-- ---- 2. CHECK and exclusion constraints

ALTER TABLE patient_allergy
  ADD CONSTRAINT patient_allergy_substance_clean CHECK (his_is_clean_text(substance) AND length(substance) >= 2),
  ADD CONSTRAINT patient_allergy_reaction_clean CHECK (reaction IS NULL OR his_is_clean_text(reaction)),
  ADD CONSTRAINT patient_allergy_error_shape CHECK (
    (status = 'ACTIVE' AND error_reason IS NULL)
    OR (status = 'ENTERED_IN_ERROR' AND error_reason IS NOT NULL AND his_is_clean_text(error_reason) AND length(error_reason) >= 3)
  ),
  ADD CONSTRAINT patient_allergy_version_nonneg CHECK (version >= 0);

ALTER TABLE patient_allergy_state
  ADD CONSTRAINT patient_allergy_state_version_nonneg CHECK (version >= 0);

ALTER TABLE vital_range_set
  ADD CONSTRAINT vital_range_set_version_pos CHECK (version >= 1);

ALTER TABLE vital_range
  ADD CONSTRAINT vital_range_age_bounds CHECK (age_min_years >= 0 AND (age_max_years IS NULL OR age_max_years >= age_min_years)),
  ADD CONSTRAINT vital_range_bounds CHECK (low_scaled <= high_scaled),
  ADD CONSTRAINT vital_range_no_overlap EXCLUDE USING gist (
    range_set_id WITH =,
    measure WITH =,
    int4range(age_min_years, COALESCE(age_max_years + 1, 2147483647), '[)') WITH &&
  );

ALTER TABLE vitals
  ADD CONSTRAINT vitals_height_bounds CHECK (height_mm IS NULL OR height_mm BETWEEN 200 AND 2500),
  ADD CONSTRAINT vitals_weight_bounds CHECK (weight_g IS NULL OR weight_g BETWEEN 200 AND 500000),
  ADD CONSTRAINT vitals_bp_pair CHECK ((systolic IS NULL) = (diastolic IS NULL)),
  ADD CONSTRAINT vitals_systolic_bounds CHECK (systolic IS NULL OR systolic BETWEEN 40 AND 300),
  ADD CONSTRAINT vitals_diastolic_bounds CHECK (diastolic IS NULL OR diastolic BETWEEN 20 AND 200),
  ADD CONSTRAINT vitals_diastolic_below_systolic CHECK (diastolic IS NULL OR diastolic < systolic),
  ADD CONSTRAINT vitals_pulse_bounds CHECK (pulse IS NULL OR pulse BETWEEN 20 AND 300),
  ADD CONSTRAINT vitals_temp_bounds CHECK (temperature_c_tenths IS NULL OR temperature_c_tenths BETWEEN 250 AND 450),
  ADD CONSTRAINT vitals_spo2_bounds CHECK (spo2 IS NULL OR spo2 BETWEEN 40 AND 100),
  ADD CONSTRAINT vitals_at_least_one CHECK (
    height_mm IS NOT NULL OR weight_g IS NOT NULL OR systolic IS NOT NULL OR
    pulse IS NOT NULL OR temperature_c_tenths IS NOT NULL OR spo2 IS NOT NULL
  ),
  ADD CONSTRAINT vitals_bmi_computed CHECK (
    bmi_tenths IS NOT DISTINCT FROM (
      CASE
        WHEN height_mm IS NOT NULL AND weight_g IS NOT NULL THEN
          floor((2::bigint * weight_g * 10000 + height_mm::bigint * height_mm) / (2::bigint * height_mm::bigint * height_mm))::int
      END
    )
  ),
  ADD CONSTRAINT vitals_error_shape CHECK (
    (status = 'ACTIVE' AND error_reason IS NULL)
    OR (status = 'ENTERED_IN_ERROR' AND error_reason IS NOT NULL AND his_is_clean_text(error_reason) AND length(error_reason) >= 3)
  ),
  ADD CONSTRAINT vitals_version_nonneg CHECK (version >= 0);

ALTER TABLE allergy_review
  ADD CONSTRAINT allergy_review_digest_hex CHECK (list_digest ~ '^[0-9a-f]{64}$');

ALTER TABLE icd10_code
  ADD CONSTRAINT icd10_code_format CHECK (code ~ '^[A-Z][0-9]{2}(\.[0-9]{1,2})?$'),
  ADD CONSTRAINT icd10_title_clean CHECK (his_is_clean_text(title));

ALTER TABLE consultation_note
  ADD CONSTRAINT consultation_note_versions_nonneg CHECK (version >= 0 AND current_version >= 0),
  ADD CONSTRAINT consultation_note_first_sign CHECK (status = 'DRAFT' OR current_version >= 1);

ALTER TABLE consultation_note_version
  ADD CONSTRAINT consultation_note_version_no_pos CHECK (version_no >= 1),
  ADD CONSTRAINT consultation_note_version_amend_reason CHECK (
    (version_no = 1 AND amendment_reason IS NULL)
    OR (version_no > 1 AND amendment_reason IS NOT NULL AND his_is_clean_text(amendment_reason) AND length(amendment_reason) >= 3)
  );

ALTER TABLE consultation_diagnosis
  ADD CONSTRAINT consultation_diagnosis_line_pos CHECK (line_no >= 1),
  ADD CONSTRAINT consultation_diagnosis_qualifier_clean CHECK (
    qualifier IS NULL OR (his_is_clean_text(qualifier) AND length(qualifier) >= 2)
  );

-- ---- 3. Guard triggers

CREATE FUNCTION patient_allergy_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'a new allergy must start ACTIVE' USING ERRCODE = 'HIS14';
    END IF;
    NEW.version := 0;
    IF NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'allergies are recorded only on an active patient record' USING ERRCODE = 'HIS14';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.patient_id, NEW.substance, NEW.reaction, NEW.severity)
     IS DISTINCT FROM
     (OLD.id, OLD.patient_id, OLD.substance, OLD.reaction, OLD.severity) THEN
    RAISE EXCEPTION 'an allergy entry cannot be edited: mark it entered in error and add a new one' USING ERRCODE = 'HIS14';
  END IF;
  IF OLD.status <> 'ACTIVE' OR NEW.status <> 'ENTERED_IN_ERROR' THEN
    RAISE EXCEPTION 'an allergy can only move from ACTIVE to ENTERED_IN_ERROR' USING ERRCODE = 'HIS14';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of an allergy moves its version by one' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION patient_allergy_guard() FROM PUBLIC;
CREATE TRIGGER patient_allergy_guard BEFORE INSERT OR UPDATE ON patient_allergy
  FOR EACH ROW EXECUTE FUNCTION patient_allergy_guard();

CREATE FUNCTION patient_allergy_state_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.version := 0;
    IF NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'allergy state belongs to an active patient record' USING ERRCODE = 'HIS14';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
    RAISE EXCEPTION 'allergy state keeps its patient' USING ERRCODE = 'HIS14';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of allergy state moves its version by one' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION patient_allergy_state_guard() FROM PUBLIC;
CREATE TRIGGER patient_allergy_state_guard BEFORE INSERT OR UPDATE ON patient_allergy_state
  FOR EACH ROW EXECUTE FUNCTION patient_allergy_state_guard();

CREATE FUNCTION patient_allergy_state_consistency() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_state public.patient_allergy_state_kind;
  v_has_active boolean;
BEGIN
  SELECT s.state INTO v_state FROM public.patient_allergy_state s WHERE s.patient_id = NEW.patient_id;
  SELECT EXISTS (SELECT 1 FROM public.patient_allergy a WHERE a.patient_id = NEW.patient_id AND a.status = 'ACTIVE') INTO v_has_active;
  IF v_has_active AND v_state IS DISTINCT FROM 'HAS_ALLERGIES' THEN
    RAISE EXCEPTION 'a patient with an active allergy must have state HAS_ALLERGIES' USING ERRCODE = 'HIS14';
  END IF;
  IF v_state = 'NONE_KNOWN' AND v_has_active THEN
    RAISE EXCEPTION 'cannot record No known allergies while an active allergy exists' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION patient_allergy_state_consistency() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER patient_allergy_state_consistency AFTER INSERT OR UPDATE ON patient_allergy
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION patient_allergy_state_consistency();
CREATE CONSTRAINT TRIGGER patient_allergy_state_consistency AFTER INSERT OR UPDATE ON patient_allergy_state
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION patient_allergy_state_consistency();

CREATE FUNCTION vitals_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_status public.opd_visit_status;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'new vitals must start ACTIVE' USING ERRCODE = 'HIS14';
    END IF;
    SELECT e.status INTO v_status FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF v_status IS NULL OR v_status NOT IN ('WAITING', 'IN_CONSULTATION') THEN
      RAISE EXCEPTION 'vitals are recorded only while a patient is waiting or in consultation' USING ERRCODE = 'HIS14';
    END IF;
    NEW.version := 0;
    NEW.recorded_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.encounter_id, NEW.recorded_at, NEW.height_mm, NEW.weight_g, NEW.bmi_tenths,
      NEW.systolic, NEW.diastolic, NEW.pulse, NEW.temperature_c_tenths, NEW.spo2, NEW.age_years,
      NEW.vital_range_set_id, NEW.flags)
     IS DISTINCT FROM
     (OLD.id, OLD.encounter_id, OLD.recorded_at, OLD.height_mm, OLD.weight_g, OLD.bmi_tenths,
      OLD.systolic, OLD.diastolic, OLD.pulse, OLD.temperature_c_tenths, OLD.spo2, OLD.age_years,
      OLD.vital_range_set_id, OLD.flags) THEN
    RAISE EXCEPTION 'recorded vitals never change: mark them entered in error and record a new set' USING ERRCODE = 'HIS14';
  END IF;
  IF OLD.status <> 'ACTIVE' OR NEW.status <> 'ENTERED_IN_ERROR' THEN
    RAISE EXCEPTION 'vitals can only move from ACTIVE to ENTERED_IN_ERROR' USING ERRCODE = 'HIS14';
  END IF;
  SELECT e.status INTO v_status FROM public.encounter e WHERE e.id = OLD.encounter_id;
  IF v_status NOT IN ('WAITING', 'IN_CONSULTATION') THEN
    RAISE EXCEPTION 'vitals can be marked entered in error only while the visit is waiting or in consultation' USING ERRCODE = 'HIS14';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of vitals moves their version by one' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vitals_guard() FROM PUBLIC;
CREATE TRIGGER vitals_guard BEFORE INSERT OR UPDATE ON vitals
  FOR EACH ROW EXECUTE FUNCTION vitals_guard();

CREATE FUNCTION allergy_review_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_doc uuid;
  v_status public.opd_visit_status;
  v_acting uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'an allergy review never changes' USING ERRCODE = 'HIS14';
  END IF;
  SELECT e.doctor_staff_id, e.status INTO v_doc, v_status FROM public.encounter e WHERE e.id = NEW.encounter_id;
  IF v_doc IS NULL OR v_status NOT IN ('IN_CONSULTATION', 'COMPLETED') THEN
    RAISE EXCEPTION 'allergies can be reviewed only once the visit is with the doctor' USING ERRCODE = 'HIS14';
  END IF;
  SELECT u.staff_id INTO v_acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF v_acting IS DISTINCT FROM v_doc THEN
    RAISE EXCEPTION 'only the visit''s own doctor reviews its allergies' USING ERRCODE = 'HIS14';
  END IF;
  NEW.reviewed_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION allergy_review_guard() FROM PUBLIC;
CREATE TRIGGER allergy_review_guard BEFORE INSERT OR UPDATE ON allergy_review
  FOR EACH ROW EXECUTE FUNCTION allergy_review_guard();

CREATE FUNCTION consultation_note_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_doc uuid;
  v_status public.opd_visit_status;
  v_acting uuid;
BEGIN
  SELECT e.doctor_staff_id, e.status INTO v_doc, v_status FROM public.encounter e WHERE e.id = NEW.encounter_id;
  SELECT u.staff_id INTO v_acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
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
    NEW.version := 0;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.encounter_id, NEW.doctor_staff_id) IS DISTINCT FROM (OLD.id, OLD.encounter_id, OLD.doctor_staff_id) THEN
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
END $$;
REVOKE ALL ON FUNCTION consultation_note_guard() FROM PUBLIC;
CREATE TRIGGER consultation_note_guard BEFORE INSERT OR UPDATE ON consultation_note
  FOR EACH ROW EXECUTE FUNCTION consultation_note_guard();

CREATE FUNCTION consultation_note_version_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_note public.consultation_note%ROWTYPE;
  v_review_enc uuid;
  v_acting uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a signed note version is frozen and never changes' USING ERRCODE = 'HIS14';
  END IF;
  SELECT * INTO v_note FROM public.consultation_note n WHERE n.id = NEW.note_id;
  SELECT u.staff_id INTO v_acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF v_note.id IS NULL OR v_acting IS DISTINCT FROM v_note.doctor_staff_id THEN
    RAISE EXCEPTION 'only the note''s doctor signs a version' USING ERRCODE = 'HIS14';
  END IF;
  IF v_note.status <> 'SIGNED' OR NEW.version_no IS DISTINCT FROM v_note.current_version THEN
    RAISE EXCEPTION 'a signed version must match the note''s current_version after signing' USING ERRCODE = 'HIS14';
  END IF;
  SELECT r.encounter_id INTO v_review_enc FROM public.allergy_review r WHERE r.id = NEW.allergy_review_id;
  IF v_review_enc IS DISTINCT FROM v_note.encounter_id THEN
    RAISE EXCEPTION 'the allergy review must belong to the note''s visit' USING ERRCODE = 'HIS14';
  END IF;
  NEW.signed_at := now();
  NEW.signed_by_id := public.his_current_user_id();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION consultation_note_version_guard() FROM PUBLIC;
CREATE TRIGGER consultation_note_version_guard BEFORE INSERT OR UPDATE ON consultation_note_version
  FOR EACH ROW EXECUTE FUNCTION consultation_note_version_guard();

CREATE FUNCTION consultation_note_signed_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_diag_count int;
  v_principal_count int;
BEGIN
  IF NEW.status = 'SIGNED' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.consultation_note_version v
       WHERE v.note_id = NEW.id AND v.version_no = NEW.current_version
    ) THEN
      RAISE EXCEPTION 'signing a note must insert its consultation_note_version row' USING ERRCODE = 'HIS14';
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION consultation_note_signed_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER consultation_note_signed_complete AFTER INSERT OR UPDATE ON consultation_note
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION consultation_note_signed_complete();

CREATE FUNCTION consultation_diagnosis_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'diagnoses of a signed note version never change' USING ERRCODE = 'HIS14';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.icd10_code c WHERE c.code = NEW.icd10_code AND c.active) THEN
    RAISE EXCEPTION 'diagnosis code must exist and be active in icd10_code' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION consultation_diagnosis_guard() FROM PUBLIC;
CREATE TRIGGER consultation_diagnosis_guard BEFORE INSERT OR UPDATE ON consultation_diagnosis
  FOR EACH ROW EXECUTE FUNCTION consultation_diagnosis_guard();

CREATE FUNCTION consultation_version_diagnoses_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid := COALESCE(NEW.note_version_id, NEW.id);
  v_total int;
  v_principal int;
BEGIN
  IF TG_TABLE_NAME = 'consultation_note_version' THEN
    v_id := NEW.id;
  ELSE
    v_id := NEW.note_version_id;
  END IF;
  SELECT count(*)::int, count(*) FILTER (WHERE is_principal)::int
    INTO v_total, v_principal
    FROM public.consultation_diagnosis d
   WHERE d.note_version_id = v_id;
  IF v_total < 1 OR v_principal <> 1 THEN
    RAISE EXCEPTION 'every signed note version must have at least one diagnosis and exactly one principal' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION consultation_version_diagnoses_check() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER consultation_version_diagnoses_check AFTER INSERT ON consultation_note_version
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION consultation_version_diagnoses_check();
CREATE CONSTRAINT TRIGGER consultation_diagnosis_principal_check AFTER INSERT OR UPDATE ON consultation_diagnosis
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION consultation_version_diagnoses_check();

-- ---- 4. Update encounter_guard (C6, C8): finishing needs a signed note and may happen on a later day; calling in stays today-only.

CREATE OR REPLACE FUNCTION encounter_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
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
    NEW.version := 0;
    NEW.token_issued_at := CASE WHEN NEW.status = 'WAITING' THEN now() END;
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
    IF NOT EXISTS (SELECT 1 FROM public.staff st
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
    IF NEW.token_no IS NOT NULL THEN
      SELECT c.last_value INTO issued FROM public.number_series_counter c
       WHERE c.series = 'opd.token.' || NEW.doctor_staff_id::text AND c.period = to_char(NEW.service_date, 'YYYY-MM-DD');
      IF issued IS DISTINCT FROM NEW.token_no::bigint THEN
        RAISE EXCEPTION 'a token is the value its doctor''s counter for the day handed out' USING ERRCODE = 'HIS11';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.visit_no, NEW.type, NEW.patient_id, NEW.department_id, NEW.doctor_staff_id, NEW.consultation_service_id,
      NEW.visit_type, NEW.payer_kind, NEW.price_list_id, NEW.panel_reference, NEW.service_date)
     IS DISTINCT FROM
     (OLD.id, OLD.visit_no, OLD.type, OLD.patient_id, OLD.department_id, OLD.doctor_staff_id, OLD.consultation_service_id,
      OLD.visit_type, OLD.payer_kind, OLD.price_list_id, OLD.panel_reference, OLD.service_date) THEN
    RAISE EXCEPTION 'what a visit is never changes' USING ERRCODE = 'HIS11';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a visit moves its version by one' USING ERRCODE = 'HIS11';
  END IF;
  NEW.token_issued_at := OLD.token_issued_at;
  NEW.called_at := OLD.called_at;
  NEW.completed_at := OLD.completed_at;
  NEW.cancelled_at := OLD.cancelled_at;

  IF OLD.status = 'REGISTERED' AND NEW.status = 'WAITING' THEN
    IF NEW.token_no IS NULL OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a visit gets its token as it starts waiting' USING ERRCODE = 'HIS11';
    END IF;
    IF EXISTS (SELECT 1 FROM public.charge c JOIN public.price_list p ON p.id = c.price_list_id
                WHERE c.encounter_id = OLD.id AND c.entry_type = 'CHARGE' AND p.payer_type = 'CASH' AND c.amount_paise > 0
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
  ELSIF OLD.status = 'WAITING' AND NEW.status = 'IN_CONSULTATION' THEN
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'calling in and finishing change only the status' USING ERRCODE = 'HIS11';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor calls the patient in and finishes the visit' USING ERRCODE = 'HIS11';
    END IF;
    IF OLD.service_date <> public.hospital_today() THEN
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
    NEW.completed_at := now();
  ELSE
    RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS11';
  END IF;
  RETURN NEW;
END $$;

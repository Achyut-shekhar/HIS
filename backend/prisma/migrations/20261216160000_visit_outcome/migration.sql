-- CreateEnum
CREATE TYPE "inpatient_ward_type" AS ENUM ('GENERAL', 'SEMI_PRIVATE', 'PRIVATE', 'ICU', 'HDU');

-- CreateEnum
CREATE TYPE "inpatient_urgency" AS ENUM ('ROUTINE', 'URGENT');

-- CreateEnum
CREATE TYPE "inpatient_admission_status" AS ENUM ('REQUESTED', 'ADMITTED_EXTERNALLY', 'CANCELLED');

-- CreateEnum
CREATE TYPE "opd_outcome_kind" AS ENUM ('NONE', 'FOLLOW_UP', 'REFERRAL', 'ADMISSION');

-- CreateEnum
CREATE TYPE "opd_referral_status" AS ENUM ('OPEN', 'VISITED', 'CANCELLED');

-- AlterTable
ALTER TABLE "encounter" ADD COLUMN     "referral_id" UUID;

-- CreateTable
CREATE TABLE "admission_request" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "patient_id" UUID NOT NULL,
    "source_encounter_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "consultant_staff_id" UUID NOT NULL,
    "ward_type" "inpatient_ward_type" NOT NULL,
    "urgency" "inpatient_urgency" NOT NULL,
    "diagnosis_code" VARCHAR(16),
    "diagnosis_text" VARCHAR(200),
    "note" VARCHAR(500),
    "status" "inpatient_admission_status" NOT NULL DEFAULT 'REQUESTED',
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handled_at" TIMESTAMPTZ(6),
    "handled_by_id" UUID,
    "external_ip_number" VARCHAR(30),
    "cancel_reason" VARCHAR(200),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "admission_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visit_outcome" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "kind" "opd_outcome_kind" NOT NULL,
    "follow_up_date" DATE,
    "referral_id" UUID,
    "admission_request_id" UUID,
    "note" VARCHAR(500),
    "decided_by_staff_id" UUID NOT NULL,
    "decided_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "visit_outcome_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opd_referral" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "patient_id" UUID NOT NULL,
    "from_encounter_id" UUID NOT NULL,
    "to_department_id" UUID NOT NULL,
    "to_doctor_staff_id" UUID,
    "reason" VARCHAR(500) NOT NULL,
    "status" "opd_referral_status" NOT NULL DEFAULT 'OPEN',
    "visited_encounter_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "opd_referral_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admission_request_patient_id_idx" ON "admission_request"("patient_id");

-- CreateIndex
CREATE INDEX "admission_request_source_encounter_id_idx" ON "admission_request"("source_encounter_id");

-- CreateIndex
CREATE INDEX "admission_request_status_urgency_requested_at_idx" ON "admission_request"("status", "urgency", "requested_at");

-- CreateIndex
CREATE INDEX "admission_request_department_id_idx" ON "admission_request"("department_id");

-- CreateIndex
CREATE INDEX "admission_request_consultant_staff_id_idx" ON "admission_request"("consultant_staff_id");

-- CreateIndex
CREATE INDEX "admission_request_diagnosis_code_idx" ON "admission_request"("diagnosis_code");

-- CreateIndex
CREATE UNIQUE INDEX "visit_outcome_encounter_id_key" ON "visit_outcome"("encounter_id");

-- CreateIndex
CREATE UNIQUE INDEX "visit_outcome_referral_id_key" ON "visit_outcome"("referral_id");

-- CreateIndex
CREATE UNIQUE INDEX "visit_outcome_admission_request_id_key" ON "visit_outcome"("admission_request_id");

-- CreateIndex
CREATE INDEX "visit_outcome_patient_id_idx" ON "visit_outcome"("patient_id");

-- CreateIndex
CREATE INDEX "visit_outcome_kind_follow_up_date_idx" ON "visit_outcome"("kind", "follow_up_date");

-- CreateIndex
CREATE UNIQUE INDEX "opd_referral_visited_encounter_id_key" ON "opd_referral"("visited_encounter_id");

-- CreateIndex
CREATE INDEX "opd_referral_patient_id_idx" ON "opd_referral"("patient_id");

-- CreateIndex
CREATE INDEX "opd_referral_from_encounter_id_idx" ON "opd_referral"("from_encounter_id");

-- CreateIndex
CREATE INDEX "opd_referral_status_to_department_id_idx" ON "opd_referral"("status", "to_department_id");

-- CreateIndex
CREATE INDEX "opd_referral_to_doctor_staff_id_idx" ON "opd_referral"("to_doctor_staff_id");

-- CreateIndex
CREATE INDEX "encounter_referral_id_idx" ON "encounter"("referral_id");

-- AddForeignKey
ALTER TABLE "admission_request" ADD CONSTRAINT "admission_request_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_request" ADD CONSTRAINT "admission_request_source_encounter_id_fkey" FOREIGN KEY ("source_encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_request" ADD CONSTRAINT "admission_request_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_request" ADD CONSTRAINT "admission_request_consultant_staff_id_fkey" FOREIGN KEY ("consultant_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_request" ADD CONSTRAINT "admission_request_diagnosis_code_fkey" FOREIGN KEY ("diagnosis_code") REFERENCES "icd10_code"("code") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encounter" ADD CONSTRAINT "encounter_referral_id_fkey" FOREIGN KEY ("referral_id") REFERENCES "opd_referral"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_outcome" ADD CONSTRAINT "visit_outcome_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_outcome" ADD CONSTRAINT "visit_outcome_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_outcome" ADD CONSTRAINT "visit_outcome_referral_id_fkey" FOREIGN KEY ("referral_id") REFERENCES "opd_referral"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_outcome" ADD CONSTRAINT "visit_outcome_admission_request_id_fkey" FOREIGN KEY ("admission_request_id") REFERENCES "admission_request"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_outcome" ADD CONSTRAINT "visit_outcome_decided_by_staff_id_fkey" FOREIGN KEY ("decided_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_referral" ADD CONSTRAINT "opd_referral_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_referral" ADD CONSTRAINT "opd_referral_from_encounter_id_fkey" FOREIGN KEY ("from_encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_referral" ADD CONSTRAINT "opd_referral_to_department_id_fkey" FOREIGN KEY ("to_department_id") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_referral" ADD CONSTRAINT "opd_referral_to_doctor_staff_id_fkey" FOREIGN KEY ("to_doctor_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_referral" ADD CONSTRAINT "opd_referral_visited_encounter_id_fkey" FOREIGN KEY ("visited_encounter_id") REFERENCES "encounter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =====================================================================
-- Slice 7: visit outcome, referrals and admission requests. Hand-written
-- rules for the tables above: shapes, audit, grants and the guards. Guards
-- raise HIS16 (an outcome, referral or admission-request write other than the
-- rules allow: a bug or an attack, as the API refuses each case first, so a
-- 500, logged). Each guard runs with search_path = pg_catalog, is not
-- SECURITY DEFINER, and nobody may call it directly. The encounter guard
-- (HIS11) is replaced below: a visit made from a referral, and finishing
-- needs an outcome.
-- =====================================================================

-- 1. Shapes.
ALTER TABLE visit_outcome
  ADD CONSTRAINT visit_outcome_version_nonneg CHECK (version >= 0),
  ADD CONSTRAINT visit_outcome_note_clean CHECK (note IS NULL OR (his_is_clean_text(note) AND char_length(note) >= 3 AND note !~ '  ')),
  ADD CONSTRAINT visit_outcome_kind_shape CHECK (CASE kind
    WHEN 'NONE' THEN follow_up_date IS NULL AND referral_id IS NULL AND admission_request_id IS NULL
    WHEN 'FOLLOW_UP' THEN follow_up_date IS NOT NULL AND referral_id IS NULL AND admission_request_id IS NULL
    WHEN 'REFERRAL' THEN follow_up_date IS NULL AND referral_id IS NOT NULL AND admission_request_id IS NULL
    WHEN 'ADMISSION' THEN follow_up_date IS NULL AND referral_id IS NULL AND admission_request_id IS NOT NULL
    ELSE false END);
ALTER TABLE opd_referral
  ADD CONSTRAINT opd_referral_version_nonneg CHECK (version >= 0),
  ADD CONSTRAINT opd_referral_reason_clean CHECK (his_is_clean_text(reason) AND char_length(reason) >= 3 AND reason !~ '  '),
  ADD CONSTRAINT opd_referral_status_shape CHECK (CASE status
    WHEN 'OPEN' THEN visited_encounter_id IS NULL AND cancelled_at IS NULL
    WHEN 'VISITED' THEN visited_encounter_id IS NOT NULL AND cancelled_at IS NULL
    WHEN 'CANCELLED' THEN visited_encounter_id IS NULL AND cancelled_at IS NOT NULL
    ELSE false END);
ALTER TABLE admission_request
  ADD CONSTRAINT admission_request_version_nonneg CHECK (version >= 0),
  ADD CONSTRAINT admission_request_diagnosis_given CHECK (diagnosis_code IS NOT NULL OR diagnosis_text IS NOT NULL),
  ADD CONSTRAINT admission_request_diagnosis_text_clean CHECK (diagnosis_text IS NULL OR (his_is_clean_text(diagnosis_text) AND char_length(diagnosis_text) >= 3 AND diagnosis_text !~ '  ')),
  ADD CONSTRAINT admission_request_note_clean CHECK (note IS NULL OR (his_is_clean_text(note) AND char_length(note) >= 3 AND note !~ '  ')),
  ADD CONSTRAINT admission_request_ip_clean CHECK (external_ip_number IS NULL OR (his_is_clean_text(external_ip_number) AND char_length(external_ip_number) >= 1 AND external_ip_number !~ '  ')),
  ADD CONSTRAINT admission_request_status_shape CHECK (CASE status
    WHEN 'REQUESTED' THEN handled_at IS NULL AND handled_by_id IS NULL AND external_ip_number IS NULL AND cancel_reason IS NULL
    WHEN 'ADMITTED_EXTERNALLY' THEN handled_at IS NOT NULL AND handled_by_id IS NOT NULL AND cancel_reason IS NULL
    WHEN 'CANCELLED' THEN handled_at IS NOT NULL AND handled_by_id IS NOT NULL AND external_ip_number IS NULL
                          AND cancel_reason IS NOT NULL AND his_is_clean_text(cancel_reason) AND char_length(cancel_reason) >= 3 AND cancel_reason !~ '  '
    ELSE false END);

-- 2. Audit, privileges. Nothing is deleted. An outcome is changed until the
-- visit is finished; a referral and an admission request move once. Reports
-- count and total: never a reason, a note or a diagnosis text.
SELECT his_enable_audit('visit_outcome', 'full');
SELECT his_enable_audit('opd_referral', 'full');
SELECT his_enable_audit('admission_request', 'full');

REVOKE ALL ON visit_outcome, opd_referral, admission_request FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON visit_outcome, opd_referral, admission_request TO his_app;
GRANT UPDATE (kind, follow_up_date, referral_id, admission_request_id, note, version) ON visit_outcome TO his_app;
GRANT UPDATE (status, visited_encounter_id, version) ON opd_referral TO his_app;
GRANT UPDATE (status, external_ip_number, cancel_reason, version) ON admission_request TO his_app;
GRANT SELECT (id, encounter_id, patient_id, kind, follow_up_date, referral_id, admission_request_id, decided_by_staff_id, decided_at, created_at, created_by_id) ON visit_outcome TO his_report;
GRANT SELECT (id, patient_id, from_encounter_id, to_department_id, to_doctor_staff_id, status, visited_encounter_id, cancelled_at, created_at, created_by_id) ON opd_referral TO his_report;
GRANT SELECT (id, patient_id, source_encounter_id, department_id, consultant_staff_id, ward_type, urgency, diagnosis_code, status, requested_at, handled_at, handled_by_id, created_at, created_by_id) ON admission_request TO his_report;

-- 3. The referral (HIS16). INSERT: OPEN, version 0, by the visit's own doctor
-- while the visit is IN_CONSULTATION, for the visit's patient, to another
-- active department (and, if named, a serving doctor of it). UPDATE: only
-- OPEN -> VISITED (a visit of the same patient in the referred department that
-- carries this referral) or OPEN -> CANCELLED (by the visit's doctor while the
-- visit is IN_CONSULTATION; cancelled_at = now()); version +1; what the
-- referral is never changes.
CREATE FUNCTION opd_referral_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  vis record;
  acting uuid;
BEGIN
  SELECT e.patient_id, e.doctor_staff_id, e.status, e.department_id INTO enc FROM public.encounter e WHERE e.id = NEW.from_encounter_id;
  IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a referral is for its visit''s patient' USING ERRCODE = 'HIS16';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF acting IS DISTINCT FROM enc.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor refers' USING ERRCODE = 'HIS16';
    END IF;
    IF enc.status <> 'IN_CONSULTATION' THEN
      RAISE EXCEPTION 'a referral is written only while the patient is with the doctor' USING ERRCODE = 'HIS16';
    END IF;
    IF NEW.status <> 'OPEN' OR NEW.visited_encounter_id IS NOT NULL OR NEW.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new referral is OPEN' USING ERRCODE = 'HIS16';
    END IF;
    IF NEW.to_department_id = enc.department_id OR NOT EXISTS (SELECT 1 FROM public.department d WHERE d.id = NEW.to_department_id AND d.active) THEN
      RAISE EXCEPTION 'a referral is to another active department' USING ERRCODE = 'HIS16';
    END IF;
    IF NEW.to_doctor_staff_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.staff st
                                                           WHERE st.id = NEW.to_doctor_staff_id AND st.status IN ('ACTIVE', 'NOTICE')
                                                             AND st.department_id = NEW.to_department_id) THEN
      RAISE EXCEPTION 'a referral names a serving doctor of the department' USING ERRCODE = 'HIS16';
    END IF;
    NEW.version := 0;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.patient_id, NEW.from_encounter_id, NEW.to_department_id, NEW.to_doctor_staff_id, NEW.reason, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.patient_id, OLD.from_encounter_id, OLD.to_department_id, OLD.to_doctor_staff_id, OLD.reason, OLD.created_at) THEN
    RAISE EXCEPTION 'what a referral is never changes' USING ERRCODE = 'HIS16';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a referral moves its version by one' USING ERRCODE = 'HIS16';
  END IF;
  IF OLD.status <> 'OPEN' THEN
    RAISE EXCEPTION 'a visited or cancelled referral does not move again' USING ERRCODE = 'HIS16';
  END IF;
  NEW.cancelled_at := OLD.cancelled_at;
  IF NEW.status = 'VISITED' THEN
    SELECT e.patient_id, e.department_id, e.referral_id INTO vis FROM public.encounter e WHERE e.id = NEW.visited_encounter_id;
    IF NOT FOUND OR vis.patient_id <> NEW.patient_id OR vis.department_id <> NEW.to_department_id OR vis.referral_id IS DISTINCT FROM NEW.id THEN
      RAISE EXCEPTION 'a referral is visited by a visit of its patient, in its department, made from it' USING ERRCODE = 'HIS16';
    END IF;
  ELSIF NEW.status = 'CANCELLED' THEN
    SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF NEW.visited_encounter_id IS NOT NULL OR acting IS DISTINCT FROM enc.doctor_staff_id OR enc.status <> 'IN_CONSULTATION' THEN
      RAISE EXCEPTION 'a referral is cancelled by the visit''s doctor while the patient is with the doctor' USING ERRCODE = 'HIS16';
    END IF;
    NEW.cancelled_at := now();
  ELSE
    RAISE EXCEPTION 'a referral moves only from OPEN to VISITED or CANCELLED' USING ERRCODE = 'HIS16';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION opd_referral_guard() FROM PUBLIC;
CREATE TRIGGER opd_referral_guard BEFORE INSERT OR UPDATE ON opd_referral
  FOR EACH ROW EXECUTE FUNCTION opd_referral_guard();

-- 4. The admission request (HIS16). INSERT: REQUESTED, version 0, by the
-- visit's own doctor while the visit is IN_CONSULTATION, for the visit's
-- patient, to an active department and a serving consultant of it;
-- requested_at is the database's now(). UPDATE: only REQUESTED -> ADMITTED_EXTERNALLY
-- or CANCELLED, once (version +1; handled_at = now(), handled_by_id = the acting
-- user); what the request is never changes.
CREATE FUNCTION admission_request_guard() RETURNS trigger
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
  IF OLD.status <> 'REQUESTED' OR NEW.status NOT IN ('ADMITTED_EXTERNALLY', 'CANCELLED') THEN
    RAISE EXCEPTION 'an admission request moves once, from REQUESTED to ADMITTED_EXTERNALLY or CANCELLED' USING ERRCODE = 'HIS16';
  END IF;
  NEW.handled_at := now();
  NEW.handled_by_id := public.his_current_user_id();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION admission_request_guard() FROM PUBLIC;
CREATE TRIGGER admission_request_guard BEFORE INSERT OR UPDATE ON admission_request
  FOR EACH ROW EXECUTE FUNCTION admission_request_guard();

-- 5. The outcome (HIS16). Written, and changed, only by the visit's own doctor
-- while the visit is IN_CONSULTATION (so frozen once COMPLETED), for the
-- visit's patient; the doctor and decided_at are the acting user's and the
-- database's now(). A follow-up date is after the visit's service date and at
-- most 365 days ahead of it. A referral or an admission request it points to
-- is this visit's own and still OPEN / REQUESTED.
CREATE FUNCTION visit_outcome_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  acting uuid;
  linked_encounter uuid;
  linked_status text;
BEGIN
  SELECT e.patient_id, e.doctor_staff_id, e.status, e.service_date INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
  IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'an outcome is for its visit''s patient' USING ERRCODE = 'HIS16';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS DISTINCT FROM enc.doctor_staff_id THEN
    RAISE EXCEPTION 'only the visit''s own doctor records the outcome' USING ERRCODE = 'HIS16';
  END IF;
  IF enc.status <> 'IN_CONSULTATION' THEN
    RAISE EXCEPTION 'the outcome is recorded only while the patient is with the doctor' USING ERRCODE = 'HIS16';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.version := 0;
    NEW.decided_by_staff_id := acting;
  ELSE
    IF (NEW.id, NEW.encounter_id, NEW.patient_id, NEW.decided_by_staff_id, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.encounter_id, OLD.patient_id, OLD.decided_by_staff_id, OLD.created_at) THEN
      RAISE EXCEPTION 'what an outcome belongs to never changes' USING ERRCODE = 'HIS16';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of an outcome moves its version by one' USING ERRCODE = 'HIS16';
    END IF;
  END IF;
  NEW.decided_at := now();
  IF NEW.kind = 'FOLLOW_UP' AND (NEW.follow_up_date <= enc.service_date OR NEW.follow_up_date > enc.service_date + 365) THEN
    RAISE EXCEPTION 'a follow-up is after the visit and within 365 days' USING ERRCODE = 'HIS16';
  END IF;
  IF NEW.referral_id IS NOT NULL THEN
    SELECT r.from_encounter_id, r.status::text INTO linked_encounter, linked_status FROM public.opd_referral r WHERE r.id = NEW.referral_id;
    IF NOT FOUND OR linked_encounter <> NEW.encounter_id OR linked_status <> 'OPEN' THEN
      RAISE EXCEPTION 'an outcome''s referral is this visit''s own and open' USING ERRCODE = 'HIS16';
    END IF;
  END IF;
  IF NEW.admission_request_id IS NOT NULL THEN
    SELECT a.source_encounter_id, a.status::text INTO linked_encounter, linked_status FROM public.admission_request a WHERE a.id = NEW.admission_request_id;
    IF NOT FOUND OR linked_encounter <> NEW.encounter_id OR linked_status <> 'REQUESTED' THEN
      RAISE EXCEPTION 'an outcome''s admission request is this visit''s own and waiting' USING ERRCODE = 'HIS16';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION visit_outcome_guard() FROM PUBLIC;
CREATE TRIGGER visit_outcome_guard BEFORE INSERT OR UPDATE ON visit_outcome
  FOR EACH ROW EXECUTE FUNCTION visit_outcome_guard();

-- 6. The visit's guard (HIS11), replaced: a visit made from a referral is for
-- the referral's patient and department while the referral is open, never
-- changes its referral, and is finished only with an outcome.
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

  IF (NEW.id, NEW.visit_no, NEW.type, NEW.patient_id, NEW.department_id, NEW.doctor_staff_id, NEW.consultation_service_id,
      NEW.visit_type, NEW.payer_kind, NEW.price_list_id, NEW.panel_reference, NEW.service_date, NEW.referral_id)
     IS DISTINCT FROM
     (OLD.id, OLD.visit_no, OLD.type, OLD.patient_id, OLD.department_id, OLD.doctor_staff_id, OLD.consultation_service_id,
      OLD.visit_type, OLD.payer_kind, OLD.price_list_id, OLD.panel_reference, OLD.service_date, OLD.referral_id) THEN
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
    IF NOT EXISTS (SELECT 1 FROM public.visit_outcome o WHERE o.encounter_id = OLD.id) THEN
      RAISE EXCEPTION 'a visit cannot be finished without its outcome' USING ERRCODE = 'HIS11';
    END IF;
    NEW.completed_at := now();
  ELSE
    RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS11';
  END IF;
  RETURN NEW;
END $$;

-- Slice 22, backend part 2 (O5, O6, O8, O11): the OT case (check-in, the six times), the surgical safety checklist, the anaesthesia record, the operation note and their
-- addenda; the close of a case (refused in the database unless O8's conditions hold), and the case's three charges (OT_PROCEDURE, OT_ANAESTHESIA, OT_TIME: one charge or
-- charge exception each, from the case when it is closed). Guard SQLSTATE HIS30 (the charge guards stay HIS12).
-- The first part of the file is the generated DDL; the rest is hand-written (CHECKs, the checklist items, guards, charge guards, audit and grants).
-- AlterTable
ALTER TABLE "charge_exception" ADD COLUMN     "quantity" INTEGER;

-- CreateTable
CREATE TABLE "ot_case" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "in_ot_at" TIMESTAMPTZ(6) NOT NULL,
    "anaesthesia_start_at" TIMESTAMPTZ(6),
    "incision_at" TIMESTAMPTZ(6),
    "closure_at" TIMESTAMPTZ(6),
    "anaesthesia_end_at" TIMESTAMPTZ(6),
    "out_ot_at" TIMESTAMPTZ(6),
    "out_to" VARCHAR(5),
    "out_to_text" VARCHAR(100),
    "status" VARCHAR(11) NOT NULL DEFAULT 'IN_PROGRESS',
    "closed_by_id" UUID,
    "closed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ot_case_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ot_checklist_item" (
    "code" VARCHAR(40) NOT NULL,
    "phase" VARCHAR(8) NOT NULL,
    "position" SMALLINT NOT NULL,
    "answers" TEXT[],
    "reason_on" TEXT[],

    CONSTRAINT "ot_checklist_item_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "ot_checklist_phase" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "case_id" UUID NOT NULL,
    "phase" VARCHAR(8) NOT NULL,
    "completed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ot_checklist_phase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ot_checklist_answer" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "phase_id" UUID NOT NULL,
    "item_code" VARCHAR(40) NOT NULL,
    "answer" VARCHAR(14) NOT NULL,
    "reason" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ot_checklist_answer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ot_anaesthesia_record" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "case_id" UUID NOT NULL,
    "anaesthesia_type" VARCHAR(14) NOT NULL,
    "asa_class" VARCHAR(3) NOT NULL,
    "airway_device" VARCHAR(200),
    "drugs_and_doses" VARCHAR(1000),
    "fluids_and_blood" VARCHAR(1000),
    "estimated_blood_loss_ml" INTEGER,
    "events" VARCHAR(1000),
    "status" VARCHAR(6) NOT NULL DEFAULT 'DRAFT',
    "signed_at" TIMESTAMPTZ(6),
    "signed_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ot_anaesthesia_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ot_anaesthesia_addendum" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "record_id" UUID NOT NULL,
    "text" VARCHAR(1000) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ot_anaesthesia_addendum_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ot_operation_note" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "case_id" UUID NOT NULL,
    "procedure_service_id" UUID,
    "procedure_text" VARCHAR(200),
    "side" VARCHAR(14),
    "findings" VARCHAR(1000),
    "steps" VARCHAR(4000),
    "specimens" VARCHAR(500),
    "estimated_blood_loss_ml" INTEGER,
    "complications" VARCHAR(1000),
    "post_op_instructions" VARCHAR(1000),
    "status" VARCHAR(6) NOT NULL DEFAULT 'DRAFT',
    "signed_at" TIMESTAMPTZ(6),
    "signed_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ot_operation_note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ot_operation_note_addendum" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "note_id" UUID NOT NULL,
    "text" VARCHAR(1000) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ot_operation_note_addendum_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ot_case_booking_id_key" ON "ot_case"("booking_id");

-- CreateIndex
CREATE INDEX "ot_case_status_idx" ON "ot_case"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ot_checklist_phase_case_id_phase_key" ON "ot_checklist_phase"("case_id", "phase");

-- CreateIndex
CREATE UNIQUE INDEX "ot_checklist_answer_phase_id_item_code_key" ON "ot_checklist_answer"("phase_id", "item_code");

-- CreateIndex
CREATE UNIQUE INDEX "ot_anaesthesia_record_case_id_key" ON "ot_anaesthesia_record"("case_id");

-- CreateIndex
CREATE INDEX "ot_anaesthesia_addendum_record_id_created_at_idx" ON "ot_anaesthesia_addendum"("record_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ot_operation_note_case_id_key" ON "ot_operation_note"("case_id");

-- CreateIndex
CREATE INDEX "ot_operation_note_addendum_note_id_created_at_idx" ON "ot_operation_note_addendum"("note_id", "created_at");

-- AddForeignKey
ALTER TABLE "ot_case" ADD CONSTRAINT "ot_case_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "ot_booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_case" ADD CONSTRAINT "ot_case_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_checklist_phase" ADD CONSTRAINT "ot_checklist_phase_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "ot_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_checklist_answer" ADD CONSTRAINT "ot_checklist_answer_phase_id_fkey" FOREIGN KEY ("phase_id") REFERENCES "ot_checklist_phase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_checklist_answer" ADD CONSTRAINT "ot_checklist_answer_item_code_fkey" FOREIGN KEY ("item_code") REFERENCES "ot_checklist_item"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_anaesthesia_record" ADD CONSTRAINT "ot_anaesthesia_record_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "ot_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_anaesthesia_addendum" ADD CONSTRAINT "ot_anaesthesia_addendum_record_id_fkey" FOREIGN KEY ("record_id") REFERENCES "ot_anaesthesia_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_operation_note" ADD CONSTRAINT "ot_operation_note_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "ot_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_operation_note" ADD CONSTRAINT "ot_operation_note_procedure_service_id_fkey" FOREIGN KEY ("procedure_service_id") REFERENCES "billable_service"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_operation_note_addendum" ADD CONSTRAINT "ot_operation_note_addendum_note_id_fkey" FOREIGN KEY ("note_id") REFERENCES "ot_operation_note"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- =====================================================================
-- 1. The checklist items (reference data; shared/src/ot-rules.js CHECKLIST_ITEMS is the source and a test compares the two)
-- =====================================================================
INSERT INTO ot_checklist_item (code, phase, position, answers, reason_on) VALUES
  ('IDENTITY_CONFIRMED', 'SIGN_IN', 1, ARRAY['YES', 'NO']::text[], ARRAY['NO']::text[]),
  ('SITE_MARKED', 'SIGN_IN', 2, ARRAY['YES', 'NO', 'NOT_APPLICABLE']::text[], ARRAY['NO']::text[]),
  ('ANAESTHESIA_CHECK', 'SIGN_IN', 3, ARRAY['YES', 'NO']::text[], ARRAY['NO']::text[]),
  ('PULSE_OXIMETER', 'SIGN_IN', 4, ARRAY['YES', 'NO']::text[], ARRAY['NO']::text[]),
  ('KNOWN_ALLERGY', 'SIGN_IN', 5, ARRAY['YES', 'NO']::text[], ARRAY[]::text[]),
  ('DIFFICULT_AIRWAY', 'SIGN_IN', 6, ARRAY['YES', 'NO']::text[], ARRAY[]::text[]),
  ('BLOOD_LOSS_RISK', 'SIGN_IN', 7, ARRAY['YES', 'NO']::text[], ARRAY[]::text[]),
  ('TEAM_INTRODUCED', 'TIME_OUT', 8, ARRAY['YES', 'NO']::text[], ARRAY['NO']::text[]),
  ('TEAM_CONFIRMS_PATIENT', 'TIME_OUT', 9, ARRAY['YES', 'NO']::text[], ARRAY['NO']::text[]),
  ('SURGEON_CRITICAL_STEPS', 'TIME_OUT', 10, ARRAY['YES', 'NO']::text[], ARRAY['NO']::text[]),
  ('ANAESTHETIST_CONCERNS', 'TIME_OUT', 11, ARRAY['YES', 'NO']::text[], ARRAY['NO']::text[]),
  ('NURSING_STERILITY', 'TIME_OUT', 12, ARRAY['YES', 'NO']::text[], ARRAY['NO']::text[]),
  ('ANTIBIOTIC_PROPHYLAXIS', 'TIME_OUT', 13, ARRAY['YES', 'NOT_APPLICABLE']::text[], ARRAY[]::text[]),
  ('IMAGING_DISPLAYED', 'TIME_OUT', 14, ARRAY['YES', 'NOT_APPLICABLE']::text[], ARRAY[]::text[]),
  ('PROCEDURE_RECORDED', 'SIGN_OUT', 15, ARRAY['YES', 'NO']::text[], ARRAY['NO']::text[]),
  ('COUNTS_CORRECT', 'SIGN_OUT', 16, ARRAY['YES', 'NO', 'NOT_APPLICABLE']::text[], ARRAY['NO']::text[]),
  ('SPECIMEN_LABELLED', 'SIGN_OUT', 17, ARRAY['YES', 'NO', 'NOT_APPLICABLE']::text[], ARRAY['NO']::text[]),
  ('EQUIPMENT_PROBLEMS', 'SIGN_OUT', 18, ARRAY['YES', 'NO']::text[], ARRAY['YES']::text[]),
  ('RECOVERY_CONCERNS', 'SIGN_OUT', 19, ARRAY['YES', 'NO']::text[], ARRAY['NO']::text[]);
COMMENT ON TABLE ot_checklist_item IS 'audit: none (reference data seeded by the migration; the OT committee confirms the wording)';

-- =====================================================================
-- 2. Shapes
-- =====================================================================
ALTER TABLE charge_exception ADD CONSTRAINT charge_exception_quantity_shape CHECK ((source_type = 'OT_TIME') = (quantity IS NOT NULL) AND (quantity IS NULL OR quantity BETWEEN 1 AND 1000));
ALTER TABLE charge DROP CONSTRAINT charge_source_shape;
ALTER TABLE charge ADD CONSTRAINT charge_source_shape CHECK (CASE source_type
  WHEN 'PHARMACY_DISPENSE_LINE' THEN service_id IS NULL AND tariff_id IS NULL AND doctor_staff_id IS NULL
                                     AND description IS NOT NULL AND his_is_clean_text(description) AND char_length(description) BETWEEN 3 AND 200
                                     AND quantity BETWEEN 1 AND 1000
  WHEN 'PHARMACY_IP_DISPENSE_LINE' THEN service_id IS NULL AND tariff_id IS NULL AND doctor_staff_id IS NULL
                                     AND description IS NOT NULL AND his_is_clean_text(description) AND char_length(description) BETWEEN 3 AND 200
                                     AND quantity BETWEEN 1 AND 1000
  WHEN 'OT_TIME' THEN service_id IS NOT NULL AND tariff_id IS NOT NULL AND description IS NULL AND quantity BETWEEN 1 AND 1000
  ELSE service_id IS NOT NULL AND tariff_id IS NOT NULL AND description IS NULL AND quantity IS NULL END);

ALTER TABLE ot_checklist_item ADD CONSTRAINT ot_checklist_item_shape CHECK (phase IN ('SIGN_IN', 'TIME_OUT', 'SIGN_OUT') AND position > 0 AND cardinality(answers) > 0);
ALTER TABLE ot_checklist_phase ADD CONSTRAINT ot_checklist_phase_shape CHECK (phase IN ('SIGN_IN', 'TIME_OUT', 'SIGN_OUT'));
ALTER TABLE ot_checklist_answer ADD CONSTRAINT ot_checklist_answer_shape CHECK (answer IN ('YES', 'NO', 'NOT_APPLICABLE')
  AND (reason IS NULL OR (his_is_clean_text(reason) AND char_length(reason) BETWEEN 3 AND 200)));

ALTER TABLE ot_case ADD CONSTRAINT ot_case_shape CHECK (
  status IN ('IN_PROGRESS', 'CLOSED') AND version >= 0
  AND (out_to IS NULL OR out_to IN ('WARD', 'ICU', 'OTHER'))
  AND ((out_to = 'OTHER' AND out_to_text IS NOT NULL AND his_is_clean_text(out_to_text) AND char_length(out_to_text) BETWEEN 2 AND 100) OR (out_to IS DISTINCT FROM 'OTHER' AND out_to_text IS NULL))
  AND ((status = 'CLOSED') = (closed_at IS NOT NULL) AND (status = 'CLOSED') = (closed_by_id IS NOT NULL)));
-- Each time that is set is not before any time set earlier in the order of the operation (equal is allowed): the shared caseTimeOrderProblems.
ALTER TABLE ot_case ADD CONSTRAINT ot_case_times_in_order CHECK (
  (in_ot_at IS NULL OR anaesthesia_start_at IS NULL OR in_ot_at <= anaesthesia_start_at)
  AND (in_ot_at IS NULL OR incision_at IS NULL OR in_ot_at <= incision_at)
  AND (in_ot_at IS NULL OR closure_at IS NULL OR in_ot_at <= closure_at)
  AND (in_ot_at IS NULL OR anaesthesia_end_at IS NULL OR in_ot_at <= anaesthesia_end_at)
  AND (in_ot_at IS NULL OR out_ot_at IS NULL OR in_ot_at <= out_ot_at)
  AND (anaesthesia_start_at IS NULL OR incision_at IS NULL OR anaesthesia_start_at <= incision_at)
  AND (anaesthesia_start_at IS NULL OR closure_at IS NULL OR anaesthesia_start_at <= closure_at)
  AND (anaesthesia_start_at IS NULL OR anaesthesia_end_at IS NULL OR anaesthesia_start_at <= anaesthesia_end_at)
  AND (anaesthesia_start_at IS NULL OR out_ot_at IS NULL OR anaesthesia_start_at <= out_ot_at)
  AND (incision_at IS NULL OR closure_at IS NULL OR incision_at <= closure_at)
  AND (incision_at IS NULL OR anaesthesia_end_at IS NULL OR incision_at <= anaesthesia_end_at)
  AND (incision_at IS NULL OR out_ot_at IS NULL OR incision_at <= out_ot_at)
  AND (closure_at IS NULL OR anaesthesia_end_at IS NULL OR closure_at <= anaesthesia_end_at)
  AND (closure_at IS NULL OR out_ot_at IS NULL OR closure_at <= out_ot_at)
  AND (anaesthesia_end_at IS NULL OR out_ot_at IS NULL OR anaesthesia_end_at <= out_ot_at));

ALTER TABLE ot_anaesthesia_record ADD CONSTRAINT ot_anaesthesia_record_shape CHECK (
  anaesthesia_type IN ('GENERAL', 'SPINAL', 'EPIDURAL', 'REGIONAL_BLOCK', 'LOCAL', 'SEDATION') AND asa_class IN ('I', 'II', 'III', 'IV', 'V')
  AND status IN ('DRAFT', 'SIGNED') AND version >= 0
  AND (estimated_blood_loss_ml IS NULL OR estimated_blood_loss_ml BETWEEN 0 AND 20000)
  AND (airway_device IS NULL OR (his_is_clean_text(airway_device) AND char_length(airway_device) BETWEEN 1 AND 200))
  AND (drugs_and_doses IS NULL OR (his_is_clean_text(drugs_and_doses) AND char_length(drugs_and_doses) BETWEEN 1 AND 1000))
  AND (fluids_and_blood IS NULL OR (his_is_clean_text(fluids_and_blood) AND char_length(fluids_and_blood) BETWEEN 1 AND 1000))
  AND (events IS NULL OR (his_is_clean_text(events) AND char_length(events) BETWEEN 1 AND 1000))
  AND ((status = 'SIGNED') = (signed_at IS NOT NULL) AND (status = 'SIGNED') = (signed_by_id IS NOT NULL))
  AND (status = 'DRAFT' OR drugs_and_doses IS NOT NULL));
ALTER TABLE ot_anaesthesia_addendum ADD CONSTRAINT ot_anaesthesia_addendum_shape CHECK (his_is_clean_text(text) AND char_length(text) BETWEEN 3 AND 1000);
ALTER TABLE ot_operation_note ADD CONSTRAINT ot_operation_note_shape CHECK (
  status IN ('DRAFT', 'SIGNED') AND version >= 0
  AND (side IS NULL OR side IN ('LEFT', 'RIGHT', 'BILATERAL', 'NOT_APPLICABLE'))
  AND (estimated_blood_loss_ml IS NULL OR estimated_blood_loss_ml BETWEEN 0 AND 20000)
  AND (procedure_text IS NULL OR (his_is_clean_text(procedure_text) AND char_length(procedure_text) BETWEEN 3 AND 200))
  AND (findings IS NULL OR (his_is_clean_text(findings) AND char_length(findings) BETWEEN 1 AND 1000))
  AND (steps IS NULL OR (his_is_clean_text(steps) AND char_length(steps) BETWEEN 1 AND 4000))
  AND (specimens IS NULL OR (his_is_clean_text(specimens) AND char_length(specimens) BETWEEN 1 AND 500))
  AND (complications IS NULL OR (his_is_clean_text(complications) AND char_length(complications) BETWEEN 1 AND 1000))
  AND (post_op_instructions IS NULL OR (his_is_clean_text(post_op_instructions) AND char_length(post_op_instructions) BETWEEN 1 AND 1000))
  AND ((status = 'SIGNED') = (signed_at IS NOT NULL) AND (status = 'SIGNED') = (signed_by_id IS NOT NULL))
  AND (status = 'DRAFT' OR (procedure_text IS NOT NULL AND side IS NOT NULL AND findings IS NOT NULL AND steps IS NOT NULL)));
ALTER TABLE ot_operation_note_addendum ADD CONSTRAINT ot_operation_note_addendum_shape CHECK (his_is_clean_text(text) AND char_length(text) BETWEEN 3 AND 1000);

-- =====================================================================
-- 3. Helpers: who may write a record of a case, and whether a time may be entered (O5.1: up to 2 hours late, never in the future;
--    the database allows the clock slack slice 20 has, 121 minutes back and 3 minutes ahead)
-- =====================================================================
CREATE FUNCTION ot_time_entry_ok(p_old timestamptz, p_new timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT p_new IS NOT DISTINCT FROM p_old
      OR (p_new IS NOT NULL AND p_new <= now() + interval '3 minutes' AND p_new >= now() - interval '121 minutes')
$$;
REVOKE ALL ON FUNCTION ot_time_entry_ok(timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ot_time_entry_ok(timestamptz, timestamptz) TO his_app;

-- The anaesthetist (ot.pac.record, hospital-wide) writes the anaesthesia record; for LOCAL anaesthesia also a doctor of the admission's department (O5.3, OT11).
CREATE FUNCTION ot_anaesthesia_may(p_case uuid, p_user uuid, p_type text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT public.ipd_unit_may(NULL, p_user, 'ot.pac.record')
      OR (p_type = 'LOCAL' AND EXISTS (SELECT 1 FROM public.ot_case c JOIN public.ot_booking b ON b.id = c.booking_id JOIN public.admission a ON a.id = b.admission_id
                                        WHERE c.id = p_case AND public.ipd_doctor_may(a.encounter_id, p_user, 'ot.booking.write')))
$$;
REVOKE ALL ON FUNCTION ot_anaesthesia_may(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ot_anaesthesia_may(uuid, uuid, text) TO his_app;

-- A doctor of the admission's department holding ot.operation_note.write writes the operation note (O5.4).
CREATE FUNCTION ot_note_may(p_case uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.ot_case c JOIN public.ot_booking b ON b.id = c.booking_id JOIN public.admission a ON a.id = b.admission_id
                  WHERE c.id = p_case AND public.ipd_doctor_may(a.encounter_id, p_user, 'ot.operation_note.write'))
$$;
REVOKE ALL ON FUNCTION ot_note_may(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ot_note_may(uuid, uuid) TO his_app;

-- =====================================================================
-- 4. The case (HIS30)
-- INSERT: check-in of a CONFIRMED booking of an admission in the ward, from 2 hours before the start (one minute of slack), by the OT nurse of the
-- unit, for the booking's patient. UPDATE: the times (in order by the CHECK; not in the future, at most 2 hours late; incision after the time-out,
-- out of the theatre after the sign-out), where the patient went, and the close, which needs the three phases, both records signed and the four times.
-- A closed case never changes.
-- =====================================================================
CREATE FUNCTION ot_case_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  bk record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT b.status, b.start_at, b.patient_id, a.status AS adm_status, t.unit_id INTO bk
      FROM public.ot_booking b JOIN public.admission a ON a.id = b.admission_id JOIN public.ot_theatre t ON t.id = b.theatre_id
     WHERE b.id = NEW.booking_id;
    IF NOT FOUND OR bk.status <> 'CONFIRMED' THEN
      RAISE EXCEPTION 'a case is opened for a confirmed booking' USING ERRCODE = 'HIS30';
    END IF;
    IF bk.adm_status <> 'IN_WARD' THEN
      RAISE EXCEPTION 'a case is opened while the patient is in the ward' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.patient_id <> bk.patient_id THEN
      RAISE EXCEPTION 'a case is of its booking''s patient' USING ERRCODE = 'HIS30';
    END IF;
    IF now() < bk.start_at - interval '2 hours' - interval '1 minute' THEN
      RAISE EXCEPTION 'check-in opens 2 hours before the start' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT public.ipd_unit_may(bk.unit_id, uid, 'ot.case.run') THEN
      RAISE EXCEPTION 'a case is opened by the OT nurse of the unit' USING ERRCODE = 'HIS30';
    END IF;
    NEW.in_ot_at := coalesce(NEW.in_ot_at, now());
    IF NOT public.ot_time_entry_ok(NULL, NEW.in_ot_at) THEN
      RAISE EXCEPTION 'a time is entered up to 2 hours late and never in the future' USING ERRCODE = 'HIS30';
    END IF;
    NEW.anaesthesia_start_at := NULL;
    NEW.incision_at := NULL;
    NEW.closure_at := NULL;
    NEW.anaesthesia_end_at := NULL;
    NEW.out_ot_at := NULL;
    NEW.out_to := NULL;
    NEW.out_to_text := NULL;
    NEW.status := 'IN_PROGRESS';
    NEW.closed_by_id := NULL;
    NEW.closed_at := NULL;
    NEW.version := 0;
    RETURN NEW;
  END IF;

  IF OLD.status = 'CLOSED' THEN
    RAISE EXCEPTION 'a closed case never changes' USING ERRCODE = 'HIS30';
  END IF;
  IF (NEW.id, NEW.booking_id, NEW.patient_id, NEW.created_at, NEW.created_by_id) IS DISTINCT FROM (OLD.id, OLD.booking_id, OLD.patient_id, OLD.created_at, OLD.created_by_id) THEN
    RAISE EXCEPTION 'what a case says about its booking and patient never changes' USING ERRCODE = 'HIS30';
  END IF;
  SELECT t.unit_id INTO bk FROM public.ot_booking b JOIN public.ot_theatre t ON t.id = b.theatre_id WHERE b.id = NEW.booking_id;
  IF NOT public.ipd_unit_may(bk.unit_id, uid, 'ot.case.run') THEN
    RAISE EXCEPTION 'a case is changed by the OT nurse of the unit' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT (public.ot_time_entry_ok(OLD.in_ot_at, NEW.in_ot_at) AND public.ot_time_entry_ok(OLD.anaesthesia_start_at, NEW.anaesthesia_start_at)
          AND public.ot_time_entry_ok(OLD.incision_at, NEW.incision_at) AND public.ot_time_entry_ok(OLD.closure_at, NEW.closure_at)
          AND public.ot_time_entry_ok(OLD.anaesthesia_end_at, NEW.anaesthesia_end_at) AND public.ot_time_entry_ok(OLD.out_ot_at, NEW.out_ot_at)) THEN
    RAISE EXCEPTION 'a time is entered up to 2 hours late and never in the future, and is never cleared' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.incision_at IS DISTINCT FROM OLD.incision_at
     AND NOT EXISTS (SELECT 1 FROM public.ot_checklist_phase p WHERE p.case_id = NEW.id AND p.phase = 'TIME_OUT') THEN
    RAISE EXCEPTION 'the incision is recorded only after the time-out is complete' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.out_ot_at IS DISTINCT FROM OLD.out_ot_at
     AND NOT EXISTS (SELECT 1 FROM public.ot_checklist_phase p WHERE p.case_id = NEW.id AND p.phase = 'SIGN_OUT') THEN
    RAISE EXCEPTION 'the patient leaves the theatre only after the sign-out is complete' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.status <> OLD.status THEN
    IF NEW.status <> 'CLOSED' THEN
      RAISE EXCEPTION 'a case moves only from in progress to closed' USING ERRCODE = 'HIS30';
    END IF;
    IF (SELECT count(*) FROM public.ot_checklist_phase p WHERE p.case_id = NEW.id) <> 3 THEN
      RAISE EXCEPTION 'a case is closed only with the sign-in, time-out and sign-out complete' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.ot_anaesthesia_record r WHERE r.case_id = NEW.id AND r.status = 'SIGNED') THEN
      RAISE EXCEPTION 'a case is closed only with the anaesthesia record signed' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.ot_operation_note n WHERE n.case_id = NEW.id AND n.status = 'SIGNED') THEN
      RAISE EXCEPTION 'a case is closed only with the operation note signed' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.in_ot_at IS NULL OR NEW.incision_at IS NULL OR NEW.closure_at IS NULL OR NEW.out_ot_at IS NULL THEN
      RAISE EXCEPTION 'a case is closed only with the times in the theatre, incision, closure and out of the theatre set' USING ERRCODE = 'HIS30';
    END IF;
    NEW.closed_by_id := uid;
    NEW.closed_at := now();
  ELSIF (NEW.closed_by_id, NEW.closed_at) IS DISTINCT FROM (OLD.closed_by_id, OLD.closed_at) THEN
    RAISE EXCEPTION 'who closed a case is written by the close' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_case_guard() FROM PUBLIC;
CREATE TRIGGER ot_case_guard BEFORE INSERT OR UPDATE ON ot_case FOR EACH ROW EXECUTE FUNCTION ot_case_guard();

-- A started case and its booking agree at commit: IN_PROGRESS with an open case, CLOSED with a closed one.
CREATE FUNCTION ot_case_booking_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.ot_booking b WHERE b.id = NEW.booking_id AND b.status = CASE WHEN NEW.status = 'CLOSED' THEN 'CLOSED' ELSE 'IN_PROGRESS' END) THEN
    RAISE EXCEPTION 'a case and its booking move together: in progress, closed' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ot_case_booking_check() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ot_case_booking_check AFTER INSERT OR UPDATE ON ot_case DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ot_case_booking_check();

-- A case closed in this transaction has, at commit, one charge or one charge exception for each of the procedure, the anaesthesia and the OT time (O8).
CREATE FUNCTION ot_case_charges_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (SELECT count(DISTINCT s.source_type) FROM (
        SELECT c.source_type FROM public.charge c
         WHERE c.source_id = NEW.id AND c.entry_type = 'CHARGE' AND c.source_type IN ('OT_PROCEDURE', 'OT_ANAESTHESIA', 'OT_TIME')
        UNION ALL
        SELECT x.source_type FROM public.charge_exception x
         WHERE x.source_id = NEW.id AND x.source_type IN ('OT_PROCEDURE', 'OT_ANAESTHESIA', 'OT_TIME')) s) <> 3 THEN
    RAISE EXCEPTION 'a case is closed with its procedure, anaesthesia and OT time charges (or charge exceptions)' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ot_case_charges_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ot_case_charges_complete AFTER UPDATE ON ot_case DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.status = 'IN_PROGRESS' AND NEW.status = 'CLOSED') EXECUTE FUNCTION ot_case_charges_complete();

-- =====================================================================
-- 5. The checklist: a completed phase and its answers are written once, in order, with every item answered (HIS30)
-- =====================================================================
CREATE FUNCTION ot_checklist_phase_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  cs record;
  idx integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a completed checklist phase never changes' USING ERRCODE = 'HIS30';
  END IF;
  SELECT c.status, a.encounter_id, t.unit_id INTO cs
    FROM public.ot_case c JOIN public.ot_booking b ON b.id = c.booking_id JOIN public.admission a ON a.id = b.admission_id JOIN public.ot_theatre t ON t.id = b.theatre_id
   WHERE c.id = NEW.case_id;
  IF NOT FOUND OR cs.status <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'a checklist phase is completed on a case in progress' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT (public.ipd_unit_may(cs.unit_id, uid, 'ot.case.run') OR public.ipd_doctor_may(cs.encounter_id, uid, 'ot.booking.write') OR public.ipd_unit_may(NULL, uid, 'ot.pac.record')) THEN
    RAISE EXCEPTION 'a checklist phase is completed by the OT nurse of the unit, the surgeon''s department or an anaesthetist' USING ERRCODE = 'HIS30';
  END IF;
  idx := array_position(ARRAY['SIGN_IN', 'TIME_OUT', 'SIGN_OUT'], NEW.phase);
  IF (SELECT count(*) FROM public.ot_checklist_phase p WHERE p.case_id = NEW.case_id AND array_position(ARRAY['SIGN_IN', 'TIME_OUT', 'SIGN_OUT'], p.phase) < idx) <> idx - 1 THEN
    RAISE EXCEPTION 'the checklist phases are completed in order: sign-in, time-out, sign-out' USING ERRCODE = 'HIS30';
  END IF;
  NEW.completed_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_checklist_phase_guard() FROM PUBLIC;
CREATE TRIGGER ot_checklist_phase_guard BEFORE INSERT OR UPDATE ON ot_checklist_phase FOR EACH ROW EXECUTE FUNCTION ot_checklist_phase_guard();

CREATE FUNCTION ot_checklist_answer_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  ph record;
  it record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a checklist answer never changes' USING ERRCODE = 'HIS30';
  END IF;
  SELECT p.phase, p.created_at, p.created_by_id INTO ph FROM public.ot_checklist_phase p WHERE p.id = NEW.phase_id;
  IF NOT FOUND OR ph.created_at <> now() OR ph.created_by_id <> public.his_current_user_id() THEN
    RAISE EXCEPTION 'the answers of a phase are written with the phase' USING ERRCODE = 'HIS30';
  END IF;
  SELECT i.phase, i.answers, i.reason_on INTO it FROM public.ot_checklist_item i WHERE i.code = NEW.item_code;
  IF NOT FOUND OR it.phase <> ph.phase THEN
    RAISE EXCEPTION 'an answer is to an item of its phase' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT (NEW.answer = ANY (it.answers)) THEN
    RAISE EXCEPTION 'that answer is not allowed for this item' USING ERRCODE = 'HIS30';
  END IF;
  IF (NEW.answer = ANY (it.reason_on)) <> (NEW.reason IS NOT NULL) THEN
    RAISE EXCEPTION 'a reason is written exactly for the answers that need one' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_checklist_answer_guard() FROM PUBLIC;
CREATE TRIGGER ot_checklist_answer_guard BEFORE INSERT OR UPDATE ON ot_checklist_answer FOR EACH ROW EXECUTE FUNCTION ot_checklist_answer_guard();

CREATE FUNCTION ot_checklist_phase_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (SELECT count(*) FROM public.ot_checklist_answer a WHERE a.phase_id = NEW.id)
     <> (SELECT count(*) FROM public.ot_checklist_item i WHERE i.phase = NEW.phase) THEN
    RAISE EXCEPTION 'a checklist phase is completed with every one of its items answered' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ot_checklist_phase_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ot_checklist_phase_complete AFTER INSERT ON ot_checklist_phase DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ot_checklist_phase_complete();

-- =====================================================================
-- 6. The anaesthesia record and the operation note: a draft by the writer, signed once and then frozen; addenda only after signing (HIS30)
-- =====================================================================
CREATE FUNCTION ot_anaesthesia_record_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  cs record;
BEGIN
  SELECT c.status INTO cs FROM public.ot_case c WHERE c.id = NEW.case_id;
  IF NOT FOUND OR cs.status <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'the anaesthesia record is written on a case in progress' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT public.ot_anaesthesia_may(NEW.case_id, uid, NEW.anaesthesia_type) THEN
    RAISE EXCEPTION 'the anaesthesia record is written by an anaesthetist (for local anaesthesia also a doctor of the department)' USING ERRCODE = 'HIS30';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'DRAFT';
    NEW.signed_at := NULL;
    NEW.signed_by_id := NULL;
    NEW.version := 0;
    RETURN NEW;
  END IF;
  IF OLD.status = 'SIGNED' THEN
    RAISE EXCEPTION 'a signed anaesthesia record never changes: write an addendum' USING ERRCODE = 'HIS30';
  END IF;
  IF (NEW.id, NEW.case_id, NEW.created_at, NEW.created_by_id) IS DISTINCT FROM (OLD.id, OLD.case_id, OLD.created_at, OLD.created_by_id) THEN
    RAISE EXCEPTION 'what an anaesthesia record says about its case never changes' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT public.ot_anaesthesia_may(NEW.case_id, uid, OLD.anaesthesia_type) THEN
    RAISE EXCEPTION 'the anaesthesia record is written by an anaesthetist (for local anaesthesia also a doctor of the department)' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of the anaesthesia record moves its version by one' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.status = 'SIGNED' THEN
    NEW.signed_at := now();
    NEW.signed_by_id := uid;
  ELSIF (NEW.signed_at, NEW.signed_by_id) IS DISTINCT FROM (OLD.signed_at, OLD.signed_by_id) THEN
    RAISE EXCEPTION 'the signature is written by signing' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_anaesthesia_record_guard() FROM PUBLIC;
CREATE TRIGGER ot_anaesthesia_record_guard BEFORE INSERT OR UPDATE ON ot_anaesthesia_record FOR EACH ROW EXECUTE FUNCTION ot_anaesthesia_record_guard();

CREATE FUNCTION ot_anaesthesia_addendum_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  rec record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'an addendum never changes' USING ERRCODE = 'HIS30';
  END IF;
  SELECT r.case_id, r.status, r.anaesthesia_type INTO rec FROM public.ot_anaesthesia_record r WHERE r.id = NEW.record_id;
  IF NOT FOUND OR rec.status <> 'SIGNED' THEN
    RAISE EXCEPTION 'an addendum is written to a signed anaesthesia record' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT public.ot_anaesthesia_may(rec.case_id, public.his_current_user_id(), rec.anaesthesia_type) THEN
    RAISE EXCEPTION 'an addendum is written by an anaesthetist (for local anaesthesia also a doctor of the department)' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_anaesthesia_addendum_guard() FROM PUBLIC;
CREATE TRIGGER ot_anaesthesia_addendum_guard BEFORE INSERT OR UPDATE ON ot_anaesthesia_addendum FOR EACH ROW EXECUTE FUNCTION ot_anaesthesia_addendum_guard();

CREATE FUNCTION ot_operation_note_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  cs record;
BEGIN
  SELECT c.status INTO cs FROM public.ot_case c WHERE c.id = NEW.case_id;
  IF NOT FOUND OR cs.status <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'the operation note is written on a case in progress' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT public.ot_note_may(NEW.case_id, uid) THEN
    RAISE EXCEPTION 'the operation note is written by a doctor of the admission''s department' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.procedure_service_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.billable_service s WHERE s.id = NEW.procedure_service_id AND s.category = 'PROCEDURE') THEN
    RAISE EXCEPTION 'the procedure performed is a procedure of the catalogue' USING ERRCODE = 'HIS30';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'DRAFT';
    NEW.signed_at := NULL;
    NEW.signed_by_id := NULL;
    NEW.version := 0;
    RETURN NEW;
  END IF;
  IF OLD.status = 'SIGNED' THEN
    RAISE EXCEPTION 'a signed operation note never changes: write an addendum' USING ERRCODE = 'HIS30';
  END IF;
  IF (NEW.id, NEW.case_id, NEW.created_at, NEW.created_by_id) IS DISTINCT FROM (OLD.id, OLD.case_id, OLD.created_at, OLD.created_by_id) THEN
    RAISE EXCEPTION 'what an operation note says about its case never changes' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of the operation note moves its version by one' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.status = 'SIGNED' THEN
    NEW.signed_at := now();
    NEW.signed_by_id := uid;
  ELSIF (NEW.signed_at, NEW.signed_by_id) IS DISTINCT FROM (OLD.signed_at, OLD.signed_by_id) THEN
    RAISE EXCEPTION 'the signature is written by signing' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_operation_note_guard() FROM PUBLIC;
CREATE TRIGGER ot_operation_note_guard BEFORE INSERT OR UPDATE ON ot_operation_note FOR EACH ROW EXECUTE FUNCTION ot_operation_note_guard();

CREATE FUNCTION ot_operation_note_addendum_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  rec record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'an addendum never changes' USING ERRCODE = 'HIS30';
  END IF;
  SELECT n.case_id, n.status INTO rec FROM public.ot_operation_note n WHERE n.id = NEW.note_id;
  IF NOT FOUND OR rec.status <> 'SIGNED' THEN
    RAISE EXCEPTION 'an addendum is written to a signed operation note' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT public.ot_note_may(rec.case_id, public.his_current_user_id()) THEN
    RAISE EXCEPTION 'an addendum is written by a doctor of the admission''s department' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_operation_note_addendum_guard() FROM PUBLIC;
CREATE TRIGGER ot_operation_note_addendum_guard BEFORE INSERT OR UPDATE ON ot_operation_note_addendum FOR EACH ROW EXECUTE FUNCTION ot_operation_note_addendum_guard();

-- =====================================================================
-- 7. The booking guard (from 20261219210000_ot_masters_booking): a booking starts only with its case, and closes only with a closed one
-- =====================================================================
CREATE OR REPLACE FUNCTION ot_booking_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  adm record;
  th record;
  slot_changed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT a.status, a.patient_id, a.department_id, a.encounter_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
    IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
      RAISE EXCEPTION 'a booking is of an admission in the ward' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.patient_id <> adm.patient_id THEN
      RAISE EXCEPTION 'a booking is of its admission''s patient' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT public.ipd_doctor_may(adm.encounter_id, uid, 'ot.booking.write') THEN
      RAISE EXCEPTION 'a booking is made by a doctor of the admission''s department' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.billable_service s WHERE s.id = NEW.procedure_service_id AND s.category = 'PROCEDURE' AND s.active AND s.code LIKE 'OT-PROC-%') THEN
      RAISE EXCEPTION 'a booking is for an active operation procedure of the catalogue' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.surgeon_staff_id AND s.department_id = adm.department_id AND s.status IN ('ACTIVE', 'NOTICE')) THEN
      RAISE EXCEPTION 'the surgeon is a member of staff of the admission''s department' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.anaesthetist_staff_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.staff s JOIN public.app_user u ON u.staff_id = s.id
          WHERE s.id = NEW.anaesthetist_staff_id AND s.status IN ('ACTIVE', 'NOTICE') AND public.ipd_unit_may(NULL, u.id, 'ot.pac.record')) THEN
      RAISE EXCEPTION 'the planned anaesthetist is an anaesthetist' USING ERRCODE = 'HIS30';
    END IF;
    SELECT t.active, t.unit_id INTO th FROM public.ot_theatre t WHERE t.id = NEW.theatre_id;
    IF NOT FOUND OR NOT th.active THEN
      RAISE EXCEPTION 'a booking is in an active theatre' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.start_at < now() - interval '1 minute' OR NEW.start_at > now() + interval '30 days' + interval '1 minute' THEN
      RAISE EXCEPTION 'a booking starts now or later, at most 30 days ahead' USING ERRCODE = 'HIS30';
    END IF;
    NEW.end_at := NEW.start_at + NEW.duration_min * interval '1 minute';
    NEW.status := 'BOOKED';
    NEW.cancel_reason := NULL;
    NEW.cancelled_at := NULL;
    NEW.cancelled_by_id := NULL;
    NEW.reschedule_reason := NULL;
    NEW.version := 0;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.admission_id, NEW.patient_id, NEW.procedure_service_id, NEW.procedure_text, NEW.side, NEW.surgeon_staff_id, NEW.assistant_text,
      NEW.anaesthetist_staff_id, NEW.planned_anaesthesia, NEW.implants_note, NEW.notes, NEW.created_at, NEW.created_by_id)
     IS DISTINCT FROM
     (OLD.id, OLD.admission_id, OLD.patient_id, OLD.procedure_service_id, OLD.procedure_text, OLD.side, OLD.surgeon_staff_id, OLD.assistant_text,
      OLD.anaesthetist_staff_id, OLD.planned_anaesthesia, OLD.implants_note, OLD.notes, OLD.created_at, OLD.created_by_id) THEN
    RAISE EXCEPTION 'what a booking says never changes: it is cancelled and booked again' USING ERRCODE = 'HIS30';
  END IF;
  SELECT a.encounter_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  SELECT t.unit_id INTO th FROM public.ot_theatre t WHERE t.id = NEW.theatre_id;

  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'BOOKED' AND NEW.status IN ('CONFIRMED', 'CANCELLED'))
    OR (OLD.status = 'CONFIRMED' AND NEW.status IN ('BOOKED', 'CANCELLED', 'IN_PROGRESS'))
    OR (OLD.status = 'IN_PROGRESS' AND NEW.status = 'CLOSED')) THEN
    RAISE EXCEPTION 'a booking does not move from % to %', OLD.status, NEW.status USING ERRCODE = 'HIS30';
  END IF;

  slot_changed := (NEW.theatre_id, NEW.start_at, NEW.duration_min) IS DISTINCT FROM (OLD.theatre_id, OLD.start_at, OLD.duration_min);
  IF slot_changed THEN
    IF OLD.status NOT IN ('BOOKED', 'CONFIRMED') OR NEW.status NOT IN ('BOOKED', 'CONFIRMED') THEN
      RAISE EXCEPTION 'only a booked or confirmed operation is rescheduled' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.reschedule_reason IS NULL OR NOT public.ipd_doctor_may(adm.encounter_id, uid, 'ot.booking.write') THEN
      RAISE EXCEPTION 'a doctor of the admission''s department reschedules, with a reason' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.ot_theatre t WHERE t.id = NEW.theatre_id AND t.active) THEN
      RAISE EXCEPTION 'a booking is in an active theatre' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.start_at < now() - interval '1 minute' OR NEW.start_at > now() + interval '30 days' + interval '1 minute' THEN
      RAISE EXCEPTION 'a booking starts now or later, at most 30 days ahead' USING ERRCODE = 'HIS30';
    END IF;
    NEW.end_at := NEW.start_at + NEW.duration_min * interval '1 minute';
  ELSE
    NEW.end_at := OLD.end_at;
    NEW.reschedule_reason := OLD.reschedule_reason;
  END IF;

  IF NEW.status = 'CANCELLED' AND OLD.status <> 'CANCELLED' THEN
    IF NEW.cancel_reason IS NULL OR NOT (public.ipd_doctor_may(adm.encounter_id, uid, 'ot.booking.write') OR public.ipd_unit_may(th.unit_id, uid, 'ot.case.run')) THEN
      RAISE EXCEPTION 'a booking is cancelled with a reason by a doctor of the department or the OT nurse of the unit' USING ERRCODE = 'HIS30';
    END IF;
    NEW.cancelled_at := now();
    NEW.cancelled_by_id := uid;
  ELSIF (NEW.cancel_reason, NEW.cancelled_at, NEW.cancelled_by_id) IS DISTINCT FROM (OLD.cancel_reason, OLD.cancelled_at, OLD.cancelled_by_id) THEN
    RAISE EXCEPTION 'the cancellation of a booking is written once' USING ERRCODE = 'HIS30';
  END IF;

  IF NEW.status = 'CLOSED' AND OLD.status <> 'CLOSED' AND NOT EXISTS (SELECT 1 FROM public.ot_case c WHERE c.booking_id = NEW.id AND c.status = 'CLOSED') THEN
    RAISE EXCEPTION 'a booking closes with its closed case' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.status = 'IN_PROGRESS' AND OLD.status <> 'IN_PROGRESS' THEN
    IF NOT EXISTS (SELECT 1 FROM public.ot_case c WHERE c.booking_id = NEW.id) THEN
      RAISE EXCEPTION 'an operation starts with its case: the patient is checked in' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.admission a WHERE a.id = NEW.admission_id AND a.status = 'IN_WARD') THEN
      RAISE EXCEPTION 'an operation starts only while the patient is in the ward' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT public.ipd_unit_may(th.unit_id, uid, 'ot.case.run') THEN
      RAISE EXCEPTION 'an operation is started by the OT nurse of the unit' USING ERRCODE = 'HIS30';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- =====================================================================
-- 8. Charges of a closed case (O8). charge_guard is from 20261219154000_ward_dispensing_returns plus the three operation sources: a charge is of a CLOSED case,
-- its service is the booking's procedure, the service of the recorded anaesthesia type or OT-TIME-30; the OT time carries the quantity (started 30-minute
-- blocks from in to out) and its amount is the tariff times the quantity; a doctor-priced service names the surgeon (the anaesthetist who signed the
-- record, for the anaesthesia); the date is today; the cash-fee rule does not apply (the patient is in the ward). charge_exception_guard is from
-- 20261218140100_census_tables, with the same source checks and the quantity.
-- =====================================================================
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
  ipd boolean;
  ln record;
  ipl record;
  ot boolean;
  otc record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a charge never changes: a reversal is a new row' USING ERRCODE = 'HIS12';
  END IF;
  SELECT e.patient_id, e.price_list_id, e.service_date, e.consultation_service_id, e.doctor_staff_id, e.status, e.type
    INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a charge is for an existing visit' USING ERRCODE = 'HIS12';
  END IF;
  ipd := NEW.source_type = 'IPD_BED_DAY'; -- slice 17
  ot := NEW.source_type IN ('OT_PROCEDURE', 'OT_ANAESTHESIA', 'OT_TIME'); -- slice 22
  SELECT NULL::uuid AS surgeon_staff_id, NULL::uuid AS signed_by_id INTO otc;
  IF ot AND enc.type <> 'IPD' THEN
    RAISE EXCEPTION 'an operation charge is on an inpatient visit only' USING ERRCODE = 'HIS12';
  END IF;
  IF ipd AND enc.type <> 'IPD' THEN -- slice 17
    RAISE EXCEPTION 'a bed-day is charged on an inpatient visit only' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.entry_type = 'REVERSAL' THEN
    IF NEW.source_type NOT IN ('OPD_ORDER_ITEM', 'PHARMACY_DISPENSE_LINE', 'PHARMACY_IP_DISPENSE_LINE', 'OPD_CONSULTATION', 'IPD_BED_DAY') THEN
      RAISE EXCEPTION 'only an order item''s, a medicine''s, a bed-day''s or a not-seen visit''s fee charge is reversed here' USING ERRCODE = 'HIS12';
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
    IF NEW.source_type = 'PHARMACY_IP_DISPENSE_LINE' THEN -- slice 20: a ward medicine is reversed only for a cancelled line, and never once credited
      IF NOT EXISTS (SELECT 1 FROM public.ip_dispense_line l WHERE l.id = NEW.source_id AND l.cancelled_at IS NOT NULL) THEN
        RAISE EXCEPTION 'a ward medicine charge is reversed only for a cancelled line' USING ERRCODE = 'HIS12';
      END IF;
      IF EXISTS (SELECT 1 FROM public.charge_credit k WHERE k.charge_id = orig.id) THEN
        RAISE EXCEPTION 'a credited ward medicine charge is not reversed' USING ERRCODE = 'HIS12';
      END IF;
    END IF;
    IF ipd THEN -- slice 17: a bed-day is reversed only by the census run that supersedes the version it was posted in, and not when that run carries it
      SELECT l.id, r.census_date, r.version INTO ln FROM public.census_line l JOIN public.census_run r ON r.id = l.run_id WHERE l.id = NEW.source_id;
      IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.census_run n WHERE n.census_date = ln.census_date AND n.version > ln.version AND n.status = 'RUNNING')
         OR EXISTS (SELECT 1 FROM public.census_line c JOIN public.census_run n ON n.id = c.run_id
                     WHERE c.carried_from_id = ln.id AND n.census_date = ln.census_date AND n.status = 'RUNNING') THEN
        RAISE EXCEPTION 'a bed-day is reversed by the census that replaces it, and not while a later census carries it' USING ERRCODE = 'HIS12';
      END IF;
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
  SELECT x.service_date, x.charge_id, x.quantity INTO ex FROM public.charge_exception x WHERE x.source_type = NEW.source_type AND x.source_id = NEW.source_id;
  IF FOUND THEN
    IF ex.charge_id IS NOT NULL THEN
      RAISE EXCEPTION 'this source already has a charge exception' USING ERRCODE = 'HIS12';
    END IF;
    IF enc.status IN ('CANCELLED', 'NOT_SEEN') THEN
      RAISE EXCEPTION 'an exception is priced only for a visit that is still open' USING ERRCODE = 'HIS12';
    END IF;
    IF ex.quantity IS DISTINCT FROM NEW.quantity THEN
      RAISE EXCEPTION 'a charge for an exception has the exception''s quantity' USING ERRCODE = 'HIS12';
    END IF;
    resolving := true;
  END IF;
  IF NEW.source_type = 'PHARMACY_IP_DISPENSE_LINE' THEN
    -- Slice 20: a medicine dispensed to the ward: no service and no tariff. Its amount is floor(quantity x MRP per pack / pack size) of the
    -- ONE batch the line was taken from; it is on the inpatient visit's list, dated today, for a line that is not cancelled. Never held for payment.
    SELECT d.patient_id, d.encounter_id, l.quantity, l.cancelled_at, g.name || ' ' || i.strength AS what, b.mrp_pack_paise, b.pack_size
      INTO ipl
      FROM public.ip_dispense_line l
      JOIN public.ip_dispense d ON d.id = l.dispense_id
      JOIN public.drug_item i ON i.id = l.item_id
      JOIN public.drug_generic g ON g.id = i.generic_id
      JOIN public.drug_batch b ON b.id = l.batch_id
     WHERE l.id = NEW.source_id;
    IF NOT FOUND OR ipl.cancelled_at IS NOT NULL OR ipl.patient_id <> NEW.patient_id OR ipl.encounter_id <> NEW.encounter_id
       OR ipl.quantity <> NEW.quantity OR ipl.what IS DISTINCT FROM NEW.description THEN
      RAISE EXCEPTION 'a ward medicine charge is for its line''s patient, visit, quantity and drug' USING ERRCODE = 'HIS12';
    END IF;
    IF enc.type <> 'IPD' OR NEW.price_list_id <> enc.price_list_id OR NEW.service_date <> public.hospital_today() THEN
      RAISE EXCEPTION 'a ward medicine charge is on the inpatient visit''s list, dated today' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.amount_paise <> (ipl.quantity::bigint * ipl.mrp_pack_paise) / ipl.pack_size THEN
      RAISE EXCEPTION 'a ward medicine charge is the batch''s MRP price: floor(quantity x MRP per pack / pack size)' USING ERRCODE = 'HIS12';
    END IF;
    RETURN NEW;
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
  ELSIF ipd THEN -- slice 17: one bed-day of an admission and a census date, from its line, on a day that has ended
    SELECT l.admission_id, l.service_id, l.price_list_id, r.census_date, r.as_of, r.status AS run_status, a.encounter_id, a.status AS adm_status, a.started_at AS adm_started
      INTO ln FROM public.census_line l JOIN public.census_run r ON r.id = l.run_id JOIN public.admission a ON a.id = l.admission_id
     WHERE l.id = NEW.source_id;
    IF NOT FOUND OR ln.encounter_id <> NEW.encounter_id OR ln.service_id IS DISTINCT FROM NEW.service_id OR ln.price_list_id <> NEW.price_list_id
       OR ln.adm_status = 'CANCELLED' OR ln.adm_started > ln.as_of THEN
      RAISE EXCEPTION 'a bed-day charge is for its census lines admission, room service and list' USING ERRCODE = 'HIS12';
    END IF;
    IF resolving THEN
      IF ln.run_status NOT IN ('SUCCEEDED', 'RUNNING') OR NOT public.census_line_is_current(NEW.source_id)
         OR NEW.service_date NOT IN (ln.census_date, public.hospital_today()) THEN
        RAISE EXCEPTION 'a bed-day is priced while its census line stands, dated its day or today' USING ERRCODE = 'HIS12';
      END IF;
    ELSIF ln.run_status <> 'RUNNING' OR NEW.service_date <> ln.census_date OR NEW.service_date >= public.hospital_today() THEN
      RAISE EXCEPTION 'a bed-day is charged by its running census, dated its day, before today' USING ERRCODE = 'HIS12';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('bedday:' || ln.admission_id::text || ':' || ln.census_date::text, 0));
    IF EXISTS (SELECT 1 FROM public.charge c2 JOIN public.census_line l2 ON l2.id = c2.source_id JOIN public.census_run r2 ON r2.id = l2.run_id
                WHERE c2.source_type = 'IPD_BED_DAY' AND c2.entry_type = 'CHARGE' AND l2.admission_id = ln.admission_id
                  AND r2.census_date = ln.census_date AND c2.source_id <> NEW.source_id
                  AND NOT EXISTS (SELECT 1 FROM public.charge v WHERE v.source_type = 'IPD_BED_DAY' AND v.source_id = c2.source_id AND v.entry_type = 'REVERSAL')) THEN
      RAISE EXCEPTION 'an admission has one live bed-day charge for each day' USING ERRCODE = 'HIS12';
    END IF;
  ELSIF ot THEN -- slice 22: the procedure, the anaesthesia or the OT time of a closed case
    SELECT c.status AS case_status, c.patient_id, c.in_ot_at, c.out_ot_at, a.encounter_id, b.surgeon_staff_id, b.procedure_service_id, r.anaesthesia_type, r.signed_by_id
      INTO otc
      FROM public.ot_case c JOIN public.ot_booking b ON b.id = c.booking_id JOIN public.admission a ON a.id = b.admission_id
      LEFT JOIN public.ot_anaesthesia_record r ON r.case_id = c.id
     WHERE c.id = NEW.source_id;
    IF NOT FOUND OR otc.case_status <> 'CLOSED' OR otc.patient_id <> NEW.patient_id OR otc.encounter_id <> NEW.encounter_id THEN
      RAISE EXCEPTION 'an operation charge is for a closed case''s patient and admission visit' USING ERRCODE = 'HIS12';
    END IF;
    IF (NEW.source_type = 'OT_PROCEDURE' AND NEW.service_id IS DISTINCT FROM otc.procedure_service_id)
       OR (NEW.source_type = 'OT_ANAESTHESIA' AND NOT EXISTS (SELECT 1 FROM public.billable_service s WHERE s.id = NEW.service_id AND s.code = CASE otc.anaesthesia_type WHEN 'GENERAL' THEN 'OT-ANAES-GA' WHEN 'SPINAL' THEN 'OT-ANAES-SPINAL' WHEN 'EPIDURAL' THEN 'OT-ANAES-SPINAL' WHEN 'REGIONAL_BLOCK' THEN 'OT-ANAES-REGIONAL' WHEN 'LOCAL' THEN 'OT-ANAES-LOCAL' WHEN 'SEDATION' THEN 'OT-ANAES-SEDATION' END))
       OR (NEW.source_type = 'OT_TIME' AND (NOT EXISTS (SELECT 1 FROM public.billable_service s WHERE s.id = NEW.service_id AND s.code = 'OT-TIME-30')
            OR NEW.quantity IS DISTINCT FROM greatest(1, ceil(extract(epoch FROM (otc.out_ot_at - otc.in_ot_at)) / 1800)::integer))) THEN
      RAISE EXCEPTION 'an operation charge is for the case''s procedure, anaesthesia or OT time (30-minute blocks from in to out)' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.service_date <> public.hospital_today() AND NOT (resolving AND NEW.service_date IN (ex.service_date, public.hospital_today())) THEN
      RAISE EXCEPTION 'an operation is charged on the day its case closed' USING ERRCODE = 'HIS12';
    END IF;
  ELSIF NEW.service_date <> enc.service_date AND NOT (resolving AND NEW.service_date IN (ex.service_date, public.hospital_today())) THEN
    RAISE EXCEPTION 'a charge is for its visit''s date' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.patient_id <> enc.patient_id OR NEW.price_list_id <> enc.price_list_id
     OR (NEW.source_type = 'OPD_CONSULTATION' AND NEW.service_id <> enc.consultation_service_id)
     OR (NEW.doctor_staff_id IS NOT NULL AND NOT ot AND NEW.doctor_staff_id <> enc.doctor_staff_id) THEN
    RAISE EXCEPTION 'a charge is for its visit''s patient, list, date, consultation and doctor' USING ERRCODE = 'HIS12';
  END IF;
  SELECT CASE WHEN ot THEN (CASE WHEN s.doctor_pricing THEN (CASE WHEN NEW.source_type = 'OT_ANAESTHESIA' THEN public.his_user_staff_id(otc.signed_by_id) ELSE otc.surgeon_staff_id END) END) WHEN s.doctor_pricing AND NOT (enc.type = 'EMERGENCY' AND NEW.source_type = 'OPD_CONSULTATION') THEN enc.doctor_staff_id END INTO asked_doctor FROM public.billable_service s WHERE s.id = NEW.service_id;
  IF NEW.doctor_staff_id IS DISTINCT FROM asked_doctor THEN
    RAISE EXCEPTION 'a charge names the visit''s doctor exactly when its service is priced per doctor' USING ERRCODE = 'HIS12';
  END IF;
  SELECT p.payer_type, p.fallback_to_cash INTO list FROM public.price_list p WHERE p.id = NEW.price_list_id;
  falls_back := list.payer_type <> 'CASH' AND list.fallback_to_cash;
  -- The rank of a row: 1 the doctor's on the list, 2 the generic on the list, 3 the doctor's on CASH, 4 the generic on CASH.
  SELECT (CASE WHEN t.price_list_id = NEW.price_list_id THEN 1 ELSE 3 END) + (CASE WHEN t.doctor_id IS NULL THEN 1 ELSE 0 END)
    INTO used_rank
    FROM public.tariff t JOIN public.price_list tl ON tl.id = t.price_list_id
   WHERE t.id = NEW.tariff_id AND t.service_id = NEW.service_id AND t.amount_paise * coalesce(NEW.quantity, 1) = NEW.amount_paise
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
  IF list.payer_type = 'CASH' AND NEW.amount_paise > 0 AND NOT resolving AND NOT ipd AND NOT ot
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
  ln record;
  ot boolean;
  otc record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.resolved_at IS NOT NULL THEN
      RAISE EXCEPTION 'a priced charge exception never changes' USING ERRCODE = 'HIS12';
    END IF;
    IF (NEW.id, NEW.patient_id, NEW.encounter_id, NEW.source_type, NEW.source_id, NEW.service_id, NEW.doctor_staff_id, NEW.price_list_id, NEW.service_date, NEW.reason, NEW.quantity, NEW.created_at, NEW.created_by_id)
       IS DISTINCT FROM
       (OLD.id, OLD.patient_id, OLD.encounter_id, OLD.source_type, OLD.source_id, OLD.service_id, OLD.doctor_staff_id, OLD.price_list_id, OLD.service_date, OLD.reason, OLD.quantity, OLD.created_at, OLD.created_by_id) THEN
      RAISE EXCEPTION 'pricing an exception changes only who priced it, when, and the charge' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.charge_id IS NULL OR NEW.resolved_by_id IS DISTINCT FROM public.his_current_user_id() THEN
      RAISE EXCEPTION 'an exception is priced with the charge it posted, by the user pricing it' USING ERRCODE = 'HIS12';
    END IF;
    SELECT c.id INTO ch FROM public.charge c
     WHERE c.id = NEW.charge_id AND c.entry_type = 'CHARGE' AND c.source_type = NEW.source_type AND c.source_id = NEW.source_id
       AND c.patient_id = NEW.patient_id AND c.encounter_id = NEW.encounter_id AND c.service_id IS NOT DISTINCT FROM NEW.service_id
       AND c.doctor_staff_id IS NOT DISTINCT FROM NEW.doctor_staff_id AND c.price_list_id = NEW.price_list_id
       AND c.quantity IS NOT DISTINCT FROM NEW.quantity;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'an exception is priced by the charge of its own source, service, doctor and list' USING ERRCODE = 'HIS12';
    END IF;
    NEW.resolved_at := now();
    RETURN NEW;
  END IF;
  IF NEW.resolved_at IS NOT NULL OR NEW.resolved_by_id IS NOT NULL OR NEW.charge_id IS NOT NULL THEN
    RAISE EXCEPTION 'a new charge exception is not priced yet' USING ERRCODE = 'HIS12';
  END IF;
  ot := NEW.source_type IN ('OT_PROCEDURE', 'OT_ANAESTHESIA', 'OT_TIME'); -- slice 22
  SELECT NULL::uuid AS surgeon_staff_id, NULL::uuid AS signed_by_id INTO otc;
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
  ELSIF NEW.source_type = 'IPD_BED_DAY' THEN -- slice 17: the bed-day of a line of the running census, on a day that has ended
    IF enc.type <> 'IPD' THEN
      RAISE EXCEPTION 'a bed-day exception is on an inpatient visit' USING ERRCODE = 'HIS12';
    END IF;
    SELECT l.admission_id, l.service_id, l.price_list_id, r.census_date, r.as_of, r.status AS run_status, a.encounter_id, a.status AS adm_status, a.started_at AS adm_started
      INTO ln FROM public.census_line l JOIN public.census_run r ON r.id = l.run_id JOIN public.admission a ON a.id = l.admission_id
     WHERE l.id = NEW.source_id;
    IF NOT FOUND OR ln.encounter_id <> NEW.encounter_id OR ln.service_id IS DISTINCT FROM NEW.service_id OR ln.price_list_id <> NEW.price_list_id
       OR ln.adm_status = 'CANCELLED' OR ln.adm_started > ln.as_of OR ln.run_status <> 'RUNNING'
       OR NEW.service_date <> ln.census_date OR NEW.service_date >= public.hospital_today() THEN
      RAISE EXCEPTION 'a bed-day exception is for its running census lines admission, room service, list and day' USING ERRCODE = 'HIS12';
    END IF;
    IF EXISTS (SELECT 1 FROM public.charge c2 JOIN public.census_line l2 ON l2.id = c2.source_id JOIN public.census_run r2 ON r2.id = l2.run_id
                WHERE c2.source_type = 'IPD_BED_DAY' AND c2.entry_type = 'CHARGE' AND l2.admission_id = ln.admission_id
                  AND r2.census_date = ln.census_date
                  AND NOT EXISTS (SELECT 1 FROM public.charge v WHERE v.source_type = 'IPD_BED_DAY' AND v.source_id = c2.source_id AND v.entry_type = 'REVERSAL')) THEN
      RAISE EXCEPTION 'an admission has one live bed-day charge for each day' USING ERRCODE = 'HIS12';
    END IF;
  ELSIF ot THEN -- slice 22: the procedure, the anaesthesia or the OT time of a closed case
    SELECT c.status AS case_status, c.patient_id, c.in_ot_at, c.out_ot_at, a.encounter_id, b.surgeon_staff_id, b.procedure_service_id, r.anaesthesia_type, r.signed_by_id
      INTO otc
      FROM public.ot_case c JOIN public.ot_booking b ON b.id = c.booking_id JOIN public.admission a ON a.id = b.admission_id
      LEFT JOIN public.ot_anaesthesia_record r ON r.case_id = c.id
     WHERE c.id = NEW.source_id;
    IF NOT FOUND OR otc.case_status <> 'CLOSED' OR otc.patient_id <> NEW.patient_id OR otc.encounter_id <> NEW.encounter_id THEN
      RAISE EXCEPTION 'an operation charge exception is for a closed case''s patient and admission visit' USING ERRCODE = 'HIS12';
    END IF;
    IF (NEW.source_type = 'OT_PROCEDURE' AND NEW.service_id IS DISTINCT FROM otc.procedure_service_id)
       OR (NEW.source_type = 'OT_ANAESTHESIA' AND NOT EXISTS (SELECT 1 FROM public.billable_service s WHERE s.id = NEW.service_id AND s.code = CASE otc.anaesthesia_type WHEN 'GENERAL' THEN 'OT-ANAES-GA' WHEN 'SPINAL' THEN 'OT-ANAES-SPINAL' WHEN 'EPIDURAL' THEN 'OT-ANAES-SPINAL' WHEN 'REGIONAL_BLOCK' THEN 'OT-ANAES-REGIONAL' WHEN 'LOCAL' THEN 'OT-ANAES-LOCAL' WHEN 'SEDATION' THEN 'OT-ANAES-SEDATION' END))
       OR (NEW.source_type = 'OT_TIME' AND (NOT EXISTS (SELECT 1 FROM public.billable_service s WHERE s.id = NEW.service_id AND s.code = 'OT-TIME-30')
            OR NEW.quantity IS DISTINCT FROM greatest(1, ceil(extract(epoch FROM (otc.out_ot_at - otc.in_ot_at)) / 1800)::integer))) THEN
      RAISE EXCEPTION 'an operation charge exception is for the case''s procedure, anaesthesia or OT time (30-minute blocks from in to out)' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.service_date <> public.hospital_today() THEN
      RAISE EXCEPTION 'an operation is charged on the day its case closed' USING ERRCODE = 'HIS12';
    END IF;
    IF enc.type <> 'IPD' THEN
      RAISE EXCEPTION 'an operation charge exception is on an inpatient visit' USING ERRCODE = 'HIS12';
    END IF;
  ELSIF NEW.service_date <> enc.service_date THEN
    RAISE EXCEPTION 'a charge exception is for its visit''s date' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.patient_id <> enc.patient_id OR NEW.price_list_id <> enc.price_list_id
     OR (NEW.source_type = 'OPD_CONSULTATION' AND NEW.service_id <> enc.consultation_service_id)
     OR (NEW.doctor_staff_id IS NOT NULL AND NOT ot AND NEW.doctor_staff_id <> enc.doctor_staff_id) THEN
    RAISE EXCEPTION 'a charge exception is for its visit''s patient, list, date, consultation and doctor' USING ERRCODE = 'HIS12';
  END IF;
  SELECT CASE WHEN ot THEN (CASE WHEN s.doctor_pricing THEN (CASE WHEN NEW.source_type = 'OT_ANAESTHESIA' THEN public.his_user_staff_id(otc.signed_by_id) ELSE otc.surgeon_staff_id END) END) WHEN s.doctor_pricing AND NOT (enc.type = 'EMERGENCY' AND NEW.source_type = 'OPD_CONSULTATION') THEN enc.doctor_staff_id END INTO asked_doctor FROM public.billable_service s WHERE s.id = NEW.service_id;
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

-- =====================================================================
-- 9. Audit and privileges: his_app reads and inserts; updates are column-level; nothing is ever deleted; his_report has no access (clinical).
-- =====================================================================
SELECT his_enable_audit('ot_case', 'full');
SELECT his_enable_audit('ot_checklist_phase', 'full');
SELECT his_enable_audit('ot_checklist_answer', 'full');
SELECT his_enable_audit('ot_anaesthesia_record', 'full');
SELECT his_enable_audit('ot_anaesthesia_addendum', 'full');
SELECT his_enable_audit('ot_operation_note', 'full');
SELECT his_enable_audit('ot_operation_note_addendum', 'full');
REVOKE ALL ON ot_case, ot_checklist_item, ot_checklist_phase, ot_checklist_answer, ot_anaesthesia_record, ot_anaesthesia_addendum, ot_operation_note, ot_operation_note_addendum FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ot_case, ot_checklist_phase, ot_checklist_answer, ot_anaesthesia_record, ot_anaesthesia_addendum, ot_operation_note, ot_operation_note_addendum TO his_app;
GRANT SELECT ON ot_checklist_item TO his_app;
GRANT UPDATE (in_ot_at, anaesthesia_start_at, incision_at, closure_at, anaesthesia_end_at, out_ot_at, out_to, out_to_text, status, closed_by_id, closed_at, version) ON ot_case TO his_app;
GRANT UPDATE (anaesthesia_type, asa_class, airway_device, drugs_and_doses, fluids_and_blood, estimated_blood_loss_ml, events, status, signed_at, signed_by_id, version) ON ot_anaesthesia_record TO his_app;
GRANT UPDATE (procedure_service_id, procedure_text, side, findings, steps, specimens, estimated_blood_loss_ml, complications, post_op_instructions, status, signed_at, signed_by_id, version) ON ot_operation_note TO his_app;

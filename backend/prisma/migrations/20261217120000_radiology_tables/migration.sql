-- CreateEnum
CREATE TYPE "rad_modality" AS ENUM ('XRAY', 'ULTRASOUND', 'CT', 'MRI');

-- CreateEnum
CREATE TYPE "rad_definition_status" AS ENUM ('PROVISIONAL', 'APPROVED');

-- CreateEnum
CREATE TYPE "rad_booking_status" AS ENUM ('BOOKED', 'CHECKED_IN', 'STARTED', 'FINISHED', 'CANCELLED', 'NO_SHOW');

-- CreateEnum
CREATE TYPE "rad_block_kind" AS ENUM ('BOOKING', 'DOWNTIME');

-- CreateTable
CREATE TABLE "rad_machine" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(12) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "modality" "rad_modality" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "rad_machine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rad_study_definition" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "service_id" UUID NOT NULL,
    "modality" "rad_modality" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "rad_study_definition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rad_definition_version" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "definition_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "rad_definition_status" NOT NULL DEFAULT 'PROVISIONAL',
    "effective_from" DATE NOT NULL,
    "slot_minutes" INTEGER NOT NULL,
    "uses_contrast" BOOLEAN NOT NULL,
    "preparation" VARCHAR(500),
    "template_technique" VARCHAR(1000) NOT NULL,
    "template_findings" VARCHAR(8000) NOT NULL,
    "template_impression" VARCHAR(2000) NOT NULL,
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "rad_definition_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rad_booking" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "accession" VARCHAR(15) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "status" "rad_booking_status" NOT NULL DEFAULT 'BOOKED',
    "order_item_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "machine_id" UUID NOT NULL,
    "definition_version_id" UUID NOT NULL,
    "slot_minutes" INTEGER NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "cancel_reason" VARCHAR(200),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "no_show_at" TIMESTAMPTZ(6),
    "no_show_by_id" UUID,
    "id_checked_at" TIMESTAMPTZ(6),
    "id_checked_by_id" UUID,
    "consent_at" TIMESTAMPTZ(6),
    "consent_by_id" UUID,
    "started_at" TIMESTAMPTZ(6),
    "started_by_id" UUID,
    "finished_at" TIMESTAMPTZ(6),
    "finished_by_id" UUID,
    "contrast_creatinine" DECIMAL(14,4),
    "contrast_creatinine_at" TIMESTAMPTZ(6),
    "contrast_lab_result_id" UUID,
    "contrast_report_version" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "rad_booking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rad_machine_downtime" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "machine_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "reason" VARCHAR(200) NOT NULL,
    "ended_at" TIMESTAMPTZ(6),
    "ended_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "rad_machine_downtime_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rad_machine_block" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "machine_id" UUID NOT NULL,
    "kind" "rad_block_kind" NOT NULL,
    "booking_id" UUID,
    "downtime_id" UUID,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "active" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "rad_machine_block_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rad_report_draft" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "technique" VARCHAR(1000) NOT NULL,
    "findings" VARCHAR(8000) NOT NULL,
    "impression" VARCHAR(2000) NOT NULL,
    "critical" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "rad_report_draft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rad_report_version" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "reason" VARCHAR(200),
    "technique" VARCHAR(1000) NOT NULL,
    "findings" VARCHAR(8000) NOT NULL,
    "impression" VARCHAR(2000) NOT NULL,
    "critical" BOOLEAN NOT NULL,
    "released_by_id" UUID NOT NULL,
    "released_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "rad_report_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rad_critical_entry" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "report_version_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "ordering_doctor_staff_id" UUID NOT NULL,
    "released_by_id" UUID NOT NULL,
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

    CONSTRAINT "rad_critical_entry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rad_machine_code_key" ON "rad_machine"("code");

-- CreateIndex
CREATE UNIQUE INDEX "rad_study_definition_service_id_key" ON "rad_study_definition"("service_id");

-- CreateIndex
CREATE UNIQUE INDEX "rad_definition_version_definition_id_version_key" ON "rad_definition_version"("definition_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "rad_booking_accession_key" ON "rad_booking"("accession");

-- CreateIndex
CREATE INDEX "rad_booking_machine_id_starts_at_idx" ON "rad_booking"("machine_id", "starts_at");

-- CreateIndex
CREATE INDEX "rad_booking_encounter_id_idx" ON "rad_booking"("encounter_id");

-- CreateIndex
CREATE INDEX "rad_booking_patient_id_idx" ON "rad_booking"("patient_id");

-- CreateIndex
CREATE INDEX "rad_booking_status_starts_at_idx" ON "rad_booking"("status", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "rad_booking_one_live" ON "rad_booking"("order_item_id") WHERE (status <> 'CANCELLED' AND status <> 'NO_SHOW');

-- CreateIndex
CREATE INDEX "rad_machine_downtime_machine_id_starts_at_idx" ON "rad_machine_downtime"("machine_id", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "rad_machine_block_booking_id_key" ON "rad_machine_block"("booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "rad_machine_block_downtime_id_key" ON "rad_machine_block"("downtime_id");

-- CreateIndex
CREATE INDEX "rad_machine_block_machine_id_starts_at_idx" ON "rad_machine_block"("machine_id", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "rad_report_draft_booking_id_key" ON "rad_report_draft"("booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "rad_report_version_booking_id_version_no_key" ON "rad_report_version"("booking_id", "version_no");

-- CreateIndex
CREATE INDEX "rad_critical_entry_opened_at_idx" ON "rad_critical_entry"("opened_at");

-- CreateIndex
CREATE INDEX "rad_critical_entry_patient_id_idx" ON "rad_critical_entry"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "rad_critical_one_open" ON "rad_critical_entry"("booking_id") WHERE (closed_at IS NULL);

-- AddForeignKey
ALTER TABLE "rad_study_definition" ADD CONSTRAINT "rad_study_definition_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "billable_service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_definition_version" ADD CONSTRAINT "rad_definition_version_definition_id_fkey" FOREIGN KEY ("definition_id") REFERENCES "rad_study_definition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_booking" ADD CONSTRAINT "rad_booking_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "clinical_order_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_booking" ADD CONSTRAINT "rad_booking_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_booking" ADD CONSTRAINT "rad_booking_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_booking" ADD CONSTRAINT "rad_booking_machine_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "rad_machine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_booking" ADD CONSTRAINT "rad_booking_definition_version_id_fkey" FOREIGN KEY ("definition_version_id") REFERENCES "rad_definition_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_machine_downtime" ADD CONSTRAINT "rad_machine_downtime_machine_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "rad_machine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_machine_block" ADD CONSTRAINT "rad_machine_block_machine_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "rad_machine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_machine_block" ADD CONSTRAINT "rad_machine_block_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "rad_booking"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_machine_block" ADD CONSTRAINT "rad_machine_block_downtime_id_fkey" FOREIGN KEY ("downtime_id") REFERENCES "rad_machine_downtime"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_report_draft" ADD CONSTRAINT "rad_report_draft_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "rad_booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_report_version" ADD CONSTRAINT "rad_report_version_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "rad_booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_critical_entry" ADD CONSTRAINT "rad_critical_entry_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "rad_booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_critical_entry" ADD CONSTRAINT "rad_critical_entry_report_version_id_fkey" FOREIGN KEY ("report_version_id") REFERENCES "rad_report_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rad_critical_entry" ADD CONSTRAINT "rad_critical_entry_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================
-- Slice 12: radiology. Hand-written rules for the tables above: shapes, audit, grants (nothing is deleted; masters,
-- report versions and the machine's blocks are insert-only or written only by triggers), the exclusion constraint that
-- forbids a double booking, and the guards. They raise HIS19 (bugs or attacks, as the API refuses each case first,
-- so a 500, logged). Each guard runs with search_path = pg_catalog, is not SECURITY DEFINER, and nobody may call it directly.
-- Hospital time is the literal zone 'Asia/Kolkata' (HOSPITAL_TIME_ZONE; hospital_today() uses it too).
-- =====================================================================

-- 1. Shapes.
-- Report text keeps its line breaks: as his_is_clean_text, with the line feed allowed (the API turns CRLF into LF and trims).
CREATE FUNCTION his_is_clean_report_text(t text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT t = '' OR public.his_is_clean_text(translate(t, E'\n', ' '))
$$;
REVOKE ALL ON FUNCTION his_is_clean_report_text(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION his_is_clean_report_text(text) TO his_app;

ALTER TABLE rad_machine
  ADD CONSTRAINT rad_machine_code_shape CHECK (code ~ '^[A-Z][A-Z0-9-]{1,11}$'),
  ADD CONSTRAINT rad_machine_name_clean CHECK (his_is_clean_text(name) AND char_length(name) BETWEEN 2 AND 60 AND name !~ '  '),
  ADD CONSTRAINT rad_machine_version CHECK (version >= 0);
ALTER TABLE rad_definition_version
  ADD CONSTRAINT rad_definition_version_no CHECK (version >= 1),
  ADD CONSTRAINT rad_definition_slot CHECK (slot_minutes BETWEEN 5 AND 240),
  ADD CONSTRAINT rad_definition_preparation CHECK (preparation IS NULL OR (his_is_clean_text(preparation) AND char_length(preparation) >= 3)),
  ADD CONSTRAINT rad_definition_note CHECK (note IS NULL OR (his_is_clean_text(note) AND char_length(note) >= 3)),
  ADD CONSTRAINT rad_definition_template CHECK (his_is_clean_report_text(template_technique) AND his_is_clean_report_text(template_findings) AND his_is_clean_report_text(template_impression));
ALTER TABLE rad_booking
  ADD CONSTRAINT rad_booking_accession_shape CHECK (accession ~ '^RD-[0-9]{4}-[0-9]{6}$'),
  ADD CONSTRAINT rad_booking_version CHECK (version >= 0),
  ADD CONSTRAINT rad_booking_slot CHECK (slot_minutes BETWEEN 5 AND 240 AND extract(epoch FROM (ends_at - starts_at)) = slot_minutes * 60),
  -- Booking hours apply to the start (08:00 to 19:59 hospital time); the study must end the same hospital day.
  ADD CONSTRAINT rad_booking_hours CHECK (date_part('hour', starts_at AT TIME ZONE 'Asia/Kolkata') BETWEEN 8 AND 19
    AND (ends_at AT TIME ZONE 'Asia/Kolkata') <= date_trunc('day', starts_at AT TIME ZONE 'Asia/Kolkata') + interval '1 day'),
  ADD CONSTRAINT rad_booking_cancel_reason CHECK (cancel_reason IS NULL OR (his_is_clean_text(cancel_reason) AND char_length(cancel_reason) BETWEEN 5 AND 200 AND cancel_reason !~ '  ')),
  ADD CONSTRAINT rad_booking_contrast_shape CHECK (
    (contrast_creatinine IS NULL AND contrast_creatinine_at IS NULL AND contrast_lab_result_id IS NULL AND contrast_report_version IS NULL)
    OR (contrast_creatinine IS NOT NULL AND contrast_creatinine_at IS NOT NULL AND contrast_lab_result_id IS NOT NULL AND contrast_report_version >= 1)),
  ADD CONSTRAINT rad_booking_state_shape CHECK (CASE status
    WHEN 'BOOKED' THEN id_checked_at IS NULL AND id_checked_by_id IS NULL AND consent_at IS NULL AND consent_by_id IS NULL
         AND started_at IS NULL AND started_by_id IS NULL AND finished_at IS NULL AND finished_by_id IS NULL
         AND cancelled_at IS NULL AND cancelled_by_id IS NULL AND cancel_reason IS NULL AND no_show_at IS NULL AND no_show_by_id IS NULL
         AND contrast_creatinine IS NULL
    WHEN 'CHECKED_IN' THEN id_checked_at IS NOT NULL AND id_checked_by_id IS NOT NULL AND (consent_at IS NULL) = (consent_by_id IS NULL)
         AND started_at IS NULL AND started_by_id IS NULL AND finished_at IS NULL AND finished_by_id IS NULL
         AND cancelled_at IS NULL AND cancelled_by_id IS NULL AND cancel_reason IS NULL AND no_show_at IS NULL AND no_show_by_id IS NULL
         AND contrast_creatinine IS NULL
    WHEN 'STARTED' THEN id_checked_at IS NOT NULL AND id_checked_by_id IS NOT NULL AND (consent_at IS NULL) = (consent_by_id IS NULL)
         AND started_at IS NOT NULL AND started_by_id IS NOT NULL AND finished_at IS NULL AND finished_by_id IS NULL
         AND cancelled_at IS NULL AND cancelled_by_id IS NULL AND cancel_reason IS NULL AND no_show_at IS NULL AND no_show_by_id IS NULL
    WHEN 'FINISHED' THEN id_checked_at IS NOT NULL AND id_checked_by_id IS NOT NULL AND (consent_at IS NULL) = (consent_by_id IS NULL)
         AND started_at IS NOT NULL AND started_by_id IS NOT NULL AND finished_at IS NOT NULL AND finished_by_id IS NOT NULL
         AND cancelled_at IS NULL AND cancelled_by_id IS NULL AND cancel_reason IS NULL AND no_show_at IS NULL AND no_show_by_id IS NULL
    WHEN 'CANCELLED' THEN cancelled_at IS NOT NULL AND cancelled_by_id IS NOT NULL AND cancel_reason IS NOT NULL
         AND (id_checked_at IS NULL) = (id_checked_by_id IS NULL) AND (consent_at IS NULL) = (consent_by_id IS NULL)
         AND started_at IS NULL AND started_by_id IS NULL AND finished_at IS NULL AND finished_by_id IS NULL
         AND no_show_at IS NULL AND no_show_by_id IS NULL AND contrast_creatinine IS NULL
    WHEN 'NO_SHOW' THEN no_show_at IS NOT NULL AND no_show_by_id IS NOT NULL
         AND (id_checked_at IS NULL) = (id_checked_by_id IS NULL) AND (consent_at IS NULL) = (consent_by_id IS NULL)
         AND started_at IS NULL AND started_by_id IS NULL AND finished_at IS NULL AND finished_by_id IS NULL
         AND cancelled_at IS NULL AND cancelled_by_id IS NULL AND cancel_reason IS NULL AND contrast_creatinine IS NULL
    ELSE false END);
ALTER TABLE rad_machine_downtime
  ADD CONSTRAINT rad_downtime_version CHECK (version >= 0),
  ADD CONSTRAINT rad_downtime_period CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '30 days'),
  ADD CONSTRAINT rad_downtime_reason CHECK (his_is_clean_text(reason) AND char_length(reason) BETWEEN 3 AND 200 AND reason !~ '  '),
  ADD CONSTRAINT rad_downtime_ended CHECK ((ended_at IS NULL) = (ended_by_id IS NULL));
ALTER TABLE rad_machine_block
  ADD CONSTRAINT rad_block_period CHECK (ends_at >= starts_at),
  ADD CONSTRAINT rad_block_kind_shape CHECK (CASE kind
    WHEN 'BOOKING' THEN booking_id IS NOT NULL AND downtime_id IS NULL
    WHEN 'DOWNTIME' THEN downtime_id IS NOT NULL AND booking_id IS NULL
    ELSE false END),
  -- No double booking: a machine's active blocks (live bookings and downtime) never overlap. The database says no (23P01).
  ADD CONSTRAINT rad_block_no_overlap EXCLUDE USING gist (machine_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (active);
ALTER TABLE rad_report_draft
  ADD CONSTRAINT rad_draft_version CHECK (version >= 0),
  ADD CONSTRAINT rad_draft_text CHECK (his_is_clean_report_text(technique) AND his_is_clean_report_text(findings) AND his_is_clean_report_text(impression));
ALTER TABLE rad_report_version
  ADD CONSTRAINT rad_report_version_no CHECK (version_no BETWEEN 1 AND 1000),
  ADD CONSTRAINT rad_report_version_reason CHECK (
    (version_no = 1 AND reason IS NULL)
    OR (version_no > 1 AND reason IS NOT NULL AND his_is_clean_text(reason) AND char_length(reason) BETWEEN 5 AND 200 AND reason !~ '  ')),
  ADD CONSTRAINT rad_report_version_text CHECK (
    his_is_clean_report_text(technique) AND his_is_clean_report_text(findings) AND his_is_clean_report_text(impression)
    AND technique <> '' AND findings <> '' AND impression <> ''),
  ADD CONSTRAINT rad_report_version_lengths CHECK (char_length(technique) <= 1000 AND char_length(findings) <= 8000 AND char_length(impression) <= 2000);
ALTER TABLE rad_critical_entry
  ADD CONSTRAINT rad_critical_closure_shape CHECK (CASE
    WHEN closed_at IS NULL THEN closed_by_id IS NULL AND closed_how IS NULL AND to_name IS NULL AND to_role IS NULL AND how IS NULL AND told_at IS NULL AND read_back IS NULL
    WHEN closed_how = 'COMMUNICATION' THEN closed_by_id IS NOT NULL AND to_name IS NOT NULL AND to_role IS NOT NULL AND how IS NOT NULL AND told_at IS NOT NULL AND read_back = true
         AND his_is_clean_text(to_name) AND char_length(to_name) BETWEEN 2 AND 80 AND his_is_clean_text(to_role) AND char_length(to_role) BETWEEN 2 AND 60
    WHEN closed_how = 'ACKNOWLEDGED' THEN closed_by_id IS NOT NULL AND to_name IS NULL AND to_role IS NULL AND how IS NULL AND told_at IS NULL AND read_back IS NULL
    ELSE false END);

-- 2. Audit and privileges. Nothing is deleted.
SELECT his_enable_audit('rad_machine', 'full');
SELECT his_enable_audit('rad_study_definition', 'full');
SELECT his_enable_audit('rad_definition_version', 'full');
SELECT his_enable_audit('rad_booking', 'full');
SELECT his_enable_audit('rad_machine_downtime', 'full');
SELECT his_enable_audit('rad_machine_block', 'full');
SELECT his_enable_audit('rad_report_draft', 'full');
SELECT his_enable_audit('rad_report_version', 'full');
SELECT his_enable_audit('rad_critical_entry', 'full');

REVOKE ALL ON rad_machine, rad_study_definition, rad_definition_version, rad_booking, rad_machine_downtime, rad_machine_block,
              rad_report_draft, rad_report_version, rad_critical_entry
  FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON rad_machine, rad_study_definition, rad_definition_version, rad_booking, rad_machine_downtime, rad_machine_block,
                        rad_report_draft, rad_report_version, rad_critical_entry TO his_app;
GRANT UPDATE (name, active, version) ON rad_machine TO his_app;
GRANT UPDATE (version, machine_id, starts_at, ends_at, status, cancel_reason, cancelled_at, cancelled_by_id, no_show_at, no_show_by_id,
              id_checked_at, id_checked_by_id, consent_at, consent_by_id, started_at, started_by_id, finished_at, finished_by_id,
              contrast_creatinine, contrast_creatinine_at, contrast_lab_result_id, contrast_report_version) ON rad_booking TO his_app;
GRANT UPDATE (version, ended_at, ended_by_id) ON rad_machine_downtime TO his_app;
GRANT UPDATE (machine_id, starts_at, ends_at, active) ON rad_machine_block TO his_app;
GRANT UPDATE (version, technique, findings, impression, critical) ON rad_report_draft TO his_app;
GRANT UPDATE (closed_at, closed_by_id, closed_how, to_name, to_role, how, told_at, read_back) ON rad_critical_entry TO his_app;
-- Reports: the machines and definitions, and the times of studies (machine hours); never a patient, a report or a critical entry.
GRANT SELECT ON rad_machine, rad_study_definition, rad_definition_version, rad_machine_downtime TO his_report;
GRANT SELECT (id, status, machine_id, slot_minutes, starts_at, ends_at, started_at, finished_at, created_at, created_by_id) ON rad_booking TO his_report;

-- 3. Is an ordered imaging study ready to be booked (spec R4)? An ORDERED item of a service that has a definition whose
-- charge has nothing left to pay: no unpaid cash charge above zero with something payable. A panel's, a free study's
-- and a charge exception's (no charge row) are ready.
CREATE FUNCTION rad_item_bookable(p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.clinical_order_item i JOIN public.rad_study_definition d ON d.service_id = i.service_id
                  WHERE i.id = p_item AND i.status = 'ORDERED')
     AND NOT EXISTS (
       SELECT 1 FROM public.charge c JOIN public.price_list pl ON pl.id = c.price_list_id
        WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = p_item AND c.entry_type = 'CHARGE'
          AND pl.payer_type = 'CASH' AND c.amount_paise > 0 AND public.charge_payable_paise(c.id) > 0
          AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id))
$$;
REVOKE ALL ON FUNCTION rad_item_bookable(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rad_item_bookable(uuid) TO his_app;

-- 4. The clinical question (HIS19): an imaging order item (a service of the Radiology department) carries one, 5 to 500
-- characters, in its note. A separate trigger, so the order guard is untouched.
CREATE FUNCTION clinical_order_item_imaging_question() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.billable_service s JOIN public.department d ON d.id = s.department_id
              WHERE s.id = NEW.service_id AND d.code = 'RADIOLOGY')
     AND (NEW.note IS NULL OR char_length(btrim(NEW.note)) < 5 OR char_length(NEW.note) > 500) THEN
    RAISE EXCEPTION 'an imaging order needs its clinical question (5 to 500 characters)' USING ERRCODE = 'HIS19';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clinical_order_item_imaging_question() FROM PUBLIC;
CREATE TRIGGER clinical_order_item_imaging_question BEFORE INSERT ON clinical_order_item
  FOR EACH ROW EXECUTE FUNCTION clinical_order_item_imaging_question();

-- 5. Masters (HIS19): insert only. A study definition is of an INVESTIGATION service of the RADIOLOGY department, and
-- never changes; a version is the definition's next number, starts PROVISIONAL and is frozen.
CREATE FUNCTION rad_study_definition_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a study definition never changes: its settings are versioned sets' USING ERRCODE = 'HIS19';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.billable_service s JOIN public.department d ON d.id = s.department_id
                  WHERE s.id = NEW.service_id AND s.category = 'INVESTIGATION' AND d.code = 'RADIOLOGY') THEN
    RAISE EXCEPTION 'a study is defined for an investigation of the Radiology department' USING ERRCODE = 'HIS19';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rad_study_definition_guard() FROM PUBLIC;
CREATE TRIGGER rad_study_definition_guard BEFORE INSERT OR UPDATE ON rad_study_definition
  FOR EACH ROW EXECUTE FUNCTION rad_study_definition_guard();

CREATE FUNCTION rad_definition_version_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a study definition version is frozen: write a new version' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.status <> 'PROVISIONAL' THEN
    RAISE EXCEPTION 'a new study definition version starts PROVISIONAL' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.version <> coalesce((SELECT max(v.version) FROM public.rad_definition_version v WHERE v.definition_id = NEW.definition_id), 0) + 1 THEN
    RAISE EXCEPTION 'a study definition version is the next number' USING ERRCODE = 'HIS19';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rad_definition_version_guard() FROM PUBLIC;
CREATE TRIGGER rad_definition_version_guard BEFORE INSERT OR UPDATE ON rad_definition_version
  FOR EACH ROW EXECUTE FUNCTION rad_definition_version_guard();

-- 6. Machines (HIS19): a new machine is version 0; later only the name and the active flag change, one version at a time.
CREATE FUNCTION rad_machine_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 0 THEN
      RAISE EXCEPTION 'a new machine is version 0' USING ERRCODE = 'HIS19';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.code, NEW.modality, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.code, OLD.modality, OLD.created_at) THEN
    RAISE EXCEPTION 'a machine''s code and modality never change' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a machine moves its version by one' USING ERRCODE = 'HIS19';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rad_machine_guard() FROM PUBLIC;
CREATE TRIGGER rad_machine_guard BEFORE INSERT OR UPDATE ON rad_machine
  FOR EACH ROW EXECUTE FUNCTION rad_machine_guard();

-- 7. Downtime (HIS19): a new period is version 0 and open; later only ending it early (a period that has not ended),
-- once, by the acting user at now().
CREATE FUNCTION rad_machine_downtime_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 0 OR NEW.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'new downtime is version 0 and not ended' USING ERRCODE = 'HIS19';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.machine_id, NEW.starts_at, NEW.ends_at, NEW.reason, NEW.created_at) IS DISTINCT FROM
     (OLD.id, OLD.machine_id, OLD.starts_at, OLD.ends_at, OLD.reason, OLD.created_at) THEN
    RAISE EXCEPTION 'what downtime is never changes' USING ERRCODE = 'HIS19';
  END IF;
  IF OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL OR OLD.ends_at <= now() THEN
    RAISE EXCEPTION 'downtime is ended once, before its end' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of downtime moves its version by one' USING ERRCODE = 'HIS19';
  END IF;
  NEW.ended_at := now();
  NEW.ended_by_id := public.his_current_user_id();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rad_machine_downtime_guard() FROM PUBLIC;
CREATE TRIGGER rad_machine_downtime_guard BEFORE INSERT OR UPDATE ON rad_machine_downtime
  FOR EACH ROW EXECUTE FUNCTION rad_machine_downtime_guard();

-- 8. The machine's blocks (HIS19). Written only from inside the triggers below (trigger depth 2), and always equal to
-- the booking or downtime they stand for.
CREATE FUNCTION rad_machine_block_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'a machine''s time is blocked only by its bookings and downtime' USING ERRCODE = 'HIS19';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.id, NEW.kind, NEW.booking_id, NEW.downtime_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.kind, OLD.booking_id, OLD.downtime_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what a block stands for never changes' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.kind = 'BOOKING' THEN
    IF NOT EXISTS (SELECT 1 FROM public.rad_booking b WHERE b.id = NEW.booking_id AND b.machine_id = NEW.machine_id AND b.starts_at = NEW.starts_at AND b.ends_at = NEW.ends_at) THEN
      RAISE EXCEPTION 'a booking''s block is its machine and its time' USING ERRCODE = 'HIS19';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM public.rad_machine_downtime d WHERE d.id = NEW.downtime_id AND d.machine_id = NEW.machine_id AND d.starts_at = NEW.starts_at AND NEW.ends_at <= d.ends_at) THEN
    RAISE EXCEPTION 'a downtime''s block is its machine and its period' USING ERRCODE = 'HIS19';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rad_machine_block_guard() FROM PUBLIC;
CREATE TRIGGER rad_machine_block_guard BEFORE INSERT OR UPDATE ON rad_machine_block
  FOR EACH ROW EXECUTE FUNCTION rad_machine_block_guard();

CREATE FUNCTION rad_booking_block_sync() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.rad_machine_block (machine_id, kind, booking_id, starts_at, ends_at, active)
    VALUES (NEW.machine_id, 'BOOKING', NEW.id, NEW.starts_at, NEW.ends_at, true);
  ELSE
    UPDATE public.rad_machine_block SET machine_id = NEW.machine_id, starts_at = NEW.starts_at, ends_at = NEW.ends_at,
           active = NEW.status IN ('BOOKED', 'CHECKED_IN', 'STARTED', 'FINISHED')
     WHERE booking_id = NEW.id;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION rad_booking_block_sync() FROM PUBLIC;
CREATE TRIGGER rad_booking_block_sync AFTER INSERT OR UPDATE ON rad_booking
  FOR EACH ROW EXECUTE FUNCTION rad_booking_block_sync();

CREATE FUNCTION rad_downtime_block_sync() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.rad_machine_block (machine_id, kind, downtime_id, starts_at, ends_at, active)
    VALUES (NEW.machine_id, 'DOWNTIME', NEW.id, NEW.starts_at, NEW.ends_at, true);
  ELSE
    UPDATE public.rad_machine_block SET ends_at = greatest(NEW.starts_at, least(NEW.ends_at, NEW.ended_at)), active = NEW.ended_at > NEW.starts_at
     WHERE downtime_id = NEW.id;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION rad_downtime_block_sync() FROM PUBLIC;
CREATE TRIGGER rad_downtime_block_sync AFTER INSERT OR UPDATE ON rad_machine_downtime
  FOR EACH ROW EXECUTE FUNCTION rad_downtime_block_sync();

-- A booking always has its block (written in the transaction that writes it).
CREATE FUNCTION rad_booking_has_block() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.rad_machine_block k WHERE k.booking_id = NEW.id) THEN
    RAISE EXCEPTION 'a booking has its block' USING ERRCODE = 'HIS19';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION rad_booking_has_block() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER rad_booking_has_block AFTER INSERT ON rad_booking
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION rad_booking_has_block();

-- 9. The booking, which is the study (HIS19).
-- INSERT: BOOKED, version 0, of an ORDERED imaging item of the visit's patient (paid, or owing nothing) with the item's
-- definition's newest version, on an active machine of the definition's modality, the number a value of the gap-free
-- accession counter.
-- UPDATE: what it is never changes; one version at a time. BOOKED -> CHECKED_IN (the identity was confirmed: stamped),
-- CHECKED_IN -> STARTED (the order still stands; a contrast study has consent and a creatinine from the released lab
-- report, at or below 1.5 mg/dL, within 30 hospital days), STARTED -> FINISHED, BOOKED or CHECKED_IN -> CANCELLED (a
-- reason) or NO_SHOW (after its end time). Without a change of status: a move to another time or machine (BOOKED or
-- CHECKED_IN) or the contrast consent (CHECKED_IN, a contrast study, once). The people and times are the acting user and now().
CREATE FUNCTION rad_booking_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  me uuid := public.his_current_user_id();
  i record;
  dv record;
  m record;
  counter_value bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 0 OR NEW.status <> 'BOOKED' THEN
      RAISE EXCEPTION 'a new booking is BOOKED, version 0' USING ERRCODE = 'HIS19';
    END IF;
    SELECT it.encounter_id, it.patient_id, it.service_id INTO i FROM public.clinical_order_item it WHERE it.id = NEW.order_item_id;
    IF NOT FOUND OR i.encounter_id <> NEW.encounter_id OR i.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a booking is of an order item of its visit and patient' USING ERRCODE = 'HIS19';
    END IF;
    IF NOT public.rad_item_bookable(NEW.order_item_id) THEN
      RAISE EXCEPTION 'a study is booked only while it is ordered and paid for (or owes nothing)' USING ERRCODE = 'HIS19';
    END IF;
    SELECT d.modality, v.slot_minutes, v.version, (SELECT max(x.version) FROM public.rad_definition_version x WHERE x.definition_id = d.id) AS newest INTO dv
      FROM public.rad_definition_version v JOIN public.rad_study_definition d ON d.id = v.definition_id
     WHERE v.id = NEW.definition_version_id AND d.service_id = i.service_id;
    IF NOT FOUND OR dv.version <> dv.newest OR dv.slot_minutes <> NEW.slot_minutes THEN
      RAISE EXCEPTION 'a booking takes the study''s newest definition and its slot length' USING ERRCODE = 'HIS19';
    END IF;
    SELECT k.modality, k.active INTO m FROM public.rad_machine k WHERE k.id = NEW.machine_id;
    IF NOT FOUND OR NOT m.active OR m.modality <> dv.modality THEN
      RAISE EXCEPTION 'a study is booked on an active machine of its modality' USING ERRCODE = 'HIS19';
    END IF;
    SELECT c.last_value INTO counter_value FROM public.number_series_counter c
     WHERE c.series = 'radiology.accession' AND c.period = substring(NEW.accession from 4 for 4);
    IF NOT FOUND OR substring(NEW.accession from 9 for 6)::bigint NOT BETWEEN 1 AND counter_value THEN
      RAISE EXCEPTION 'an accession number is a value of the gap-free accession counter' USING ERRCODE = 'HIS19';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.accession, NEW.order_item_id, NEW.encounter_id, NEW.patient_id, NEW.definition_version_id, NEW.slot_minutes, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.accession, OLD.order_item_id, OLD.encounter_id, OLD.patient_id, OLD.definition_version_id, OLD.slot_minutes, OLD.created_at) THEN
    RAISE EXCEPTION 'what a booking is never changes' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a booking moves its version by one' USING ERRCODE = 'HIS19';
  END IF;

  IF NEW.status = OLD.status THEN
    IF (NEW.machine_id, NEW.starts_at, NEW.ends_at) IS DISTINCT FROM (OLD.machine_id, OLD.starts_at, OLD.ends_at) THEN
      -- A move.
      IF OLD.status NOT IN ('BOOKED', 'CHECKED_IN') THEN
        RAISE EXCEPTION 'a study that has started or ended is not moved' USING ERRCODE = 'HIS19';
      END IF;
      IF NEW.machine_id <> OLD.machine_id THEN
        SELECT k.modality, k.active INTO m FROM public.rad_machine k WHERE k.id = NEW.machine_id;
        IF NOT FOUND OR NOT m.active OR m.modality <> (SELECT k.modality FROM public.rad_machine k WHERE k.id = OLD.machine_id) THEN
          RAISE EXCEPTION 'a study moves to an active machine of its modality' USING ERRCODE = 'HIS19';
        END IF;
      END IF;
      IF (NEW.consent_at, NEW.id_checked_at) IS DISTINCT FROM (OLD.consent_at, OLD.id_checked_at) THEN
        RAISE EXCEPTION 'a move changes nothing else' USING ERRCODE = 'HIS19';
      END IF;
    ELSIF NEW.consent_at IS NOT NULL AND OLD.consent_at IS NULL THEN
      -- The contrast consent.
      IF OLD.status <> 'CHECKED_IN' OR NOT EXISTS (SELECT 1 FROM public.rad_definition_version v WHERE v.id = OLD.definition_version_id AND v.uses_contrast) THEN
        RAISE EXCEPTION 'contrast consent is recorded at check-in, for a contrast study' USING ERRCODE = 'HIS19';
      END IF;
      NEW.consent_at := now();
      NEW.consent_by_id := me;
    ELSE
      RAISE EXCEPTION 'this change of a booking is not allowed' USING ERRCODE = 'HIS19';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'BOOKED' AND NEW.status = 'CHECKED_IN' THEN
    NEW.id_checked_at := now();
    NEW.id_checked_by_id := me;
  ELSIF OLD.status = 'CHECKED_IN' AND NEW.status = 'STARTED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.clinical_order_item it WHERE it.id = OLD.order_item_id AND it.status = 'ORDERED') THEN
      RAISE EXCEPTION 'a cancelled order is not performed' USING ERRCODE = 'HIS19';
    END IF;
    IF EXISTS (SELECT 1 FROM public.rad_definition_version v WHERE v.id = OLD.definition_version_id AND v.uses_contrast) THEN
      IF OLD.consent_at IS NULL OR NEW.contrast_creatinine IS NULL THEN
        RAISE EXCEPTION 'a contrast study starts with the consent recorded and a creatinine' USING ERRCODE = 'HIS19';
      END IF;
      IF NEW.contrast_creatinine > 1.5
         OR public.hospital_today() - (NEW.contrast_creatinine_at AT TIME ZONE 'Asia/Kolkata')::date NOT BETWEEN 0 AND 30
         OR NOT EXISTS (
           SELECT 1 FROM public.lab_report_version v
             JOIN public.lab_result r ON r.id = v.result_id
             JOIN public.lab_report_value rv ON rv.report_id = v.id
             JOIN public.lab_test_parameter p ON p.id = rv.parameter_id
            WHERE r.id = NEW.contrast_lab_result_id AND r.patient_id = NEW.patient_id AND r.status = 'RELEASED'
              AND v.version_no = NEW.contrast_report_version AND v.version_no = r.report_version
              AND p.code = 'CREAT' AND rv.value_num = NEW.contrast_creatinine AND v.released_at = NEW.contrast_creatinine_at) THEN
        RAISE EXCEPTION 'a contrast study starts with a released creatinine of at most 1.5 mg/dL from the last 30 days' USING ERRCODE = 'HIS19';
      END IF;
    ELSIF NEW.contrast_creatinine IS NOT NULL THEN
      RAISE EXCEPTION 'only a contrast study stores a creatinine' USING ERRCODE = 'HIS19';
    END IF;
    NEW.started_at := now();
    NEW.started_by_id := me;
  ELSIF OLD.status = 'STARTED' AND NEW.status = 'FINISHED' THEN
    NEW.finished_at := now();
    NEW.finished_by_id := me;
  ELSIF OLD.status IN ('BOOKED', 'CHECKED_IN') AND NEW.status = 'CANCELLED' THEN
    NEW.cancelled_at := now();
    NEW.cancelled_by_id := me;
  ELSIF OLD.status IN ('BOOKED', 'CHECKED_IN') AND NEW.status = 'NO_SHOW' THEN
    IF now() < OLD.ends_at THEN
      RAISE EXCEPTION 'a study is marked as not come after its end time' USING ERRCODE = 'HIS19';
    END IF;
    NEW.no_show_at := now();
    NEW.no_show_by_id := me;
  ELSE
    RAISE EXCEPTION 'a booking moves only BOOKED -> CHECKED_IN -> STARTED -> FINISHED, or to CANCELLED or NO_SHOW before it starts' USING ERRCODE = 'HIS19';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rad_booking_guard() FROM PUBLIC;
CREATE TRIGGER rad_booking_guard BEFORE INSERT OR UPDATE ON rad_booking
  FOR EACH ROW EXECUTE FUNCTION rad_booking_guard();

-- 10. The report draft (HIS19): of a FINISHED study, version 0; edited one version at a time until a report is released.
CREATE FUNCTION rad_report_draft_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 0 THEN
      RAISE EXCEPTION 'a new draft is version 0' USING ERRCODE = 'HIS19';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.rad_booking b WHERE b.id = NEW.booking_id AND b.status = 'FINISHED') THEN
      RAISE EXCEPTION 'a report is drafted for a finished study' USING ERRCODE = 'HIS19';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.booking_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.booking_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what a draft is never changes' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a draft moves its version by one' USING ERRCODE = 'HIS19';
  END IF;
  IF EXISTS (SELECT 1 FROM public.rad_report_version v WHERE v.booking_id = OLD.booking_id) THEN
    RAISE EXCEPTION 'a released report is frozen: amend it with a new version' USING ERRCODE = 'HIS19';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rad_report_draft_guard() FROM PUBLIC;
CREATE TRIGGER rad_report_draft_guard BEFORE INSERT OR UPDATE ON rad_report_draft
  FOR EACH ROW EXECUTE FUNCTION rad_report_draft_guard();

-- 11. Report versions (HIS19): insert only, never changed or deleted. Of a FINISHED study, the next number. Version 1
-- is the release: it carries exactly the draft's text and critical mark. A later one is an amendment (a reason, in the
-- CHECK). The writer is the acting user; the database stamps the time.
CREATE FUNCTION rad_report_version_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  d record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a report version never changes: amend it with a new version' USING ERRCODE = 'HIS19';
  END IF;
  PERFORM 1 FROM public.rad_booking b WHERE b.id = NEW.booking_id AND b.status = 'FINISHED' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a report is released for a finished study' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.version_no <> coalesce((SELECT max(v.version_no) FROM public.rad_report_version v WHERE v.booking_id = NEW.booking_id), 0) + 1 THEN
    RAISE EXCEPTION 'a report version is the next number' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.released_by_id <> public.his_current_user_id() THEN
    RAISE EXCEPTION 'a report version names the acting user as its releaser' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.version_no = 1 THEN
    SELECT x.technique, x.findings, x.impression, x.critical INTO d FROM public.rad_report_draft x WHERE x.booking_id = NEW.booking_id FOR SHARE;
    IF NOT FOUND OR (d.technique, d.findings, d.impression, d.critical) IS DISTINCT FROM (NEW.technique, NEW.findings, NEW.impression, NEW.critical) THEN
      RAISE EXCEPTION 'version 1 is exactly the verified draft' USING ERRCODE = 'HIS19';
    END IF;
  END IF;
  NEW.released_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rad_report_version_guard() FROM PUBLIC;
CREATE TRIGGER rad_report_version_guard BEFORE INSERT OR UPDATE ON rad_report_version
  FOR EACH ROW EXECUTE FUNCTION rad_report_version_guard();

-- 12. Critical findings (HIS19). INSERT: open, for a released report marked critical (its newest version), of its visit
-- and patient, for the visit's doctor and the report's releaser. UPDATE: only the closing, once: by a named recipient
-- (a name, a role, how, when, with a read-back) or by the ordering doctor's acknowledgement; the closer is the acting
-- user and the time the database's now(). A told_at the writer left empty is now(); it is never before the entry opened.
CREATE FUNCTION rad_critical_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r record;
  enc record;
  me uuid := public.his_current_user_id();
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT v.booking_id, v.critical, v.released_by_id, b.encounter_id, b.patient_id,
           (SELECT max(x.version_no) FROM public.rad_report_version x WHERE x.booking_id = v.booking_id) = v.version_no AS newest INTO r
      FROM public.rad_report_version v JOIN public.rad_booking b ON b.id = v.booking_id WHERE v.id = NEW.report_version_id;
    IF NOT FOUND OR NOT r.critical OR NOT r.newest OR r.booking_id <> NEW.booking_id OR r.encounter_id <> NEW.encounter_id
       OR r.patient_id <> NEW.patient_id OR r.released_by_id <> NEW.released_by_id THEN
      RAISE EXCEPTION 'a critical finding is of a released report marked critical, with its study, visit, patient and releaser' USING ERRCODE = 'HIS19';
    END IF;
    SELECT e.doctor_staff_id INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF NOT FOUND OR enc.doctor_staff_id <> NEW.ordering_doctor_staff_id THEN
      RAISE EXCEPTION 'a critical finding names the visit''s doctor' USING ERRCODE = 'HIS19';
    END IF;
    IF NEW.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a critical finding opens open' USING ERRCODE = 'HIS19';
    END IF;
    NEW.opened_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.booking_id, NEW.report_version_id, NEW.encounter_id, NEW.patient_id, NEW.ordering_doctor_staff_id, NEW.released_by_id, NEW.opened_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.booking_id, OLD.report_version_id, OLD.encounter_id, OLD.patient_id, OLD.ordering_doctor_staff_id, OLD.released_by_id, OLD.opened_at, OLD.created_at) THEN
    RAISE EXCEPTION 'what a critical finding is never changes' USING ERRCODE = 'HIS19';
  END IF;
  IF OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a closed critical finding never changes' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.closed_how IS NULL THEN
    RAISE EXCEPTION 'a critical finding is closed with a named recipient' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.closed_how = 'COMMUNICATION' THEN
    IF NEW.to_name IS NULL OR NEW.to_role IS NULL OR NEW.how IS NULL OR NEW.read_back IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'a critical finding is closed with a named recipient: a name, a role, how, and a read-back' USING ERRCODE = 'HIS19';
    END IF;
    NEW.told_at := coalesce(NEW.told_at, now());
    IF NEW.told_at < OLD.opened_at THEN
      RAISE EXCEPTION 'the recipient cannot have been told before the critical finding opened' USING ERRCODE = 'HIS19';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.app_user u WHERE u.id = me AND u.staff_id = OLD.ordering_doctor_staff_id) THEN
      RAISE EXCEPTION 'only the ordering doctor acknowledges a critical finding' USING ERRCODE = 'HIS19';
    END IF;
  END IF;
  NEW.closed_at := now();
  NEW.closed_by_id := me;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rad_critical_entry_guard() FROM PUBLIC;
CREATE TRIGGER rad_critical_entry_guard BEFORE INSERT OR UPDATE ON rad_critical_entry
  FOR EACH ROW EXECUTE FUNCTION rad_critical_entry_guard();

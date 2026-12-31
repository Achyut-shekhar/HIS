-- Slice 22 (OT booking and the OT day), part 1: item kinds on the stock item master, the theatres, bookings, the pre-anaesthetic check and the
-- procedure consent (docs/decisions/0026-ot.md, O2 to O4). New guard SQLSTATE HIS30.
-- Part 1 of the slice only writes the prescription-side and booking-side rules; the case, checklist, records and item-use tables follow in
-- later migrations (stamps 20261219220000 and after) and re-create ot_booking_guard from this definition.

-- DropForeignKey
ALTER TABLE "drug_item" DROP CONSTRAINT "drug_item_generic_id_fkey";

-- AlterTable
ALTER TABLE "drug_item" ADD COLUMN     "kind" VARCHAR(10) NOT NULL DEFAULT 'DRUG',
ADD COLUMN     "serial_tracked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "unit_word" VARCHAR(20),
ALTER COLUMN "generic_id" DROP NOT NULL,
ALTER COLUMN "form" DROP NOT NULL,
ALTER COLUMN "strength" DROP NOT NULL,
ALTER COLUMN "dose_unit" DROP NOT NULL,
ALTER COLUMN "default_route" DROP NOT NULL;

-- CreateTable
CREATE TABLE "ot_theatre" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "unit_id" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ot_theatre_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ot_booking" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "procedure_service_id" UUID NOT NULL,
    "procedure_text" VARCHAR(200) NOT NULL,
    "side" VARCHAR(14) NOT NULL,
    "surgeon_staff_id" UUID NOT NULL,
    "assistant_text" VARCHAR(200),
    "anaesthetist_staff_id" UUID,
    "planned_anaesthesia" VARCHAR(16),
    "theatre_id" UUID NOT NULL,
    "start_at" TIMESTAMPTZ(6) NOT NULL,
    "duration_min" INTEGER NOT NULL,
    "end_at" TIMESTAMPTZ(6) NOT NULL,
    "implants_note" VARCHAR(300),
    "notes" VARCHAR(300),
    "status" VARCHAR(12) NOT NULL DEFAULT 'BOOKED',
    "cancel_reason" VARCHAR(200),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "reschedule_reason" VARCHAR(200),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ot_booking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ot_booking_implant" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ot_booking_implant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ot_pac" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "asa_class" VARCHAR(3) NOT NULL,
    "emergency" BOOLEAN NOT NULL,
    "mallampati" SMALLINT NOT NULL,
    "airway_notes" VARCHAR(300),
    "history" VARCHAR(1000) NOT NULL,
    "investigations" VARCHAR(500),
    "fitness" VARCHAR(20) NOT NULL,
    "conditions" VARCHAR(500),
    "fasting_advice" VARCHAR(200),
    "planned_anaesthesia" VARCHAR(16) NOT NULL,
    "signed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ot_pac_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ot_procedure_consent" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "form_no" VARCHAR(30) NOT NULL,
    "signer_kind" VARCHAR(10) NOT NULL,
    "signer_name" VARCHAR(100),
    "signer_relationship" VARCHAR(40),
    "signer_phone" CHAR(10),
    "language" VARCHAR(10) NOT NULL,
    "signed_at" TIMESTAMPTZ(6) NOT NULL,
    "anaesthesia_included" BOOLEAN NOT NULL,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ot_procedure_consent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ot_theatre_code_key" ON "ot_theatre"("code");

-- CreateIndex
CREATE INDEX "ot_booking_admission_id_start_at_idx" ON "ot_booking"("admission_id", "start_at");

-- CreateIndex
CREATE INDEX "ot_booking_theatre_id_start_at_idx" ON "ot_booking"("theatre_id", "start_at");

-- CreateIndex
CREATE INDEX "ot_booking_patient_id_idx" ON "ot_booking"("patient_id");

-- CreateIndex
CREATE INDEX "ot_booking_status_start_at_idx" ON "ot_booking"("status", "start_at");

-- CreateIndex
CREATE UNIQUE INDEX "ot_booking_implant_booking_id_item_id_key" ON "ot_booking_implant"("booking_id", "item_id");

-- CreateIndex
CREATE UNIQUE INDEX "ot_pac_booking_id_version_key" ON "ot_pac"("booking_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ot_procedure_consent_one_live" ON "ot_procedure_consent"("booking_id") WHERE (voided_at IS NULL);

-- AddForeignKey
ALTER TABLE "ot_theatre" ADD CONSTRAINT "ot_theatre_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_booking" ADD CONSTRAINT "ot_booking_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_booking" ADD CONSTRAINT "ot_booking_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_booking" ADD CONSTRAINT "ot_booking_procedure_service_id_fkey" FOREIGN KEY ("procedure_service_id") REFERENCES "billable_service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_booking" ADD CONSTRAINT "ot_booking_surgeon_staff_id_fkey" FOREIGN KEY ("surgeon_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_booking" ADD CONSTRAINT "ot_booking_anaesthetist_staff_id_fkey" FOREIGN KEY ("anaesthetist_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_booking" ADD CONSTRAINT "ot_booking_theatre_id_fkey" FOREIGN KEY ("theatre_id") REFERENCES "ot_theatre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_booking_implant" ADD CONSTRAINT "ot_booking_implant_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "ot_booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_booking_implant" ADD CONSTRAINT "ot_booking_implant_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "drug_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_pac" ADD CONSTRAINT "ot_pac_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "ot_booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_procedure_consent" ADD CONSTRAINT "ot_procedure_consent_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "ot_booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drug_item" ADD CONSTRAINT "drug_item_generic_id_fkey" FOREIGN KEY ("generic_id") REFERENCES "drug_generic"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- =====================================================================
-- 1. Item kinds (O2): drug_item keeps its name. A CONSUMABLE or IMPLANT has no generic and no dose fields, a name (brand_name) and a unit word.
-- =====================================================================
ALTER TABLE drug_item
  ADD CONSTRAINT drug_item_kind_values CHECK (kind IN ('DRUG', 'CONSUMABLE', 'IMPLANT')),
  ADD CONSTRAINT drug_item_unit_word_shape CHECK (unit_word IS NULL OR unit_word ~ '^[A-Za-z][A-Za-z ]{0,18}[A-Za-z]$'),
  ADD CONSTRAINT drug_item_kind_shape CHECK (
    CASE kind
      WHEN 'DRUG' THEN generic_id IS NOT NULL AND form IS NOT NULL AND strength IS NOT NULL AND dose_unit IS NOT NULL AND default_route IS NOT NULL
                        AND unit_word IS NULL AND NOT serial_tracked
      ELSE generic_id IS NULL AND form IS NULL AND strength IS NULL AND dose_unit IS NULL AND default_route IS NULL AND schedule = 'NONE'
           AND brand_name IS NOT NULL AND char_length(brand_name) >= 3 AND unit_word IS NOT NULL AND serial_tracked = (kind = 'IMPLANT')
    END);

-- A drug-only table takes no other kind of item, in the database as in the API (HIS30). The new triggers sort before each table's own guard.
CREATE FUNCTION prescription_line_drug_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.drug_item i WHERE i.id = NEW.item_id AND i.kind = 'DRUG') THEN
    RAISE EXCEPTION 'only a drug is prescribed: this item is a consumable or an implant' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION prescription_line_drug_only() FROM PUBLIC;
CREATE TRIGGER prescription_line_drug_only BEFORE INSERT ON prescription_line FOR EACH ROW EXECUTE FUNCTION prescription_line_drug_only();

CREATE FUNCTION dispense_line_drug_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.drug_item i WHERE i.id = NEW.item_id AND i.kind = 'DRUG') THEN
    RAISE EXCEPTION 'only a drug is dispensed here: this item is a consumable or an implant' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION dispense_line_drug_only() FROM PUBLIC;
CREATE TRIGGER dispense_line_drug_only BEFORE INSERT ON dispense_line FOR EACH ROW EXECUTE FUNCTION dispense_line_drug_only();

CREATE FUNCTION ip_med_order_drug_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.drug_item i WHERE i.id = NEW.item_id AND i.kind = 'DRUG') THEN
    RAISE EXCEPTION 'only a drug is ordered: this item is a consumable or an implant' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_med_order_drug_only() FROM PUBLIC;
CREATE TRIGGER ip_med_order_drug_only BEFORE INSERT ON ip_med_order FOR EACH ROW EXECUTE FUNCTION ip_med_order_drug_only();

CREATE FUNCTION ip_dispense_line_drug_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.drug_item i WHERE i.id = NEW.item_id AND i.kind = 'DRUG') THEN
    RAISE EXCEPTION 'only a drug is dispensed to a ward: this item is a consumable or an implant' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_dispense_line_drug_only() FROM PUBLIC;
CREATE TRIGGER ip_dispense_line_drug_only BEFORE INSERT ON ip_dispense_line FOR EACH ROW EXECUTE FUNCTION ip_dispense_line_drug_only();

-- The formulary change kind's new ops (pharmacy.formulary_change): a consumable or an implant is added and changed through the same approval.
ALTER TABLE master_change DROP CONSTRAINT master_change_kind_op;
ALTER TABLE master_change ADD CONSTRAINT master_change_kind_op CHECK (
  (kind = 'pharmacy.formulary_change' AND op IN ('GENERIC_CREATE', 'GENERIC_UPDATE', 'ITEM_CREATE', 'ITEM_UPDATE', 'STOCK_ITEM_CREATE', 'STOCK_ITEM_UPDATE', 'DOSE_RULES', 'VENDOR_CREATE', 'VENDOR_UPDATE'))
  OR (kind = 'lab.test_setup_change' AND op IN ('DEFINITION_CREATE', 'DEFINITION_UPDATE', 'RANGE_SET'))
  OR (kind = 'radiology.study_setup_change' AND op IN ('DEFINITION_CREATE', 'VERSION'))
  OR (kind = 'inpatient.bed_setup' AND op IN ('WARD_CREATE', 'WARD_RENAME', 'WARD_SET_ACTIVE', 'BEDS_ADD', 'BED_CLASS_CHANGE', 'BED_SET_ACTIVE'))
  OR (kind = 'inpatient.money_setup' AND op IN ('CLASS_UPDATE', 'DEPOSIT_RULE')));

-- =====================================================================
-- 2. Theatres (O2): of a unit of kind OT; seeded by IT, only active changes afterwards.
-- =====================================================================
ALTER TABLE ot_theatre
  ADD CONSTRAINT ot_theatre_shape CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{1,19}$' AND his_is_clean_text(name) AND char_length(name) >= 2 AND name !~ '  ');

CREATE FUNCTION ot_theatre_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.code, NEW.name, NEW.unit_id) IS DISTINCT FROM (OLD.id, OLD.code, OLD.name, OLD.unit_id) THEN
      RAISE EXCEPTION 'a theatre''s code, name and unit never change' USING ERRCODE = 'HIS30';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.unit u WHERE u.id = NEW.unit_id AND u.kind = 'OT') THEN
    RAISE EXCEPTION 'a theatre belongs to a unit of kind OT' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_theatre_guard() FROM PUBLIC;
CREATE TRIGGER ot_theatre_guard BEFORE INSERT OR UPDATE ON ot_theatre FOR EACH ROW EXECUTE FUNCTION ot_theatre_guard();

-- =====================================================================
-- 3. The booking (O3)
-- =====================================================================
ALTER TABLE ot_booking
  ADD CONSTRAINT ot_booking_shape CHECK (
    side IN ('LEFT', 'RIGHT', 'BILATERAL', 'NOT_APPLICABLE')
    AND status IN ('BOOKED', 'CONFIRMED', 'IN_PROGRESS', 'CLOSED', 'CANCELLED')
    AND duration_min BETWEEN 15 AND 720
    AND end_at = start_at + duration_min * interval '1 minute'
    AND version >= 0
    AND his_is_clean_text(procedure_text) AND char_length(procedure_text) >= 3 AND procedure_text !~ '  '
    AND (assistant_text IS NULL OR (his_is_clean_text(assistant_text) AND char_length(assistant_text) >= 2))
    AND (implants_note IS NULL OR (his_is_clean_text(implants_note) AND char_length(implants_note) >= 2))
    AND (notes IS NULL OR (his_is_clean_text(notes) AND char_length(notes) >= 2))
    AND (planned_anaesthesia IS NULL OR planned_anaesthesia IN ('GENERAL', 'SPINAL', 'EPIDURAL', 'REGIONAL_BLOCK', 'LOCAL', 'SEDATION'))
    AND (reschedule_reason IS NULL OR (his_is_clean_text(reschedule_reason) AND char_length(reschedule_reason) >= 3))
    AND ((status = 'CANCELLED') = (cancel_reason IS NOT NULL AND cancelled_at IS NOT NULL AND cancelled_by_id IS NOT NULL))
    AND (cancel_reason IS NULL OR (his_is_clean_text(cancel_reason) AND char_length(cancel_reason) >= 3)));
-- No two active bookings overlap in one theatre: the end is exclusive. Two racing inserts: one waits for the other and then fails (23P01).
ALTER TABLE ot_booking ADD CONSTRAINT ot_booking_no_overlap
  EXCLUDE USING gist (theatre_id WITH =, tstzrange(start_at, end_at, '[)') WITH &&) WHERE (status IN ('BOOKED', 'CONFIRMED', 'IN_PROGRESS'));

CREATE FUNCTION ot_booking_guard() RETURNS trigger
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

  IF NEW.status = 'IN_PROGRESS' AND OLD.status <> 'IN_PROGRESS' THEN
    IF NOT EXISTS (SELECT 1 FROM public.admission a WHERE a.id = NEW.admission_id AND a.status = 'IN_WARD') THEN
      RAISE EXCEPTION 'an operation starts only while the patient is in the ward' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT public.ipd_unit_may(th.unit_id, uid, 'ot.case.run') THEN
      RAISE EXCEPTION 'an operation is started by the OT nurse of the unit' USING ERRCODE = 'HIS30';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_booking_guard() FROM PUBLIC;
CREATE TRIGGER ot_booking_guard BEFORE INSERT OR UPDATE ON ot_booking FOR EACH ROW EXECUTE FUNCTION ot_booking_guard();

-- The implants a booking needs: with the booking, of IMPLANT items, never changed.
ALTER TABLE ot_booking_implant ADD CONSTRAINT ot_booking_implant_shape CHECK (quantity BETWEEN 1 AND 20);
CREATE FUNCTION ot_booking_implant_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'the implants a booking needs never change' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ot_booking b WHERE b.id = NEW.booking_id AND b.created_at = now() AND b.created_by_id = public.his_current_user_id()) THEN
    RAISE EXCEPTION 'the implants a booking needs are written with the booking' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.drug_item i WHERE i.id = NEW.item_id AND i.kind = 'IMPLANT' AND i.active) THEN
    RAISE EXCEPTION 'a needed implant is an active implant item' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_booking_implant_guard() FROM PUBLIC;
CREATE TRIGGER ot_booking_implant_guard BEFORE INSERT OR UPDATE ON ot_booking_implant FOR EACH ROW EXECUTE FUNCTION ot_booking_implant_guard();

-- =====================================================================
-- 4. The pre-anaesthetic check (O4): append-only versions, signed now by an anaesthetist (ot.pac.record, hospital-wide), never changed.
-- =====================================================================
ALTER TABLE ot_pac
  ADD CONSTRAINT ot_pac_shape CHECK (
    version >= 1 AND asa_class IN ('I', 'II', 'III', 'IV', 'V') AND mallampati BETWEEN 1 AND 4
    AND fitness IN ('FIT', 'FIT_WITH_CONDITIONS', 'NOT_FIT', 'DEFERRED')
    AND planned_anaesthesia IN ('GENERAL', 'SPINAL', 'EPIDURAL', 'REGIONAL_BLOCK', 'LOCAL', 'SEDATION')
    AND (fitness <> 'FIT_WITH_CONDITIONS' OR conditions IS NOT NULL)
    AND his_is_clean_text(history) AND char_length(history) >= 3
    AND (airway_notes IS NULL OR (his_is_clean_text(airway_notes) AND char_length(airway_notes) >= 2))
    AND (investigations IS NULL OR (his_is_clean_text(investigations) AND char_length(investigations) >= 2))
    AND (conditions IS NULL OR (his_is_clean_text(conditions) AND char_length(conditions) >= 2))
    AND (fasting_advice IS NULL OR (his_is_clean_text(fasting_advice) AND char_length(fasting_advice) >= 2)));

CREATE FUNCTION ot_pac_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  bk record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a pre-anaesthetic check never changes: a new version is written' USING ERRCODE = 'HIS30';
  END IF;
  SELECT b.status INTO bk FROM public.ot_booking b WHERE b.id = NEW.booking_id;
  IF NOT FOUND OR bk.status NOT IN ('BOOKED', 'CONFIRMED') THEN
    RAISE EXCEPTION 'a pre-anaesthetic check is of a booked or confirmed operation' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT public.ipd_unit_may(NULL, uid, 'ot.pac.record') THEN
    RAISE EXCEPTION 'a pre-anaesthetic check is signed by an anaesthetist' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.version <> coalesce((SELECT max(p.version) FROM public.ot_pac p WHERE p.booking_id = NEW.booking_id), 0) + 1 THEN
    RAISE EXCEPTION 'a pre-anaesthetic check is the next version' USING ERRCODE = 'HIS30';
  END IF;
  NEW.signed_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_pac_guard() FROM PUBLIC;
CREATE TRIGGER ot_pac_guard BEFORE INSERT OR UPDATE ON ot_pac FOR EACH ROW EXECUTE FUNCTION ot_pac_guard();

-- =====================================================================
-- 5. The procedure consent (O4): of a booked or confirmed operation, by a doctor of the department, signed within the last 7 days; changed only by a void.
-- =====================================================================
ALTER TABLE ot_procedure_consent
  ADD CONSTRAINT ot_procedure_consent_shape CHECK (
    language IN ('ENGLISH', 'HINDI', 'OTHER')
    AND his_is_clean_text(form_no) AND char_length(form_no) >= 1 AND form_no !~ '  '
    AND CASE signer_kind
          WHEN 'PATIENT' THEN signer_name IS NULL AND signer_relationship IS NULL AND signer_phone IS NULL
          WHEN 'RELATIVE' THEN signer_name IS NOT NULL AND his_is_clean_text(signer_name) AND char_length(signer_name) >= 2
                               AND signer_relationship IS NOT NULL AND his_is_clean_text(signer_relationship) AND char_length(signer_relationship) >= 2
                               AND signer_phone IS NOT NULL AND signer_phone ~ '^[0-9]{10}$'
          ELSE false
        END
    AND ((voided_at IS NULL) = (void_reason IS NULL AND voided_by_id IS NULL))
    AND (void_reason IS NULL OR (his_is_clean_text(void_reason) AND char_length(void_reason) >= 3)));

CREATE FUNCTION ot_procedure_consent_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  bk record;
BEGIN
  SELECT b.status, a.encounter_id INTO bk
    FROM public.ot_booking b JOIN public.admission a ON a.id = b.admission_id WHERE b.id = NEW.booking_id;
  IF NOT FOUND OR bk.status NOT IN ('BOOKED', 'CONFIRMED') THEN
    RAISE EXCEPTION 'a procedure consent is of a booked or confirmed operation' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT public.ipd_doctor_may(bk.encounter_id, uid, 'ot.booking.write') THEN
    RAISE EXCEPTION 'a procedure consent is taken and voided by a doctor of the admission''s department' USING ERRCODE = 'HIS30';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.signed_at > now() + interval '1 minute' OR NEW.signed_at < now() - interval '7 days' THEN
      RAISE EXCEPTION 'a procedure consent is signed in the past, at most 7 days ago' USING ERRCODE = 'HIS30';
    END IF;
    NEW.voided_at := NULL;
    NEW.voided_by_id := NULL;
    NEW.void_reason := NULL;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.booking_id, NEW.form_no, NEW.signer_kind, NEW.signer_name, NEW.signer_relationship, NEW.signer_phone, NEW.language, NEW.signed_at,
      NEW.anaesthesia_included, NEW.created_at, NEW.created_by_id)
     IS DISTINCT FROM
     (OLD.id, OLD.booking_id, OLD.form_no, OLD.signer_kind, OLD.signer_name, OLD.signer_relationship, OLD.signer_phone, OLD.language, OLD.signed_at,
      OLD.anaesthesia_included, OLD.created_at, OLD.created_by_id) THEN
    RAISE EXCEPTION 'what a consent says never changes: a wrong one is voided' USING ERRCODE = 'HIS30';
  END IF;
  IF OLD.voided_at IS NOT NULL OR NEW.void_reason IS NULL THEN
    RAISE EXCEPTION 'a consent is voided once, with a reason' USING ERRCODE = 'HIS30';
  END IF;
  NEW.voided_at := now();
  NEW.voided_by_id := uid;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_procedure_consent_guard() FROM PUBLIC;
CREATE TRIGGER ot_procedure_consent_guard BEFORE INSERT OR UPDATE ON ot_procedure_consent FOR EACH ROW EXECUTE FUNCTION ot_procedure_consent_guard();

-- =====================================================================
-- 6. Confirmation (O3.5): a CONFIRMED booking has, at commit, a latest pre-anaesthetic check that says FIT or FIT_WITH_CONDITIONS, was signed not
-- after the start and at most 7 days before it, and a live procedure consent. Checked when the booking, a check or a consent changes, so that
-- recording the last of the two, a later NOT_FIT check, a void and a reschedule all have to move the booking back to BOOKED in the same transaction.
-- =====================================================================
CREATE FUNCTION ot_confirmation_holds(p_booking uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT b.status <> 'CONFIRMED' OR (
    EXISTS (SELECT 1 FROM public.ot_pac p
             WHERE p.booking_id = b.id AND p.fitness IN ('FIT', 'FIT_WITH_CONDITIONS') AND p.signed_at <= b.start_at AND p.signed_at >= b.start_at - interval '7 days'
               AND p.version = (SELECT max(q.version) FROM public.ot_pac q WHERE q.booking_id = b.id))
    AND EXISTS (SELECT 1 FROM public.ot_procedure_consent c WHERE c.booking_id = b.id AND c.voided_at IS NULL))
    FROM public.ot_booking b WHERE b.id = p_booking
$$;
REVOKE ALL ON FUNCTION ot_confirmation_holds(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ot_confirmation_holds(uuid) TO his_app;

CREATE FUNCTION ot_booking_confirmed_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT coalesce(public.ot_confirmation_holds(NEW.id), true) THEN
    RAISE EXCEPTION 'a confirmed booking has a valid pre-anaesthetic check that says fit and a procedure consent' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ot_booking_confirmed_check() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ot_booking_confirmed_check AFTER INSERT OR UPDATE ON ot_booking DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ot_booking_confirmed_check();

CREATE FUNCTION ot_pac_confirmed_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT coalesce(public.ot_confirmation_holds(NEW.booking_id), true) THEN
    RAISE EXCEPTION 'a confirmed booking has a valid pre-anaesthetic check that says fit and a procedure consent' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ot_pac_confirmed_check() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ot_pac_confirmed_check AFTER INSERT ON ot_pac DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ot_pac_confirmed_check();

CREATE FUNCTION ot_procedure_consent_confirmed_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT coalesce(public.ot_confirmation_holds(NEW.booking_id), true) THEN
    RAISE EXCEPTION 'a confirmed booking has a valid pre-anaesthetic check that says fit and a procedure consent' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ot_procedure_consent_confirmed_check() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ot_procedure_consent_confirmed_check AFTER INSERT OR UPDATE ON ot_procedure_consent DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ot_procedure_consent_confirmed_check();

-- =====================================================================
-- 7. Audit and grants: his_app reads and inserts; updates are column-level; nothing is ever deleted; his_report has no access (clinical).
-- =====================================================================
SELECT his_enable_audit('ot_theatre', 'full');
SELECT his_enable_audit('ot_booking', 'full');
SELECT his_enable_audit('ot_booking_implant', 'full');
SELECT his_enable_audit('ot_pac', 'full');
SELECT his_enable_audit('ot_procedure_consent', 'full');

REVOKE ALL ON ot_theatre, ot_booking, ot_booking_implant, ot_pac, ot_procedure_consent FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ot_theatre, ot_booking, ot_booking_implant, ot_pac, ot_procedure_consent TO his_app;
GRANT UPDATE (active) ON ot_theatre TO his_app;
GRANT UPDATE (theatre_id, start_at, duration_min, end_at, status, cancel_reason, cancelled_at, cancelled_by_id, reschedule_reason, version) ON ot_booking TO his_app;
GRANT UPDATE (voided_at, voided_by_id, void_reason) ON ot_procedure_consent TO his_app;

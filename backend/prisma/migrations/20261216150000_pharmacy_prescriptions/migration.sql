-- CreateEnum
CREATE TYPE "opd_prescription_status" AS ENUM ('SIGNED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "opd_frequency" AS ENUM ('OD', 'BD', 'TDS', 'QID', 'HS', 'SOS', 'STAT');

-- CreateEnum
CREATE TYPE "opd_allergy_check" AS ENUM ('NONE', 'MATCH');

-- CreateEnum
CREATE TYPE "opd_dose_check" AS ENUM ('IN_RANGE', 'OUT_OF_RANGE', 'NO_RULE');

-- CreateEnum
CREATE TYPE "pharmacy_drug_form" AS ENUM ('TABLET', 'CAPSULE', 'SYRUP', 'SUSPENSION', 'INJECTION', 'CREAM', 'OINTMENT', 'DROPS', 'INHALER', 'OTHER');

-- CreateEnum
CREATE TYPE "pharmacy_dose_unit" AS ENUM ('MG', 'MCG', 'G', 'ML', 'TABLET', 'CAPSULE', 'PUFF', 'DROP', 'APPLICATION', 'UNIT');

-- CreateEnum
CREATE TYPE "pharmacy_route" AS ENUM ('ORAL', 'IV', 'IM', 'SC', 'TOPICAL', 'INHALED', 'EYE', 'EAR', 'NASAL', 'RECTAL', 'SUBLINGUAL');

-- CreateEnum
CREATE TYPE "pharmacy_schedule" AS ENUM ('NONE', 'H', 'H1', 'X', 'NDPS');

-- CreateEnum
CREATE TYPE "pharmacy_rule_set_status" AS ENUM ('PROVISIONAL', 'APPROVED');

-- CreateTable
CREATE TABLE "prescription" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "doctor_staff_id" UUID NOT NULL,
    "status" "opd_prescription_status" NOT NULL DEFAULT 'SIGNED',
    "signed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" VARCHAR(200),
    "dose_rule_set_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "prescription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescription_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "prescription_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "dose" DECIMAL(10,3) NOT NULL,
    "dose_unit" "pharmacy_dose_unit" NOT NULL,
    "route" "pharmacy_route" NOT NULL,
    "frequency" "opd_frequency" NOT NULL,
    "duration_days" INTEGER NOT NULL,
    "instructions" VARCHAR(200),
    "allergy_check" "opd_allergy_check" NOT NULL,
    "allergy_override_reason" VARCHAR(200),
    "dose_check" "opd_dose_check" NOT NULL,
    "dose_rule_id" UUID,
    "dose_override_reason" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "prescription_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drug_generic" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(120) NOT NULL,
    "allergy_terms" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "drug_generic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drug_item" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(20) NOT NULL,
    "generic_id" UUID NOT NULL,
    "brand_name" VARCHAR(120),
    "form" "pharmacy_drug_form" NOT NULL,
    "strength" VARCHAR(60) NOT NULL,
    "dose_unit" "pharmacy_dose_unit" NOT NULL,
    "default_route" "pharmacy_route" NOT NULL,
    "schedule" "pharmacy_schedule" NOT NULL DEFAULT 'NONE',
    "in_formulary" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "drug_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dose_rule_set" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version" INTEGER NOT NULL,
    "status" "pharmacy_rule_set_status" NOT NULL DEFAULT 'PROVISIONAL',
    "effective_from" DATE NOT NULL,
    "note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "dose_rule_set_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dose_rule" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "rule_set_id" UUID NOT NULL,
    "generic_id" UUID NOT NULL,
    "route" "pharmacy_route" NOT NULL,
    "dose_unit" "pharmacy_dose_unit" NOT NULL,
    "min_single" DECIMAL(10,3) NOT NULL,
    "max_single" DECIMAL(10,3) NOT NULL,
    "max_daily" DECIMAL(10,3) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "dose_rule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "prescription_encounter_id_signed_at_idx" ON "prescription"("encounter_id", "signed_at");

-- CreateIndex
CREATE INDEX "prescription_patient_id_idx" ON "prescription"("patient_id");

-- CreateIndex
CREATE INDEX "prescription_doctor_staff_id_idx" ON "prescription"("doctor_staff_id");

-- CreateIndex
CREATE INDEX "prescription_signed_at_idx" ON "prescription"("signed_at");

-- CreateIndex
CREATE INDEX "prescription_dose_rule_set_id_idx" ON "prescription"("dose_rule_set_id");

-- CreateIndex
CREATE INDEX "prescription_line_encounter_id_idx" ON "prescription_line"("encounter_id");

-- CreateIndex
CREATE INDEX "prescription_line_patient_id_idx" ON "prescription_line"("patient_id");

-- CreateIndex
CREATE INDEX "prescription_line_item_id_idx" ON "prescription_line"("item_id");

-- CreateIndex
CREATE INDEX "prescription_line_dose_rule_id_idx" ON "prescription_line"("dose_rule_id");

-- CreateIndex
CREATE UNIQUE INDEX "prescription_line_prescription_id_position_key" ON "prescription_line"("prescription_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "drug_generic_name_key" ON "drug_generic"("name");

-- CreateIndex
CREATE UNIQUE INDEX "drug_item_code_key" ON "drug_item"("code");

-- CreateIndex
CREATE INDEX "drug_item_generic_id_idx" ON "drug_item"("generic_id");

-- CreateIndex
CREATE UNIQUE INDEX "dose_rule_set_version_key" ON "dose_rule_set"("version");

-- CreateIndex
CREATE INDEX "dose_rule_generic_id_idx" ON "dose_rule"("generic_id");

-- CreateIndex
CREATE UNIQUE INDEX "dose_rule_rule_set_id_generic_id_route_dose_unit_key" ON "dose_rule"("rule_set_id", "generic_id", "route", "dose_unit");

-- AddForeignKey
ALTER TABLE "prescription" ADD CONSTRAINT "prescription_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription" ADD CONSTRAINT "prescription_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription" ADD CONSTRAINT "prescription_doctor_staff_id_fkey" FOREIGN KEY ("doctor_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription" ADD CONSTRAINT "prescription_dose_rule_set_id_fkey" FOREIGN KEY ("dose_rule_set_id") REFERENCES "dose_rule_set"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_line" ADD CONSTRAINT "prescription_line_prescription_id_fkey" FOREIGN KEY ("prescription_id") REFERENCES "prescription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_line" ADD CONSTRAINT "prescription_line_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_line" ADD CONSTRAINT "prescription_line_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_line" ADD CONSTRAINT "prescription_line_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "drug_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_line" ADD CONSTRAINT "prescription_line_dose_rule_id_fkey" FOREIGN KEY ("dose_rule_id") REFERENCES "dose_rule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drug_item" ADD CONSTRAINT "drug_item_generic_id_fkey" FOREIGN KEY ("generic_id") REFERENCES "drug_generic"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dose_rule" ADD CONSTRAINT "dose_rule_rule_set_id_fkey" FOREIGN KEY ("rule_set_id") REFERENCES "dose_rule_set"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dose_rule" ADD CONSTRAINT "dose_rule_generic_id_fkey" FOREIGN KEY ("generic_id") REFERENCES "drug_generic"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================
-- Slice 6: e-prescription. Hand-written rules for the tables above:
-- shapes, audit, grants, and the guards. Guards raise HIS15 (a formulary,
-- dose-rule, prescription or prescription-line write other than the rules
-- allow: a bug or an attack, as the API refuses each case first, so a 500,
-- logged). Each guard runs with search_path = pg_catalog, is not SECURITY
-- DEFINER, and nobody may call it directly.
-- =====================================================================

-- 1. Shapes.
ALTER TABLE drug_generic
  ADD CONSTRAINT drug_generic_name_clean CHECK (his_is_clean_text(name) AND char_length(name) >= 2 AND name !~ '  '),
  ADD CONSTRAINT drug_generic_terms_lower CHECK (cardinality(allergy_terms) <= 20 AND array_position(allergy_terms, NULL) IS NULL AND allergy_terms::text = lower(allergy_terms::text));
ALTER TABLE drug_item
  ADD CONSTRAINT drug_item_code_shape CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),
  ADD CONSTRAINT drug_item_brand_clean CHECK (brand_name IS NULL OR (his_is_clean_text(brand_name) AND char_length(brand_name) >= 2 AND brand_name !~ '  ')),
  ADD CONSTRAINT drug_item_strength_clean CHECK (his_is_clean_text(strength) AND char_length(strength) >= 1 AND strength !~ '  ');
ALTER TABLE dose_rule_set
  ADD CONSTRAINT dose_rule_set_version_pos CHECK (version >= 1),
  ADD CONSTRAINT dose_rule_set_note_clean CHECK (note IS NULL OR (his_is_clean_text(note) AND char_length(note) >= 1));
ALTER TABLE dose_rule
  ADD CONSTRAINT dose_rule_bounds CHECK (min_single >= 0 AND min_single <= max_single AND max_single > 0 AND max_daily >= max_single);
ALTER TABLE prescription
  ADD CONSTRAINT prescription_version_nonneg CHECK (version >= 0),
  ADD CONSTRAINT prescription_cancel_shape CHECK (CASE status
    WHEN 'SIGNED' THEN cancel_reason IS NULL AND cancelled_at IS NULL
    WHEN 'CANCELLED' THEN cancel_reason IS NOT NULL AND cancelled_at IS NOT NULL
                          AND his_is_clean_text(cancel_reason) AND char_length(cancel_reason) >= 3 AND cancel_reason !~ '  '
    ELSE false END);
ALTER TABLE prescription_line
  ADD CONSTRAINT prescription_line_position_pos CHECK (position >= 1),
  ADD CONSTRAINT prescription_line_dose_pos CHECK (dose > 0 AND dose <= 100000),
  ADD CONSTRAINT prescription_line_days CHECK (duration_days BETWEEN 1 AND 90),
  ADD CONSTRAINT prescription_line_instructions_clean CHECK (instructions IS NULL OR (his_is_clean_text(instructions) AND char_length(instructions) >= 1 AND instructions !~ '  ')),
  -- An allergy match needs its reason and only a match has one; so for an out-of-range dose.
  ADD CONSTRAINT prescription_line_allergy_reason CHECK (
    (allergy_check = 'MATCH') = (allergy_override_reason IS NOT NULL)
    AND (allergy_override_reason IS NULL OR (his_is_clean_text(allergy_override_reason) AND char_length(allergy_override_reason) >= 3 AND allergy_override_reason !~ '  '))),
  ADD CONSTRAINT prescription_line_dose_reason CHECK (
    (dose_check = 'OUT_OF_RANGE') = (dose_override_reason IS NOT NULL)
    AND (dose_override_reason IS NULL OR (his_is_clean_text(dose_override_reason) AND char_length(dose_override_reason) >= 3 AND dose_override_reason !~ '  '))),
  -- NO_RULE says no rule was applied; the other two name the rule they used.
  ADD CONSTRAINT prescription_line_rule_named CHECK ((dose_check = 'NO_RULE') = (dose_rule_id IS NULL));

-- 2. Audit, privileges. Nothing is deleted. The drug master and the dose rules
-- are written by the seed (and, later, the formulary screens); a prescription
-- is insert-only except its cancellation; a line never changes. Reports count
-- and total: never instructions or the override reasons.
SELECT his_enable_audit('drug_generic', 'full');
SELECT his_enable_audit('drug_item', 'full');
SELECT his_enable_audit('dose_rule_set', 'full');
SELECT his_enable_audit('dose_rule', 'full');
SELECT his_enable_audit('prescription', 'full');
SELECT his_enable_audit('prescription_line', 'full');

REVOKE ALL ON drug_generic, drug_item, dose_rule_set, dose_rule, prescription, prescription_line FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON drug_generic, drug_item, dose_rule_set, dose_rule, prescription, prescription_line TO his_app;
GRANT UPDATE (allergy_terms, active) ON drug_generic TO his_app;
GRANT UPDATE (brand_name, schedule, in_formulary, active) ON drug_item TO his_app;
GRANT UPDATE (status, cancel_reason, version) ON prescription TO his_app; -- also lets his_app take row locks
GRANT SELECT ON drug_generic, drug_item, dose_rule_set, dose_rule TO his_report;
GRANT SELECT (id, encounter_id, patient_id, doctor_staff_id, status, signed_at, cancelled_at, dose_rule_set_id, created_at, created_by_id) ON prescription TO his_report;
GRANT SELECT (id, prescription_id, encounter_id, patient_id, item_id, position, dose, dose_unit, route, frequency, duration_days,
              allergy_check, dose_check, dose_rule_id, created_at, created_by_id) ON prescription_line TO his_report;

-- 3. Dose rule sets are frozen once written, as the vital range sets are: a set
-- starts PROVISIONAL (approval is a later maker-checker step), its rules are
-- added only in the transaction that creates it, and nothing is updated.
CREATE FUNCTION dose_rule_set_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status <> 'PROVISIONAL' THEN
    RAISE EXCEPTION 'a new dose rule set starts PROVISIONAL; approval is a separate maker-checker step' USING ERRCODE = 'HIS15';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION dose_rule_set_guard() FROM PUBLIC;
CREATE TRIGGER dose_rule_set_guard BEFORE INSERT ON dose_rule_set
  FOR EACH ROW EXECUTE FUNCTION dose_rule_set_guard();

CREATE FUNCTION dose_rule_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a dose rule never changes: write a new rule set' USING ERRCODE = 'HIS15';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dose_rule_set s WHERE s.id = NEW.rule_set_id AND s.created_at = now()) THEN
    RAISE EXCEPTION 'rules can be added only in the transaction that creates their rule set' USING ERRCODE = 'HIS15';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION dose_rule_guard() FROM PUBLIC;
CREATE TRIGGER dose_rule_guard BEFORE INSERT OR UPDATE ON dose_rule
  FOR EACH ROW EXECUTE FUNCTION dose_rule_guard();

-- 4. The prescription (HIS15). INSERT: SIGNED, version 0, by the visit's own
-- doctor, while the visit is IN_CONSULTATION with an allergy review of this
-- visit, for the visit's patient; signed_at is the database's now(). UPDATE:
-- only SIGNED -> CANCELLED (a reason, version +1, cancelled_at = now()), by the
-- visit's doctor while the visit is IN_CONSULTATION or COMPLETED; what the
-- prescription is never changes.
CREATE FUNCTION prescription_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  acting uuid;
BEGIN
  SELECT e.patient_id, e.doctor_staff_id, e.status INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
  IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a prescription is for its visit''s patient' USING ERRCODE = 'HIS15';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS DISTINCT FROM enc.doctor_staff_id OR NEW.doctor_staff_id <> enc.doctor_staff_id THEN
    RAISE EXCEPTION 'only the visit''s own doctor prescribes and cancels' USING ERRCODE = 'HIS15';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'SIGNED' OR NEW.cancel_reason IS NOT NULL OR NEW.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new prescription is SIGNED' USING ERRCODE = 'HIS15';
    END IF;
    IF enc.status <> 'IN_CONSULTATION' THEN
      RAISE EXCEPTION 'prescriptions are written only while the patient is with the doctor' USING ERRCODE = 'HIS15';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.allergy_review r WHERE r.encounter_id = NEW.encounter_id) THEN
      RAISE EXCEPTION 'prescribing needs the allergy list reviewed in this visit' USING ERRCODE = 'HIS15';
    END IF;
    NEW.version := 0;
    NEW.signed_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.encounter_id, NEW.patient_id, NEW.doctor_staff_id, NEW.signed_at, NEW.dose_rule_set_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.encounter_id, OLD.patient_id, OLD.doctor_staff_id, OLD.signed_at, OLD.dose_rule_set_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what a prescription is never changes' USING ERRCODE = 'HIS15';
  END IF;
  IF OLD.status <> 'SIGNED' OR NEW.status <> 'CANCELLED' THEN
    RAISE EXCEPTION 'a prescription moves only from SIGNED to CANCELLED' USING ERRCODE = 'HIS15';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a prescription moves its version by one' USING ERRCODE = 'HIS15';
  END IF;
  IF enc.status NOT IN ('IN_CONSULTATION', 'COMPLETED') THEN
    RAISE EXCEPTION 'a prescription is cancelled only on a visit with the doctor or finished' USING ERRCODE = 'HIS15';
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION prescription_guard() FROM PUBLIC;
CREATE TRIGGER prescription_guard BEFORE INSERT OR UPDATE ON prescription
  FOR EACH ROW EXECUTE FUNCTION prescription_guard();

-- 5. The line (HIS15). Never updated. INSERT: only in the transaction, and by
-- the user, that wrote its prescription, so a signed prescription never gains a
-- line; the visit and patient are the prescription's; the drug is an active
-- formulary item and the dose is in its unit; the same generic is not in
-- another line of a SIGNED prescription of the visit (P6); a dose check other
-- than NO_RULE names the rule of the prescription's rule set for that generic,
-- route and unit, and says what the numbers say.
CREATE FUNCTION prescription_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  rx record;
  item record;
  rule record;
  per_day integer;
  outside boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a prescription line never changes: cancel the prescription and write a new one' USING ERRCODE = 'HIS15';
  END IF;
  SELECT p.encounter_id, p.patient_id, p.status, p.dose_rule_set_id, p.created_at, p.created_by_id INTO rx
    FROM public.prescription p WHERE p.id = NEW.prescription_id;
  IF NOT FOUND OR rx.created_at <> now() OR rx.created_by_id <> public.his_current_user_id() THEN
    RAISE EXCEPTION 'lines are added only in the transaction, by the user, that writes their prescription' USING ERRCODE = 'HIS15';
  END IF;
  IF rx.encounter_id <> NEW.encounter_id OR rx.patient_id <> NEW.patient_id OR rx.status <> 'SIGNED' THEN
    RAISE EXCEPTION 'a line is in a signed prescription of its own visit and patient' USING ERRCODE = 'HIS15';
  END IF;
  SELECT i.generic_id, i.dose_unit INTO item FROM public.drug_item i WHERE i.id = NEW.item_id AND i.active AND i.in_formulary;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a line is an active formulary drug' USING ERRCODE = 'HIS15';
  END IF;
  IF item.dose_unit <> NEW.dose_unit THEN
    RAISE EXCEPTION 'a dose is in its drug''s unit' USING ERRCODE = 'HIS15';
  END IF;
  IF EXISTS (SELECT 1 FROM public.prescription_line l
               JOIN public.drug_item i2 ON i2.id = l.item_id
               JOIN public.prescription p2 ON p2.id = l.prescription_id
              WHERE l.encounter_id = NEW.encounter_id AND p2.status = 'SIGNED' AND i2.generic_id = item.generic_id) THEN
    RAISE EXCEPTION 'the same generic is not prescribed twice in a visit' USING ERRCODE = 'HIS15';
  END IF;
  IF NEW.dose_check = 'NO_RULE' THEN
    RETURN NEW;
  END IF;
  SELECT r.* INTO rule FROM public.dose_rule r
   WHERE r.id = NEW.dose_rule_id AND r.rule_set_id = rx.dose_rule_set_id AND r.generic_id = item.generic_id
     AND r.route = NEW.route AND r.dose_unit = NEW.dose_unit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a dose check names the rule of its prescription''s rule set for the drug, route and unit' USING ERRCODE = 'HIS15';
  END IF;
  per_day := CASE NEW.frequency WHEN 'OD' THEN 1 WHEN 'BD' THEN 2 WHEN 'TDS' THEN 3 WHEN 'QID' THEN 4 WHEN 'HS' THEN 1 WHEN 'STAT' THEN 1 ELSE NULL END;
  outside := NEW.dose < rule.min_single OR NEW.dose > rule.max_single OR (per_day IS NOT NULL AND NEW.dose * per_day > rule.max_daily);
  IF outside <> (NEW.dose_check = 'OUT_OF_RANGE') THEN
    RAISE EXCEPTION 'a dose check says what the rule says' USING ERRCODE = 'HIS15';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION prescription_line_guard() FROM PUBLIC;
CREATE TRIGGER prescription_line_guard BEFORE INSERT OR UPDATE ON prescription_line
  FOR EACH ROW EXECUTE FUNCTION prescription_line_guard();

-- 6. Completeness at commit: a prescription has at least one line.
CREATE FUNCTION prescription_has_lines() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.prescription_line l WHERE l.prescription_id = NEW.id) THEN
    RAISE EXCEPTION 'a prescription has at least one line' USING ERRCODE = 'HIS15';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION prescription_has_lines() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER prescription_has_lines AFTER INSERT ON prescription
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION prescription_has_lines();

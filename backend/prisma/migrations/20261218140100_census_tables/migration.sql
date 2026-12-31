-- CreateEnum
CREATE TYPE "census_run_status" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');

-- CreateEnum
CREATE TYPE "census_trigger" AS ENUM ('SCHEDULER', 'SWEEPER', 'PERSON');

-- CreateTable
CREATE TABLE "census_run" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "census_date" DATE NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "census_run_status" NOT NULL DEFAULT 'RUNNING',
    "as_of" TIMESTAMPTZ(6) NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "heartbeat_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "triggered_by" "census_trigger" NOT NULL,
    "reason" VARCHAR(300),
    "error_code" VARCHAR(40),
    "superseded_by" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "census_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "census_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "run_id" UUID NOT NULL,
    "admission_id" UUID NOT NULL,
    "bed_stay_id" UUID NOT NULL,
    "bed_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "bed_class_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "carried_from_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "census_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "census_unit_count" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "run_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "occupied" INTEGER NOT NULL,
    "vacant_clean" INTEGER NOT NULL,
    "reserved" INTEGER NOT NULL,
    "to_clean" INTEGER NOT NULL,
    "cleaning" INTEGER NOT NULL,
    "blocked" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "census_unit_count_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "census_run_date_version" ON "census_run"("census_date", "version");

-- CreateIndex
CREATE UNIQUE INDEX "census_run_one_running" ON "census_run"("census_date") WHERE (status = 'RUNNING');

-- CreateIndex
CREATE INDEX "census_line_admission_id_idx" ON "census_line"("admission_id");

-- CreateIndex
CREATE INDEX "census_line_carried_from_id_idx" ON "census_line"("carried_from_id");

-- CreateIndex
CREATE INDEX "census_line_bed_stay_id_idx" ON "census_line"("bed_stay_id");

-- CreateIndex
CREATE UNIQUE INDEX "census_line_run_admission" ON "census_line"("run_id", "admission_id");

-- CreateIndex
CREATE UNIQUE INDEX "census_unit_count_run_unit" ON "census_unit_count"("run_id", "unit_id");

-- AddForeignKey
ALTER TABLE "census_line" ADD CONSTRAINT "census_line_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "census_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "census_line" ADD CONSTRAINT "census_line_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "census_line" ADD CONSTRAINT "census_line_bed_stay_id_fkey" FOREIGN KEY ("bed_stay_id") REFERENCES "bed_stay"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "census_line" ADD CONSTRAINT "census_line_bed_id_fkey" FOREIGN KEY ("bed_id") REFERENCES "bed"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "census_line" ADD CONSTRAINT "census_line_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "census_line" ADD CONSTRAINT "census_line_bed_class_id_fkey" FOREIGN KEY ("bed_class_id") REFERENCES "bed_class"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "census_line" ADD CONSTRAINT "census_line_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "billable_service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "census_line" ADD CONSTRAINT "census_line_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "census_line" ADD CONSTRAINT "census_line_carried_from_id_fkey" FOREIGN KEY ("carried_from_id") REFERENCES "census_line"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "census_unit_count" ADD CONSTRAINT "census_unit_count_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "census_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "census_unit_count" ADD CONSTRAINT "census_unit_count_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- =====================================================================
-- Slice 17, the midnight census (spec W4, W5). Hand-written SQL: audit, grants, shape checks and the guards (HIS25).
-- =====================================================================
SELECT his_enable_audit('census_run', 'full');
SELECT his_enable_audit('census_line', 'full');
SELECT his_enable_audit('census_unit_count', 'full');

REVOKE ALL ON census_run, census_line, census_unit_count FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON census_run, census_line, census_unit_count TO his_app;
-- A run changes while it is taken (its heartbeat, its end) and once finished only gains superseded_by; the guard stamps the times.
GRANT UPDATE (status, heartbeat_at, finished_at, error_code, superseded_by) ON census_run TO his_app;
-- Lines and counts are insert-only (no UPDATE grant; the guards refuse the owner too).
-- Reports: how full the hospital was, never who was in the beds.
GRANT SELECT (id, census_date, version, status, as_of, finished_at, superseded_by) ON census_run TO his_report;
GRANT SELECT (id, run_id, unit_id, occupied, vacant_clean, reserved, to_clean, cleaning, blocked) ON census_unit_count TO his_report;

ALTER TABLE census_run
  ADD CONSTRAINT census_run_shape CHECK (
    version >= 1
    AND (status = 'RUNNING') = (finished_at IS NULL)
    AND (status = 'FAILED') = (error_code IS NOT NULL)
    AND (superseded_by IS NULL OR (status = 'SUCCEEDED' AND superseded_by > version))
    AND (version = 1) = (triggered_by <> 'PERSON')
    AND (version = 1) = (reason IS NULL)
    AND (reason IS NULL OR char_length(reason) BETWEEN 10 AND 300)
    AND (error_code IS NULL OR error_code ~ '^[A-Za-z0-9_]{1,40}$')
  );
ALTER TABLE census_unit_count
  ADD CONSTRAINT census_unit_count_shape CHECK (occupied >= 0 AND vacant_clean >= 0 AND reserved >= 0 AND to_clean >= 0 AND cleaning >= 0 AND blocked >= 0);

-- HIS25: what a census run, line and count never do. A run is for a day that has ended, from the day the census was switched on
-- (app_setting census_first_date), at the instant 00:00 Asia/Kolkata of the next day; it starts RUNNING; a new version follows a
-- finished, current one and is a person's rerun with a reason; a RUNNING run ends SUCCEEDED or FAILED, a FAILED one may be taken up
-- again; a SUCCEEDED run is frozen but for superseded_by, set once when the next version has succeeded. Lines and counts are
-- insert-only and are written only while their run is RUNNING.
CREATE FUNCTION census_run_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  first_date date;
  prev record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'RUNNING' OR NEW.superseded_by IS NOT NULL OR NEW.finished_at IS NOT NULL OR NEW.error_code IS NOT NULL THEN
      RAISE EXCEPTION 'a census run starts RUNNING' USING ERRCODE = 'HIS25';
    END IF;
    IF NEW.census_date >= public.hospital_today() THEN
      RAISE EXCEPTION 'a census is taken for a day that has ended' USING ERRCODE = 'HIS25';
    END IF;
    SELECT s.value::date INTO first_date FROM public.app_setting s WHERE s.key = 'census_first_date';
    IF first_date IS NULL OR NEW.census_date < first_date THEN
      RAISE EXCEPTION 'the census runs from the day it was switched on' USING ERRCODE = 'HIS25';
    END IF;
    IF NEW.as_of <> (((NEW.census_date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata') THEN
      RAISE EXCEPTION 'a census is taken as of midnight at the end of its day' USING ERRCODE = 'HIS25';
    END IF;
    IF NEW.version > 1 THEN
      SELECT r.status, r.superseded_by INTO prev FROM public.census_run r WHERE r.census_date = NEW.census_date AND r.version = NEW.version - 1;
      IF NOT FOUND OR prev.status <> 'SUCCEEDED' OR prev.superseded_by IS NOT NULL THEN
        RAISE EXCEPTION 'a new version follows a finished census that is still the current one' USING ERRCODE = 'HIS25';
      END IF;
    END IF;
    NEW.heartbeat_at := now();
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.census_date, NEW.version, NEW.as_of, NEW.started_at, NEW.triggered_by, NEW.reason, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.census_date, OLD.version, OLD.as_of, OLD.started_at, OLD.triggered_by, OLD.reason, OLD.created_at) THEN
    RAISE EXCEPTION 'what a census run is never changes' USING ERRCODE = 'HIS25';
  END IF;
  IF OLD.status = 'SUCCEEDED' THEN
    IF (NEW.status, NEW.heartbeat_at, NEW.finished_at, NEW.error_code) IS DISTINCT FROM (OLD.status, OLD.heartbeat_at, OLD.finished_at, OLD.error_code)
       OR OLD.superseded_by IS NOT NULL OR NEW.superseded_by IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.census_run n WHERE n.census_date = OLD.census_date AND n.version = OLD.version + 1
                         AND n.version = NEW.superseded_by AND n.status = 'SUCCEEDED') THEN
      RAISE EXCEPTION 'a finished census is frozen: only the finished next version supersedes it' USING ERRCODE = 'HIS25';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.superseded_by IS NOT NULL THEN
    RAISE EXCEPTION 'only a finished census is superseded' USING ERRCODE = 'HIS25';
  END IF;
  IF OLD.status = 'RUNNING' AND NEW.status = 'RUNNING' THEN
    NEW.heartbeat_at := now();
  ELSIF OLD.status = 'RUNNING' AND NEW.status IN ('SUCCEEDED', 'FAILED') THEN
    NEW.finished_at := now();
  ELSIF OLD.status = 'FAILED' AND NEW.status = 'RUNNING' THEN
    NEW.heartbeat_at := now();
  ELSE
    RAISE EXCEPTION 'this change of a census run is not allowed' USING ERRCODE = 'HIS25';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION census_run_guard() FROM PUBLIC;
CREATE TRIGGER census_run_guard BEFORE INSERT OR UPDATE ON census_run FOR EACH ROW EXECUTE FUNCTION census_run_guard();

-- A line is a stay that was open at the run's instant (started at or before it, not voided, not ended by it), in its bed, ward and class,
-- of an admission that is not cancelled, priced under the visit's list with the class's room service. A carried line repeats an earlier
-- version's original line of the same admission, class and list, whose charge was not reversed.
CREATE FUNCTION census_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  run record;
  st record;
  adm record;
  orig record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a census line is frozen: a correction is a new version' USING ERRCODE = 'HIS25';
  END IF;
  SELECT r.status, r.census_date, r.version, r.as_of INTO run FROM public.census_run r WHERE r.id = NEW.run_id FOR SHARE;
  IF NOT FOUND OR run.status <> 'RUNNING' THEN
    RAISE EXCEPTION 'lines are written only while the census is being taken' USING ERRCODE = 'HIS25';
  END IF;
  SELECT s.admission_id, s.bed_id, s.bed_class_id, s.started_at, s.ended_at, s.voided_at INTO st FROM public.bed_stay s WHERE s.id = NEW.bed_stay_id;
  IF NOT FOUND OR st.admission_id <> NEW.admission_id OR st.bed_id <> NEW.bed_id OR st.bed_class_id <> NEW.bed_class_id THEN
    RAISE EXCEPTION 'a census line is of its stay''s admission, bed and class' USING ERRCODE = 'HIS25';
  END IF;
  IF st.started_at > run.as_of OR st.voided_at IS NOT NULL OR (st.ended_at IS NOT NULL AND st.ended_at <= run.as_of) THEN
    RAISE EXCEPTION 'a census line is a stay that was open at the census instant' USING ERRCODE = 'HIS25';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.bed b WHERE b.id = NEW.bed_id AND b.unit_id = NEW.unit_id) THEN
    RAISE EXCEPTION 'a census line is in its bed''s ward' USING ERRCODE = 'HIS25';
  END IF;
  SELECT a.status, e.price_list_id INTO adm FROM public.admission a JOIN public.encounter e ON e.id = a.encounter_id WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status = 'CANCELLED' OR adm.price_list_id <> NEW.price_list_id THEN
    RAISE EXCEPTION 'a census line is of an admission that is not cancelled, on the visit''s price list' USING ERRCODE = 'HIS25';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.bed_class c WHERE c.id = NEW.bed_class_id AND c.service_id = NEW.service_id) THEN
    RAISE EXCEPTION 'a census line is charged with its class''s room service' USING ERRCODE = 'HIS25';
  END IF;
  IF NEW.carried_from_id IS NOT NULL THEN
    SELECT l.admission_id, l.bed_class_id, l.price_list_id, l.carried_from_id, r.census_date, r.version INTO orig
      FROM public.census_line l JOIN public.census_run r ON r.id = l.run_id WHERE l.id = NEW.carried_from_id;
    IF NOT FOUND OR orig.census_date <> run.census_date OR orig.version >= run.version OR orig.carried_from_id IS NOT NULL
       OR orig.admission_id <> NEW.admission_id OR orig.bed_class_id <> NEW.bed_class_id OR orig.price_list_id <> NEW.price_list_id
       OR EXISTS (SELECT 1 FROM public.charge v WHERE v.source_type = 'IPD_BED_DAY' AND v.source_id = NEW.carried_from_id AND v.entry_type = 'REVERSAL') THEN
      RAISE EXCEPTION 'a carried line repeats an earlier, unchanged and still charged line of the same admission' USING ERRCODE = 'HIS25';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION census_line_guard() FROM PUBLIC;
CREATE TRIGGER census_line_guard BEFORE INSERT OR UPDATE ON census_line FOR EACH ROW EXECUTE FUNCTION census_line_guard();

CREATE FUNCTION census_unit_count_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'the day''s counts are frozen: a correction is a new version' USING ERRCODE = 'HIS25';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.census_run r WHERE r.id = NEW.run_id AND r.status = 'RUNNING') THEN
    RAISE EXCEPTION 'counts are written only while the census is being taken' USING ERRCODE = 'HIS25';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION census_unit_count_guard() FROM PUBLIC;
CREATE TRIGGER census_unit_count_guard BEFORE INSERT OR UPDATE ON census_unit_count FOR EACH ROW EXECUTE FUNCTION census_unit_count_guard();

-- Whether a census line still stands: the line itself, or the original a later version carried, is in the latest version of its date that
-- is finished or being taken. A line that a later version removed or changed does not stand (its charge exception is no longer priced).
CREATE FUNCTION census_line_is_current(p_line uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.census_line l JOIN public.census_run r ON r.id = l.run_id
     WHERE (l.id = p_line OR l.carried_from_id = p_line) AND r.status IN ('SUCCEEDED', 'RUNNING')
       AND r.version = (SELECT max(x.version) FROM public.census_run x WHERE x.census_date = r.census_date AND x.status IN ('SUCCEEDED', 'RUNNING')))
$$;
REVOKE ALL ON FUNCTION census_line_is_current(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION census_line_is_current(uuid) TO his_app;

-- The bed-day charges: charge_guard and charge_exception_guard gain an IPD_BED_DAY branch (the functions are re-created from their latest
-- definitions, in 20261217180200_emergency_tables, with only the lines marked "slice 17" added or changed).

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
  IF ipd AND enc.type <> 'IPD' THEN -- slice 17
    RAISE EXCEPTION 'a bed-day is charged on an inpatient visit only' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.entry_type = 'REVERSAL' THEN
    IF NEW.source_type NOT IN ('OPD_ORDER_ITEM', 'PHARMACY_DISPENSE_LINE', 'OPD_CONSULTATION', 'IPD_BED_DAY') THEN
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
    IF ipd THEN -- slice 17: a bed-day is reversed only by the census run that supersedes the version it was posted in, and not when that run carries it
      SELECT l.id, r.census_date, r.version INTO ln FROM public.census_line l JOIN public.census_run r ON r.id = l.run_id WHERE l.id = NEW.source_id;
      IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.census_run n WHERE n.census_date = ln.census_date AND n.version > ln.version AND n.status = 'RUNNING')
         OR EXISTS (SELECT 1 FROM public.census_line c JOIN public.census_run n ON n.id = c.run_id
                     WHERE c.carried_from_id = ln.id AND n.census_date = ln.census_date AND n.status IN ('RUNNING', 'SUCCEEDED')) THEN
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
  IF list.payer_type = 'CASH' AND NEW.amount_paise > 0 AND NOT resolving AND NOT ipd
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

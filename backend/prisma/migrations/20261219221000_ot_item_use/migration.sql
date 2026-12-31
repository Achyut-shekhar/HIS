-- Slice 22, backend part 3 (O7, O11): the consumables, implants and OT drugs used in a case. One line takes its units from one batch of the OT store:
-- exactly one stock movement (OT_USE out, OT_USE_CANCEL back) and exactly one charge (OT_ITEM_USE at the batch's MRP, a reversal on cancel), checked at commit.
-- Lines are frozen once the case is closed; an implant is one unit with a serial, unique per item among the lines that stand. Guard SQLSTATE HIS30
-- (the charge guards stay HIS12, the ledger guard HIS17). The first part is the generated DDL; the rest is hand-written.
-- CreateTable
CREATE TABLE "ot_item_use" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "case_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "units" INTEGER NOT NULL,
    "serial_no" VARCHAR(60),
    "status" VARCHAR(9) NOT NULL DEFAULT 'ACTIVE',
    "cancel_reason" VARCHAR(200),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ot_item_use_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ot_item_use_case_id_idx" ON "ot_item_use"("case_id");

-- CreateIndex
CREATE INDEX "ot_item_use_item_id_idx" ON "ot_item_use"("item_id");

-- CreateIndex
CREATE INDEX "ot_item_use_batch_id_idx" ON "ot_item_use"("batch_id");

-- AddForeignKey
ALTER TABLE "ot_item_use" ADD CONSTRAINT "ot_item_use_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "ot_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_item_use" ADD CONSTRAINT "ot_item_use_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "drug_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ot_item_use" ADD CONSTRAINT "ot_item_use_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "drug_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================
-- 1. Shapes. The serial is unique per item among the lines that stand (a cancelled line gives the unit back to the shelf).
-- =====================================================================
ALTER TABLE ot_item_use ADD CONSTRAINT ot_item_use_shape CHECK (
  units BETWEEN 1 AND 999 AND version >= 0 AND status IN ('ACTIVE', 'CANCELLED')
  AND (serial_no IS NULL OR (serial_no ~ '^[A-Z0-9][A-Z0-9./_-]*$' AND char_length(serial_no) BETWEEN 1 AND 60))
  AND (serial_no IS NULL OR units = 1)
  AND ((status = 'CANCELLED') = (cancelled_at IS NOT NULL) AND (status = 'CANCELLED') = (cancelled_by_id IS NOT NULL) AND (status = 'CANCELLED') = (cancel_reason IS NOT NULL))
  AND (cancel_reason IS NULL OR (his_is_clean_text(cancel_reason) AND char_length(cancel_reason) BETWEEN 3 AND 200)));
CREATE UNIQUE INDEX ot_item_use_serial_live ON ot_item_use (item_id, serial_no) WHERE serial_no IS NOT NULL AND status = 'ACTIVE';

-- =====================================================================
-- 2. The line (HIS30). INSERT: the case is in progress, written by the OT nurse of the case's unit, an active item that is not a controlled drug, one
-- unexpired batch of that item held in the OT store, 1 to 999 units (an IMPLANT: one unit and a serial; any other: no serial), a new line. UPDATE: only
-- the cancel (a reason, who and when), while the case is in progress. A closed case's lines never change.
-- =====================================================================
CREATE FUNCTION ot_item_use_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  cs record;
  it record;
BEGIN
  SELECT c.status, t.unit_id INTO cs
    FROM public.ot_case c JOIN public.ot_booking b ON b.id = c.booking_id JOIN public.ot_theatre t ON t.id = b.theatre_id
   WHERE c.id = NEW.case_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'an item is used in an existing case' USING ERRCODE = 'HIS30';
  END IF;
  IF cs.status <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'the items of a closed case are frozen' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT public.ipd_unit_may(cs.unit_id, uid, 'ot.case.run') THEN
    RAISE EXCEPTION 'items are recorded by the OT nurse of the unit' USING ERRCODE = 'HIS30';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT i.kind, i.active, i.serial_tracked, i.schedule INTO it FROM public.drug_item i WHERE i.id = NEW.item_id;
    IF NOT FOUND OR NOT it.active THEN
      RAISE EXCEPTION 'an item used is an active item' USING ERRCODE = 'HIS30';
    END IF;
    IF it.schedule <> 'NONE' THEN
      RAISE EXCEPTION 'a controlled drug is not used through the OT items (it needs its register)' USING ERRCODE = 'HIS30';
    END IF;
    IF it.kind = 'IMPLANT' AND (NEW.units <> 1 OR NEW.serial_no IS NULL) THEN
      RAISE EXCEPTION 'an implant is one unit with its serial number' USING ERRCODE = 'HIS30';
    END IF;
    IF it.kind <> 'IMPLANT' AND NEW.serial_no IS NOT NULL THEN
      RAISE EXCEPTION 'only an implant has a serial number' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.drug_batch b WHERE b.id = NEW.batch_id AND b.item_id = NEW.item_id AND b.expiry_date >= public.hospital_today()) THEN
      RAISE EXCEPTION 'a line takes its units from one unexpired batch of the item' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.stock_balance s JOIN public.pharmacy_store st ON st.id = s.store_id WHERE st.code = 'OT' AND s.batch_id = NEW.batch_id) THEN
      RAISE EXCEPTION 'the batch is not held in the OT store' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.status <> 'ACTIVE' OR NEW.version <> 0 OR NEW.cancel_reason IS NOT NULL OR NEW.cancelled_at IS NOT NULL OR NEW.cancelled_by_id IS NOT NULL THEN
      RAISE EXCEPTION 'a new line is active' USING ERRCODE = 'HIS30';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.case_id, NEW.item_id, NEW.batch_id, NEW.units, NEW.serial_no, NEW.created_at, NEW.created_by_id)
     IS DISTINCT FROM (OLD.id, OLD.case_id, OLD.item_id, OLD.batch_id, OLD.units, OLD.serial_no, OLD.created_at, OLD.created_by_id) THEN
    RAISE EXCEPTION 'what a line says never changes: it is cancelled' USING ERRCODE = 'HIS30';
  END IF;
  IF OLD.status <> 'ACTIVE' OR NEW.status <> 'CANCELLED' OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a standing line is cancelled once, and the version moves by one' USING ERRCODE = 'HIS30';
  END IF;
  NEW.cancelled_by_id := uid;
  NEW.cancelled_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_item_use_guard() FROM PUBLIC;
CREATE TRIGGER ot_item_use_guard BEFORE INSERT OR UPDATE ON ot_item_use FOR EACH ROW EXECUTE FUNCTION ot_item_use_guard();

-- At commit: a new line has its OT_USE ledger row (its batch, minus its units) and its charge; a cancelled line has its OT_USE_CANCEL row and its
-- charge reversed. So stock, money and lines agree (one movement and one charge per line, one reversal per cancel).
CREATE FUNCTION ot_item_use_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM public.stock_ledger k WHERE k.reason = 'OT_USE' AND k.source_id = NEW.id AND k.batch_id = NEW.batch_id AND k.quantity = -NEW.units) THEN
      RAISE EXCEPTION 'an item line takes its units out of the OT store in the same transaction' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.charge c WHERE c.source_type = 'OT_ITEM_USE' AND c.source_id = NEW.id AND c.entry_type = 'CHARGE') THEN
      RAISE EXCEPTION 'an item line is charged in the same transaction' USING ERRCODE = 'HIS30';
    END IF;
  ELSIF OLD.status = 'ACTIVE' AND NEW.status = 'CANCELLED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.stock_ledger k WHERE k.reason = 'OT_USE_CANCEL' AND k.source_id = NEW.id AND k.quantity = NEW.units)
       OR NOT EXISTS (SELECT 1 FROM public.charge c WHERE c.source_type = 'OT_ITEM_USE' AND c.source_id = NEW.id AND c.entry_type = 'REVERSAL') THEN
      RAISE EXCEPTION 'a cancelled item line puts its units back and reverses its charge in the same transaction' USING ERRCODE = 'HIS30';
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ot_item_use_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ot_item_use_complete AFTER INSERT OR UPDATE ON ot_item_use
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ot_item_use_complete();

-- =====================================================================
-- 3. Money: OT_ITEM_USE is medicine-shaped (no service, tariff or doctor; the item's name and the units), never an exception, never discounted.
-- =====================================================================
ALTER TABLE charge DROP CONSTRAINT charge_source_shape;
ALTER TABLE charge ADD CONSTRAINT charge_source_shape CHECK (CASE source_type
  WHEN 'PHARMACY_DISPENSE_LINE' THEN service_id IS NULL AND tariff_id IS NULL AND doctor_staff_id IS NULL
                                     AND description IS NOT NULL AND his_is_clean_text(description) AND char_length(description) BETWEEN 3 AND 200
                                     AND quantity BETWEEN 1 AND 1000
  WHEN 'PHARMACY_IP_DISPENSE_LINE' THEN service_id IS NULL AND tariff_id IS NULL AND doctor_staff_id IS NULL
                                     AND description IS NOT NULL AND his_is_clean_text(description) AND char_length(description) BETWEEN 3 AND 200
                                     AND quantity BETWEEN 1 AND 1000
  WHEN 'OT_ITEM_USE' THEN service_id IS NULL AND tariff_id IS NULL AND doctor_staff_id IS NULL
                                     AND description IS NOT NULL AND his_is_clean_text(description) AND char_length(description) BETWEEN 3 AND 200
                                     AND quantity BETWEEN 1 AND 1000
  WHEN 'OT_TIME' THEN service_id IS NOT NULL AND tariff_id IS NOT NULL AND description IS NULL AND quantity BETWEEN 1 AND 1000
  ELSE service_id IS NOT NULL AND tariff_id IS NOT NULL AND description IS NULL AND quantity IS NULL END);
ALTER TABLE charge_exception DROP CONSTRAINT charge_exception_not_medicine;
ALTER TABLE charge_exception ADD CONSTRAINT charge_exception_not_medicine CHECK (source_type NOT IN ('PHARMACY_DISPENSE_LINE', 'PHARMACY_IP_DISPENSE_LINE', 'OT_ITEM_USE'));

-- charge_guard: from 20261219216000, plus OT_ITEM_USE (charge and reversal).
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
  oiu record;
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
    IF NEW.source_type NOT IN ('OPD_ORDER_ITEM', 'PHARMACY_DISPENSE_LINE', 'PHARMACY_IP_DISPENSE_LINE', 'OPD_CONSULTATION', 'IPD_BED_DAY', 'OT_ITEM_USE') THEN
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
    IF NEW.source_type = 'OT_ITEM_USE' AND NOT EXISTS (SELECT 1 FROM public.ot_item_use u WHERE u.id = NEW.source_id AND u.status = 'CANCELLED') THEN -- slice 22
      RAISE EXCEPTION 'an OT item charge is reversed only for a cancelled line' USING ERRCODE = 'HIS12';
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
  IF NEW.source_type = 'OT_ITEM_USE' THEN
    -- Slice 22: an item used in a case: no service and no tariff. Its amount is floor(units x MRP per pack / pack size) of the ONE batch the line
    -- took its units from; it is on the admission's visit list, dated today, for a line that stands. Never held for payment.
    SELECT a.patient_id, a.encounter_id, u.units, u.status, CASE WHEN i.kind = 'DRUG' THEN g.name || ' ' || i.strength ELSE i.brand_name END AS what, b.mrp_pack_paise, b.pack_size
      INTO oiu
      FROM public.ot_item_use u
      JOIN public.ot_case c ON c.id = u.case_id
      JOIN public.ot_booking k ON k.id = c.booking_id
      JOIN public.admission a ON a.id = k.admission_id
      JOIN public.drug_item i ON i.id = u.item_id
      LEFT JOIN public.drug_generic g ON g.id = i.generic_id
      JOIN public.drug_batch b ON b.id = u.batch_id
     WHERE u.id = NEW.source_id;
    IF NOT FOUND OR oiu.status <> 'ACTIVE' OR oiu.patient_id <> NEW.patient_id OR oiu.encounter_id <> NEW.encounter_id
       OR oiu.units <> NEW.quantity OR oiu.what IS DISTINCT FROM NEW.description THEN
      RAISE EXCEPTION 'an OT item charge is for its line''s patient, visit, units and item' USING ERRCODE = 'HIS12';
    END IF;
    IF enc.type <> 'IPD' OR NEW.price_list_id <> enc.price_list_id OR NEW.service_date <> public.hospital_today() THEN
      RAISE EXCEPTION 'an OT item charge is on the inpatient visit''s list, dated today' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.amount_paise <> (oiu.units::bigint * oiu.mrp_pack_paise) / oiu.pack_size THEN
      RAISE EXCEPTION 'an OT item charge is the batch''s MRP price: floor(units x MRP per pack / pack size)' USING ERRCODE = 'HIS12';
    END IF;
    RETURN NEW;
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

-- billing_discount_guard: from 20261219154000, an OT item is never discounted either.
CREATE OR REPLACE FUNCTION billing_discount_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  ch record;
  reason record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PENDING' THEN
      RAISE EXCEPTION 'a new discount is pending' USING ERRCODE = 'HIS12';
    END IF;
    NEW.version := 0;
    -- Serialise with a payment in flight: receipt_guard takes FOR SHARE on the visit, this conflicts with it.
    PERFORM 1 FROM public.encounter e WHERE e.id = (SELECT c0.encounter_id FROM public.charge c0 WHERE c0.id = NEW.charge_id) FOR NO KEY UPDATE;
    SELECT c.entry_type, c.source_type, c.source_id, c.amount_paise, p.payer_type INTO ch
      FROM public.charge c JOIN public.price_list p ON p.id = c.price_list_id
     WHERE c.id = NEW.charge_id;
    IF NOT FOUND OR ch.entry_type <> 'CHARGE' OR ch.payer_type <> 'CASH' OR ch.source_type IN ('PHARMACY_DISPENSE_LINE', 'PHARMACY_IP_DISPENSE_LINE', 'OT_ITEM_USE') THEN
      RAISE EXCEPTION 'a discount is on the cash charge of a fee or a test, never a panel''s or a medicine''s' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.amount_paise < 1 OR NEW.amount_paise > ch.amount_paise THEN
      RAISE EXCEPTION 'a discount is from 1 paise up to the charge''s amount' USING ERRCODE = 'HIS12';
    END IF;
    IF EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = NEW.charge_id) THEN
      RAISE EXCEPTION 'a paid charge is not discounted' USING ERRCODE = 'HIS12';
    END IF;
    IF EXISTS (SELECT 1 FROM public.charge x WHERE x.source_type = ch.source_type AND x.source_id = ch.source_id AND x.entry_type = 'REVERSAL') THEN
      RAISE EXCEPTION 'a reversed charge is not discounted' USING ERRCODE = 'HIS12';
    END IF;
    IF ch.source_type = 'OPD_ORDER_ITEM'
       AND NOT EXISTS (SELECT 1 FROM public.clinical_order_item i WHERE i.id = ch.source_id AND i.status = 'ORDERED') THEN
      RAISE EXCEPTION 'a test is discounted only while it is ordered' USING ERRCODE = 'HIS12';
    END IF;
    SELECT r.active, r.note_required INTO reason FROM public.billing_discount_reason r WHERE r.code = NEW.reason_code;
    IF NOT FOUND OR NOT reason.active OR (reason.note_required AND NEW.note IS NULL) THEN
      RAISE EXCEPTION 'a discount has an active reason, and a note when the reason needs one' USING ERRCODE = 'HIS12';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.charge_id, NEW.amount_paise, NEW.reason_code, NEW.note, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.charge_id, OLD.amount_paise, OLD.reason_code, OLD.note, OLD.created_at) THEN
    RAISE EXCEPTION 'what a discount is never changes' USING ERRCODE = 'HIS12';
  END IF;
  IF OLD.status <> 'PENDING' OR NEW.status NOT IN ('APPROVED', 'REJECTED', 'WITHDRAWN') OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a pending discount is decided once, and the version moves by one' USING ERRCODE = 'HIS12';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.approval_request a
                  WHERE a.kind = 'billing.discount' AND a.subject_id = NEW.id AND a.status::text = NEW.status::text) THEN
    RAISE EXCEPTION 'a discount is decided as its approval request says' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.status = 'APPROVED' THEN
    PERFORM 1 FROM public.encounter e WHERE e.id = (SELECT c0.encounter_id FROM public.charge c0 WHERE c0.id = NEW.charge_id) FOR NO KEY UPDATE;
    SELECT c.source_type, c.source_id INTO ch FROM public.charge c WHERE c.id = NEW.charge_id;
    IF EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = NEW.charge_id)
       OR EXISTS (SELECT 1 FROM public.charge x WHERE x.source_type = ch.source_type AND x.source_id = ch.source_id AND x.entry_type = 'REVERSAL') THEN
      RAISE EXCEPTION 'a discount is approved only on a charge that is still unpaid and unreversed' USING ERRCODE = 'HIS12';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- stock_ledger_guard: from 20261219154000 (keeps search_path = pg_catalog, public), plus OT_USE and OT_USE_CANCEL.
CREATE OR REPLACE FUNCTION stock_ledger_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  src record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'the stock ledger is append-only' USING ERRCODE = 'HIS17';
  END IF;
  IF NEW.reason = 'RECEIPT' THEN
    SELECT l.batch_id, l.quantity AS qty, r.store_id INTO src
      FROM public.goods_receipt_line l JOIN public.goods_receipt r ON r.id = l.receipt_id WHERE l.id = NEW.source_id;
    IF NOT FOUND OR src.batch_id <> NEW.batch_id OR src.store_id <> NEW.store_id OR NEW.quantity <> src.qty THEN
      RAISE EXCEPTION 'a receipt movement is the quantity of its receipt line' USING ERRCODE = 'HIS17';
    END IF;
  ELSIF NEW.reason IN ('IP_DISPENSE', 'IP_DISPENSE_CANCEL') THEN
    -- Slice 20: a ward line's units out (while the line stands) and back in (once it is cancelled and its IP_DISPENSE row exists).
    SELECT l.batch_id, l.quantity AS qty, d.store_id, l.cancelled_at INTO src
      FROM public.ip_dispense_line l JOIN public.ip_dispense d ON d.id = l.dispense_id WHERE l.id = NEW.source_id;
    IF NOT FOUND OR src.batch_id <> NEW.batch_id OR src.store_id <> NEW.store_id THEN
      RAISE EXCEPTION 'a ward dispense movement is of its line''s batch and store' USING ERRCODE = 'HIS17';
    END IF;
    IF NEW.reason = 'IP_DISPENSE' THEN
      IF NEW.quantity <> -src.qty OR src.cancelled_at IS NOT NULL THEN
        RAISE EXCEPTION 'a ward dispense takes the line''s quantity out while the line stands' USING ERRCODE = 'HIS17';
      END IF;
    ELSE
      IF NEW.quantity <> src.qty OR src.cancelled_at IS NULL
         OR NOT EXISTS (SELECT 1 FROM public.stock_ledger k WHERE k.reason = 'IP_DISPENSE' AND k.source_id = NEW.source_id) THEN
        RAISE EXCEPTION 'a cancelled ward line puts back exactly what it took out' USING ERRCODE = 'HIS17';
      END IF;
    END IF;
  ELSIF NEW.reason IN ('OT_USE', 'OT_USE_CANCEL') THEN
    -- Slice 22: an item line's units out of the OT store (while the line stands) and back in (once it is cancelled and its OT_USE row exists).
    SELECT u.batch_id, u.units AS qty, u.status, st.id AS store_id INTO src
      FROM public.ot_item_use u CROSS JOIN public.pharmacy_store st WHERE u.id = NEW.source_id AND st.code = 'OT';
    IF NOT FOUND OR src.batch_id <> NEW.batch_id OR src.store_id <> NEW.store_id THEN
      RAISE EXCEPTION 'an OT item movement is of its line''s batch and the OT store' USING ERRCODE = 'HIS17';
    END IF;
    IF NEW.reason = 'OT_USE' THEN
      IF NEW.quantity <> -src.qty OR src.status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'an OT item use takes the line''s units out while the line stands' USING ERRCODE = 'HIS17';
      END IF;
    ELSE
      IF NEW.quantity <> src.qty OR src.status <> 'CANCELLED'
         OR NOT EXISTS (SELECT 1 FROM public.stock_ledger k WHERE k.reason = 'OT_USE' AND k.source_id = NEW.source_id) THEN
        RAISE EXCEPTION 'a cancelled OT item line puts back exactly what it took out' USING ERRCODE = 'HIS17';
      END IF;
    END IF;
  ELSIF NEW.reason = 'IP_RETURN' THEN
    -- Slice 20: the units a pharmacist checked back on the shelf, into the line's batch (not expired) and store.
    SELECT l.batch_id, d.store_id, r.status, r.restocked, b.expiry_date INTO src
      FROM public.ip_med_return r JOIN public.ip_dispense_line l ON l.id = r.line_id JOIN public.ip_dispense d ON d.id = l.dispense_id
      JOIN public.drug_batch b ON b.id = l.batch_id WHERE r.id = NEW.source_id;
    IF NOT FOUND OR src.batch_id <> NEW.batch_id OR src.store_id <> NEW.store_id OR src.status <> 'CHECKED' OR src.restocked < 1 OR NEW.quantity <> src.restocked THEN
      RAISE EXCEPTION 'a return puts back the units the pharmacist checked back on the shelf, into the line''s batch and store' USING ERRCODE = 'HIS17';
    END IF;
    IF src.expiry_date < public.hospital_today() THEN
      RAISE EXCEPTION 'units of an expired batch never go back on the shelf' USING ERRCODE = 'HIS17';
    END IF;
  ELSE
    SELECT x.batch_id, x.quantity AS qty, d.store_id, d.status INTO src
      FROM public.dispense_line_batch x JOIN public.dispense_line l ON l.id = x.line_id JOIN public.dispense d ON d.id = l.dispense_id
     WHERE x.id = NEW.source_id;
    IF NOT FOUND OR src.batch_id <> NEW.batch_id OR src.store_id <> NEW.store_id THEN
      RAISE EXCEPTION 'a dispense movement is of its dispense line''s batch and store' USING ERRCODE = 'HIS17';
    END IF;
    IF NEW.reason = 'DISPENSE' THEN
      IF NEW.quantity <> -src.qty OR src.status <> 'PREPARED' THEN
        RAISE EXCEPTION 'a dispense takes the line''s quantity out while the dispense is prepared' USING ERRCODE = 'HIS17';
      END IF;
    ELSE
      IF NEW.quantity <> src.qty OR src.status <> 'CANCELLED'
         OR NOT EXISTS (SELECT 1 FROM public.stock_ledger k WHERE k.reason = 'DISPENSE' AND k.source_id = NEW.source_id) THEN
        RAISE EXCEPTION 'a cancelled dispense puts back exactly what it took out' USING ERRCODE = 'HIS17';
      END IF;
    END IF;
  END IF;
  -- UPDATE first: an INSERT ... ON CONFLICT checks the CHECK (on_hand >= 0) on the proposed row before it resolves
  -- the conflict, so a negative movement would always fail. A first movement of a batch inserts; a racing first
  -- movement of the same batch (two receipts) falls back to the update.
  UPDATE public.stock_balance SET on_hand = on_hand + NEW.quantity WHERE store_id = NEW.store_id AND batch_id = NEW.batch_id;
  IF NOT FOUND THEN
    BEGIN
      INSERT INTO public.stock_balance (store_id, batch_id, on_hand, created_by_id) VALUES (NEW.store_id, NEW.batch_id, NEW.quantity, public.his_current_user_id());
    EXCEPTION WHEN unique_violation THEN
      UPDATE public.stock_balance SET on_hand = on_hand + NEW.quantity WHERE store_id = NEW.store_id AND batch_id = NEW.batch_id;
    END;
  END IF;
  RETURN NEW;
END $$;

-- =====================================================================
-- 4. Audit and privileges: his_app reads and inserts; the only update is the cancel (column-level); nothing is ever deleted; his_report has no access.
-- =====================================================================
SELECT his_enable_audit('ot_item_use', 'full');
REVOKE ALL ON ot_item_use FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ot_item_use TO his_app;
GRANT UPDATE (status, cancel_reason, cancelled_at, cancelled_by_id, version) ON ot_item_use TO his_app;

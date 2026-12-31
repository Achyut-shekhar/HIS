-- Slice 10b: day close, the accounts export and pricing charge exceptions (spec money rules M10-M12).

-- AlterTable
ALTER TABLE "charge_exception" ADD COLUMN     "charge_id" UUID,
ADD COLUMN     "resolved_at" TIMESTAMPTZ(6),
ADD COLUMN     "resolved_by_id" UUID;

-- CreateTable
CREATE TABLE "billing_day_close" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "business_date" DATE NOT NULL,
    "session_count" INTEGER NOT NULL,
    "receipt_count" INTEGER NOT NULL,
    "refund_count" INTEGER NOT NULL,
    "receipt_cash_paise" BIGINT NOT NULL,
    "receipt_card_paise" BIGINT NOT NULL,
    "receipt_upi_paise" BIGINT NOT NULL,
    "refund_cash_paise" BIGINT NOT NULL,
    "refund_card_paise" BIGINT NOT NULL,
    "refund_upi_paise" BIGINT NOT NULL,
    "expected_cash_paise" BIGINT NOT NULL,
    "counted_cash_paise" BIGINT NOT NULL,
    "card_settled_paise" BIGINT NOT NULL,
    "upi_settled_paise" BIGINT NOT NULL,
    "cash_diff_paise" BIGINT NOT NULL,
    "card_diff_paise" BIGINT NOT NULL,
    "upi_diff_paise" BIGINT NOT NULL,
    "reason" VARCHAR(500),
    "closed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "billing_day_close_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_day_close_business_date_key" ON "billing_day_close"("business_date");

-- CreateIndex
CREATE UNIQUE INDEX "charge_exception_charge_id_key" ON "charge_exception"("charge_id");

-- AddForeignKey
ALTER TABLE "charge_exception" ADD CONSTRAINT "charge_exception_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge_exception" ADD CONSTRAINT "charge_exception_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "charge"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 1. Charge exceptions can be priced: the three columns are the only change an exception ever gets, once.
GRANT UPDATE (resolved_at, resolved_by_id, charge_id) ON charge_exception TO his_app;
CREATE INDEX charge_exception_unresolved ON charge_exception (created_at, id) WHERE resolved_at IS NULL;
ALTER TABLE charge_exception ADD CONSTRAINT charge_exception_resolved_together
  CHECK ((resolved_at IS NULL) = (resolved_by_id IS NULL) AND (resolved_at IS NULL) = (charge_id IS NULL));

CREATE OR REPLACE FUNCTION charge_exception_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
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
  SELECT e.patient_id, e.price_list_id, e.service_date, e.consultation_service_id, e.doctor_staff_id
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
  SELECT CASE WHEN s.doctor_pricing THEN enc.doctor_staff_id END INTO asked_doctor FROM public.billable_service s WHERE s.id = NEW.service_id;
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
END $$;

-- 2. The charge that prices an exception (HIS12), replaced: as before, and a source with an unresolved exception takes its
-- charge on the exception's service date or, where no price was in force on it, today (M11), on a visit that is still
-- open, whatever its state; the amount is still the tariff row's, checked below as ever.
CREATE OR REPLACE FUNCTION charge_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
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
  SELECT e.patient_id, e.price_list_id, e.service_date, e.consultation_service_id, e.doctor_staff_id, e.status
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
  SELECT CASE WHEN s.doctor_pricing THEN enc.doctor_staff_id END INTO asked_doctor FROM public.billable_service s WHERE s.id = NEW.service_id;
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
     AND enc.status <> (CASE WHEN NEW.source_type = 'OPD_ORDER_ITEM' THEN 'IN_CONSULTATION' ELSE 'REGISTERED' END)::public.opd_visit_status THEN
    RAISE EXCEPTION 'a cash fee is charged only on a visit waiting for it (an order: on a visit with the doctor)' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $$;

-- At commit: a charge of a source that has an exception prices it (the exception names this charge). Whoever posts the
-- charge resolves the exception in the same transaction.
CREATE FUNCTION charge_exception_priced() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.charge_exception x
              WHERE x.source_type = NEW.source_type AND x.source_id = NEW.source_id AND x.charge_id IS DISTINCT FROM NEW.id) THEN
    RAISE EXCEPTION 'a charge for a source with an exception resolves that exception in the same transaction' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION charge_exception_priced() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER charge_exception_priced AFTER INSERT ON charge
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.entry_type = 'CHARGE') EXECUTE FUNCTION charge_exception_priced();

-- 3. A fee priced late on a visit that is with the doctor or finished is paid like an order item (it is on Orders due).
CREATE OR REPLACE FUNCTION receipt_allocation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  ch record;
  enc_status public.opd_visit_status;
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
  SELECT e.status INTO enc_status FROM public.receipt r JOIN public.encounter e ON e.id = r.encounter_id WHERE r.id = NEW.receipt_id;
  IF ch.source_type = 'OPD_CONSULTATION' AND enc_status <> 'REGISTERED'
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
END $$;

-- 4. Day close (M10). One row per earlier business date, frozen. The guard recomputes every total from the sessions,
-- receipts and paid refunds of that date.
ALTER TABLE billing_day_close ADD CONSTRAINT billing_day_close_amounts CHECK (
  session_count >= 0 AND receipt_count >= 0 AND refund_count >= 0
  AND receipt_cash_paise >= 0 AND receipt_card_paise >= 0 AND receipt_upi_paise >= 0
  AND refund_cash_paise >= 0 AND refund_card_paise >= 0 AND refund_upi_paise >= 0
  AND counted_cash_paise >= 0 AND card_settled_paise >= 0 AND upi_settled_paise >= 0
  AND card_settled_paise <= 10000000000 AND upi_settled_paise <= 10000000000);
ALTER TABLE billing_day_close ADD CONSTRAINT billing_day_close_reason CHECK (
  (reason IS NOT NULL) = (cash_diff_paise <> 0 OR card_diff_paise <> 0 OR upi_diff_paise <> 0)
  AND (reason IS NULL OR char_length(btrim(reason)) BETWEEN 3 AND 500));

CREATE FUNCTION billing_day_close_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  t record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a closed day never changes' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.business_date >= public.hospital_today() THEN
    RAISE EXCEPTION 'only a business date before today is closed' USING ERRCODE = 'HIS12';
  END IF;
  -- The sessions are locked so none closes or opens under the count; an OPEN one stops the close.
  PERFORM 1 FROM public.cashier_session s WHERE s.business_date = NEW.business_date FOR SHARE;
  IF EXISTS (SELECT 1 FROM public.cashier_session s WHERE s.business_date = NEW.business_date AND s.status = 'OPEN') THEN
    RAISE EXCEPTION 'a day with an open cashier session is not closed' USING ERRCODE = 'HIS12';
  END IF;
  SELECT (SELECT count(*) FROM public.cashier_session s WHERE s.business_date = NEW.business_date) AS sessions,
         (SELECT coalesce(sum(s.expected_cash_paise), 0) FROM public.cashier_session s WHERE s.business_date = NEW.business_date) AS expected,
         (SELECT coalesce(sum(s.counted_cash_paise), 0) FROM public.cashier_session s WHERE s.business_date = NEW.business_date) AS counted,
         r.n AS receipts, r.cash AS r_cash, r.card AS r_card, r.upi AS r_upi,
         f.n AS refunds, f.cash AS f_cash, f.card AS f_card, f.upi AS f_upi
    INTO t
    FROM (SELECT count(*) AS n,
                 coalesce(sum(x.amount_paise) FILTER (WHERE x.mode = 'CASH'), 0) AS cash,
                 coalesce(sum(x.amount_paise) FILTER (WHERE x.mode = 'CARD'), 0) AS card,
                 coalesce(sum(x.amount_paise) FILTER (WHERE x.mode = 'UPI'), 0) AS upi
            FROM public.receipt x JOIN public.cashier_session s ON s.id = x.cashier_session_id WHERE s.business_date = NEW.business_date) r,
         (SELECT count(*) AS n,
                 coalesce(sum(x.amount_paise) FILTER (WHERE x.mode = 'CASH'), 0) AS cash,
                 coalesce(sum(x.amount_paise) FILTER (WHERE x.mode = 'CARD'), 0) AS card,
                 coalesce(sum(x.amount_paise) FILTER (WHERE x.mode = 'UPI'), 0) AS upi
            FROM public.billing_refund x JOIN public.cashier_session s ON s.id = x.cashier_session_id
           WHERE s.business_date = NEW.business_date AND x.status = 'PAID') f;
  IF (NEW.session_count, NEW.receipt_count, NEW.refund_count, NEW.receipt_cash_paise, NEW.receipt_card_paise, NEW.receipt_upi_paise,
      NEW.refund_cash_paise, NEW.refund_card_paise, NEW.refund_upi_paise, NEW.expected_cash_paise, NEW.counted_cash_paise)
     IS DISTINCT FROM
     (t.sessions, t.receipts, t.refunds, t.r_cash, t.r_card, t.r_upi, t.f_cash, t.f_card, t.f_upi, t.expected, t.counted) THEN
    RAISE EXCEPTION 'a day close stores the totals of that day''s sessions, receipts and paid refunds' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.cash_diff_paise <> NEW.counted_cash_paise - NEW.expected_cash_paise
     OR NEW.card_diff_paise <> NEW.card_settled_paise - (t.r_card - t.f_card)
     OR NEW.upi_diff_paise <> NEW.upi_settled_paise - (t.r_upi - t.f_upi) THEN
    RAISE EXCEPTION 'a day close''s differences are counted less expected cash and settled less received card and UPI' USING ERRCODE = 'HIS12';
  END IF;
  NEW.closed_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing_day_close_guard() FROM PUBLIC;
CREATE TRIGGER billing_day_close_guard BEFORE INSERT OR UPDATE ON billing_day_close
  FOR EACH ROW EXECUTE FUNCTION billing_day_close_guard();

-- Once a date is closed nothing is dated it: no session opens, no receipt is written and no refund is paid in a
-- session of that business date.
CREATE FUNCTION billing_closed_day_session() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.billing_day_close d WHERE d.business_date = NEW.business_date) THEN
    RAISE EXCEPTION 'that business day is closed: no cashier session opens on it' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing_closed_day_session() FROM PUBLIC;
CREATE TRIGGER billing_closed_day BEFORE INSERT ON cashier_session
  FOR EACH ROW EXECUTE FUNCTION billing_closed_day_session();

CREATE FUNCTION billing_closed_day_receipt() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.billing_day_close d JOIN public.cashier_session s ON s.business_date = d.business_date
              WHERE s.id = NEW.cashier_session_id) THEN
    RAISE EXCEPTION 'that business day is closed: no receipt is written on it' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing_closed_day_receipt() FROM PUBLIC;
CREATE TRIGGER billing_closed_day BEFORE INSERT ON receipt
  FOR EACH ROW EXECUTE FUNCTION billing_closed_day_receipt();

CREATE FUNCTION billing_closed_day_refund() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.billing_day_close d JOIN public.cashier_session s ON s.business_date = d.business_date
              WHERE s.id = NEW.cashier_session_id) THEN
    RAISE EXCEPTION 'that business day is closed: no refund is paid on it' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing_closed_day_refund() FROM PUBLIC;
CREATE TRIGGER billing_closed_day BEFORE UPDATE ON billing_refund
  FOR EACH ROW WHEN (NEW.status = 'PAID' AND OLD.status <> 'PAID') EXECUTE FUNCTION billing_closed_day_refund();

SELECT his_enable_audit('billing_day_close', 'full');
GRANT SELECT, INSERT ON billing_day_close TO his_app;
GRANT SELECT (id, business_date, session_count, receipt_count, refund_count, receipt_cash_paise, receipt_card_paise, receipt_upi_paise,
              refund_cash_paise, refund_card_paise, refund_upi_paise, expected_cash_paise, counted_cash_paise, card_settled_paise,
              upi_settled_paise, cash_diff_paise, card_diff_paise, upi_diff_paise, closed_at, created_by_id) ON billing_day_close TO his_report;

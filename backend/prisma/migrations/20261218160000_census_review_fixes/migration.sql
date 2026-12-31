-- Slice 17 review fixes.
-- 1. charge_guard: a bed-day's reversal is refused while a RUNNING run carries the line; the SUCCEEDED base version that the reversing run is
--    about to supersede no longer counts as a carrier (a third version could not correct a line the second one carried).
-- 2. bed_class_service_event and bed_active_event: when a class's room service and a bed's active flag changed, so a late or catch-up census
--    sees them as they were at its instant (like bed_state_event, an event row is the change, from the old value to the new).
-- 3. census_line_guard checks the line's service against the class's room service as of the run's instant.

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

CREATE TABLE "bed_class_service_event" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "bed_class_id" UUID NOT NULL,
    "from_service_id" UUID NOT NULL,
    "to_service_id" UUID NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "bed_class_service_event_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "bed_active_event" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "bed_id" UUID NOT NULL,
    "from_active" BOOLEAN NOT NULL,
    "to_active" BOOLEAN NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "bed_active_event_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "bed_class_service_event_bed_class_id_at_idx" ON "bed_class_service_event"("bed_class_id", "at");
CREATE INDEX "bed_active_event_bed_id_at_idx" ON "bed_active_event"("bed_id", "at");
ALTER TABLE "bed_class_service_event" ADD CONSTRAINT "bed_class_service_event_bed_class_id_fkey" FOREIGN KEY ("bed_class_id") REFERENCES "bed_class"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bed_class_service_event" ADD CONSTRAINT "bed_class_service_event_from_service_id_fkey" FOREIGN KEY ("from_service_id") REFERENCES "billable_service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bed_class_service_event" ADD CONSTRAINT "bed_class_service_event_to_service_id_fkey" FOREIGN KEY ("to_service_id") REFERENCES "billable_service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bed_active_event" ADD CONSTRAINT "bed_active_event_bed_id_fkey" FOREIGN KEY ("bed_id") REFERENCES "bed"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE bed_class_service_event ADD CONSTRAINT bed_class_service_event_changed CHECK (from_service_id <> to_service_id);
ALTER TABLE bed_active_event ADD CONSTRAINT bed_active_event_changed CHECK (from_active <> to_active);

SELECT his_enable_audit('bed_class_service_event', 'full');
SELECT his_enable_audit('bed_active_event', 'full');
REVOKE ALL ON bed_class_service_event, bed_active_event FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON bed_class_service_event, bed_active_event TO his_app;
CREATE TRIGGER inpatient_frozen_guard BEFORE UPDATE ON bed_class_service_event FOR EACH ROW EXECUTE FUNCTION inpatient_frozen_guard();
CREATE TRIGGER inpatient_frozen_guard BEFORE UPDATE ON bed_active_event FOR EACH ROW EXECUTE FUNCTION inpatient_frozen_guard();

-- The events are written by the change itself (AFTER trigger), never by the application.
CREATE FUNCTION bed_class_service_event_write() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.service_id IS DISTINCT FROM OLD.service_id THEN
    INSERT INTO public.bed_class_service_event (bed_class_id, from_service_id, to_service_id, created_by_id)
    VALUES (NEW.id, OLD.service_id, NEW.service_id, public.his_current_user_id());
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION bed_class_service_event_write() FROM PUBLIC;
CREATE TRIGGER bed_class_service_event_write AFTER UPDATE ON bed_class FOR EACH ROW EXECUTE FUNCTION bed_class_service_event_write();

CREATE FUNCTION bed_active_event_write() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.active IS DISTINCT FROM OLD.active THEN
    INSERT INTO public.bed_active_event (bed_id, from_active, to_active, created_by_id)
    VALUES (NEW.id, OLD.active, NEW.active, public.his_current_user_id());
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION bed_active_event_write() FROM PUBLIC;
CREATE TRIGGER bed_active_event_write AFTER UPDATE ON bed FOR EACH ROW EXECUTE FUNCTION bed_active_event_write();

-- The room service of a class as of an instant: the one the first later change moved away from, else the current one.
CREATE FUNCTION bed_class_service_at(p_class uuid, p_at timestamptz) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT COALESCE(
    (SELECT e.from_service_id FROM public.bed_class_service_event e WHERE e.bed_class_id = p_class AND e.at > p_at ORDER BY e.at, e.created_at, e.id LIMIT 1),
    (SELECT c.service_id FROM public.bed_class c WHERE c.id = p_class))
$$;
REVOKE ALL ON FUNCTION bed_class_service_at(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bed_class_service_at(uuid, timestamptz) TO his_app;

CREATE OR REPLACE FUNCTION census_line_guard() RETURNS trigger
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
  IF NOT EXISTS (SELECT 1 FROM public.bed_class c WHERE c.id = NEW.bed_class_id AND public.bed_class_service_at(c.id, run.as_of) = NEW.service_id) THEN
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

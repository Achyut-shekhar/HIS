-- Slice 9, closing the visit (workflows Front office and OPD step 11). The
-- enum value NOT_SEEN was added by the previous migration; it is used here.
--
-- 1. The columns of a visit closed as not seen are set exactly when it is
--    (CHECK), and encounter_state_times knows the new state: like a
--    cancelled visit it was never called in, and it keeps the token it had.
ALTER TABLE encounter DROP CONSTRAINT encounter_state_times;
ALTER TABLE encounter ADD CONSTRAINT encounter_state_times CHECK (CASE status
    WHEN 'REGISTERED' THEN token_no IS NULL AND called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NULL AND payer_kind = 'CASH'
    WHEN 'WAITING' THEN token_no IS NOT NULL AND called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NULL
    WHEN 'IN_CONSULTATION' THEN token_no IS NOT NULL AND called_at IS NOT NULL AND completed_at IS NULL AND cancelled_at IS NULL
    WHEN 'COMPLETED' THEN token_no IS NOT NULL AND called_at IS NOT NULL AND completed_at IS NOT NULL AND cancelled_at IS NULL
    WHEN 'CANCELLED' THEN called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NOT NULL
    WHEN 'NOT_SEEN' THEN called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NULL
    ELSE false END);
ALTER TABLE encounter ADD CONSTRAINT encounter_not_seen CHECK (
  (status = 'NOT_SEEN') = (not_seen_at IS NOT NULL AND not_seen_reason IS NOT NULL AND not_seen_by_id IS NOT NULL)
  AND (status = 'NOT_SEEN' OR (not_seen_at IS NULL AND not_seen_reason IS NULL AND not_seen_by_id IS NULL))
  AND (not_seen_reason IS NULL OR (his_is_clean_text(not_seen_reason) AND char_length(not_seen_reason) >= 3 AND not_seen_reason !~ '  ')));

-- 2. The visit's guard (HIS11), replaced: as before, and
--    REGISTERED or WAITING -> NOT_SEEN  only once the visit's day has ended (service_date < hospital_today()), with
--                                       a reason, the closing user (the acting one) and the token kept; final;
--    REGISTERED -> WAITING and WAITING -> IN_CONSULTATION  refused once the visit's day has ended (paying the
--                                       fee issues the token, so a stale fee cannot be collected either).
--    An IN_CONSULTATION visit of an earlier day is still finished by its doctor.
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
  NEW.not_seen_at := OLD.not_seen_at;

  IF OLD.status = 'REGISTERED' AND NEW.status = 'WAITING' THEN
    IF NEW.token_no IS NULL OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a visit gets its token as it starts waiting' USING ERRCODE = 'HIS11';
    END IF;
    IF OLD.service_date < public.hospital_today() THEN
      RAISE EXCEPTION 'the day of this visit has ended: its fee is no longer collected' USING ERRCODE = 'HIS11';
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
  ELSIF OLD.status IN ('REGISTERED', 'WAITING') AND NEW.status = 'NOT_SEEN' THEN
    IF OLD.service_date >= public.hospital_today() THEN
      RAISE EXCEPTION 'a visit is closed as not seen only after its day has ended' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL OR NEW.not_seen_reason IS NULL
       OR NEW.not_seen_by_id IS DISTINCT FROM public.his_current_user_id() THEN
      RAISE EXCEPTION 'a visit closed as not seen has a reason, the person who closed it and the token it had' USING ERRCODE = 'HIS11';
    END IF;
    NEW.not_seen_at := now();
  ELSIF OLD.status = 'WAITING' AND NEW.status = 'IN_CONSULTATION' THEN
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'calling in and finishing change only the status' USING ERRCODE = 'HIS11';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor calls the patient in and finishes the visit' USING ERRCODE = 'HIS11';
    END IF;
    IF OLD.service_date < public.hospital_today() THEN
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


-- 3. A charge (HIS12), replaced (as in opd_dispensing_rules) and: the unpaid fee charge of a visit closed as not
--    seen may be reversed (a REVERSAL repeating the CHARGE, never once paid; charge_source_unique allows one).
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
    IF NEW.source_type = 'OPD_CONSULTATION' AND enc.status <> 'NOT_SEEN' THEN
      RAISE EXCEPTION 'a consultation fee is reversed only for a visit closed as not seen' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.source_type = 'PHARMACY_DISPENSE_LINE'
       AND NOT EXISTS (SELECT 1 FROM public.dispense_line l JOIN public.dispense d ON d.id = l.dispense_id
                        WHERE l.id = NEW.source_id AND d.status = 'CANCELLED') THEN
      RAISE EXCEPTION 'a medicine charge is reversed only for a cancelled dispense' USING ERRCODE = 'HIS12';
    END IF;
    IF EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = orig.id) THEN
      RAISE EXCEPTION 'a paid charge is not reversed: it needs a refund' USING ERRCODE = 'HIS12';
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
    IF NEW.service_date <> public.hospital_today() THEN
      RAISE EXCEPTION 'an order item is charged on the hospital date of ordering' USING ERRCODE = 'HIS12';
    END IF;
  ELSIF NEW.service_date <> enc.service_date THEN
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
  IF EXISTS (
    SELECT 1 FROM public.tariff o JOIN public.price_list ol ON ol.id = o.price_list_id
     WHERE o.service_id = NEW.service_id
       AND (o.doctor_id IS NULL OR o.doctor_id = NEW.doctor_staff_id)
       AND o.valid_from <= NEW.service_date AND (o.valid_to IS NULL OR o.valid_to > NEW.service_date)
       AND (o.price_list_id = NEW.price_list_id OR (falls_back AND ol.payer_type = 'CASH'))
       AND (CASE WHEN o.price_list_id = NEW.price_list_id THEN 1 ELSE 3 END) + (CASE WHEN o.doctor_id IS NULL THEN 1 ELSE 0 END) < used_rank) THEN
    RAISE EXCEPTION 'a charge uses the first price in force, in resolvePrices'' order' USING ERRCODE = 'HIS12';
  END IF;
  IF list.payer_type = 'CASH' AND NEW.amount_paise > 0
     AND enc.status <> (CASE WHEN NEW.source_type = 'OPD_ORDER_ITEM' THEN 'IN_CONSULTATION' ELSE 'REGISTERED' END)::public.opd_visit_status THEN
    RAISE EXCEPTION 'a cash fee is charged only on a visit waiting for it (an order: on a visit with the doctor)' USING ERRCODE = 'HIS12';
  END IF;
  IF EXISTS (SELECT 1 FROM public.charge_exception x WHERE x.source_type = NEW.source_type AND x.source_id = NEW.source_id) THEN
    RAISE EXCEPTION 'this source already has a charge exception' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $$;

-- 4. At commit (HIS11): a visit closed as not seen has the REVERSAL of every unpaid fee charge it had, written in the
--    transaction that closes it. A paid fee keeps its receipt (the refund is slice 10).
CREATE FUNCTION encounter_not_seen_reversed() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status = 'NOT_SEEN' AND EXISTS (
       SELECT 1 FROM public.charge c
        WHERE c.source_type = 'OPD_CONSULTATION' AND c.source_id = NEW.id AND c.entry_type = 'CHARGE'
          AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM public.charge r WHERE r.source_type = c.source_type AND r.source_id = c.source_id AND r.entry_type = 'REVERSAL')) THEN
    RAISE EXCEPTION 'the unpaid fee of a visit closed as not seen is reversed in the transaction that closes it' USING ERRCODE = 'HIS11';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION encounter_not_seen_reversed() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER encounter_not_seen_reversed AFTER UPDATE ON encounter
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION encounter_not_seen_reversed();

-- 5. Grants: only the new columns (his_app already updates status and version). Reports may count when, never the reason.
GRANT UPDATE (not_seen_at, not_seen_reason, not_seen_by_id) ON encounter TO his_app;
GRANT SELECT (not_seen_at) ON encounter TO his_report;

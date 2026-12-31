-- Slice 24 probe fixes (DC-P2, P3, P4, P5, P6). Each replaced function starts from its latest definition: ip_bill_is_current (20261220211000), receipt_guard and
-- billing_refund_guard (20261220212000), ip_discharge_credit_guard (20261220211000), ip_med_return_guard (20261219155000), billing_discount_guard (20261219221000).

-- ---- DC-P5: a bill is current only while the net charges (a discount lowers them without a ledger row) are what the bill froze.
CREATE OR REPLACE FUNCTION ip_bill_is_current(p_bill uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT b.status = 'LIVE'
       AND NOT EXISTS (SELECT 1 FROM public.charge c WHERE c.encounter_id = b.encounter_id
                          AND NOT EXISTS (SELECT 1 FROM public.ip_bill_line l WHERE l.bill_id = b.id AND l.charge_id = c.id))
       AND NOT EXISTS (SELECT 1 FROM public.charge_credit k WHERE k.encounter_id = b.encounter_id
                          AND NOT EXISTS (SELECT 1 FROM public.ip_bill_line l WHERE l.bill_id = b.id AND l.credit_id = k.id))
       AND coalesce((SELECT sum(r.amount_paise) FROM public.receipt r WHERE r.encounter_id = b.encounter_id AND r.kind = 'DEPOSIT'), 0) = b.deposits_paise
       AND public.admission_net_charges_paise(b.admission_id) = b.net_charges_paise
      FROM public.ip_bill b WHERE b.id = p_bill), false)
$$;

-- ---- DC-P2: no settlement while a discharge credit is proposed or approved on the final bill.
CREATE OR REPLACE FUNCTION public.receipt_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  sess record;
  enc record;
  adm record;
  fy_start integer;
  label text;
  issued bigint;
  expected_no text;
  due bigint;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a receipt never changes: a refund is a new row' USING ERRCODE = 'HIS12';
  END IF;
  SELECT s.status, s.cashier_user_id, s.business_date INTO sess
    FROM public.cashier_session s WHERE s.id = NEW.cashier_session_id FOR SHARE;
  IF NOT FOUND OR sess.status <> 'OPEN' OR sess.cashier_user_id IS DISTINCT FROM public.his_current_user_id() THEN
    RAISE EXCEPTION 'a receipt is written only in the writer''s own open session' USING ERRCODE = 'HIS12';
  END IF;
  IF sess.business_date <> public.hospital_today() THEN
    RAISE EXCEPTION 'a receipt is written only in a session of today: close the earlier day''s session' USING ERRCODE = 'HIS12';
  END IF;
  SELECT e.patient_id, e.status, e.type INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id FOR SHARE;
  IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a receipt is for its visit''s patient' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.kind = 'DEPOSIT' THEN
    SELECT a.status, a.patient_id INTO adm FROM public.admission a WHERE a.encounter_id = NEW.encounter_id FOR SHARE;
    IF enc.type <> 'IPD' OR NOT FOUND OR adm.status NOT IN ('STARTED', 'ALLOTTED', 'IN_WARD') OR adm.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a deposit is for a live inpatient admission of the patient (deposit_not_allowed)' USING ERRCODE = 'HIS23';
    END IF;
  ELSIF NEW.kind::text = 'SETTLEMENT' THEN
    SELECT a.id, a.status::text AS status, a.patient_id INTO adm FROM public.admission a WHERE a.encounter_id = NEW.encounter_id FOR SHARE;
    IF enc.type <> 'IPD' OR NOT FOUND OR adm.status <> 'IN_WARD' OR adm.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a settlement is for an inpatient admission of the patient that is in the ward' USING ERRCODE = 'HIS32';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.ip_bill b WHERE b.admission_id = adm.id AND b.kind = 'FINAL' AND b.status = 'LIVE' AND public.ip_bill_is_current(b.id)) THEN
      RAISE EXCEPTION 'a settlement needs a current final bill' USING ERRCODE = 'HIS32';
    END IF;
    IF public.ip_gate_pass_issued(adm.id) THEN
      RAISE EXCEPTION 'a settlement is not taken once the gate pass is issued' USING ERRCODE = 'HIS32';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ip_discharge_credit c JOIN public.ip_bill b ON b.id = c.final_bill_id
                WHERE c.admission_id = adm.id AND b.status = 'LIVE' AND c.status IN ('PENDING', 'APPROVED')) THEN
      RAISE EXCEPTION 'a settlement is not taken while a discharge credit is proposed or approved' USING ERRCODE = 'HIS32';
    END IF;
    due := -public.admission_balance_paise(adm.id);
    IF due < 1 OR NEW.amount_paise < 1 OR NEW.amount_paise > due THEN
      RAISE EXCEPTION 'a settlement is at most the amount due' USING ERRCODE = 'HIS32';
    END IF;
  ELSE
    IF enc.type = 'IPD' THEN
      RAISE EXCEPTION 'an inpatient encounter takes deposit and settlement receipts only' USING ERRCODE = 'HIS23';
    END IF;
    IF enc.status NOT IN ('REGISTERED', 'IN_CONSULTATION', 'COMPLETED') AND NOT (enc.type = 'EMERGENCY' AND enc.status = 'WAITING') THEN
      RAISE EXCEPTION 'a receipt pays a visit waiting for its fee or with orders (never a cancelled one)' USING ERRCODE = 'HIS12';
    END IF;
  END IF;
  fy_start := extract(year FROM sess.business_date)::integer - CASE WHEN extract(month FROM sess.business_date) < 4 THEN 1 ELSE 0 END;
  label := lpad((fy_start % 100)::text, 2, '0') || lpad(((fy_start + 1) % 100)::text, 2, '0');
  SELECT c.last_value INTO issued FROM public.number_series_counter c WHERE c.series = 'billing.receipt' AND c.period = label;
  expected_no := 'RC-' || label || '-' || (CASE WHEN issued < 1000000 THEN lpad(issued::text, 6, '0') ELSE issued::text END);
  IF expected_no IS NULL OR NEW.receipt_no <> expected_no THEN
    RAISE EXCEPTION 'a receipt''s number is the one its year''s counter handed out' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $function$;

-- ---- DC-P3 and DC-P6: a refund bound to a superseded final bill is dead (it neither counts nor pays); one deposit receipt can carry several refunds of the deposit
-- left over while together they are at most the receipt; paying such a refund needs the live current final bill.
CREATE OR REPLACE FUNCTION billing_refund_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  ch record;
  rc record;
  adm_status text;
  adm_id uuid;
  bill record;
  reason record;
  sess record;
  fy_start integer;
  label text;
  issued bigint;
  expected_no text;
  live_refunds bigint;
  available bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PENDING' THEN
      RAISE EXCEPTION 'a new refund is pending' USING ERRCODE = 'HIS12';
    END IF;
    NEW.version := 0;
    IF NEW.charge_id IS NOT NULL AND NEW.final_bill_id IS NOT NULL THEN
      RAISE EXCEPTION 'only the refund of a deposit is bound to a final bill' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.charge_id IS NULL THEN
      SELECT r.kind, r.amount_paise, r.encounter_id INTO rc FROM public.receipt r WHERE r.id = NEW.receipt_id;
      IF NOT FOUND OR rc.kind <> 'DEPOSIT' THEN
        RAISE EXCEPTION 'a refund without a charge is of a deposit receipt' USING ERRCODE = 'HIS23';
      END IF;
      SELECT a.status::text, a.id INTO adm_status, adm_id FROM public.admission a WHERE a.encounter_id = rc.encounter_id FOR SHARE;
      IF NEW.final_bill_id IS NULL THEN
        IF adm_status IS DISTINCT FROM 'CANCELLED' THEN
          RAISE EXCEPTION 'a deposit is refunded only for a cancelled admission (deposit_not_allowed)' USING ERRCODE = 'HIS23';
        END IF;
        IF NEW.amount_paise <> rc.amount_paise THEN
          RAISE EXCEPTION 'a deposit refund is of the whole deposit receipt' USING ERRCODE = 'HIS23';
        END IF;
      ELSE
        SELECT b.admission_id, b.kind, b.status INTO bill FROM public.ip_bill b WHERE b.id = NEW.final_bill_id;
        IF adm_status IS DISTINCT FROM 'IN_WARD' OR NOT FOUND OR bill.kind <> 'FINAL' OR bill.status <> 'LIVE' OR bill.admission_id <> adm_id
           OR NOT public.ip_bill_is_current(NEW.final_bill_id) THEN
          RAISE EXCEPTION 'the deposit left over is refunded for a patient in the ward, on the current final bill' USING ERRCODE = 'HIS23';
        END IF;
        IF NEW.amount_paise < 1 OR NEW.amount_paise > rc.amount_paise THEN
          RAISE EXCEPTION 'a refund of the deposit left over is at most the deposit receipt' USING ERRCODE = 'HIS23';
        END IF;
        SELECT coalesce(sum(f.amount_paise), 0) INTO live_refunds
          FROM public.billing_refund f JOIN public.receipt r ON r.id = f.receipt_id
         WHERE r.encounter_id = rc.encounter_id AND r.kind = 'DEPOSIT' AND f.charge_id IS NULL AND f.status <> 'REJECTED' AND f.status <> 'WITHDRAWN'
           AND (f.status = 'PAID' OR f.final_bill_id IS NULL OR EXISTS (SELECT 1 FROM public.ip_bill fb WHERE fb.id = f.final_bill_id AND fb.status = 'LIVE'));
        IF (SELECT coalesce(sum(f.amount_paise), 0) FROM public.billing_refund f WHERE f.receipt_id = NEW.receipt_id AND f.charge_id IS NULL
               AND f.status <> 'REJECTED' AND f.status <> 'WITHDRAWN'
               AND (f.status = 'PAID' OR f.final_bill_id IS NULL OR EXISTS (SELECT 1 FROM public.ip_bill fb WHERE fb.id = f.final_bill_id AND fb.status = 'LIVE')))
           + NEW.amount_paise > rc.amount_paise THEN
          RAISE EXCEPTION 'the refunds of one deposit receipt are never more than the receipt' USING ERRCODE = 'HIS23';
        END IF;
        SELECT coalesce(sum(r.amount_paise) FILTER (WHERE r.kind = 'DEPOSIT'), 0) + coalesce(sum(r.amount_paise) FILTER (WHERE r.kind::text = 'SETTLEMENT'), 0)
               - public.admission_net_charges_paise(adm_id) INTO available
          FROM public.receipt r WHERE r.encounter_id = rc.encounter_id;
        IF live_refunds + NEW.amount_paise > available THEN
          RAISE EXCEPTION 'the refunds of the deposit are never more than what is left after the charges' USING ERRCODE = 'HIS23';
        END IF;
      END IF;
    ELSE
      SELECT c.entry_type, c.source_type, c.source_id, c.encounter_id, p.payer_type, a.receipt_id, a.amount_paise AS paid INTO ch
        FROM public.charge c
        JOIN public.price_list p ON p.id = c.price_list_id
        JOIN public.receipt_allocation a ON a.charge_id = c.id
       WHERE c.id = NEW.charge_id;
      IF NOT FOUND OR ch.entry_type <> 'CHARGE' OR ch.payer_type <> 'CASH' OR ch.source_type NOT IN ('OPD_ORDER_ITEM', 'OPD_CONSULTATION') THEN
        RAISE EXCEPTION 'a refund is of a paid cash charge of a test or of a consultation fee' USING ERRCODE = 'HIS12';
      END IF;
      IF NEW.receipt_id <> ch.receipt_id OR NEW.amount_paise <> ch.paid THEN
        RAISE EXCEPTION 'a refund repeats the receipt and the amount that paid the charge' USING ERRCODE = 'HIS12';
      END IF;
      IF EXISTS (SELECT 1 FROM public.charge x WHERE x.source_type = ch.source_type AND x.source_id = ch.source_id AND x.entry_type = 'REVERSAL') THEN
        RAISE EXCEPTION 'a reversed charge is not refunded' USING ERRCODE = 'HIS12';
      END IF;
      IF ch.source_type = 'OPD_ORDER_ITEM'
         AND NOT EXISTS (SELECT 1 FROM public.clinical_order_item i WHERE i.id = ch.source_id AND i.status = 'ORDERED') THEN
        RAISE EXCEPTION 'a test is refunded only while it is ordered' USING ERRCODE = 'HIS12';
      END IF;
      IF ch.source_type = 'OPD_CONSULTATION'
         AND NOT EXISTS (SELECT 1 FROM public.encounter e WHERE e.id = ch.encounter_id AND e.status = 'NOT_SEEN') THEN
        RAISE EXCEPTION 'a consultation fee is refunded only for a visit closed as not seen' USING ERRCODE = 'HIS12';
      END IF;
    END IF;
    SELECT r.active, r.note_required INTO reason FROM public.billing_refund_reason r WHERE r.code = NEW.reason_code;
    IF NOT FOUND OR NOT reason.active OR (reason.note_required AND NEW.note IS NULL) THEN
      RAISE EXCEPTION 'a refund has an active reason, and a note when the reason needs one' USING ERRCODE = 'HIS12';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.charge_id, NEW.receipt_id, NEW.amount_paise, NEW.reason_code, NEW.note, NEW.created_at, NEW.final_bill_id)
     IS DISTINCT FROM (OLD.id, OLD.charge_id, OLD.receipt_id, OLD.amount_paise, OLD.reason_code, OLD.note, OLD.created_at, OLD.final_bill_id) THEN
    RAISE EXCEPTION 'what a refund is never changes' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a refund moves its version by one' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.charge_id IS NOT NULL THEN
    SELECT c.source_type, c.source_id INTO ch FROM public.charge c WHERE c.id = NEW.charge_id;
  ELSE
    SELECT NULL::public.billing_charge_source AS source_type, NULL::uuid AS source_id INTO ch; -- plpgsql reads a record whole: it must be assigned
  END IF;
  IF OLD.status = 'PENDING' AND NEW.status IN ('APPROVED', 'REJECTED', 'WITHDRAWN') THEN
    IF NOT EXISTS (SELECT 1 FROM public.approval_request a
                    WHERE a.kind = 'billing.refund' AND a.subject_id = NEW.id AND a.status::text = NEW.status::text) THEN
      RAISE EXCEPTION 'a refund is decided as its approval request says' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.status = 'APPROVED' AND NEW.charge_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.charge x
                                            WHERE x.source_type = ch.source_type AND x.source_id = ch.source_id AND x.entry_type = 'REVERSAL') THEN
      RAISE EXCEPTION 'a refund is approved only on a charge that is not reversed yet' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.status = 'APPROVED' AND NEW.final_bill_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.ip_bill b WHERE b.id = NEW.final_bill_id AND b.status = 'LIVE' AND public.ip_bill_is_current(b.id)) THEN
      RAISE EXCEPTION 'a refund of the deposit left over is approved only on the current final bill' USING ERRCODE = 'HIS23';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'APPROVED' AND NEW.status = 'PAID' THEN
    IF NEW.final_bill_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.ip_bill b WHERE b.id = NEW.final_bill_id AND b.status = 'LIVE' AND public.ip_bill_is_current(b.id)) THEN
      RAISE EXCEPTION 'a refund of the deposit left over is paid only on the current final bill' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.charge_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.charge x WHERE x.source_type = ch.source_type AND x.source_id = ch.source_id AND x.entry_type = 'REVERSAL') THEN
      RAISE EXCEPTION 'a refund is paid only once its charge is reversed' USING ERRCODE = 'HIS12';
    END IF;
    SELECT s.status, s.cashier_user_id, s.business_date INTO sess
      FROM public.cashier_session s WHERE s.id = NEW.cashier_session_id FOR SHARE;
    IF NOT FOUND OR sess.status <> 'OPEN' OR sess.cashier_user_id IS DISTINCT FROM public.his_current_user_id() THEN
      RAISE EXCEPTION 'a refund is paid only in the payer''s own open session' USING ERRCODE = 'HIS12';
    END IF;
    IF sess.business_date <> public.hospital_today() THEN
      RAISE EXCEPTION 'a refund is paid only in a session of today' USING ERRCODE = 'HIS12';
    END IF;
    fy_start := extract(year FROM sess.business_date)::integer - CASE WHEN extract(month FROM sess.business_date) < 4 THEN 1 ELSE 0 END;
    label := lpad((fy_start % 100)::text, 2, '0') || lpad(((fy_start + 1) % 100)::text, 2, '0');
    SELECT c.last_value INTO issued FROM public.number_series_counter c WHERE c.series = 'billing.refund' AND c.period = label;
    expected_no := 'RF-' || label || '-' || (CASE WHEN issued < 1000000 THEN lpad(issued::text, 6, '0') ELSE issued::text END);
    IF expected_no IS NULL OR NEW.refund_no IS DISTINCT FROM expected_no THEN
      RAISE EXCEPTION 'a refund''s number is the one its year''s counter handed out' USING ERRCODE = 'HIS12';
    END IF;
    NEW.paid_at := now();
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'this change of a refund is not allowed' USING ERRCODE = 'HIS12';
END $$;

DROP INDEX billing_refund_one_live_deposit;
CREATE UNIQUE INDEX "billing_refund_one_live_deposit" ON "billing_refund"("receipt_id") WHERE (charge_id IS NULL AND final_bill_id IS NULL AND status <> 'REJECTED' AND status <> 'WITHDRAWN');

-- ---- DC-P2 backstop: the credit is approved only for the amount still due.
CREATE OR REPLACE FUNCTION ip_discharge_credit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  bill record;
  payer text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'PENDING' OR NEW.status = 'PENDING' THEN
      RAISE EXCEPTION 'a decided discharge credit is frozen' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.version <> OLD.version + 1 OR (to_jsonb(NEW) - ARRAY['status', 'version', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a decision changes only the credit''s status' USING ERRCODE = 'HIS32';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.kind = 'billing.discharge_credit' AND a.subject_id = NEW.id AND a.status::text = NEW.status) THEN
      RAISE EXCEPTION 'a discharge credit is decided as its approval request says' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.status = 'APPROVED' AND NOT EXISTS (SELECT 1 FROM public.ip_bill b WHERE b.id = NEW.final_bill_id AND b.kind = 'FINAL' AND b.status = 'LIVE') THEN
      RAISE EXCEPTION 'a discharge credit is approved only on a live final bill' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.status = 'APPROVED' AND NEW.amount_paise <> -public.admission_balance_paise(NEW.admission_id) THEN
      RAISE EXCEPTION 'a discharge credit is approved only for the amount still due' USING ERRCODE = 'HIS32';
    END IF;
    RETURN NEW;
  END IF;
  SELECT a.status::text AS status, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id FOR SHARE;
  IF NOT FOUND OR adm.status <> 'IN_WARD' OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a discharge credit is for a patient in the ward' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.status <> 'PENDING' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a new discharge credit is pending' USING ERRCODE = 'HIS32';
  END IF;
  SELECT b.admission_id, b.kind, b.status, b.price_list_id INTO bill FROM public.ip_bill b WHERE b.id = NEW.final_bill_id;
  IF NOT FOUND OR bill.kind <> 'FINAL' OR bill.status <> 'LIVE' OR bill.admission_id <> NEW.admission_id OR NOT public.ip_bill_is_current(NEW.final_bill_id) THEN
    RAISE EXCEPTION 'a discharge credit is bound to the current final bill of its admission' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.amount_paise <> -public.admission_balance_paise(NEW.admission_id) THEN
    RAISE EXCEPTION 'a discharge credit is for the amount due' USING ERRCODE = 'HIS32';
  END IF;
  SELECT p.payer_type::text INTO payer FROM public.price_list p WHERE p.id = bill.price_list_id;
  IF NEW.reason = 'PAYER_WILL_PAY' AND payer = 'CASH' THEN
    RAISE EXCEPTION 'Payer will pay is for a panel admission' USING ERRCODE = 'HIS32';
  END IF;
  RETURN NEW;
END $$;

-- ---- DC-P4: no new medicine return while the pharmacy clearance stands.
CREATE OR REPLACE FUNCTION ip_med_return_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  adm record;
  ln record;
  returned bigint;
  left_milli bigint;
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR (TG_OP = 'INSERT' AND adm.status <> 'IN_WARD') THEN
    RAISE EXCEPTION 'medicines are returned for a patient who is in the ward' USING ERRCODE = 'HIS28';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'restocked', 'discarded', 'discard_reason', 'checked_at', 'checked_by_id', 'version', 'updated_at', 'updated_by_id'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'restocked', 'discarded', 'discard_reason', 'checked_at', 'checked_by_id', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a return never changes but to be checked' USING ERRCODE = 'HIS28';
    END IF;
    IF OLD.status <> 'PENDING_CHECK' OR NEW.status <> 'CHECKED' OR NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'a return is checked once, moving its version by one' USING ERRCODE = 'HIS28';
    END IF;
    IF NOT public.ipd_pharmacist_may(uid, 'pharmacy.return.check') THEN
      RAISE EXCEPTION 'only a pharmacist checks a return' USING ERRCODE = 'HIS28';
    END IF;
    IF NEW.restocked > 0 AND NOT EXISTS (
         SELECT 1 FROM public.ip_dispense_line l JOIN public.drug_batch b ON b.id = l.batch_id WHERE l.id = OLD.line_id AND b.expiry_date >= public.hospital_today()) THEN
      RAISE EXCEPTION 'units of an expired batch never go back on the shelf' USING ERRCODE = 'HIS28';
    END IF;
    NEW.checked_at := now();
    NEW.checked_by_id := uid;
    RETURN NEW;
  END IF;
  IF adm.encounter_id <> NEW.encounter_id OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a return is for its admission''s encounter and patient' USING ERRCODE = 'HIS28';
  END IF;
  IF NOT public.ipd_nurse_may(NEW.admission_id, uid, 'inpatient.medication.administer') THEN
    RAISE EXCEPTION 'only a nurse of the ward the patient is in returns medicines' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.status <> 'PENDING_CHECK' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a new return waits for the pharmacy''s check' USING ERRCODE = 'HIS28';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ip_discharge_clearance c WHERE c.admission_id = NEW.admission_id AND c.kind = 'PHARMACY' AND c.undone_at IS NULL) THEN
    RAISE EXCEPTION 'the pharmacy clearance is recorded: undo it before medicines are sent back' USING ERRCODE = 'HIS28';
  END IF;
  -- Serialise the returns of one line, then count what was already returned.
  SELECT l.quantity, l.cancelled_at, d.admission_id, o.dose_unit INTO ln
    FROM public.ip_dispense_line l JOIN public.ip_dispense d ON d.id = l.dispense_id JOIN public.ip_med_order o ON o.id = l.order_id
   WHERE l.id = NEW.line_id FOR NO KEY UPDATE OF l;
  IF NOT FOUND OR ln.admission_id <> NEW.admission_id THEN
    RAISE EXCEPTION 'a return is from a line of its admission' USING ERRCODE = 'HIS28';
  END IF;
  IF ln.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'nothing is returned from a cancelled line' USING ERRCODE = 'HIS28';
  END IF;
  SELECT coalesce(sum(r.units), 0) INTO returned FROM public.ip_med_return r WHERE r.line_id = NEW.line_id;
  IF ln.dose_unit IN ('TABLET', 'CAPSULE') THEN
    left_milli := ln.quantity::bigint * 1000 - public.ip_line_given_milli(NEW.line_id) - returned * 1000;
  ELSE
    left_milli := (ln.quantity::bigint - returned) * 1000;
  END IF;
  IF NEW.units::bigint * 1000 > left_milli THEN
    RAISE EXCEPTION 'a return is at most the units left on the line' USING ERRCODE = 'HIS28';
  END IF;
  RETURN NEW;
END $$;

-- ---- DC-P5 (DC14): no discount on an inpatient charge.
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
    IF EXISTS (SELECT 1 FROM public.charge c1 JOIN public.encounter e1 ON e1.id = c1.encounter_id WHERE c1.id = NEW.charge_id AND e1.type = 'IPD') THEN
      RAISE EXCEPTION 'an inpatient charge is not discounted' USING ERRCODE = 'HIS12';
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

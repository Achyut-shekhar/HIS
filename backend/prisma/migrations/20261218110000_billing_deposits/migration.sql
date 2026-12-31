-- Slice 16, billing part (AD3, AD5, AD13.5): deposits. A DEPOSIT receipt is an advance against a live inpatient admission (no allocations);
-- a deposit refund is the refund of a whole deposit receipt of a cancelled admission (billing_refund.charge_id is null); the balance of an
-- admission is read through one SQL function. The inpatient migrations (20261218100xxx) added receipt.kind and inpatient_deposit_paise.

-- 1. Refund of a deposit receipt: charge_id becomes optional; one live refund per deposit receipt.
ALTER TABLE "billing_refund" ALTER COLUMN "charge_id" DROP NOT NULL;
CREATE UNIQUE INDEX "billing_refund_one_live_deposit" ON "billing_refund"("receipt_id") WHERE (charge_id IS NULL AND status <> 'REJECTED' AND status <> 'WITHDRAWN');

-- True for a deposit receipt (read by the CHECK below; a receipt never changes, so the answer never does).
CREATE FUNCTION receipt_is_deposit(p_receipt uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT r.kind = 'DEPOSIT' FROM public.receipt r WHERE r.id = p_receipt), false)
$$;
REVOKE ALL ON FUNCTION receipt_is_deposit(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION receipt_is_deposit(uuid) TO his_app;
ALTER TABLE billing_refund ADD CONSTRAINT billing_refund_subject CHECK (charge_id IS NOT NULL OR public.receipt_is_deposit(receipt_id));

-- 2. The balance of an admission (AD3): deposits less deposit refunds paid (inpatient_deposit_paise) less its net charges (charges not
-- reversed, each less its approved discount). Signed: negative means the patient owes. One function for the deposits list, the admission
-- desk and the cashier.
CREATE FUNCTION admission_net_charges_paise(p_admission uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(sum(public.charge_payable_paise(c.id)), 0)::bigint
    FROM public.charge c JOIN public.admission a ON a.encounter_id = c.encounter_id
   WHERE a.id = p_admission AND c.entry_type = 'CHARGE'
     AND NOT EXISTS (SELECT 1 FROM public.charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL')
$$;
REVOKE ALL ON FUNCTION admission_net_charges_paise(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admission_net_charges_paise(uuid) TO his_app;
CREATE FUNCTION admission_balance_paise(p_admission uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT public.inpatient_deposit_paise(p_admission) - public.admission_net_charges_paise(p_admission)
$$;
REVOKE ALL ON FUNCTION admission_balance_paise(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admission_balance_paise(uuid) TO his_app;

-- 3. receipt_guard: a DEPOSIT receipt is for the IPD encounter of a live (not cancelled) admission of the same patient, in the writer's own
-- open session of today, with the number its counter handed out. A CHARGES receipt is never for an inpatient encounter yet (slice 17).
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
  ELSE
    IF enc.type = 'IPD' THEN
      RAISE EXCEPTION 'an inpatient encounter takes deposit receipts only' USING ERRCODE = 'HIS23';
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

-- 4. Allocations belong to CHARGES receipts only (a deposit pays no charge), and the balance checks follow the kind: a CHARGES receipt's
-- allocations add up to its amount; a DEPOSIT receipt has none (checked at commit, and again for each allocation written).
CREATE OR REPLACE FUNCTION public.receipt_allocation_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  ch record;
  enc_status public.opd_visit_status;
  enc_type public.opd_encounter_type;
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
     AND c.patient_id = r.patient_id AND c.encounter_id = r.encounter_id AND r.kind = 'CHARGES'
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
  SELECT e.status, e.type INTO enc_status, enc_type FROM public.receipt r JOIN public.encounter e ON e.id = r.encounter_id WHERE r.id = NEW.receipt_id;
  IF ch.source_type = 'OPD_CONSULTATION' AND enc_status <> 'REGISTERED' AND enc_type <> 'EMERGENCY'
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
END $function$;

CREATE OR REPLACE FUNCTION receipt_balanced() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  allocated bigint;
  allocations integer;
BEGIN
  SELECT coalesce(sum(a.amount_paise), 0), count(*) INTO allocated, allocations FROM public.receipt_allocation a WHERE a.receipt_id = NEW.id;
  IF NEW.kind = 'DEPOSIT' THEN
    IF allocations <> 0 THEN
      RAISE EXCEPTION 'a deposit receipt pays no charge' USING ERRCODE = 'HIS12';
    END IF;
  ELSIF allocated <> NEW.amount_paise THEN
    RAISE EXCEPTION 'a receipt''s allocations add up to its amount' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION receipt_allocation_balanced() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r record;
BEGIN
  SELECT x.amount_paise, x.kind INTO r FROM public.receipt x WHERE x.id = NEW.receipt_id;
  IF r.kind = 'DEPOSIT' THEN
    RAISE EXCEPTION 'a deposit receipt pays no charge' USING ERRCODE = 'HIS12';
  END IF;
  IF (SELECT coalesce(sum(a.amount_paise), 0) FROM public.receipt_allocation a WHERE a.receipt_id = NEW.receipt_id) <> r.amount_paise THEN
    RAISE EXCEPTION 'a receipt''s allocations add up to its amount' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NULL;
END $$;

-- 5. billing_refund_guard: a refund with no charge is of a whole deposit receipt of a CANCELLED admission (checked at proposal; the
-- admission cannot leave CANCELLED), for the receipt's amount, with an active reason; its approval request says so as for any refund. Paying
-- it needs no reversal. A refund of a charge is as before.
CREATE OR REPLACE FUNCTION billing_refund_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  ch record;
  rc record;
  adm_status public.admission_status;
  reason record;
  sess record;
  fy_start integer;
  label text;
  issued bigint;
  expected_no text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PENDING' THEN
      RAISE EXCEPTION 'a new refund is pending' USING ERRCODE = 'HIS12';
    END IF;
    NEW.version := 0;
    IF NEW.charge_id IS NULL THEN
      SELECT r.kind, r.amount_paise, r.encounter_id INTO rc FROM public.receipt r WHERE r.id = NEW.receipt_id;
      IF NOT FOUND OR rc.kind <> 'DEPOSIT' THEN
        RAISE EXCEPTION 'a refund without a charge is of a deposit receipt' USING ERRCODE = 'HIS23';
      END IF;
      SELECT a.status INTO adm_status FROM public.admission a WHERE a.encounter_id = rc.encounter_id FOR SHARE;
      IF adm_status IS DISTINCT FROM 'CANCELLED' THEN
        RAISE EXCEPTION 'a deposit is refunded only for a cancelled admission (deposit_not_allowed)' USING ERRCODE = 'HIS23';
      END IF;
      IF NEW.amount_paise <> rc.amount_paise THEN
        RAISE EXCEPTION 'a deposit refund is of the whole deposit receipt' USING ERRCODE = 'HIS23';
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
  IF (NEW.id, NEW.charge_id, NEW.receipt_id, NEW.amount_paise, NEW.reason_code, NEW.note, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.charge_id, OLD.receipt_id, OLD.amount_paise, OLD.reason_code, OLD.note, OLD.created_at) THEN
    RAISE EXCEPTION 'what a refund is never changes' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a refund moves its version by one' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.charge_id IS NOT NULL THEN
    SELECT c.source_type, c.source_id INTO ch FROM public.charge c WHERE c.id = NEW.charge_id;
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
    RETURN NEW;
  END IF;
  IF OLD.status = 'APPROVED' AND NEW.status = 'PAID' THEN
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

-- At commit: an approved refund of a charge has the charge reversed; a deposit refund has nothing to reverse.
CREATE OR REPLACE FUNCTION billing_refund_applied() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  ch record;
BEGIN
  IF NEW.charge_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT c.source_type, c.source_id INTO ch FROM public.charge c WHERE c.id = NEW.charge_id;
  IF NOT EXISTS (SELECT 1 FROM public.charge x WHERE x.source_type = ch.source_type AND x.source_id = ch.source_id AND x.entry_type = 'REVERSAL')
     OR (ch.source_type = 'OPD_ORDER_ITEM'
         AND NOT EXISTS (SELECT 1 FROM public.clinical_order_item i WHERE i.id = ch.source_id AND i.status = 'CANCELLED')) THEN
    RAISE EXCEPTION 'an approved refund reverses its charge (and cancels its test) in the transaction that approves it' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NULL;
END $$;

-- Slice 25 (E8, SE20): billing after the other ways a stay ends, and the full fix of slice 24's DCV-2.
--  * ip_end_billable(admission): the admission is IN_WARD, or ENDED by LAMA, death, referral or absconding (an ENDED discharge is not: its gate pass was issued).
--    The final bill, the settlement, the refund of the deposit left over and the discharge credit use it in place of "IN_WARD".
--  * A refund of the credit may draw on SETTLEMENT receipts too (bound to a final bill): billing_refund_subject, billing_refund_guard (receipt kinds, the per-receipt room),
--    admission_balance_paise (settlement refunds paid), ip_bill_guard (the refunds paid on either kind). Payee columns: after a death the refund names its payee (HIS33).
-- Each function starts from its latest definition (receipt_guard and billing_refund_guard and ip_discharge_credit_guard 20261220230000, ip_bill_guard 20261220213000,
-- admission_balance_paise 20261220212000).

ALTER TABLE "billing_refund" ADD COLUMN "payee_name" VARCHAR(100), ADD COLUMN "payee_relation" VARCHAR(40);
ALTER TABLE "billing_refund" ADD CONSTRAINT "billing_refund_payee_shape" CHECK (
  (payee_name IS NULL) = (payee_relation IS NULL)
  AND (payee_name IS NULL OR (charge_id IS NULL AND final_bill_id IS NOT NULL AND length(btrim(payee_name)) >= 2 AND length(btrim(payee_relation)) >= 2)));

CREATE FUNCTION ip_end_billable(p_admission uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT a.status::text = 'IN_WARD'
                          OR (a.status::text = 'ENDED' AND EXISTS (SELECT 1 FROM public.admission_end e WHERE e.admission_id = a.id AND e.kind::text <> 'DISCHARGED'))
                     FROM public.admission a WHERE a.id = p_admission), false)
$$;
REVOKE ALL ON FUNCTION ip_end_billable(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_end_billable(uuid) TO his_app;

CREATE FUNCTION receipt_is_settlement(p_receipt uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT r.kind::text = 'SETTLEMENT' FROM public.receipt r WHERE r.id = p_receipt), false)
$$;
REVOKE ALL ON FUNCTION receipt_is_settlement(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION receipt_is_settlement(uuid) TO his_app;
ALTER TABLE billing_refund DROP CONSTRAINT billing_refund_subject;
ALTER TABLE billing_refund ADD CONSTRAINT billing_refund_subject CHECK (
  charge_id IS NOT NULL OR public.receipt_is_deposit(receipt_id) OR (final_bill_id IS NOT NULL AND public.receipt_is_settlement(receipt_id)));

-- The balance: deposits (less the refunds paid on them) + settlements (less the refunds paid on them) - net charges.
CREATE OR REPLACE FUNCTION admission_balance_paise(p_admission uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT public.inpatient_deposit_paise(p_admission)
       + coalesce((SELECT sum(r.amount_paise) FROM public.receipt r JOIN public.admission a ON a.encounter_id = r.encounter_id
                    WHERE a.id = p_admission AND r.kind::text = 'SETTLEMENT'), 0)
       - coalesce((SELECT sum(f.amount_paise) FROM public.billing_refund f JOIN public.receipt r ON r.id = f.receipt_id JOIN public.admission a ON a.encounter_id = r.encounter_id
                    WHERE a.id = p_admission AND r.kind::text = 'SETTLEMENT' AND f.charge_id IS NULL AND f.status = 'PAID'), 0)
       - public.admission_net_charges_paise(p_admission)
$$;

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
    IF enc.type <> 'IPD' OR NOT FOUND OR NOT public.ip_end_billable(adm.id) OR adm.patient_id <> NEW.patient_id THEN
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

CREATE OR REPLACE FUNCTION ip_bill_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  prev record;
  fy_start integer;
  label text;
  issued bigint;
  expected_no text;
  today date := public.hospital_today();
  net bigint;
  dep bigint;
  sett bigint;
  paid bigint;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.kind <> 'FINAL' OR OLD.status <> 'LIVE' OR NEW.status <> 'SUPERSEDED' THEN
      RAISE EXCEPTION 'a bill never changes; a live final bill is superseded by a new one' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.version <> OLD.version + 1 OR (to_jsonb(NEW) - ARRAY['status', 'version', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'superseding a final bill changes only its status' USING ERRCODE = 'HIS32';
    END IF;
    IF NOT public.ip_end_billable(OLD.admission_id) THEN
      RAISE EXCEPTION 'a final bill is made again only while the patient is in the ward' USING ERRCODE = 'HIS32';
    END IF;
    RETURN NEW;
  END IF;
  SELECT a.status::text AS status, a.patient_id, a.encounter_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id FOR SHARE;
  IF NOT FOUND OR NOT public.ip_end_billable(NEW.admission_id) THEN
    RAISE EXCEPTION 'a bill is made only while the patient is in the ward' USING ERRCODE = 'HIS32';
  END IF;
  IF adm.patient_id <> NEW.patient_id OR adm.encounter_id <> NEW.encounter_id
     OR NOT EXISTS (SELECT 1 FROM public.encounter e WHERE e.id = NEW.encounter_id AND e.price_list_id = NEW.price_list_id) THEN
    RAISE EXCEPTION 'a bill is of its admission''s patient, visit and price list' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.status <> 'LIVE' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a new bill is live' USING ERRCODE = 'HIS32';
  END IF;
  NEW.made_at := now();
  IF NEW.kind = 'FINAL' AND NEW.billed_through <> today THEN
    RAISE EXCEPTION 'a final bill is billed through the day it is made' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.supersedes_id IS NOT NULL THEN
    SELECT b.admission_id, b.kind, b.status INTO prev FROM public.ip_bill b WHERE b.id = NEW.supersedes_id;
    IF NOT FOUND OR NEW.kind <> 'FINAL' OR prev.kind <> 'FINAL' OR prev.status <> 'SUPERSEDED' OR prev.admission_id <> NEW.admission_id THEN
      RAISE EXCEPTION 'a final bill made again replaces a final bill of the admission that was superseded first' USING ERRCODE = 'HIS32';
    END IF;
  END IF;
  fy_start := extract(year FROM today)::integer - CASE WHEN extract(month FROM today) < 4 THEN 1 ELSE 0 END;
  label := lpad((fy_start % 100)::text, 2, '0') || lpad(((fy_start + 1) % 100)::text, 2, '0');
  SELECT c.last_value INTO issued FROM public.number_series_counter c
   WHERE c.series = (CASE WHEN NEW.kind = 'FINAL' THEN 'billing.ip_bill.final' ELSE 'billing.ip_bill.interim' END) AND c.period = label;
  expected_no := (CASE WHEN NEW.kind = 'FINAL' THEN 'FB-' ELSE 'IB-' END) || label || '-' || (CASE WHEN issued < 1000000 THEN lpad(issued::text, 6, '0') ELSE issued::text END);
  IF expected_no IS NULL OR NEW.number <> expected_no THEN
    RAISE EXCEPTION 'a bill''s number is the one its year''s counter handed out' USING ERRCODE = 'HIS32';
  END IF;
  net := public.admission_net_charges_paise(NEW.admission_id);
  SELECT coalesce(sum(r.amount_paise) FILTER (WHERE r.kind = 'DEPOSIT'), 0), coalesce(sum(r.amount_paise) FILTER (WHERE r.kind::text = 'SETTLEMENT'), 0)
    INTO dep, sett FROM public.receipt r WHERE r.encounter_id = NEW.encounter_id;
  SELECT coalesce(sum(f.amount_paise), 0) INTO paid FROM public.billing_refund f JOIN public.receipt r ON r.id = f.receipt_id
   WHERE r.encounter_id = NEW.encounter_id AND r.kind::text IN ('DEPOSIT', 'SETTLEMENT') AND f.charge_id IS NULL AND f.status = 'PAID';
  IF NEW.net_charges_paise <> net OR NEW.deposits_paise <> dep OR NEW.settlements_paise <> sett OR NEW.deposit_refunds_paid_paise <> paid THEN
    RAISE EXCEPTION 'a bill says what the ledger says now' USING ERRCODE = 'HIS32';
  END IF;
  RETURN NEW;
END $$;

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
  IF NOT FOUND OR NOT public.ip_end_billable(NEW.admission_id) OR adm.patient_id <> NEW.patient_id THEN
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
      IF NOT FOUND OR rc.kind::text NOT IN ('DEPOSIT', 'SETTLEMENT') OR (rc.kind::text = 'SETTLEMENT' AND NEW.final_bill_id IS NULL) THEN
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
        IF NOT public.ip_end_billable(adm_id) OR NOT FOUND OR bill.kind <> 'FINAL' OR bill.status <> 'LIVE' OR bill.admission_id <> adm_id
           OR NOT public.ip_bill_is_current(NEW.final_bill_id) THEN
          RAISE EXCEPTION 'the deposit left over is refunded for a patient in the ward, on the current final bill' USING ERRCODE = 'HIS23';
        END IF;
        IF NEW.amount_paise < 1 OR NEW.amount_paise > rc.amount_paise THEN
          RAISE EXCEPTION 'a refund of the deposit left over is at most the deposit receipt' USING ERRCODE = 'HIS23';
        END IF;
        SELECT coalesce(sum(f.amount_paise), 0) INTO live_refunds
          FROM public.billing_refund f JOIN public.receipt r ON r.id = f.receipt_id
         WHERE r.encounter_id = rc.encounter_id AND r.kind::text IN ('DEPOSIT', 'SETTLEMENT') AND f.charge_id IS NULL AND f.status <> 'REJECTED' AND f.status <> 'WITHDRAWN'
           AND (f.status = 'PAID' OR f.final_bill_id IS NULL OR EXISTS (SELECT 1 FROM public.ip_bill fb WHERE fb.id = f.final_bill_id AND fb.status = 'LIVE'));
        IF (SELECT coalesce(sum(f.amount_paise), 0) FROM public.billing_refund f WHERE f.receipt_id = NEW.receipt_id AND f.charge_id IS NULL
               AND f.status <> 'REJECTED' AND f.status <> 'WITHDRAWN'
               AND (f.status = 'PAID' OR f.final_bill_id IS NULL OR EXISTS (SELECT 1 FROM public.ip_bill fb WHERE fb.id = f.final_bill_id AND fb.status = 'LIVE')))
           + NEW.amount_paise > rc.amount_paise THEN
          RAISE EXCEPTION 'the refunds of one deposit receipt are never more than the receipt' USING ERRCODE = 'HIS23';
        END IF;
        IF NEW.payee_name IS NULL AND EXISTS (SELECT 1 FROM public.ip_end_record e WHERE e.admission_id = adm_id AND e.kind = 'DEATH' AND e.status IN ('RECORDED', 'ENDED')) THEN
          RAISE EXCEPTION 'after a death the refund names the person it is paid to' USING ERRCODE = 'HIS33';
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
  IF (NEW.id, NEW.charge_id, NEW.receipt_id, NEW.amount_paise, NEW.reason_code, NEW.note, NEW.created_at, NEW.final_bill_id, NEW.payee_name, NEW.payee_relation)
     IS DISTINCT FROM (OLD.id, OLD.charge_id, OLD.receipt_id, OLD.amount_paise, OLD.reason_code, OLD.note, OLD.created_at, OLD.final_bill_id, OLD.payee_name, OLD.payee_relation) THEN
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

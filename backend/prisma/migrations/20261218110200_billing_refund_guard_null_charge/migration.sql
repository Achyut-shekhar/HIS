-- Slice 16 fix-forward: billing_refund_guard (20261218110000) read the record `ch` on the UPDATE path of a deposit refund (no charge), where it was
-- never assigned (plpgsql: record "ch" is not assigned yet). The same function, with ch assigned (nulls) when there is no charge.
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

-- The discount guard locks the charge's visit (FOR NO KEY UPDATE, conflicting with receipt_guard's FOR SHARE) on
-- insert and on approval, so a payment in flight and a discount cannot both land on one line when written in SQL.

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
    IF NOT FOUND OR ch.entry_type <> 'CHARGE' OR ch.payer_type <> 'CASH' OR ch.source_type = 'PHARMACY_DISPENSE_LINE' THEN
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

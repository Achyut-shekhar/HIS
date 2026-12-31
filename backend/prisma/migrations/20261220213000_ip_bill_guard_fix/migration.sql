-- ip_bill_guard (20261220211000) declared a variable named old, which shadowed the trigger's OLD record: a final bill could not be superseded. Same body, the variable is prev.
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
    IF NOT EXISTS (SELECT 1 FROM public.admission a WHERE a.id = OLD.admission_id AND a.status::text = 'IN_WARD') THEN
      RAISE EXCEPTION 'a final bill is made again only while the patient is in the ward' USING ERRCODE = 'HIS32';
    END IF;
    RETURN NEW;
  END IF;
  SELECT a.status::text AS status, a.patient_id, a.encounter_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id FOR SHARE;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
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
   WHERE r.encounter_id = NEW.encounter_id AND r.kind = 'DEPOSIT' AND f.status = 'PAID';
  IF NEW.net_charges_paise <> net OR NEW.deposits_paise <> dep OR NEW.settlements_paise <> sett OR NEW.deposit_refunds_paid_paise <> paid THEN
    RAISE EXCEPTION 'a bill says what the ledger says now' USING ERRCODE = 'HIS32';
  END IF;
  RETURN NEW;
END $$;

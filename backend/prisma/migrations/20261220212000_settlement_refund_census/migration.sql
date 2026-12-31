-- Slice 24 (planned discharge), D7 and D10: the SETTLEMENT receipt, the balance that counts it, the refund of the deposit left over at discharge, and
-- the census skip. Each replaced function starts from its latest definition: receipt_guard (20261218110000), receipt_balanced and
-- receipt_allocation_balanced (20261218110000), admission_balance_paise (20261218110000), billing_refund_guard (20261218110200), census_device_count_guard
-- (20261220120000).

-- ---- 1. receipt_guard: a SETTLEMENT receipt is for the IPD encounter of an admission IN_WARD of the patient, on its live final bill while that bill is current,
-- before the gate pass is issued, for at least 1 paisa and at most the amount due. The other kinds are as before.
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

-- ---- 2. A SETTLEMENT receipt pays no charge, as a deposit receipt does.
CREATE OR REPLACE FUNCTION receipt_balanced() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  allocated bigint;
  allocations integer;
BEGIN
  SELECT coalesce(sum(a.amount_paise), 0), count(*) INTO allocated, allocations FROM public.receipt_allocation a WHERE a.receipt_id = NEW.id;
  IF NEW.kind::text IN ('DEPOSIT', 'SETTLEMENT') THEN
    IF allocations <> 0 THEN
      RAISE EXCEPTION 'a deposit or settlement receipt pays no charge' USING ERRCODE = 'HIS12';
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
  SELECT x.amount_paise, x.kind::text AS kind INTO r FROM public.receipt x WHERE x.id = NEW.receipt_id;
  IF r.kind IN ('DEPOSIT', 'SETTLEMENT') THEN
    RAISE EXCEPTION 'a deposit or settlement receipt pays no charge' USING ERRCODE = 'HIS12';
  END IF;
  IF (SELECT coalesce(sum(a.amount_paise), 0) FROM public.receipt_allocation a WHERE a.receipt_id = NEW.receipt_id) <> r.amount_paise THEN
    RAISE EXCEPTION 'a receipt''s allocations add up to its amount' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NULL;
END $$;

-- ---- 3. The admission's balance counts the settlement receipts: deposits (less refunds paid) + settlements - net charges. Negative is an amount due.
-- inpatient_deposit_paise is unchanged: the deposit minimum for a bed counts deposits only.
CREATE OR REPLACE FUNCTION admission_balance_paise(p_admission uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT public.inpatient_deposit_paise(p_admission)
       + coalesce((SELECT sum(r.amount_paise) FROM public.receipt r JOIN public.admission a ON a.encounter_id = r.encounter_id
                    WHERE a.id = p_admission AND r.kind = 'SETTLEMENT'), 0)
       - public.admission_net_charges_paise(p_admission)
$$;

-- ---- 4. The refund of the deposit left over at discharge: a refund row per deposit receipt, bound to the live final bill (final_bill_id), of an admission
-- IN_WARD (or ended, once that exists: the approval may come after the patient left), for at least 1 paisa and at most the receipt's amount, and the live
-- refunds of the admission's deposits never add up to more than deposits + settlements - net charges. The refund of the whole deposit of a cancelled
-- admission is as before (no final bill).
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
         WHERE r.encounter_id = rc.encounter_id AND r.kind = 'DEPOSIT' AND f.charge_id IS NULL AND f.status <> 'REJECTED' AND f.status <> 'WITHDRAWN';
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

INSERT INTO billing_refund_reason (code, name, note_required, sort_order) VALUES ('DISCHARGE_EXCESS', 'Deposit left over at discharge', false, 6);

-- ---- 5. The census skip (D10): the device count of a unit counts the patients of the run's census lines AND those whose stay was open at the instant but
-- whose bed-day was skipped because their live final bill is billed through that date (no line, no charge), so the day's device count is the same.
CREATE OR REPLACE FUNCTION census_device_count_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  run record;
  expected int;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'the day''s device counts are frozen: a correction is a new version' USING ERRCODE = 'HIS31';
  END IF;
  SELECT r.status, r.as_of, r.census_date INTO run FROM public.census_run r WHERE r.id = NEW.run_id;
  IF NOT FOUND OR run.status <> 'RUNNING' THEN
    RAISE EXCEPTION 'device counts are written only while the census is being taken' USING ERRCODE = 'HIS31';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.census_unit_count c WHERE c.run_id = NEW.run_id AND c.unit_id = NEW.unit_id) THEN
    RAISE EXCEPTION 'device counts follow the unit''s own count in the same census' USING ERRCODE = 'HIS31';
  END IF;
  SELECT count(DISTINCT p.admission_id)::int INTO expected
    FROM (SELECT l.admission_id FROM public.census_line l WHERE l.run_id = NEW.run_id AND l.unit_id = NEW.unit_id
          UNION
          SELECT s.admission_id FROM public.bed_stay s JOIN public.bed b ON b.id = s.bed_id JOIN public.admission a ON a.id = s.admission_id
           WHERE b.unit_id = NEW.unit_id AND s.started_at <= run.as_of AND s.voided_at IS NULL AND (s.ended_at IS NULL OR s.ended_at > run.as_of)
             AND a.status::text <> 'CANCELLED' AND public.ip_final_bill_skips_day(s.admission_id, run.census_date)) p
    JOIN public.ip_device_episode e ON e.admission_id = p.admission_id
   WHERE e.kind = NEW.kind AND e.status <> 'ENTERED_IN_ERROR'
     AND e.inserted_at <= run.as_of AND (e.removed_at IS NULL OR e.removed_at > run.as_of);
  IF NEW.patients <> expected THEN
    RAISE EXCEPTION 'the device count is the number of the unit''s census patients with the device at the instant' USING ERRCODE = 'HIS31';
  END IF;
  RETURN NEW;
END $$;

-- ---- 6. Bill numbers are handed out only with their bill (HIS13, at commit), as receipt, refund and admission numbers are. number_series_counter_used from
-- 20261218100200_inpatient_tables, plus the interim and final bill series. (The gate pass series `inpatient.gate_pass` is the gate pass part's to add.)
CREATE OR REPLACE FUNCTION number_series_counter_used() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.series = 'billing.receipt' THEN
    IF NOT EXISTS (SELECT 1 FROM public.receipt r
                    WHERE r.receipt_no = 'RC-' || NEW.period || '-'
                                         || (CASE WHEN NEW.last_value < 1000000 THEN lpad(NEW.last_value::text, 6, '0') ELSE NEW.last_value::text END)) THEN
      RAISE EXCEPTION 'a receipt number is handed out only with its receipt' USING ERRCODE = 'HIS13';
    END IF;
  ELSIF NEW.series = 'billing.refund' THEN
    IF NOT EXISTS (SELECT 1 FROM public.billing_refund f
                    WHERE f.refund_no = 'RF-' || NEW.period || '-'
                                        || (CASE WHEN NEW.last_value < 1000000 THEN lpad(NEW.last_value::text, 6, '0') ELSE NEW.last_value::text END)) THEN
      RAISE EXCEPTION 'a refund number is handed out only with its refund' USING ERRCODE = 'HIS13';
    END IF;
  ELSIF NEW.series = 'inpatient.admission' THEN
    IF NOT EXISTS (SELECT 1 FROM public.admission a
                    WHERE a.admission_no = 'IP-' || NEW.period || '-'
                                           || (CASE WHEN NEW.last_value < 1000000 THEN lpad(NEW.last_value::text, 6, '0') ELSE NEW.last_value::text END)) THEN
      RAISE EXCEPTION 'an admission number is handed out only with its admission' USING ERRCODE = 'HIS13';
    END IF;
  ELSIF NEW.series IN ('billing.ip_bill.interim', 'billing.ip_bill.final') THEN
    IF NOT EXISTS (SELECT 1 FROM public.ip_bill b
                    WHERE b.number = (CASE WHEN NEW.series = 'billing.ip_bill.final' THEN 'FB-' ELSE 'IB-' END) || NEW.period || '-'
                                     || (CASE WHEN NEW.last_value < 1000000 THEN lpad(NEW.last_value::text, 6, '0') ELSE NEW.last_value::text END)) THEN
      RAISE EXCEPTION 'a bill number is handed out only with its bill' USING ERRCODE = 'HIS13';
    END IF;
  ELSIF NEW.series LIKE 'opd.token.%' THEN
    IF NEW.series !~ '^opd\.token\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR NEW.period !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      RAISE EXCEPTION 'an OPD token series names a doctor''s staff id and a hospital date' USING ERRCODE = 'HIS13';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.encounter e
                    WHERE e.doctor_staff_id = substr(NEW.series, 11)::uuid AND e.service_date = NEW.period::date
                      AND e.token_no = NEW.last_value) THEN
      RAISE EXCEPTION 'a token is handed out only with its visit' USING ERRCODE = 'HIS13';
    END IF;
  END IF;
  RETURN NULL;
END $$;

-- Slice 28 (E3): inpatient concessions. An approved concession lowers what the patient owes: the admission's net charges are the net before concessions (the whole of
-- admission_net_charges_paise until now, from 20261223102000) less the concessions applied. The applied amount is the approved concessions, never more than the net before
-- them (a reversal after an approval can leave a concession larger than what is owed: the rest is not applied). One SQL source: the net function, the bill guard (HIS32),
-- ip_bill_is_current, the balance, the discharge credit, Dues and the gate pass all read admission_net_charges_paise, so they are exact to the paisa together.
-- A concession is carried on the bill in its own column (concessions_paise) and its own lines, not in discounts_paise: the package's cover is bounded by the charges net of
-- line discounts only, and a concession never lowers what the package or the payer covers.

CREATE FUNCTION admission_net_before_concessions_paise(p_admission uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT (coalesce((
            SELECT sum(public.charge_payable_paise(c.id))
              FROM public.charge c JOIN public.admission a ON a.encounter_id = c.encounter_id
             WHERE a.id = p_admission AND c.entry_type = 'CHARGE'
               AND NOT EXISTS (SELECT 1 FROM public.charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL')), 0)
          - coalesce((
            SELECT sum(k.amount_paise)
              FROM public.charge_credit k JOIN public.charge c ON c.id = k.charge_id JOIN public.admission a ON a.encounter_id = c.encounter_id
             WHERE a.id = p_admission
               AND NOT EXISTS (SELECT 1 FROM public.charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL')), 0)
          + coalesce((SELECT p.price_paise FROM public.ip_admission_package p WHERE p.admission_id = p_admission AND p.status = 'ACTIVE'), 0)
          - public.ip_package_covered_paise(p_admission))::bigint
$$;
REVOKE ALL ON FUNCTION admission_net_before_concessions_paise(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admission_net_before_concessions_paise(uuid) TO his_app;

CREATE FUNCTION ip_concessions_approved_paise(p_admission uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(sum(q.amount_paise), 0)::bigint FROM public.ip_concession q WHERE q.admission_id = p_admission AND q.status = 'APPROVED'
$$;
REVOKE ALL ON FUNCTION ip_concessions_approved_paise(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_concessions_approved_paise(uuid) TO his_app;

CREATE FUNCTION ip_concession_applied_paise(p_admission uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT least(public.ip_concessions_approved_paise(p_admission), greatest(public.admission_net_before_concessions_paise(p_admission), 0))::bigint
$$;
REVOKE ALL ON FUNCTION ip_concession_applied_paise(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_concession_applied_paise(uuid) TO his_app;

CREATE OR REPLACE FUNCTION admission_net_charges_paise(p_admission uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT (public.admission_net_before_concessions_paise(p_admission) - public.ip_concession_applied_paise(p_admission))::bigint
$$;

-- The patient's part now: what is owed after the concessions already approved, less the payer's part (min(final approval, due)) when the admission has a live insurance case.
-- NULL while that case has no final approval (the payer's part is not known: BL5). Deposits are not counted.
CREATE FUNCTION ip_concession_patient_part_paise(p_admission uuid) RETURNS bigint
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  due bigint := greatest(public.admission_net_before_concessions_paise(p_admission) - public.ip_concessions_approved_paise(p_admission), 0);
  fin bigint;
  has_case boolean;
BEGIN
  SELECT true, c.final_approved_paise INTO has_case, fin FROM public.ins_case c WHERE c.admission_id = p_admission AND c.status <> 'CANCELLED';
  IF NOT coalesce(has_case, false) THEN
    RETURN due;
  END IF;
  IF fin IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN due - least(fin, due);
END $$;
REVOKE ALL ON FUNCTION ip_concession_patient_part_paise(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_concession_patient_part_paise(uuid) TO his_app;

-- Whether a discharge credit or a settlement is waiting on the admission's live final bill (CREDIT_LIVE of decision 0028): a concession changes what is due, so it waits.
CREATE FUNCTION ip_concession_credit_or_settlement_waiting(p_admission uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.ip_bill b JOIN public.ip_discharge_credit c ON c.final_bill_id = b.id
                  WHERE b.admission_id = p_admission AND b.kind = 'FINAL' AND b.status = 'LIVE' AND c.status IN ('PENDING', 'APPROVED'))
      OR EXISTS (SELECT 1 FROM public.ip_bill b JOIN public.admission a ON a.id = b.admission_id JOIN public.receipt r ON r.encounter_id = a.encounter_id AND r.kind::text = 'SETTLEMENT'
                  WHERE b.admission_id = p_admission AND b.kind = 'FINAL' AND b.status = 'LIVE')
$$;
REVOKE ALL ON FUNCTION ip_concession_credit_or_settlement_waiting(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_concession_credit_or_settlement_waiting(uuid) TO his_app;

-- ---- The concession row (HIS36): proposed by staff who may (records_user_holds), within the patient's part; decided as its approval request says, within the approver's limit.
CREATE FUNCTION ip_concession_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  adm record;
  reason record;
  part bigint;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.admission_id, NEW.encounter_id, NEW.patient_id, NEW.amount_paise, NEW.reason_code, NEW.note, NEW.created_at, NEW.created_by_id)
       IS DISTINCT FROM (OLD.id, OLD.admission_id, OLD.encounter_id, OLD.patient_id, OLD.amount_paise, OLD.reason_code, OLD.note, OLD.created_at, OLD.created_by_id) THEN
      RAISE EXCEPTION 'what a concession is never changes' USING ERRCODE = 'HIS36';
    END IF;
    IF OLD.status <> 'PENDING' OR NEW.status NOT IN ('APPROVED', 'REJECTED', 'WITHDRAWN') OR NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'a pending concession is decided once, and the version moves by one' USING ERRCODE = 'HIS36';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.kind = 'billing.ip_concession' AND a.subject_id = NEW.id AND a.status::text = NEW.status) THEN
      RAISE EXCEPTION 'a concession is decided as its approval request says' USING ERRCODE = 'HIS36';
    END IF;
    NEW.decided_at := now();
    IF NEW.status = 'APPROVED' THEN
      SELECT a.status::text AS status INTO adm FROM public.admission a WHERE a.id = NEW.admission_id FOR UPDATE;
      IF adm.status = 'CANCELLED' OR public.ip_concession_credit_or_settlement_waiting(NEW.admission_id) THEN
        RAISE EXCEPTION 'a concession is not approved on a cancelled admission or while a credit or a settlement waits' USING ERRCODE = 'HIS36';
      END IF;
      part := public.ip_concession_patient_part_paise(NEW.admission_id);
      IF part IS NULL OR NEW.amount_paise > part THEN
        RAISE EXCEPTION 'a concession is at most the patient''s part when it is approved' USING ERRCODE = 'HIS36';
      END IF;
      IF NOT public.billing_decider_allows(uid, 'CONCESSION', NEW.amount_paise + public.ip_concessions_approved_paise(NEW.admission_id)) THEN
        RAISE EXCEPTION 'a concession above the approver''s limit is decided by someone with a higher limit' USING ERRCODE = 'HIS36';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status <> 'PENDING' OR NEW.version <> 0 OR NEW.decided_at IS NOT NULL THEN
    RAISE EXCEPTION 'a new concession is pending' USING ERRCODE = 'HIS36';
  END IF;
  SELECT a.status::text AS status, a.patient_id, a.encounter_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id FOR UPDATE;
  IF NOT FOUND OR adm.status = 'CANCELLED' OR adm.patient_id <> NEW.patient_id OR adm.encounter_id <> NEW.encounter_id THEN
    RAISE EXCEPTION 'a concession is on a live admission, of its patient and visit' USING ERRCODE = 'HIS36';
  END IF;
  IF NOT public.records_user_holds(uid, 'billing.concession.propose') THEN
    RAISE EXCEPTION 'a concession is proposed by billing staff' USING ERRCODE = 'HIS36';
  END IF;
  SELECT r.active, r.note_required INTO reason FROM public.billing_discount_reason r WHERE r.code = NEW.reason_code;
  IF NOT FOUND OR NOT reason.active OR (reason.note_required AND NEW.note IS NULL) THEN
    RAISE EXCEPTION 'a concession has an active reason, and a note when the reason needs one' USING ERRCODE = 'HIS36';
  END IF;
  part := public.ip_concession_patient_part_paise(NEW.admission_id);
  IF part IS NULL OR NEW.amount_paise > part THEN
    RAISE EXCEPTION 'a concession is at most the patient''s part' USING ERRCODE = 'HIS36';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_concession_guard() FROM PUBLIC;
CREATE TRIGGER ip_concession_guard BEFORE INSERT OR UPDATE ON ip_concession FOR EACH ROW EXECUTE FUNCTION ip_concession_guard();

-- ---- The bill with concessions. Each function below starts from its latest definition (ip_bill_guard, ip_bill_line_guard, ip_bill_balanced and ip_bill_is_current: 20261223102000).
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
  pkg record;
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
  IF NEW.net_charges_paise <> net OR NEW.deposits_paise <> dep OR NEW.settlements_paise <> sett OR NEW.deposit_refunds_paid_paise <> paid OR NEW.concessions_paise <> public.ip_concession_applied_paise(NEW.admission_id) THEN
    RAISE EXCEPTION 'a bill says what the ledger says now' USING ERRCODE = 'HIS32';
  END IF;
  -- Slice 27: the bill carries the admission's active package, its frozen price and what ip_package_coverage covers now.
  SELECT p.id, p.price_paise INTO pkg FROM public.ip_admission_package p WHERE p.admission_id = NEW.admission_id AND p.status = 'ACTIVE';
  IF NEW.admission_package_id IS DISTINCT FROM pkg.id OR NEW.package_price_paise <> coalesce(pkg.price_paise, 0)
     OR NEW.covered_paise <> public.ip_package_covered_paise(NEW.admission_id) THEN
    RAISE EXCEPTION 'a bill carries the admission''s package, its price and what it covers' USING ERRCODE = 'HIS32';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION ip_bill_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  b record;
  c record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a bill line never changes' USING ERRCODE = 'HIS32';
  END IF;
  SELECT x.admission_id, x.encounter_id, x.created_at, x.package_price_paise, x.admission_package_id INTO b FROM public.ip_bill x WHERE x.id = NEW.bill_id;
  IF NOT FOUND OR b.created_at <> now() THEN
    RAISE EXCEPTION 'a bill''s lines are written with the bill' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.kind = 'CONCESSION' THEN
    -- Slice 28: a concession line is an approved concession of the bill's admission, for at most its amount.
    SELECT q.amount_paise INTO c FROM public.ip_concession q WHERE q.id = NEW.concession_id AND q.admission_id = b.admission_id AND q.status = 'APPROVED';
    IF NOT FOUND OR NEW.amount_paise < -c.amount_paise OR NEW.charge_id IS NOT NULL OR NEW.credit_id IS NOT NULL THEN
      RAISE EXCEPTION 'a bill''s concession line is an approved concession of its admission' USING ERRCODE = 'HIS32';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.kind = 'PACKAGE' THEN
    -- Slice 27: the package line is the bill's package price (the frozen price of its admission package), once.
    IF b.admission_package_id IS NULL OR NEW.amount_paise <> b.package_price_paise OR NEW.charge_id IS NOT NULL OR NEW.credit_id IS NOT NULL THEN
      RAISE EXCEPTION 'a bill''s package line is its package price' USING ERRCODE = 'HIS32';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.charge_id IS NOT NULL THEN
    SELECT ch.encounter_id, ch.entry_type::text AS entry_type, ch.amount_paise, ch.service_date INTO c FROM public.charge ch WHERE ch.id = NEW.charge_id;
    IF NOT FOUND OR c.encounter_id <> b.encounter_id OR c.entry_type <> NEW.kind
       OR NEW.amount_paise <> (CASE WHEN c.entry_type = 'CHARGE' THEN c.amount_paise ELSE -c.amount_paise END) OR NEW.service_date <> c.service_date THEN
      RAISE EXCEPTION 'a bill line is a charge or a reversal of its visit, for its amount' USING ERRCODE = 'HIS32';
    END IF;
  ELSE
    SELECT k.encounter_id, k.amount_paise INTO c FROM public.charge_credit k WHERE k.id = NEW.credit_id;
    IF NOT FOUND OR c.encounter_id <> b.encounter_id OR NEW.amount_paise <> -c.amount_paise THEN
      RAISE EXCEPTION 'a bill line is a medicine return credit of its visit, for its amount' USING ERRCODE = 'HIS32';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION ip_bill_balanced() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  s record;
  ledger_rows integer;
  ledger_credits integer;
  cov bigint;
  pkg_lines integer;
  pkg_amount bigint;
  wrong integer;
  conc bigint;
  conc_dups integer;
BEGIN
  SELECT coalesce(sum(l.amount_paise) FILTER (WHERE l.kind = 'CHARGE'), 0) AS charges, coalesce(-sum(l.amount_paise) FILTER (WHERE l.kind = 'REVERSAL'), 0) AS reversals,
         coalesce(-sum(l.amount_paise) FILTER (WHERE l.kind = 'CREDIT'), 0) AS credits,
         count(*) FILTER (WHERE l.kind IN ('CHARGE', 'REVERSAL'))::integer AS rows, count(*) FILTER (WHERE l.kind = 'CREDIT')::integer AS cred
    INTO s FROM public.ip_bill_line l WHERE l.bill_id = NEW.id;
  SELECT count(*)::integer INTO ledger_rows FROM public.charge c WHERE c.encounter_id = NEW.encounter_id;
  SELECT count(*)::integer INTO ledger_credits FROM public.charge_credit k WHERE k.encounter_id = NEW.encounter_id;
  IF s.charges <> NEW.charges_paise OR s.reversals <> NEW.reversals_paise OR s.credits <> NEW.credits_paise
     OR s.rows <> ledger_rows OR s.cred <> ledger_credits THEN
    RAISE EXCEPTION 'a bill''s lines are the whole ledger of the visit and add up to its totals' USING ERRCODE = 'HIS32';
  END IF;
  -- Slice 27: the package. The lines say what ip_package_coverage covers, charge by charge, and carry the package price once.
  SELECT coalesce(sum(l.covered_paise), 0), count(*) FILTER (WHERE l.kind = 'PACKAGE')::integer, coalesce(sum(l.amount_paise) FILTER (WHERE l.kind = 'PACKAGE'), 0)
    INTO cov, pkg_lines, pkg_amount FROM public.ip_bill_line l WHERE l.bill_id = NEW.id;
  IF cov <> NEW.covered_paise OR pkg_lines <> (CASE WHEN NEW.admission_package_id IS NULL THEN 0 ELSE 1 END) OR pkg_amount <> NEW.package_price_paise THEN
    RAISE EXCEPTION 'a bill''s lines carry its package price and what the package covers' USING ERRCODE = 'HIS32';
  END IF;
  SELECT count(*)::integer INTO wrong FROM public.ip_bill_line l LEFT JOIN public.ip_package_coverage(NEW.admission_id) cv ON cv.for_charge_id = l.charge_id
   WHERE l.bill_id = NEW.id AND l.kind = 'CHARGE' AND l.covered_paise <> coalesce(cv.covers_paise, 0);
  IF wrong > 0 THEN
    RAISE EXCEPTION 'a bill line says what the package covers of its charge' USING ERRCODE = 'HIS32';
  END IF;
  -- Slice 28: the concession lines add up to the concessions the bill applies, each concession once at most.
  SELECT coalesce(-sum(l.amount_paise), 0), count(*)::integer - count(DISTINCT l.concession_id)::integer INTO conc, conc_dups FROM public.ip_bill_line l WHERE l.bill_id = NEW.id AND l.kind = 'CONCESSION';
  IF conc <> NEW.concessions_paise OR conc_dups > 0 THEN
    RAISE EXCEPTION 'the concession lines of a bill add up to the concessions it applies' USING ERRCODE = 'HIS32';
  END IF;
  RETURN NULL;
END $$;

-- A final bill is current while nothing was posted after it (from 20261220230000), and the package stands as it was: the same admission package (its row says its
-- version) and the same covered amount.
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
       AND b.admission_package_id IS NOT DISTINCT FROM (SELECT p.id FROM public.ip_admission_package p WHERE p.admission_id = b.admission_id AND p.status = 'ACTIVE')
       AND b.covered_paise = public.ip_package_covered_paise(b.admission_id)
       AND b.concessions_paise = public.ip_concession_applied_paise(b.admission_id)
       AND NOT EXISTS (SELECT 1 FROM public.ip_concession q WHERE q.admission_id = b.admission_id AND q.status = 'APPROVED' AND q.decided_at > b.made_at)
      FROM public.ip_bill b WHERE b.id = p_bill), false)
$$;

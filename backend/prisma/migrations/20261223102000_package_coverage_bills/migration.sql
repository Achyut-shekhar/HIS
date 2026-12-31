-- Slice 27 (E3): what a package covers, and the bills with a package. ip_package_coverage(admission) is the one source of truth, in SQL: charge by charge, in the order
-- (service date, created_at, id), each at its net amount (payable after a discount, less its medicine return credits, nothing when it was reversed), a charge goes to the
-- first inclusion in the order SERVICE, BED_DAYS, MEDICINES, CATEGORY that fits it and has room. SERVICE and BED_DAYS cover whole charges up to their quantity or days
-- (a charge that does not fit in what is left is not covered by it); MEDICINES and CATEGORY cover up to the amount left, so a charge can be partly covered. The
-- admission's net charges then carry the package: + the frozen package price - what it covers, so the bill guard (HIS32), the balance, the deposit rules, the credit
-- guard, Dues and the gate pass all stay exact to the paisa. Each function starts from its latest definition: admission_net_charges_paise (20261219154000),
-- ip_bill_guard (20261221120000), ip_bill_line_guard and ip_bill_balanced (20261220211000), ip_bill_is_current (20261220230000).

CREATE FUNCTION ip_package_coverage(p_admission uuid)
RETURNS TABLE (for_charge_id uuid, by_inclusion_id uuid, covers_paise bigint, used_units bigint)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  ap record;
  c record;
  inc record;
  used jsonb := '{}'::jsonb;
  kinds text[] := ARRAY['SERVICE', 'BED_DAYS', 'MEDICINES', 'CATEGORY'];
  classes text[] := ARRAY['GENERAL', 'SEMI_PRIVATE', 'PRIVATE', 'HDU', 'ICU'];
  k text;
  pkg_rank integer;
  c_rank integer;
  u bigint;
  room bigint;
  part bigint;
  ok boolean;
BEGIN
  SELECT p.package_version_id, v.bed_class, a.encounter_id INTO ap
    FROM public.ip_admission_package p JOIN public.billing_package_version v ON v.id = p.package_version_id JOIN public.admission a ON a.id = p.admission_id
   WHERE p.admission_id = p_admission AND p.status = 'ACTIVE';
  IF NOT FOUND THEN
    RETURN;
  END IF;
  pkg_rank := array_position(classes, ap.bed_class);
  FOR c IN
    SELECT ch.id, ch.service_id, ch.source_type::text AS source_type, coalesce(ch.quantity, 1)::bigint AS units, s.category::text AS category,
           (SELECT bc.code::text FROM public.census_line cl JOIN public.bed_class bc ON bc.id = cl.bed_class_id
             WHERE ch.source_type::text = 'IPD_BED_DAY' AND cl.id = ch.source_id) AS bed_class,
           public.charge_payable_paise(ch.id) - coalesce((SELECT sum(k2.amount_paise) FROM public.charge_credit k2 WHERE k2.charge_id = ch.id), 0) AS net
      FROM public.charge ch LEFT JOIN public.billable_service s ON s.id = ch.service_id
     WHERE ch.encounter_id = ap.encounter_id AND ch.entry_type = 'CHARGE'
       AND NOT EXISTS (SELECT 1 FROM public.charge v WHERE v.source_type = ch.source_type AND v.source_id = ch.source_id AND v.entry_type = 'REVERSAL')
     ORDER BY ch.service_date, ch.created_at, ch.id
  LOOP
    IF c.net <= 0 THEN
      CONTINUE;
    END IF;
    c_rank := array_position(classes, c.bed_class);
    <<by_kind>>
    FOREACH k IN ARRAY kinds LOOP
      FOR inc IN SELECT i.id, i.limit_value, i.service_id, i.category FROM public.billing_package_inclusion i WHERE i.version_id = ap.package_version_id AND i.kind = k ORDER BY i.id LOOP
        ok := CASE k
                WHEN 'SERVICE' THEN c.service_id IS NOT NULL AND c.service_id = inc.service_id
                WHEN 'BED_DAYS' THEN c.source_type = 'IPD_BED_DAY' AND c_rank IS NOT NULL AND c_rank <= pkg_rank
                WHEN 'MEDICINES' THEN c.source_type IN ('PHARMACY_IP_DISPENSE_LINE', 'OT_ITEM_USE')
                ELSE c.category IS NOT NULL AND c.category = inc.category
              END;
        IF NOT coalesce(ok, false) THEN
          CONTINUE;
        END IF;
        u := coalesce((used ->> (inc.id::text))::bigint, 0);
        room := CASE WHEN inc.limit_value IS NULL THEN 9223372036854775807 ELSE inc.limit_value - u END;
        IF room <= 0 THEN
          CONTINUE;
        END IF;
        IF k IN ('SERVICE', 'BED_DAYS') THEN
          IF c.units > room THEN
            CONTINUE;
          END IF;
          used := jsonb_set(used, ARRAY[inc.id::text], to_jsonb(u + c.units), true);
          RETURN QUERY SELECT c.id, inc.id, c.net, c.units;
        ELSE
          part := least(c.net, room);
          used := jsonb_set(used, ARRAY[inc.id::text], to_jsonb(u + part), true);
          RETURN QUERY SELECT c.id, inc.id, part, part;
        END IF;
        EXIT by_kind;
      END LOOP;
    END LOOP;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION ip_package_coverage(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_package_coverage(uuid) TO his_app;

CREATE FUNCTION ip_package_covered_paise(p_admission uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(sum(c.covers_paise), 0)::bigint FROM public.ip_package_coverage(p_admission) c
$$;
REVOKE ALL ON FUNCTION ip_package_covered_paise(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_package_covered_paise(uuid) TO his_app;

-- The admission's net charges (from 20261219154000) carry the package: the frozen price of its active package, less what the package covers.
CREATE OR REPLACE FUNCTION admission_net_charges_paise(p_admission uuid) RETURNS bigint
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

-- The bill's shape with a package: net = package price + charges - reversals - credits - discounts - covered.
ALTER TABLE ip_bill DROP CONSTRAINT ip_bill_shape;
ALTER TABLE ip_bill
  ADD CONSTRAINT ip_bill_shape CHECK (
    version >= 0 AND kind IN ('INTERIM', 'FINAL') AND status IN ('LIVE', 'SUPERSEDED')
    AND charges_paise >= 0 AND reversals_paise >= 0 AND credits_paise >= 0 AND discounts_paise >= 0 AND net_charges_paise >= 0
    AND deposits_paise >= 0 AND settlements_paise >= 0 AND deposit_refunds_paid_paise >= 0
    AND package_price_paise >= 0 AND covered_paise >= 0 AND covered_paise <= charges_paise - reversals_paise - credits_paise - discounts_paise
    AND (admission_package_id IS NULL) = (package_price_paise = 0) AND (package_snapshot IS NULL OR admission_package_id IS NOT NULL)
    AND net_charges_paise = package_price_paise + charges_paise - reversals_paise - credits_paise - discounts_paise - covered_paise
    AND balance_paise = deposits_paise + settlements_paise - deposit_refunds_paid_paise - net_charges_paise
    AND ((kind = 'INTERIM' AND number ~ '^IB-[0-9]{4}-[0-9]{6,}$' AND status = 'LIVE' AND billed_through IS NULL AND supersedes_id IS NULL AND reason IS NULL)
      OR (kind = 'FINAL' AND number ~ '^FB-[0-9]{4}-[0-9]{6,}$' AND billed_through IS NOT NULL))
    AND ((supersedes_id IS NULL AND reason IS NULL)
      OR (supersedes_id IS NOT NULL AND reason IS NOT NULL AND his_is_clean_text(reason) AND char_length(reason) BETWEEN 10 AND 300)));

ALTER TABLE ip_bill_line DROP CONSTRAINT ip_bill_line_shape;
ALTER TABLE ip_bill_line
  ADD CONSTRAINT ip_bill_line_shape CHECK (
    line_no BETWEEN 1 AND 100000 AND quantity >= 1
    AND category IN ('BED', 'MEDICINE', 'LAB', 'RADIOLOGY', 'OT', 'ANAESTHESIA', 'OT_TIME', 'OT_ITEM', 'OTHER', 'PACKAGE')
    AND (category = 'PACKAGE') = (kind = 'PACKAGE')
    AND his_is_clean_text(description) AND char_length(description) BETWEEN 1 AND 200
    AND (unit_price_paise IS NULL OR unit_price_paise >= 0) AND covered_paise >= 0
    AND ((kind = 'CHARGE' AND charge_id IS NOT NULL AND credit_id IS NULL AND amount_paise >= 0 AND covered_paise <= amount_paise)
      OR (kind = 'REVERSAL' AND charge_id IS NOT NULL AND credit_id IS NULL AND amount_paise <= 0 AND covered_paise = 0)
      OR (kind = 'CREDIT' AND charge_id IS NULL AND credit_id IS NOT NULL AND amount_paise <= 0 AND covered_paise = 0)
      OR (kind = 'PACKAGE' AND charge_id IS NULL AND credit_id IS NULL AND amount_paise >= 1 AND covered_paise = 0)));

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
  IF NEW.net_charges_paise <> net OR NEW.deposits_paise <> dep OR NEW.settlements_paise <> sett OR NEW.deposit_refunds_paid_paise <> paid THEN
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
  SELECT x.encounter_id, x.created_at, x.package_price_paise, x.admission_package_id INTO b FROM public.ip_bill x WHERE x.id = NEW.bill_id;
  IF NOT FOUND OR b.created_at <> now() THEN
    RAISE EXCEPTION 'a bill''s lines are written with the bill' USING ERRCODE = 'HIS32';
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
      FROM public.ip_bill b WHERE b.id = p_bill), false)
$$;

-- Slice 24 (planned discharge), D5 to D7: the inpatient bill (interim and final snapshots with their lines) and the discharge credit, with the refund's link
-- to the final bill. Guard SQLSTATE HIS32. Hand-written SQL follows the generated DDL: shapes, audit, grants, guards.
-- AlterTable
ALTER TABLE "billing_refund" ADD COLUMN     "final_bill_id" UUID;

-- CreateTable
CREATE TABLE "ip_bill" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" VARCHAR(20) NOT NULL,
    "kind" VARCHAR(7) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'LIVE',
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "made_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "billed_through" DATE,
    "charges_paise" BIGINT NOT NULL,
    "reversals_paise" BIGINT NOT NULL,
    "credits_paise" BIGINT NOT NULL,
    "discounts_paise" BIGINT NOT NULL,
    "net_charges_paise" BIGINT NOT NULL,
    "deposits_paise" BIGINT NOT NULL,
    "settlements_paise" BIGINT NOT NULL,
    "deposit_refunds_paid_paise" BIGINT NOT NULL,
    "balance_paise" BIGINT NOT NULL,
    "supersedes_id" UUID,
    "reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_bill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_bill_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "bill_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "charge_id" UUID,
    "credit_id" UUID,
    "service_date" DATE NOT NULL,
    "category" VARCHAR(12) NOT NULL,
    "kind" VARCHAR(8) NOT NULL,
    "description" VARCHAR(200) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price_paise" BIGINT,
    "amount_paise" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_bill_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_discharge_credit" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "final_bill_id" UUID NOT NULL,
    "amount_paise" BIGINT NOT NULL,
    "reason" VARCHAR(16) NOT NULL,
    "payer_reference" VARCHAR(40),
    "note" VARCHAR(500),
    "status" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_discharge_credit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ip_bill_number_key" ON "ip_bill"("number");

-- CreateIndex
CREATE UNIQUE INDEX "ip_bill_supersedes_id_key" ON "ip_bill"("supersedes_id");

-- CreateIndex
CREATE INDEX "ip_bill_admission_id_made_at_idx" ON "ip_bill"("admission_id", "made_at");

-- CreateIndex
CREATE INDEX "ip_bill_patient_id_idx" ON "ip_bill"("patient_id");

-- CreateIndex
CREATE INDEX "ip_bill_encounter_id_idx" ON "ip_bill"("encounter_id");

-- CreateIndex
CREATE INDEX "ip_bill_price_list_id_idx" ON "ip_bill"("price_list_id");

-- CreateIndex
CREATE UNIQUE INDEX "ip_bill_one_live_final" ON "ip_bill"("admission_id") WHERE (kind = 'FINAL' AND status = 'LIVE');

-- CreateIndex
CREATE INDEX "ip_bill_line_charge_id_idx" ON "ip_bill_line"("charge_id");

-- CreateIndex
CREATE INDEX "ip_bill_line_credit_id_idx" ON "ip_bill_line"("credit_id");

-- CreateIndex
CREATE UNIQUE INDEX "ip_bill_line_bill_id_line_no_key" ON "ip_bill_line"("bill_id", "line_no");

-- CreateIndex
CREATE INDEX "ip_discharge_credit_admission_id_idx" ON "ip_discharge_credit"("admission_id");

-- CreateIndex
CREATE INDEX "ip_discharge_credit_patient_id_idx" ON "ip_discharge_credit"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "ip_discharge_credit_one_live" ON "ip_discharge_credit"("final_bill_id") WHERE (status IN ('PENDING', 'APPROVED'));

-- CreateIndex
CREATE INDEX "billing_refund_final_bill_id_idx" ON "billing_refund"("final_bill_id");

-- AddForeignKey
ALTER TABLE "billing_refund" ADD CONSTRAINT "billing_refund_final_bill_id_fkey" FOREIGN KEY ("final_bill_id") REFERENCES "ip_bill"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_bill" ADD CONSTRAINT "ip_bill_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_bill" ADD CONSTRAINT "ip_bill_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_bill" ADD CONSTRAINT "ip_bill_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_bill" ADD CONSTRAINT "ip_bill_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_bill" ADD CONSTRAINT "ip_bill_supersedes_id_fkey" FOREIGN KEY ("supersedes_id") REFERENCES "ip_bill"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_bill_line" ADD CONSTRAINT "ip_bill_line_bill_id_fkey" FOREIGN KEY ("bill_id") REFERENCES "ip_bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_bill_line" ADD CONSTRAINT "ip_bill_line_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "charge"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_bill_line" ADD CONSTRAINT "ip_bill_line_credit_id_fkey" FOREIGN KEY ("credit_id") REFERENCES "charge_credit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_discharge_credit" ADD CONSTRAINT "ip_discharge_credit_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_discharge_credit" ADD CONSTRAINT "ip_discharge_credit_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_discharge_credit" ADD CONSTRAINT "ip_discharge_credit_final_bill_id_fkey" FOREIGN KEY ("final_bill_id") REFERENCES "ip_bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- =====================================================================
-- Hand-written SQL: shapes, audit, grants, helper functions and guards (HIS32).
-- =====================================================================
ALTER TABLE ip_bill
  ADD CONSTRAINT ip_bill_shape CHECK (
    version >= 0 AND kind IN ('INTERIM', 'FINAL') AND status IN ('LIVE', 'SUPERSEDED')
    AND charges_paise >= 0 AND reversals_paise >= 0 AND credits_paise >= 0 AND discounts_paise >= 0 AND net_charges_paise >= 0
    AND deposits_paise >= 0 AND settlements_paise >= 0 AND deposit_refunds_paid_paise >= 0
    AND net_charges_paise = charges_paise - reversals_paise - credits_paise - discounts_paise
    AND balance_paise = deposits_paise + settlements_paise - deposit_refunds_paid_paise - net_charges_paise
    AND ((kind = 'INTERIM' AND number ~ '^IB-[0-9]{4}-[0-9]{6,}$' AND status = 'LIVE' AND billed_through IS NULL AND supersedes_id IS NULL AND reason IS NULL)
      OR (kind = 'FINAL' AND number ~ '^FB-[0-9]{4}-[0-9]{6,}$' AND billed_through IS NOT NULL))
    AND ((supersedes_id IS NULL AND reason IS NULL)
      OR (supersedes_id IS NOT NULL AND reason IS NOT NULL AND his_is_clean_text(reason) AND char_length(reason) BETWEEN 10 AND 300)));

ALTER TABLE ip_bill_line
  ADD CONSTRAINT ip_bill_line_shape CHECK (
    line_no BETWEEN 1 AND 100000 AND quantity >= 1
    AND category IN ('BED', 'MEDICINE', 'LAB', 'RADIOLOGY', 'OT', 'ANAESTHESIA', 'OT_TIME', 'OT_ITEM', 'OTHER')
    AND his_is_clean_text(description) AND char_length(description) BETWEEN 1 AND 200
    AND (unit_price_paise IS NULL OR unit_price_paise >= 0)
    AND ((kind = 'CHARGE' AND charge_id IS NOT NULL AND credit_id IS NULL AND amount_paise >= 0)
      OR (kind = 'REVERSAL' AND charge_id IS NOT NULL AND credit_id IS NULL AND amount_paise <= 0)
      OR (kind = 'CREDIT' AND charge_id IS NULL AND credit_id IS NOT NULL AND amount_paise <= 0)));

ALTER TABLE ip_discharge_credit
  ADD CONSTRAINT ip_discharge_credit_shape CHECK (
    version >= 0 AND amount_paise >= 1 AND status IN ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN')
    AND ((reason = 'PAYER_WILL_PAY' AND payer_reference IS NOT NULL AND his_is_clean_text(payer_reference) AND char_length(payer_reference) BETWEEN 1 AND 40
          AND (note IS NULL OR (his_is_clean_text(note) AND char_length(note) BETWEEN 1 AND 500)))
      OR (reason = 'DUES_ACCEPTED' AND payer_reference IS NULL AND note IS NOT NULL AND his_is_clean_text(note) AND char_length(note) BETWEEN 20 AND 500)));

SELECT his_enable_audit('ip_bill', 'full');
SELECT his_enable_audit('ip_bill_line', 'full');
SELECT his_enable_audit('ip_discharge_credit', 'full');

REVOKE ALL ON ip_bill, ip_bill_line, ip_discharge_credit FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ip_bill, ip_bill_line, ip_discharge_credit TO his_app;
-- Never DELETE. A final bill changes only by being superseded; a credit only by the decision on it; a line never.
GRANT UPDATE (status, version) ON ip_bill TO his_app;
GRANT UPDATE (status, version) ON ip_discharge_credit TO his_app;

-- ---- Helpers
-- True while nothing was posted on the bill's admission after it: every charge row (charges and reversals) and every medicine return credit of its
-- encounter is a line of the bill, and the deposit receipts add up to what the bill saw. A settlement receipt, a refund and a gate pass do not change
-- what the bill says. Read from the ledger, never a flag. A superseded bill is not current.
CREATE FUNCTION ip_bill_is_current(p_bill uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT b.status = 'LIVE'
       AND NOT EXISTS (SELECT 1 FROM public.charge c WHERE c.encounter_id = b.encounter_id
                          AND NOT EXISTS (SELECT 1 FROM public.ip_bill_line l WHERE l.bill_id = b.id AND l.charge_id = c.id))
       AND NOT EXISTS (SELECT 1 FROM public.charge_credit k WHERE k.encounter_id = b.encounter_id
                          AND NOT EXISTS (SELECT 1 FROM public.ip_bill_line l WHERE l.bill_id = b.id AND l.credit_id = k.id))
       AND coalesce((SELECT sum(r.amount_paise) FROM public.receipt r WHERE r.encounter_id = b.encounter_id AND r.kind = 'DEPOSIT'), 0) = b.deposits_paise
      FROM public.ip_bill b WHERE b.id = p_bill), false)
$$;
REVOKE ALL ON FUNCTION ip_bill_is_current(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_bill_is_current(uuid) TO his_app;

-- True when the admission's live final bill is billed through p_date or later: the census posts no bed-day for that date (D10).
CREATE FUNCTION ip_final_bill_skips_day(p_admission uuid, p_date date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.ip_bill b
                  WHERE b.admission_id = p_admission AND b.kind = 'FINAL' AND b.status = 'LIVE' AND b.billed_through >= p_date)
$$;
REVOKE ALL ON FUNCTION ip_final_bill_skips_day(uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_final_bill_skips_day(uuid, date) TO his_app;

-- ---- The bill (HIS32). INSERT: for an admission IN_WARD, of the admission's patient, encounter and price list, with the number its counter handed out
-- (IB or FB, the financial year of today), and a snapshot that says what the ledger says now to the paisa (the lines are checked at commit).
-- A final bill is billed through today. A final bill that replaces another (supersedes_id) names the final bill of the same admission that was
-- superseded first. UPDATE: a LIVE final bill becomes SUPERSEDED, nothing else (a deferred check makes sure a successor exists).
CREATE FUNCTION ip_bill_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  old record;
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
    SELECT b.admission_id, b.kind, b.status INTO old FROM public.ip_bill b WHERE b.id = NEW.supersedes_id;
    IF NOT FOUND OR NEW.kind <> 'FINAL' OR old.kind <> 'FINAL' OR old.status <> 'SUPERSEDED' OR old.admission_id <> NEW.admission_id THEN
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
REVOKE ALL ON FUNCTION ip_bill_guard() FROM PUBLIC;
CREATE TRIGGER ip_bill_guard BEFORE INSERT OR UPDATE ON ip_bill FOR EACH ROW EXECUTE FUNCTION ip_bill_guard();

-- A line is written only in the transaction that made its bill, and says what its ledger row says (a reversal and a credit as negative amounts).
CREATE FUNCTION ip_bill_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  b record;
  c record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a bill line never changes' USING ERRCODE = 'HIS32';
  END IF;
  SELECT x.encounter_id, x.created_at INTO b FROM public.ip_bill x WHERE x.id = NEW.bill_id;
  IF NOT FOUND OR b.created_at <> now() THEN
    RAISE EXCEPTION 'a bill''s lines are written with the bill' USING ERRCODE = 'HIS32';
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
REVOKE ALL ON FUNCTION ip_bill_line_guard() FROM PUBLIC;
CREATE TRIGGER ip_bill_line_guard BEFORE INSERT OR UPDATE ON ip_bill_line FOR EACH ROW EXECUTE FUNCTION ip_bill_line_guard();

-- At commit: the lines are the whole ledger of the visit (every charge row and every credit) and add up to the totals the bill states.
CREATE FUNCTION ip_bill_balanced() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  s record;
  ledger_rows integer;
  ledger_credits integer;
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
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ip_bill_balanced() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ip_bill_balanced AFTER INSERT ON ip_bill DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ip_bill_balanced();

-- At commit: a superseded final bill has its successor.
CREATE FUNCTION ip_bill_superseded_has_successor() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status = 'SUPERSEDED' AND NOT EXISTS (SELECT 1 FROM public.ip_bill n WHERE n.supersedes_id = NEW.id) THEN
    RAISE EXCEPTION 'a superseded final bill is replaced by a new one in the same step' USING ERRCODE = 'HIS32';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ip_bill_superseded_has_successor() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ip_bill_superseded_has_successor AFTER UPDATE ON ip_bill DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ip_bill_superseded_has_successor();

-- ---- The discharge credit (HIS32). INSERT: pending, for an admission IN_WARD, on its live final bill while that bill is current, for exactly the amount due
-- (the negative balance), with its reason's fields (Payer will pay only for a panel bill). UPDATE: a decision, as the approval request says; approving
-- only on a live final bill. Nothing else ever changes.
CREATE FUNCTION ip_discharge_credit_guard() RETURNS trigger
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
REVOKE ALL ON FUNCTION ip_discharge_credit_guard() FROM PUBLIC;
CREATE TRIGGER ip_discharge_credit_guard BEFORE INSERT OR UPDATE ON ip_discharge_credit FOR EACH ROW EXECUTE FUNCTION ip_discharge_credit_guard();

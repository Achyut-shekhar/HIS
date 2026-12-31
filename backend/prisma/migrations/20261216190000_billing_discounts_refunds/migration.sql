-- CreateEnum
CREATE TYPE "billing_discount_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "billing_refund_status" AS ENUM ('PENDING', 'APPROVED', 'PAID', 'REJECTED', 'WITHDRAWN');

-- CreateTable
CREATE TABLE "billing_discount_reason" (
    "code" VARCHAR(24) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "note_required" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "billing_discount_reason_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "billing_refund_reason" (
    "code" VARCHAR(24) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "note_required" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "billing_refund_reason_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "billing_discount" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "charge_id" UUID NOT NULL,
    "amount_paise" BIGINT NOT NULL,
    "reason_code" VARCHAR(24) NOT NULL,
    "note" VARCHAR(300),
    "status" "billing_discount_status" NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "billing_discount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_refund" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "charge_id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "amount_paise" BIGINT NOT NULL,
    "reason_code" VARCHAR(24) NOT NULL,
    "note" VARCHAR(300),
    "status" "billing_refund_status" NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 0,
    "refund_no" VARCHAR(20),
    "cashier_session_id" UUID,
    "mode" "billing_payment_mode",
    "reference" VARCHAR(40),
    "paid_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "billing_refund_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "billing_discount_created_at_idx" ON "billing_discount"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "billing_discount_one_live" ON "billing_discount"("charge_id") WHERE (status IN ('PENDING', 'APPROVED'));

-- CreateIndex
CREATE UNIQUE INDEX "billing_refund_refund_no_key" ON "billing_refund"("refund_no");

-- CreateIndex
CREATE INDEX "billing_refund_cashier_session_id_idx" ON "billing_refund"("cashier_session_id");

-- CreateIndex
CREATE INDEX "billing_refund_created_at_idx" ON "billing_refund"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "billing_refund_one_live" ON "billing_refund"("charge_id") WHERE (status NOT IN ('REJECTED', 'WITHDRAWN'));

-- AddForeignKey
ALTER TABLE "billing_discount" ADD CONSTRAINT "billing_discount_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "charge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_discount" ADD CONSTRAINT "billing_discount_reason_code_fkey" FOREIGN KEY ("reason_code") REFERENCES "billing_discount_reason"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_refund" ADD CONSTRAINT "billing_refund_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "charge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_refund" ADD CONSTRAINT "billing_refund_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "receipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_refund" ADD CONSTRAINT "billing_refund_reason_code_fkey" FOREIGN KEY ("reason_code") REFERENCES "billing_refund_reason"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_refund" ADD CONSTRAINT "billing_refund_cashier_session_id_fkey" FOREIGN KEY ("cashier_session_id") REFERENCES "cashier_session"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ==========================================================================
-- Slice 10a: discounts, refunds, the payable amount, and cancel's fee reversal
-- (spec docs/specs/phase-1-slice-10-billing-close.md, rules M1-M9).
-- ==========================================================================

-- 1. The reason lookups: stable codes, names the hospital may change later, seeded here
-- because the rules below depend on them. Only the owner role writes them for now.
ALTER TABLE billing_discount_reason
  ADD CONSTRAINT billing_discount_reason_code CHECK (code ~ '^[A-Z][A-Z0-9_]{1,23}$'),
  ADD CONSTRAINT billing_discount_reason_name CHECK (his_is_clean_text(name) AND char_length(name) >= 2 AND name !~ '  ');
ALTER TABLE billing_refund_reason
  ADD CONSTRAINT billing_refund_reason_code CHECK (code ~ '^[A-Z][A-Z0-9_]{1,23}$'),
  ADD CONSTRAINT billing_refund_reason_name CHECK (his_is_clean_text(name) AND char_length(name) >= 2 AND name !~ '  ');
INSERT INTO billing_discount_reason (code, name, note_required, sort_order) VALUES
  ('STAFF', 'Staff', false, 1),
  ('SENIOR_CITIZEN', 'Senior citizen', false, 2),
  ('FINANCIAL_HARDSHIP', 'Financial hardship', false, 3),
  ('DOCTOR_REQUEST', 'Doctor''s request', false, 4),
  ('MANAGEMENT', 'Management decision', false, 5),
  ('OTHER', 'Other', true, 6);
INSERT INTO billing_refund_reason (code, name, note_required, sort_order) VALUES
  ('NOT_SEEN', 'Patient was not seen', false, 1),
  ('TEST_NOT_DONE', 'Test will not be done', false, 2),
  ('ORDER_CANCELLED', 'Order cancelled', false, 3),
  ('BILLING_ERROR', 'Billing error', false, 4),
  ('OTHER', 'Other', true, 5);
COMMENT ON TABLE billing_discount_reason IS 'audit: none (reference lookup, seeded by migration; the hospital edits it later through the owner role)';
COMMENT ON TABLE billing_refund_reason IS 'audit: none (reference lookup, seeded by migration; the hospital edits it later through the owner role)';

-- 2. The shape of a discount and a refund.
ALTER TABLE billing_discount
  ADD CONSTRAINT billing_discount_amount CHECK (amount_paise >= 1 AND amount_paise <= 1000000000),
  ADD CONSTRAINT billing_discount_version_nonneg CHECK (version >= 0),
  ADD CONSTRAINT billing_discount_note_clean CHECK (note IS NULL OR (his_is_clean_text(note) AND char_length(note) >= 3 AND note !~ '  '));
ALTER TABLE billing_refund
  ADD CONSTRAINT billing_refund_amount CHECK (amount_paise >= 1 AND amount_paise <= 1000000000),
  ADD CONSTRAINT billing_refund_version_nonneg CHECK (version >= 0),
  ADD CONSTRAINT billing_refund_note_clean CHECK (note IS NULL OR (his_is_clean_text(note) AND char_length(note) >= 3 AND note !~ '  ')),
  ADD CONSTRAINT billing_refund_no_shape CHECK (refund_no IS NULL OR refund_no ~ '^RF-[0-9]{4}-[0-9]{6,}$'),
  -- Paid: the number, the session, the mode and the time. Not yet paid: none of them.
  ADD CONSTRAINT billing_refund_paid_shape CHECK (CASE status
    WHEN 'PAID' THEN refund_no IS NOT NULL AND cashier_session_id IS NOT NULL AND mode IS NOT NULL AND paid_at IS NOT NULL
    ELSE refund_no IS NULL AND cashier_session_id IS NULL AND mode IS NULL AND reference IS NULL AND paid_at IS NULL END),
  ADD CONSTRAINT billing_refund_reference CHECK (mode IS NULL OR (mode = 'CASH' AND reference IS NULL)
    OR (mode IN ('CARD', 'UPI') AND reference IS NOT NULL AND his_is_clean_text(reference) AND char_length(reference) >= 1 AND reference !~ '  '));

-- 3. Audit and privileges. Nothing is deleted. A discount or a refund changes only by its decision
-- (status, version), and a refund once more when it is paid. Reports never see a note or a reference.
SELECT his_enable_audit('billing_discount', 'full');
SELECT his_enable_audit('billing_refund', 'full');
REVOKE ALL ON billing_discount, billing_refund, billing_discount_reason, billing_refund_reason FROM PUBLIC, his_app, his_report;
GRANT SELECT ON billing_discount_reason, billing_refund_reason TO his_app, his_report;
GRANT SELECT, INSERT ON billing_discount, billing_refund TO his_app;
GRANT UPDATE (status, version) ON billing_discount TO his_app;
GRANT UPDATE (status, version, refund_no, cashier_session_id, mode, reference, paid_at) ON billing_refund TO his_app;
GRANT SELECT (id, charge_id, amount_paise, reason_code, status, created_at, created_by_id) ON billing_discount TO his_report;
GRANT SELECT (id, charge_id, receipt_id, amount_paise, reason_code, status, refund_no, cashier_session_id, mode, paid_at, created_at, created_by_id)
  ON billing_refund TO his_report;

-- 4. Payable of a charge: its amount less its approved discount. A reversed charge counts as 0 where it is
-- summed (the caller excludes it), as a REVERSAL voids the whole line.
CREATE FUNCTION charge_payable_paise(p_charge uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT c.amount_paise - coalesce((SELECT d.amount_paise FROM public.billing_discount d WHERE d.charge_id = c.id AND d.status = 'APPROVED'), 0)
    FROM public.charge c WHERE c.id = p_charge
$$;

-- 5. A discount (HIS12). INSERT: PENDING, version 0, on an unpaid, unreversed cash CHARGE that is a fee or an
-- ordered test (never a panel's, never a medicine), from 1 paise up to the charge's amount, with an active
-- reason (and a note when the reason needs one). UPDATE: only PENDING -> APPROVED, REJECTED or WITHDRAWN, the
-- version up by one, and only as the approval request of that discount says; an approval needs the charge still
-- unpaid and unreversed. What a discount is never changes.
CREATE FUNCTION billing_discount_guard() RETURNS trigger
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
    SELECT c.entry_type, c.source_type, c.source_id, c.amount_paise, p.payer_type INTO ch
      FROM public.charge c JOIN public.price_list p ON p.id = c.price_list_id
     WHERE c.id = NEW.charge_id FOR SHARE OF c;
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
    SELECT c.source_type, c.source_id INTO ch FROM public.charge c WHERE c.id = NEW.charge_id FOR SHARE;
    IF EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = NEW.charge_id)
       OR EXISTS (SELECT 1 FROM public.charge x WHERE x.source_type = ch.source_type AND x.source_id = ch.source_id AND x.entry_type = 'REVERSAL') THEN
      RAISE EXCEPTION 'a discount is approved only on a charge that is still unpaid and unreversed' USING ERRCODE = 'HIS12';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing_discount_guard() FROM PUBLIC;
CREATE TRIGGER billing_discount_guard BEFORE INSERT OR UPDATE ON billing_discount
  FOR EACH ROW EXECUTE FUNCTION billing_discount_guard();

-- 6. A refund (HIS12). INSERT: PENDING, version 0, of a paid cash charge of an ordered test or of the
-- consultation fee of a visit closed as not seen, for the receipt and the amount that paid it (the allocation),
-- while it is not reversed and has no live refund (the unique index), with an active reason. UPDATE:
-- PENDING -> APPROVED, REJECTED or WITHDRAWN as the approval request says; APPROVED -> PAID by the cashier
-- writing it, in their own OPEN session of today, with the number the year's refund counter handed out
-- (RF-<financial year of the session's date>-<n>). What a refund is never changes.
CREATE FUNCTION billing_refund_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  ch record;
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
    SELECT c.entry_type, c.source_type, c.source_id, c.encounter_id, p.payer_type, a.receipt_id, a.amount_paise AS paid INTO ch
      FROM public.charge c
      JOIN public.price_list p ON p.id = c.price_list_id
      JOIN public.receipt_allocation a ON a.charge_id = c.id
     WHERE c.id = NEW.charge_id FOR SHARE OF c;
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
  SELECT c.source_type, c.source_id INTO ch FROM public.charge c WHERE c.id = NEW.charge_id;
  IF OLD.status = 'PENDING' AND NEW.status IN ('APPROVED', 'REJECTED', 'WITHDRAWN') THEN
    IF NOT EXISTS (SELECT 1 FROM public.approval_request a
                    WHERE a.kind = 'billing.refund' AND a.subject_id = NEW.id AND a.status::text = NEW.status::text) THEN
      RAISE EXCEPTION 'a refund is decided as its approval request says' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.status = 'APPROVED' AND EXISTS (SELECT 1 FROM public.charge x
                                            WHERE x.source_type = ch.source_type AND x.source_id = ch.source_id AND x.entry_type = 'REVERSAL') THEN
      RAISE EXCEPTION 'a refund is approved only on a charge that is not reversed yet' USING ERRCODE = 'HIS12';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'APPROVED' AND NEW.status = 'PAID' THEN
    IF NOT EXISTS (SELECT 1 FROM public.charge x WHERE x.source_type = ch.source_type AND x.source_id = ch.source_id AND x.entry_type = 'REVERSAL') THEN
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
REVOKE ALL ON FUNCTION billing_refund_guard() FROM PUBLIC;
CREATE TRIGGER billing_refund_guard BEFORE INSERT OR UPDATE ON billing_refund
  FOR EACH ROW EXECUTE FUNCTION billing_refund_guard();

-- At commit: an approved refund has its charge reversed (and an ordered test cancelled), in the transaction
-- that approves it. The WHEN clause leaves every other update without a pending event.
CREATE FUNCTION billing_refund_applied() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  ch record;
BEGIN
  SELECT c.source_type, c.source_id INTO ch FROM public.charge c WHERE c.id = NEW.charge_id;
  IF NOT EXISTS (SELECT 1 FROM public.charge x WHERE x.source_type = ch.source_type AND x.source_id = ch.source_id AND x.entry_type = 'REVERSAL')
     OR (ch.source_type = 'OPD_ORDER_ITEM'
         AND NOT EXISTS (SELECT 1 FROM public.clinical_order_item i WHERE i.id = ch.source_id AND i.status = 'CANCELLED')) THEN
    RAISE EXCEPTION 'an approved refund reverses its charge (and cancels its test) in the transaction that approves it' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION billing_refund_applied() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER billing_refund_applied AFTER UPDATE ON billing_refund
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status = 'APPROVED') EXECUTE FUNCTION billing_refund_applied();

-- 7. Refund numbers are handed out only with their refund, like receipt numbers (HIS13, at commit).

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

-- 8. The cashier's session (HIS12), replaced: the expected cash is the opening float plus the session's cash receipts
-- less the cash refunds paid in it. It can fall below zero when a cashier pays out more cash than they took; the
-- counted cash then differs and needs a reason, as any difference does.
ALTER TABLE cashier_session DROP CONSTRAINT cashier_session_amounts;
ALTER TABLE cashier_session ADD CONSTRAINT cashier_session_amounts CHECK (opening_float_paise BETWEEN 0 AND 100000000
  AND (counted_cash_paise IS NULL OR counted_cash_paise BETWEEN 0 AND 10000000000));

CREATE OR REPLACE FUNCTION cashier_session_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  cash bigint;
  cash_out bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.cashier_user_id IS DISTINCT FROM public.his_current_user_id() THEN
      RAISE EXCEPTION 'a cashier opens only their own session' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.status <> 'OPEN' OR NEW.closed_at IS NOT NULL OR NEW.counted_cash_paise IS NOT NULL
       OR NEW.expected_cash_paise IS NOT NULL OR NEW.difference_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a new session is open' USING ERRCODE = 'HIS12';
    END IF;
    NEW.version := 0;
    NEW.opened_at := now();
    RETURN NEW;
  END IF;
  IF OLD.status <> 'OPEN' THEN
    RAISE EXCEPTION 'a closed session never changes' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.status <> 'CLOSED' THEN
    RAISE EXCEPTION 'the only change of a session is closing it' USING ERRCODE = 'HIS12';
  END IF;
  IF (NEW.id, NEW.cashier_user_id, NEW.counter_name, NEW.business_date, NEW.opening_float_paise, NEW.opened_at)
     IS DISTINCT FROM (OLD.id, OLD.cashier_user_id, OLD.counter_name, OLD.business_date, OLD.opening_float_paise, OLD.opened_at)
     OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'closing changes only the close, and moves the version by one' USING ERRCODE = 'HIS12';
  END IF;
  IF OLD.cashier_user_id IS DISTINCT FROM public.his_current_user_id() THEN
    RAISE EXCEPTION 'a cashier closes only their own session' USING ERRCODE = 'HIS12';
  END IF;
  SELECT coalesce(sum(r.amount_paise), 0) INTO cash FROM public.receipt r WHERE r.cashier_session_id = OLD.id AND r.mode = 'CASH';
  SELECT coalesce(sum(f.amount_paise), 0) INTO cash_out FROM public.billing_refund f WHERE f.cashier_session_id = OLD.id AND f.mode = 'CASH' AND f.status = 'PAID';
  IF NEW.expected_cash_paise IS DISTINCT FROM OLD.opening_float_paise + cash - cash_out THEN
    RAISE EXCEPTION 'the expected cash is the opening float plus the session''s cash receipts less its cash refunds' USING ERRCODE = 'HIS12';
  END IF;
  NEW.closed_at := now();
  RETURN NEW;
END $$;

-- 9. An allocation (HIS12), replaced: it pays exactly the charge's payable (its amount less its approved discount),
-- never a charge with a pending discount (the discount rows are locked first, so an approval and a payment
-- serialise), and never nothing: a charge whose payable is 0 is settled without an allocation (M2, M3).
CREATE OR REPLACE FUNCTION receipt_allocation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  ch record;
  enc_status public.opd_visit_status;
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
     AND c.patient_id = r.patient_id AND c.encounter_id = r.encounter_id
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
  SELECT e.status INTO enc_status FROM public.receipt r JOIN public.encounter e ON e.id = r.encounter_id WHERE r.id = NEW.receipt_id;
  IF ch.source_type = 'OPD_CONSULTATION' AND enc_status <> 'REGISTERED' THEN
    RAISE EXCEPTION 'a consultation fee is paid only while the visit waits for it' USING ERRCODE = 'HIS12';
  END IF;
  IF ch.source_type = 'OPD_ORDER_ITEM' AND enc_status NOT IN ('IN_CONSULTATION', 'COMPLETED') THEN
    RAISE EXCEPTION 'an order item is paid on a visit with the doctor or finished' USING ERRCODE = 'HIS12';
  END IF;
  IF ch.source_type = 'PHARMACY_DISPENSE_LINE' AND enc_status NOT IN ('IN_CONSULTATION', 'COMPLETED') THEN
    RAISE EXCEPTION 'a medicine is paid on a visit with the doctor or finished' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $$;

-- 10. The visit (HIS11), replaced: the token still comes only after the payment, but a fee whose payable is 0
-- (a discount that covers it) needs none.
CREATE OR REPLACE FUNCTION encounter_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  acting_staff uuid;
  issued bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('REGISTERED', 'WAITING') THEN
      RAISE EXCEPTION 'a new visit is REGISTERED or WAITING' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a new visit is not cancelled' USING ERRCODE = 'HIS11';
    END IF;
    NEW.version := 0;
    NEW.token_issued_at := CASE WHEN NEW.status = 'WAITING' THEN now() END;
    NEW.called_at := NULL;
    NEW.completed_at := NULL;
    NEW.cancelled_at := NULL;
    IF NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'a visit is for an active patient record (a merged one is read through its survivor)' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.department d WHERE d.id = NEW.department_id AND d.active) THEN
      RAISE EXCEPTION 'a visit is to an active department' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.billable_service s
                    WHERE s.id = NEW.consultation_service_id AND s.active AND s.category = 'CONSULTATION'
                      AND s.department_id = NEW.department_id) THEN
      RAISE EXCEPTION 'a visit''s consultation is an active consultation of its department' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.staff st
                    WHERE st.id = NEW.doctor_staff_id AND st.status IN ('ACTIVE', 'NOTICE')
                      AND st.department_id = NEW.department_id) THEN
      RAISE EXCEPTION 'a visit''s doctor is serving staff of its department' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.price_list p
                    WHERE p.id = NEW.price_list_id
                      AND ((NEW.payer_kind = 'CASH' AND p.payer_type = 'CASH')
                        OR (NEW.payer_kind = 'PANEL' AND p.payer_type <> 'CASH' AND p.active))) THEN
      RAISE EXCEPTION 'a cash visit is on the CASH list, a panel visit on an active panel' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.referral_id IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.opd_referral r
                      WHERE r.id = NEW.referral_id AND r.status = 'OPEN' AND r.patient_id = NEW.patient_id
                        AND r.to_department_id = NEW.department_id) THEN
        RAISE EXCEPTION 'a visit made from a referral is for its patient, in its department, while it is open' USING ERRCODE = 'HIS11';
      END IF;
    END IF;
    IF NEW.token_no IS NOT NULL THEN
      SELECT c.last_value INTO issued FROM public.number_series_counter c
       WHERE c.series = 'opd.token.' || NEW.doctor_staff_id::text AND c.period = to_char(NEW.service_date, 'YYYY-MM-DD');
      IF issued IS DISTINCT FROM NEW.token_no::bigint THEN
        RAISE EXCEPTION 'a token is the value its doctor''s counter for the day handed out' USING ERRCODE = 'HIS11';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.visit_no, NEW.type, NEW.patient_id, NEW.department_id, NEW.doctor_staff_id, NEW.consultation_service_id,
      NEW.visit_type, NEW.payer_kind, NEW.price_list_id, NEW.panel_reference, NEW.service_date, NEW.referral_id)
     IS DISTINCT FROM
     (OLD.id, OLD.visit_no, OLD.type, OLD.patient_id, OLD.department_id, OLD.doctor_staff_id, OLD.consultation_service_id,
      OLD.visit_type, OLD.payer_kind, OLD.price_list_id, OLD.panel_reference, OLD.service_date, OLD.referral_id) THEN
    RAISE EXCEPTION 'what a visit is never changes' USING ERRCODE = 'HIS11';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a visit moves its version by one' USING ERRCODE = 'HIS11';
  END IF;
  NEW.token_issued_at := OLD.token_issued_at;
  NEW.called_at := OLD.called_at;
  NEW.completed_at := OLD.completed_at;
  NEW.cancelled_at := OLD.cancelled_at;
  NEW.not_seen_at := OLD.not_seen_at;

  IF OLD.status = 'REGISTERED' AND NEW.status = 'WAITING' THEN
    IF NEW.token_no IS NULL OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a visit gets its token as it starts waiting' USING ERRCODE = 'HIS11';
    END IF;
    IF OLD.service_date < public.hospital_today() THEN
      RAISE EXCEPTION 'the day of this visit has ended: its fee is no longer collected' USING ERRCODE = 'HIS11';
    END IF;
    IF EXISTS (SELECT 1 FROM public.charge c JOIN public.price_list p ON p.id = c.price_list_id
                WHERE c.encounter_id = OLD.id AND c.entry_type = 'CHARGE' AND p.payer_type = 'CASH' AND c.amount_paise > 0
                  AND public.charge_payable_paise(c.id) > 0
                  AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id)) THEN
      RAISE EXCEPTION 'the token comes after the payment: a cash fee of this visit is unpaid' USING ERRCODE = 'HIS11';
    END IF;
    SELECT c.last_value INTO issued FROM public.number_series_counter c
     WHERE c.series = 'opd.token.' || OLD.doctor_staff_id::text AND c.period = to_char(OLD.service_date, 'YYYY-MM-DD');
    IF issued IS DISTINCT FROM NEW.token_no::bigint THEN
      RAISE EXCEPTION 'a token is the value its doctor''s counter for the day handed out' USING ERRCODE = 'HIS11';
    END IF;
    NEW.token_issued_at := now();
  ELSIF OLD.status IN ('REGISTERED', 'WAITING') AND NEW.status = 'CANCELLED' THEN
    IF NEW.cancel_reason IS NULL OR NEW.token_no IS DISTINCT FROM OLD.token_no THEN
      RAISE EXCEPTION 'a cancelled visit has a reason and keeps the token it had' USING ERRCODE = 'HIS11';
    END IF;
    IF EXISTS (SELECT 1 FROM public.receipt r WHERE r.encounter_id = OLD.id) THEN
      RAISE EXCEPTION 'a paid visit is not cancelled: it needs a refund' USING ERRCODE = 'HIS11';
    END IF;
    NEW.cancelled_at := now();
  ELSIF OLD.status IN ('REGISTERED', 'WAITING') AND NEW.status = 'NOT_SEEN' THEN
    IF OLD.service_date >= public.hospital_today() THEN
      RAISE EXCEPTION 'a visit is closed as not seen only after its day has ended' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL OR NEW.not_seen_reason IS NULL
       OR NEW.not_seen_by_id IS DISTINCT FROM public.his_current_user_id() THEN
      RAISE EXCEPTION 'a visit closed as not seen has a reason, the person who closed it and the token it had' USING ERRCODE = 'HIS11';
    END IF;
    NEW.not_seen_at := now();
  ELSIF OLD.status = 'WAITING' AND NEW.status = 'IN_CONSULTATION' THEN
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'calling in and finishing change only the status' USING ERRCODE = 'HIS11';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor calls the patient in and finishes the visit' USING ERRCODE = 'HIS11';
    END IF;
    IF OLD.service_date < public.hospital_today() THEN
      RAISE EXCEPTION 'a patient is called in only on the visit''s own day' USING ERRCODE = 'HIS11';
    END IF;
    NEW.called_at := now();
  ELSIF OLD.status = 'IN_CONSULTATION' AND NEW.status = 'COMPLETED' THEN
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'calling in and finishing change only the status' USING ERRCODE = 'HIS11';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor calls the patient in and finishes the visit' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.consultation_note n WHERE n.encounter_id = OLD.id AND n.current_version >= 1) THEN
      RAISE EXCEPTION 'a visit cannot be finished without a signed consultation note' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.visit_outcome o WHERE o.encounter_id = OLD.id) THEN
      RAISE EXCEPTION 'a visit cannot be finished without its outcome' USING ERRCODE = 'HIS11';
    END IF;
    NEW.completed_at := now();
  ELSE
    RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS11';
  END IF;
  RETURN NEW;
END $$;

-- 11. A test (HIS11), replaced: besides its doctor, an APPROVED refund of its paid charge cancels it (the approval
-- cancels the test and reverses the charge in one transaction), and then a paid item may be cancelled.
CREATE OR REPLACE FUNCTION clinical_order_item_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  acting uuid;
  refunded boolean := false;
BEGIN
  SELECT e.patient_id, e.doctor_staff_id, e.status INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'an order item is for its visit''s patient' USING ERRCODE = 'HIS11';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    SELECT EXISTS (SELECT 1 FROM public.billing_refund r JOIN public.charge c ON c.id = r.charge_id
                    WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = OLD.id AND c.entry_type = 'CHARGE' AND r.status = 'APPROVED')
      INTO refunded;
  END IF;
  IF acting IS DISTINCT FROM enc.doctor_staff_id AND NOT refunded THEN
    RAISE EXCEPTION 'only the visit''s own doctor orders and cancels' USING ERRCODE = 'HIS11';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'ORDERED' OR NEW.cancel_reason IS NOT NULL OR NEW.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new order item is ORDERED' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.clinical_order o
                    WHERE o.id = NEW.order_id AND o.encounter_id = NEW.encounter_id AND o.patient_id = NEW.patient_id) THEN
      RAISE EXCEPTION 'an order item is in an order of its own visit' USING ERRCODE = 'HIS11';
    END IF;
    IF enc.status <> 'IN_CONSULTATION' THEN
      RAISE EXCEPTION 'orders are placed only while the patient is with the doctor' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.allergy_review r WHERE r.encounter_id = NEW.encounter_id) THEN
      RAISE EXCEPTION 'orders need the allergy list reviewed in this visit' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.billable_service s WHERE s.id = NEW.service_id AND s.active AND s.category IN ('INVESTIGATION', 'PROCEDURE')) THEN
      RAISE EXCEPTION 'an order item is an active investigation or procedure' USING ERRCODE = 'HIS11';
    END IF;
    NEW.version := 0;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.order_id, NEW.encounter_id, NEW.patient_id, NEW.service_id, NEW.priority, NEW.note, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.order_id, OLD.encounter_id, OLD.patient_id, OLD.service_id, OLD.priority, OLD.note, OLD.created_at) THEN
    RAISE EXCEPTION 'what an order item is never changes' USING ERRCODE = 'HIS11';
  END IF;
  IF OLD.status <> 'ORDERED' OR NEW.status <> 'CANCELLED' THEN
    RAISE EXCEPTION 'an order item moves only from ORDERED to CANCELLED' USING ERRCODE = 'HIS11';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of an order item moves its version by one' USING ERRCODE = 'HIS11';
  END IF;
  IF enc.status NOT IN ('IN_CONSULTATION', 'COMPLETED') THEN
    RAISE EXCEPTION 'an order item is cancelled only on a visit with the doctor or finished' USING ERRCODE = 'HIS11';
  END IF;
  IF NOT refunded AND EXISTS (SELECT 1 FROM public.charge c JOIN public.receipt_allocation a ON a.charge_id = c.id
              WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = OLD.id AND c.entry_type = 'CHARGE') THEN
    RAISE EXCEPTION 'a paid order item is not cancelled: it needs a refund' USING ERRCODE = 'HIS11';
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
END $$;

-- 12. A charge (HIS12), replaced. A reversal of the consultation fee is also written for a CANCELLED visit (M7);
-- a PAID charge is reversed only under an APPROVED refund of exactly what was paid (the refund's approval), and
-- the unpaid one as before.
CREATE OR REPLACE FUNCTION charge_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  list record;
  item record;
  med record;
  med_amount bigint;
  orig record;
  falls_back boolean;
  asked_doctor uuid;
  used_rank integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a charge never changes: a reversal is a new row' USING ERRCODE = 'HIS12';
  END IF;
  SELECT e.patient_id, e.price_list_id, e.service_date, e.consultation_service_id, e.doctor_staff_id, e.status
    INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a charge is for an existing visit' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.entry_type = 'REVERSAL' THEN
    IF NEW.source_type NOT IN ('OPD_ORDER_ITEM', 'PHARMACY_DISPENSE_LINE', 'OPD_CONSULTATION') THEN
      RAISE EXCEPTION 'only an order item''s, a medicine''s or a not-seen visit''s fee charge is reversed here' USING ERRCODE = 'HIS12';
    END IF;
    SELECT o.* INTO orig FROM public.charge o
     WHERE o.source_type = NEW.source_type AND o.source_id = NEW.source_id AND o.entry_type = 'CHARGE';
    IF NOT FOUND
       OR (NEW.patient_id, NEW.encounter_id, NEW.service_id, NEW.doctor_staff_id, NEW.price_list_id, NEW.tariff_id, NEW.amount_paise, NEW.service_date, NEW.description, NEW.quantity)
          IS DISTINCT FROM
          (orig.patient_id, orig.encounter_id, orig.service_id, orig.doctor_staff_id, orig.price_list_id, orig.tariff_id, orig.amount_paise, orig.service_date, orig.description, orig.quantity) THEN
      RAISE EXCEPTION 'a reversal repeats the charge it reverses' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.source_type = 'OPD_ORDER_ITEM'
       AND NOT EXISTS (SELECT 1 FROM public.clinical_order_item i WHERE i.id = NEW.source_id AND i.status = 'CANCELLED') THEN
      RAISE EXCEPTION 'a charge is reversed only for a cancelled order item' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.source_type = 'OPD_CONSULTATION' AND enc.status NOT IN ('NOT_SEEN', 'CANCELLED') THEN
      RAISE EXCEPTION 'a consultation fee is reversed only for a visit closed as not seen or cancelled' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.source_type = 'PHARMACY_DISPENSE_LINE'
       AND NOT EXISTS (SELECT 1 FROM public.dispense_line l JOIN public.dispense d ON d.id = l.dispense_id
                        WHERE l.id = NEW.source_id AND d.status = 'CANCELLED') THEN
      RAISE EXCEPTION 'a medicine charge is reversed only for a cancelled dispense' USING ERRCODE = 'HIS12';
    END IF;
    IF EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = orig.id)
       AND NOT EXISTS (SELECT 1 FROM public.billing_refund r JOIN public.receipt_allocation a ON a.charge_id = r.charge_id
                        WHERE r.charge_id = orig.id AND r.status = 'APPROVED' AND r.amount_paise = a.amount_paise) THEN
      RAISE EXCEPTION 'a paid charge is reversed only by an approved refund' USING ERRCODE = 'HIS12';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.source_type = 'PHARMACY_DISPENSE_LINE' THEN
    -- A medicine: no service and no tariff. Its amount is what the batches' MRP says, floor(quantity x MRP per pack / pack size)
    -- summed over the batches the line was taken from; it is the visit's payer's, dated the day it was prepared.
    SELECT d.patient_id, d.encounter_id, d.status, l.quantity, g.name || ' ' || i.strength AS what
      INTO med
      FROM public.dispense_line l
      JOIN public.dispense d ON d.id = l.dispense_id
      JOIN public.drug_item i ON i.id = l.item_id
      JOIN public.drug_generic g ON g.id = i.generic_id
     WHERE l.id = NEW.source_id;
    IF NOT FOUND OR med.status <> 'PREPARED' OR med.patient_id <> NEW.patient_id OR med.encounter_id <> NEW.encounter_id
       OR med.quantity <> NEW.quantity OR med.what IS DISTINCT FROM NEW.description THEN
      RAISE EXCEPTION 'a medicine charge is for its prepared dispense line''s patient, visit, quantity and drug' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.price_list_id <> enc.price_list_id OR NEW.service_date <> public.hospital_today()
       OR enc.status NOT IN ('IN_CONSULTATION', 'COMPLETED') THEN
      RAISE EXCEPTION 'a medicine charge is on the visit''s list, dated today, for a visit with the doctor or finished' USING ERRCODE = 'HIS12';
    END IF;
    SELECT coalesce(sum((x.quantity::bigint * b.mrp_pack_paise) / b.pack_size), 0) INTO med_amount
      FROM public.dispense_line_batch x JOIN public.drug_batch b ON b.id = x.batch_id
     WHERE x.line_id = NEW.source_id;
    IF NEW.amount_paise <> med_amount THEN
      RAISE EXCEPTION 'a medicine charge is the batches'' MRP price: floor(quantity x MRP per pack / pack size) summed over the batches' USING ERRCODE = 'HIS12';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.source_type = 'OPD_ORDER_ITEM' THEN
    SELECT i.patient_id, i.encounter_id, i.service_id, i.status INTO item FROM public.clinical_order_item i WHERE i.id = NEW.source_id;
    IF NOT FOUND OR item.patient_id <> NEW.patient_id OR item.encounter_id <> NEW.encounter_id OR item.service_id <> NEW.service_id
       OR item.status <> 'ORDERED' THEN
      RAISE EXCEPTION 'an order item''s charge is for its ordered item''s patient, visit and service' USING ERRCODE = 'HIS12';
    END IF;
    IF NEW.service_date <> public.hospital_today() THEN
      RAISE EXCEPTION 'an order item is charged on the hospital date of ordering' USING ERRCODE = 'HIS12';
    END IF;
  ELSIF NEW.service_date <> enc.service_date THEN
    RAISE EXCEPTION 'a charge is for its visit''s date' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.patient_id <> enc.patient_id OR NEW.price_list_id <> enc.price_list_id
     OR (NEW.source_type = 'OPD_CONSULTATION' AND NEW.service_id <> enc.consultation_service_id)
     OR (NEW.doctor_staff_id IS NOT NULL AND NEW.doctor_staff_id <> enc.doctor_staff_id) THEN
    RAISE EXCEPTION 'a charge is for its visit''s patient, list, date, consultation and doctor' USING ERRCODE = 'HIS12';
  END IF;
  SELECT CASE WHEN s.doctor_pricing THEN enc.doctor_staff_id END INTO asked_doctor FROM public.billable_service s WHERE s.id = NEW.service_id;
  IF NEW.doctor_staff_id IS DISTINCT FROM asked_doctor THEN
    RAISE EXCEPTION 'a charge names the visit''s doctor exactly when its service is priced per doctor' USING ERRCODE = 'HIS12';
  END IF;
  SELECT p.payer_type, p.fallback_to_cash INTO list FROM public.price_list p WHERE p.id = NEW.price_list_id;
  falls_back := list.payer_type <> 'CASH' AND list.fallback_to_cash;
  -- The rank of a row: 1 the doctor's on the list, 2 the generic on the list, 3 the doctor's on CASH, 4 the generic on CASH.
  SELECT (CASE WHEN t.price_list_id = NEW.price_list_id THEN 1 ELSE 3 END) + (CASE WHEN t.doctor_id IS NULL THEN 1 ELSE 0 END)
    INTO used_rank
    FROM public.tariff t JOIN public.price_list tl ON tl.id = t.price_list_id
   WHERE t.id = NEW.tariff_id AND t.service_id = NEW.service_id AND t.amount_paise = NEW.amount_paise
     AND (t.doctor_id IS NULL OR t.doctor_id = NEW.doctor_staff_id)
     AND t.valid_from <= NEW.service_date AND (t.valid_to IS NULL OR t.valid_to > NEW.service_date)
     AND (t.price_list_id = NEW.price_list_id OR (falls_back AND tl.payer_type = 'CASH'));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a charge says what its tariff row says, in force on its date' USING ERRCODE = 'HIS12';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tariff o JOIN public.price_list ol ON ol.id = o.price_list_id
     WHERE o.service_id = NEW.service_id
       AND (o.doctor_id IS NULL OR o.doctor_id = NEW.doctor_staff_id)
       AND o.valid_from <= NEW.service_date AND (o.valid_to IS NULL OR o.valid_to > NEW.service_date)
       AND (o.price_list_id = NEW.price_list_id OR (falls_back AND ol.payer_type = 'CASH'))
       AND (CASE WHEN o.price_list_id = NEW.price_list_id THEN 1 ELSE 3 END) + (CASE WHEN o.doctor_id IS NULL THEN 1 ELSE 0 END) < used_rank) THEN
    RAISE EXCEPTION 'a charge uses the first price in force, in resolvePrices'' order' USING ERRCODE = 'HIS12';
  END IF;
  IF list.payer_type = 'CASH' AND NEW.amount_paise > 0
     AND enc.status <> (CASE WHEN NEW.source_type = 'OPD_ORDER_ITEM' THEN 'IN_CONSULTATION' ELSE 'REGISTERED' END)::public.opd_visit_status THEN
    RAISE EXCEPTION 'a cash fee is charged only on a visit waiting for it (an order: on a visit with the doctor)' USING ERRCODE = 'HIS12';
  END IF;
  IF EXISTS (SELECT 1 FROM public.charge_exception x WHERE x.source_type = NEW.source_type AND x.source_id = NEW.source_id) THEN
    RAISE EXCEPTION 'this source already has a charge exception' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $$;

-- 13. At commit (HIS11): a visit closed as not seen OR cancelled has the REVERSAL of every unpaid fee charge it
-- had, written in the transaction that closes it. A paid fee keeps its receipt until its refund is approved.
CREATE OR REPLACE FUNCTION encounter_not_seen_reversed() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status IN ('NOT_SEEN', 'CANCELLED') AND EXISTS (
       SELECT 1 FROM public.charge c
        WHERE c.source_type = 'OPD_CONSULTATION' AND c.source_id = NEW.id AND c.entry_type = 'CHARGE'
          AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM public.charge r WHERE r.source_type = c.source_type AND r.source_id = c.source_id AND r.entry_type = 'REVERSAL')) THEN
    RAISE EXCEPTION 'the unpaid fee of a visit closed as not seen or cancelled is reversed in the transaction that closes it' USING ERRCODE = 'HIS11';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER encounter_not_seen_reversed ON encounter;
CREATE CONSTRAINT TRIGGER encounter_not_seen_reversed AFTER UPDATE ON encounter
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status IN ('NOT_SEEN', 'CANCELLED')) EXECUTE FUNCTION encounter_not_seen_reversed();


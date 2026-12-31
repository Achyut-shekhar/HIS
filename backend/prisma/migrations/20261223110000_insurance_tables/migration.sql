-- Slice 27 backend 2 (E4, E5, E9): the insurance desk of cashless admissions. The tables of the case (the case, eligibility, events, the write-off proposal, the claim upload
-- days of a payer, the seeded deduction reasons), the case's columns on a discharge credit and the release row, and the rules of the database (SQLSTATE HIS35).
-- The case row follows its events only: ins_case_after_event computes the new row from the old row and the event, the event's trigger writes it, and the case's own guard
-- refuses any update that is not exactly that. Generated DDL first (prisma migrate diff), then the hand-written SQL. The release row's own rules are in 20261223111000.

-- AlterTable
ALTER TABLE "ip_discharge_credit" ADD COLUMN     "case_id" UUID,
ADD COLUMN     "final_approval_reference" VARCHAR(40);

-- AlterTable
ALTER TABLE "record_release" ADD COLUMN     "ins_case_id" UUID,
ADD COLUMN     "medico_legal_release_id" UUID,
ADD COLUMN     "origin" VARCHAR(9) NOT NULL DEFAULT 'RECORDS';

-- CreateTable
CREATE TABLE "ins_case" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'ELIGIBILITY',
    "status_since" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "query_from" VARCHAR(16),
    "requested_paise" BIGINT,
    "approved_paise" BIGINT,
    "final_approved_paise" BIGINT,
    "final_reference" VARCHAR(40),
    "co_pay_paise" BIGINT,
    "non_payable_paise" BIGINT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ins_case_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ins_case_eligibility" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "case_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "policy_number" VARCHAR(40) NOT NULL,
    "member_name" VARCHAR(80) NOT NULL,
    "relationship" VARCHAR(8) NOT NULL,
    "policy_valid_until" DATE NOT NULL,
    "policy_warning_acknowledged" BOOLEAN NOT NULL DEFAULT false,
    "id_proof_type" VARCHAR(20) NOT NULL,
    "id_proof_last4" VARCHAR(4) NOT NULL,
    "sum_insured_paise" BIGINT,
    "co_pay_percent" INTEGER,
    "eligible_bed_class" VARCHAR(12),
    "eligible_room_rent_paise" BIGINT,
    "consent_signed_on" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ins_case_eligibility_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ins_deduction_reason" (
    "code" VARCHAR(24) NOT NULL,
    "label" VARCHAR(60) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ins_deduction_reason_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "ins_case_event" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "seq" BIGSERIAL NOT NULL,
    "case_id" UUID NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "received_on" DATE,
    "reference" VARCHAR(40),
    "amount_paise" BIGINT,
    "how_sent" VARCHAR(6),
    "note" VARCHAR(1000),
    "deduction_reason" VARCHAR(24),
    "documents" TEXT[],
    "release_id" UUID,
    "close_id" UUID,
    "details" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ins_case_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ins_claim_close" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "case_id" UUID NOT NULL,
    "write_off_paise" BIGINT NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "status" VARCHAR(9) NOT NULL DEFAULT 'PENDING',
    "decided_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ins_claim_close_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ins_payer_rule" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "price_list_id" UUID NOT NULL,
    "claim_upload_days" INTEGER NOT NULL,
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ins_payer_rule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ins_case_patient_id_idx" ON "ins_case"("patient_id");

-- CreateIndex
CREATE INDEX "ins_case_price_list_id_idx" ON "ins_case"("price_list_id");

-- CreateIndex
CREATE INDEX "ins_case_status_status_since_idx" ON "ins_case"("status", "status_since");

-- CreateIndex
CREATE UNIQUE INDEX "ins_case_one_live" ON "ins_case"("admission_id") WHERE ((status)::text <> 'CANCELLED'::text);

-- CreateIndex
CREATE INDEX "ins_case_eligibility_case_id_created_at_idx" ON "ins_case_eligibility"("case_id", "created_at");

-- CreateIndex
CREATE INDEX "ins_case_eligibility_price_list_id_idx" ON "ins_case_eligibility"("price_list_id");

-- CreateIndex
CREATE UNIQUE INDEX "ins_case_event_seq_key" ON "ins_case_event"("seq");

-- CreateIndex
CREATE INDEX "ins_case_event_case_id_seq_idx" ON "ins_case_event"("case_id", "seq");

-- CreateIndex
CREATE INDEX "ins_case_event_release_id_idx" ON "ins_case_event"("release_id");

-- CreateIndex
CREATE INDEX "ins_case_event_close_id_idx" ON "ins_case_event"("close_id");

-- CreateIndex
CREATE INDEX "ins_case_event_deduction_reason_idx" ON "ins_case_event"("deduction_reason");

-- CreateIndex
CREATE UNIQUE INDEX "ins_claim_close_one_pending" ON "ins_claim_close"("case_id") WHERE ((status)::text = 'PENDING'::text);

-- CreateIndex
CREATE INDEX "ins_payer_rule_price_list_id_created_at_idx" ON "ins_payer_rule"("price_list_id", "created_at");

-- CreateIndex
CREATE INDEX "ip_discharge_credit_case_id_idx" ON "ip_discharge_credit"("case_id");

-- CreateIndex
CREATE INDEX "record_release_ins_case_id_idx" ON "record_release"("ins_case_id");

-- CreateIndex
CREATE INDEX "record_release_medico_legal_release_id_idx" ON "record_release"("medico_legal_release_id");

-- AddForeignKey
ALTER TABLE "ip_discharge_credit" ADD CONSTRAINT "ip_discharge_credit_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "ins_case"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ins_case" ADD CONSTRAINT "ins_case_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ins_case" ADD CONSTRAINT "ins_case_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ins_case" ADD CONSTRAINT "ins_case_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ins_case_eligibility" ADD CONSTRAINT "ins_case_eligibility_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "ins_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ins_case_eligibility" ADD CONSTRAINT "ins_case_eligibility_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ins_case_event" ADD CONSTRAINT "ins_case_event_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "ins_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ins_case_event" ADD CONSTRAINT "ins_case_event_deduction_reason_fkey" FOREIGN KEY ("deduction_reason") REFERENCES "ins_deduction_reason"("code") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ins_case_event" ADD CONSTRAINT "ins_case_event_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "record_release"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ins_case_event" ADD CONSTRAINT "ins_case_event_close_id_fkey" FOREIGN KEY ("close_id") REFERENCES "ins_claim_close"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ins_claim_close" ADD CONSTRAINT "ins_claim_close_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "ins_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ins_payer_rule" ADD CONSTRAINT "ins_payer_rule_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_release" ADD CONSTRAINT "record_release_ins_case_id_fkey" FOREIGN KEY ("ins_case_id") REFERENCES "ins_case"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_release" ADD CONSTRAINT "record_release_medico_legal_release_id_fkey" FOREIGN KEY ("medico_legal_release_id") REFERENCES "record_release"("id") ON DELETE SET NULL ON UPDATE CASCADE;



-- =====================================================================
-- Hand-written SQL: shapes, seeds, audit, grants, functions and guards (HIS35).
-- =====================================================================
ALTER TABLE ins_case
  ADD CONSTRAINT ins_case_shape CHECK (
    status IN ('ELIGIBILITY', 'PREAUTH_SENT', 'QUERY', 'APPROVED', 'DENIED', 'ENHANCEMENT_SENT', 'FINAL_SENT', 'FINAL_APPROVED', 'CLAIM_SUBMITTED', 'SETTLED', 'CLOSED', 'CANCELLED')
    AND version >= 0
    AND (requested_paise IS NULL OR requested_paise BETWEEN 1 AND 1000000000) AND (approved_paise IS NULL OR approved_paise BETWEEN 1 AND 1000000000)
    AND (final_approved_paise IS NULL OR final_approved_paise BETWEEN 1 AND 1000000000)
    AND (co_pay_paise IS NULL OR co_pay_paise BETWEEN 0 AND 1000000000) AND (non_payable_paise IS NULL OR non_payable_paise BETWEEN 0 AND 1000000000)
    AND (final_reference IS NULL OR (his_is_clean_text(final_reference) AND char_length(final_reference) BETWEEN 1 AND 40))
    AND (query_from IS NULL OR query_from IN ('PREAUTH_SENT', 'ENHANCEMENT_SENT', 'FINAL_SENT'))
    AND ((status = 'QUERY') = (query_from IS NOT NULL))
    AND ((final_approved_paise IS NULL) = (final_reference IS NULL)));

ALTER TABLE ins_case_eligibility
  ADD CONSTRAINT ins_case_eligibility_shape CHECK (
    policy_number ~ '^[A-Za-z0-9][A-Za-z0-9/._ -]{2,38}[A-Za-z0-9]$'
    AND his_is_clean_text(member_name) AND char_length(btrim(member_name)) BETWEEN 2 AND 80
    AND relationship IN ('SELF', 'SPOUSE', 'CHILD', 'PARENT', 'SIBLING', 'OTHER')
    AND id_proof_type IN ('AADHAAR', 'VOTER_ID', 'DRIVING_LICENCE', 'PASSPORT', 'PAN', 'OTHER')
    -- the ID proof: its kind and its last 4 characters only (BI21)
    AND id_proof_last4 ~ '^[A-Za-z0-9]{4}$' AND (id_proof_type <> 'AADHAAR' OR id_proof_last4 ~ '^[0-9]{4}$')
    AND (sum_insured_paise IS NULL OR sum_insured_paise BETWEEN 1 AND 1000000000)
    AND (co_pay_percent IS NULL OR co_pay_percent BETWEEN 0 AND 100)
    AND (eligible_bed_class IS NULL OR eligible_bed_class IN ('GENERAL', 'SEMI_PRIVATE', 'PRIVATE', 'HDU', 'ICU'))
    AND (eligible_room_rent_paise IS NULL OR eligible_room_rent_paise BETWEEN 1 AND 1000000000)
    AND NOT (eligible_bed_class IS NOT NULL AND eligible_room_rent_paise IS NOT NULL)
    AND (consent_signed_on IS NULL OR consent_signed_on <= hospital_date(created_at)));

ALTER TABLE ins_case_event
  ADD CONSTRAINT ins_case_event_shape CHECK (
    kind IN ('ELIGIBILITY', 'PREAUTH_SENT', 'QUERY_RECEIVED', 'QUERY_ANSWERED', 'APPROVED', 'DENIED', 'ENHANCEMENT_SENT', 'FINAL_SENT', 'FINAL_RECEIVED', 'CLAIM_SUBMITTED',
                'PAYMENT_RECEIVED', 'DEDUCTION', 'CLAIM_REJECTED', 'CLOSED', 'CANCELLED')
    AND (how_sent IS NULL OR how_sent IN ('PORTAL', 'EMAIL', 'NHCX', 'OTHER'))
    AND (reference IS NULL OR (his_is_clean_text(reference) AND char_length(reference) BETWEEN 1 AND 40))
    AND (note IS NULL OR (his_is_clean_text(note) AND char_length(btrim(note)) BETWEEN 3 AND 1000))
    AND documents IS NOT NULL AND cardinality(documents) <= 12
    AND documents <@ ARRAY['DISCHARGE_SUMMARY', 'LAB_REPORTS', 'RADIOLOGY_REPORTS', 'OPERATION_NOTES', 'DEATH_CERTIFICATE_COPY', 'REFERRAL_LETTER', 'LAMA_FORM', 'FULL_FILE',
                           'PREAUTH_FORM', 'ID_AND_CARD_COPIES', 'ESTIMATE', 'CLAIM_FORM']::text[]
    AND (cardinality(documents) = 0 OR kind IN ('PREAUTH_SENT', 'QUERY_ANSWERED', 'ENHANCEMENT_SENT', 'FINAL_SENT', 'CLAIM_SUBMITTED'))
    AND (cardinality(documents) > 0) = (release_id IS NOT NULL)
    AND jsonb_typeof(details) = 'object'
    -- the amount: required for these steps, none for the others (a close carries the write-off, 0 for a close at outstanding 0)
    AND CASE WHEN kind IN ('PREAUTH_SENT', 'APPROVED', 'ENHANCEMENT_SENT', 'FINAL_RECEIVED', 'PAYMENT_RECEIVED', 'DEDUCTION') THEN amount_paise BETWEEN 1 AND 1000000000
             WHEN kind = 'CLOSED' THEN amount_paise BETWEEN 0 AND 1000000000
             ELSE amount_paise IS NULL END
    AND (kind NOT IN ('PREAUTH_SENT', 'APPROVED', 'FINAL_RECEIVED', 'CLAIM_SUBMITTED', 'PAYMENT_RECEIVED') OR reference IS NOT NULL)
    AND (kind NOT IN ('QUERY_RECEIVED', 'QUERY_ANSWERED', 'DENIED', 'ENHANCEMENT_SENT', 'CLAIM_REJECTED') OR note IS NOT NULL)
    AND (kind NOT IN ('PREAUTH_SENT', 'ENHANCEMENT_SENT', 'FINAL_SENT', 'CLAIM_SUBMITTED') OR how_sent IS NOT NULL)
    AND ((kind = 'DEDUCTION') = (deduction_reason IS NOT NULL))
    AND (deduction_reason IS DISTINCT FROM 'OTHER' OR note IS NOT NULL)
    AND ((kind = 'PAYMENT_RECEIVED') = (received_on IS NOT NULL))
    AND ((kind = 'CLOSED' AND amount_paise > 0) = (close_id IS NOT NULL)));

ALTER TABLE ins_claim_close
  ADD CONSTRAINT ins_claim_close_shape CHECK (
    status IN ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN') AND version >= 0 AND write_off_paise BETWEEN 1 AND 1000000000
    AND his_is_clean_text(reason) AND char_length(btrim(reason)) BETWEEN 20 AND 300
    AND (status = 'PENDING') = (decided_at IS NULL));

ALTER TABLE ins_payer_rule
  ADD CONSTRAINT ins_payer_rule_shape CHECK (claim_upload_days BETWEEN 1 AND 90 AND (note IS NULL OR (his_is_clean_text(note) AND char_length(btrim(note)) BETWEEN 3 AND 300)));

ALTER TABLE ins_deduction_reason ADD CONSTRAINT ins_deduction_reason_shape CHECK (code ~ '^[A-Z][A-Z_]{1,23}$' AND char_length(btrim(label)) BETWEEN 2 AND 60);

ALTER TABLE ip_discharge_credit
  ADD CONSTRAINT ip_discharge_credit_case_shape CHECK (
    (case_id IS NULL) = (final_approval_reference IS NULL)
    AND (case_id IS NULL OR (reason = 'PAYER_WILL_PAY' AND payer_reference = final_approval_reference)));

-- ---- The seeded deduction reasons (BI17), entered by the migration as the system user before audit was switched on.
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);
INSERT INTO ins_deduction_reason (code, label) VALUES
  ('NON_PAYABLE_ITEMS', 'Non-payable items'),
  ('ROOM_RENT_DIFFERENCE', 'Room rent difference'),
  ('ABOVE_PACKAGE_RATE', 'Above package rate'),
  ('CO_PAY', 'Co-pay'),
  ('DOCUMENTS_INCOMPLETE', 'Documents incomplete'),
  ('TARIFF_DIFFERENCE', 'Tariff difference'),
  ('OTHER', 'Other');
SELECT set_config('app.user_id', '', false);

SELECT his_enable_audit('ins_case', 'full');
SELECT his_enable_audit('ins_case_eligibility', 'full');
SELECT his_enable_audit('ins_case_event', 'full');
SELECT his_enable_audit('ins_claim_close', 'full');
SELECT his_enable_audit('ins_payer_rule', 'full');
SELECT his_enable_audit('ins_deduction_reason', 'full');

REVOKE ALL ON ins_case, ins_case_eligibility, ins_case_event, ins_claim_close, ins_payer_rule, ins_deduction_reason FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ins_case, ins_case_eligibility, ins_case_event, ins_claim_close, ins_payer_rule TO his_app;
GRANT SELECT ON ins_deduction_reason TO his_app;
-- Never DELETE. A case changes only by its events (these columns, and the payer before any step); a write-off proposal only by the decision on it.
GRANT UPDATE (status, status_since, query_from, requested_paise, approved_paise, final_approved_paise, final_reference, co_pay_paise, non_payable_paise, version, price_list_id) ON ins_case TO his_app;
GRANT UPDATE (status, version) ON ins_claim_close TO his_app;
GRANT USAGE ON SEQUENCE ins_case_event_seq_seq TO his_app;

-- ---- The rules of the order of steps, in one place (mirrors shared/src/insurance-rules.js ALLOWED_STEPS and statusAfterStep).
CREATE FUNCTION ins_case_step_allowed(p_status text, p_kind text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE p_status
    WHEN 'ELIGIBILITY' THEN p_kind IN ('PREAUTH_SENT')
    WHEN 'PREAUTH_SENT' THEN p_kind IN ('QUERY_RECEIVED', 'APPROVED', 'DENIED')
    WHEN 'QUERY' THEN p_kind IN ('QUERY_ANSWERED')
    WHEN 'APPROVED' THEN p_kind IN ('ENHANCEMENT_SENT', 'FINAL_SENT')
    WHEN 'DENIED' THEN p_kind IN ('PREAUTH_SENT')
    WHEN 'ENHANCEMENT_SENT' THEN p_kind IN ('QUERY_RECEIVED', 'APPROVED', 'DENIED')
    WHEN 'FINAL_SENT' THEN p_kind IN ('QUERY_RECEIVED', 'FINAL_RECEIVED')
    WHEN 'FINAL_APPROVED' THEN p_kind IN ('CLAIM_SUBMITTED')
    WHEN 'CLAIM_SUBMITTED' THEN p_kind IN ('PAYMENT_RECEIVED', 'DEDUCTION', 'CLAIM_REJECTED')
    ELSE false END
$$;
REVOKE ALL ON FUNCTION ins_case_step_allowed(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ins_case_step_allowed(text, text) TO his_app;

-- The approved credit of the case (Payer will pay from the case), 0 when there is none; and what is still outstanding on it: credit - payments - deductions - written off.
-- VOLATILE on purpose: they run inside the triggers of the step just inserted and must see it.
CREATE FUNCTION ins_case_credit_paise(p_case uuid) RETURNS bigint
LANGUAGE sql VOLATILE SET search_path = pg_catalog AS $$
  SELECT coalesce(sum(c.amount_paise), 0)::bigint FROM public.ip_discharge_credit c WHERE c.case_id = p_case AND c.status = 'APPROVED'
$$;
CREATE FUNCTION ins_case_outstanding_paise(p_case uuid) RETURNS bigint
LANGUAGE sql VOLATILE SET search_path = pg_catalog AS $$
  SELECT public.ins_case_credit_paise(p_case)
       - coalesce((SELECT sum(e.amount_paise) FROM public.ins_case_event e WHERE e.case_id = p_case AND e.kind IN ('PAYMENT_RECEIVED', 'DEDUCTION', 'CLOSED')), 0)::bigint
$$;
REVOKE ALL ON FUNCTION ins_case_credit_paise(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION ins_case_outstanding_paise(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ins_case_credit_paise(uuid) TO his_app;
GRANT EXECUTE ON FUNCTION ins_case_outstanding_paise(uuid) TO his_app;

-- The case row after an event: the one rule of how a case follows its events. The event is already in the table (AFTER INSERT), so the outstanding amount counts it.
CREATE FUNCTION ins_case_after_event(c ins_case, e ins_case_event) RETURNS ins_case
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog AS $$
DECLARE
  r public.ins_case;
  next_status text;
BEGIN
  r := c;
  r.version := c.version + 1;
  next_status := CASE e.kind
    WHEN 'ELIGIBILITY' THEN c.status
    WHEN 'PREAUTH_SENT' THEN 'PREAUTH_SENT'
    WHEN 'QUERY_RECEIVED' THEN 'QUERY'
    WHEN 'QUERY_ANSWERED' THEN coalesce(c.query_from, 'PREAUTH_SENT')
    WHEN 'APPROVED' THEN 'APPROVED'
    WHEN 'DENIED' THEN CASE WHEN c.status = 'ENHANCEMENT_SENT' THEN 'APPROVED' ELSE 'DENIED' END
    WHEN 'ENHANCEMENT_SENT' THEN 'ENHANCEMENT_SENT'
    WHEN 'FINAL_SENT' THEN 'FINAL_SENT'
    WHEN 'FINAL_RECEIVED' THEN 'FINAL_APPROVED'
    WHEN 'CLAIM_SUBMITTED' THEN 'CLAIM_SUBMITTED'
    WHEN 'CLOSED' THEN 'CLOSED'
    WHEN 'CANCELLED' THEN 'CANCELLED'
    ELSE CASE WHEN public.ins_case_outstanding_paise(c.id) = 0 THEN 'SETTLED' ELSE 'CLAIM_SUBMITTED' END END;
  r.status := next_status;
  IF next_status <> c.status THEN r.status_since := e.occurred_at; END IF;
  r.query_from := CASE WHEN next_status = 'QUERY' THEN c.status ELSE NULL END;
  IF e.kind IN ('PREAUTH_SENT', 'ENHANCEMENT_SENT') THEN r.requested_paise := e.amount_paise; END IF;
  IF e.kind = 'APPROVED' THEN r.approved_paise := e.amount_paise; END IF;
  IF e.kind = 'FINAL_RECEIVED' THEN
    r.final_approved_paise := e.amount_paise;
    r.final_reference := e.reference;
    r.co_pay_paise := coalesce((e.details ->> 'coPayPaise')::bigint, 0);
    r.non_payable_paise := coalesce((e.details ->> 'nonPayablePaise')::bigint, 0);
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION ins_case_after_event(ins_case, ins_case_event) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ins_case_after_event(ins_case, ins_case_event) TO his_app;

-- ---- The case. INSERT: for an admission whose payer is an insurer, a TPA or a government scheme, opening at ELIGIBILITY (by the admission's trigger or a payer change).
-- UPDATE: the new row is exactly what the latest event of this transaction makes of the old row; or, before any event, the payer follows a payer change decided now.
CREATE FUNCTION ins_case_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  ev public.ins_case_event;
  expected public.ins_case;
  skip text[] := ARRAY['updated_at', 'updated_by_id'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT a.patient_id, e.price_list_id, p.payer_type::text AS payer_type INTO adm
      FROM public.admission a JOIN public.encounter e ON e.id = a.encounter_id JOIN public.price_list p ON p.id = e.price_list_id WHERE a.id = NEW.admission_id;
    IF NOT FOUND OR adm.patient_id <> NEW.patient_id OR adm.price_list_id <> NEW.price_list_id OR adm.payer_type NOT IN ('INSURER', 'TPA', 'GOVT_SCHEME') THEN
      RAISE EXCEPTION 'an insurance case is for an admission whose payer is an insurer, a TPA or a government scheme' USING ERRCODE = 'HIS35';
    END IF;
    IF NEW.status <> 'ELIGIBILITY' OR NEW.version <> 0 OR NEW.query_from IS NOT NULL OR NEW.requested_paise IS NOT NULL OR NEW.approved_paise IS NOT NULL
       OR NEW.final_approved_paise IS NOT NULL OR NEW.co_pay_paise IS NOT NULL OR NEW.non_payable_paise IS NOT NULL THEN
      RAISE EXCEPTION 'a new insurance case starts at eligibility, with nothing recorded' USING ERRCODE = 'HIS35';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id <> OLD.id OR NEW.admission_id <> OLD.admission_id OR NEW.patient_id <> OLD.patient_id THEN
    RAISE EXCEPTION 'an insurance case stays with its admission' USING ERRCODE = 'HIS35';
  END IF;
  IF NEW.price_list_id <> OLD.price_list_id THEN
    IF OLD.status <> 'ELIGIBILITY' OR EXISTS (SELECT 1 FROM public.ins_case_event x WHERE x.case_id = OLD.id)
       OR (to_jsonb(NEW) - ARRAY['price_list_id', 'version', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['price_list_id', 'version', 'updated_at', 'updated_by_id'])
       OR NEW.version <> OLD.version + 1
       OR NOT EXISTS (SELECT 1 FROM public.admission a JOIN public.encounter e ON e.id = a.encounter_id JOIN public.price_list p ON p.id = e.price_list_id
                       WHERE a.id = OLD.admission_id AND e.price_list_id = NEW.price_list_id AND p.payer_type::text IN ('INSURER', 'TPA', 'GOVT_SCHEME'))
       OR NOT EXISTS (SELECT 1 FROM public.ip_payer_change c WHERE c.admission_id = OLD.admission_id AND c.to_price_list_id = NEW.price_list_id AND c.status = 'APPROVED' AND c.decided_at = now()) THEN
      RAISE EXCEPTION 'the payer of a case follows an approved payer change, before any step' USING ERRCODE = 'HIS35';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO ev FROM public.ins_case_event x WHERE x.case_id = OLD.id AND x.created_at = now() ORDER BY x.seq DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'an insurance case changes only by a step recorded in the same transaction' USING ERRCODE = 'HIS35';
  END IF;
  expected := public.ins_case_after_event(OLD, ev);
  IF (to_jsonb(NEW) - skip) IS DISTINCT FROM (to_jsonb(expected) - skip) THEN
    RAISE EXCEPTION 'an insurance case follows its step exactly' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ins_case_guard() FROM PUBLIC;
CREATE TRIGGER ins_case_guard BEFORE INSERT OR UPDATE ON ins_case FOR EACH ROW EXECUTE FUNCTION ins_case_guard();

-- ---- The events. BEFORE INSERT: the order, the time, the money, the documents. Append-only. The case row is locked FOR UPDATE first: two steps at once take turns.
CREATE FUNCTION ins_case_event_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  c public.ins_case;
  adm record;
  out_before bigint;
  rel record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a case step never changes' USING ERRCODE = 'HIS35';
  END IF;
  SELECT * INTO c FROM public.ins_case x WHERE x.id = NEW.case_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a step belongs to an insurance case' USING ERRCODE = 'HIS35';
  END IF;
  SELECT a.status::text AS status, a.started_at, a.encounter_id INTO adm FROM public.admission a WHERE a.id = c.admission_id;
  IF c.status IN ('CLOSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'a closed or cancelled case takes no more steps' USING ERRCODE = 'HIS35';
  END IF;

  IF NEW.kind = 'CANCELLED' THEN
    -- only by the payer change that took the payer away, before any step
    IF c.status <> 'ELIGIBILITY' OR EXISTS (SELECT 1 FROM public.ins_case_event x WHERE x.case_id = c.id)
       OR NOT EXISTS (SELECT 1 FROM public.ip_payer_change p WHERE p.admission_id = c.admission_id AND p.status = 'APPROVED' AND p.decided_at = now() AND p.from_price_list_id = c.price_list_id) THEN
      RAISE EXCEPTION 'a case is cancelled only by an approved payer change, before any step' USING ERRCODE = 'HIS35';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT public.records_user_holds(uid, CASE WHEN NEW.kind = 'CLOSED' AND coalesce(NEW.amount_paise, 0) > 0 THEN 'billing.claim.close.approve' ELSE 'billing.insurance.write' END) THEN
    RAISE EXCEPTION 'a step is recorded by staff who work the insurance desk' USING ERRCODE = 'HIS35';
  END IF;

  -- the time the step happened: not ahead, and not more than 7 days back (5 minutes of slack for clocks; the services check it exactly)
  IF NEW.kind = 'PAYMENT_RECEIVED' THEN
    IF NEW.received_on > public.hospital_today() OR NEW.received_on < public.hospital_today() - 7 THEN
      RAISE EXCEPTION 'a payment is dated today or up to 7 days back' USING ERRCODE = 'HIS35';
    END IF;
  ELSIF NEW.occurred_at > now() + interval '5 minutes' OR NEW.occurred_at < now() - interval '7 days 5 minutes' THEN
    RAISE EXCEPTION 'a step time is not ahead and not more than 7 days back' USING ERRCODE = 'HIS35';
  END IF;

  IF NEW.kind = 'ELIGIBILITY' THEN
    IF c.status NOT IN ('ELIGIBILITY', 'PREAUTH_SENT', 'QUERY', 'APPROVED', 'DENIED', 'ENHANCEMENT_SENT', 'FINAL_SENT', 'FINAL_APPROVED') THEN
      RAISE EXCEPTION 'eligibility is corrected until the claim is submitted' USING ERRCODE = 'HIS35';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.kind = 'CLOSED' THEN
    IF c.status NOT IN ('DENIED', 'CLAIM_SUBMITTED', 'SETTLED') THEN
      RAISE EXCEPTION 'a claim is closed after a denial, a submitted claim or a settlement' USING ERRCODE = 'HIS35';
    END IF;
    out_before := public.ins_case_outstanding_paise(c.id);
    IF coalesce(NEW.amount_paise, 0) = 0 THEN
      IF out_before <> 0 THEN
        RAISE EXCEPTION 'a claim is closed with nothing outstanding, or by an approved write-off' USING ERRCODE = 'HIS35';
      END IF;
    ELSIF NEW.amount_paise <> out_before
          OR NOT EXISTS (SELECT 1 FROM public.ins_claim_close x WHERE x.id = NEW.close_id AND x.case_id = c.id AND x.status = 'APPROVED' AND x.decided_at = now() AND x.write_off_paise = out_before) THEN
      RAISE EXCEPTION 'a write-off closes the claim only for the outstanding amount, as the billing head approved it' USING ERRCODE = 'HIS35';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT public.ins_case_step_allowed(c.status, NEW.kind) THEN
    RAISE EXCEPTION 'that step does not come after this status of the case' USING ERRCODE = 'HIS35';
  END IF;
  IF NEW.kind = 'PREAUTH_SENT' AND c.status = 'ELIGIBILITY' AND NOT EXISTS (SELECT 1 FROM public.ins_case_eligibility x WHERE x.case_id = c.id) THEN
    RAISE EXCEPTION 'eligibility is checked before the pre-authorisation is sent' USING ERRCODE = 'HIS35';
  END IF;
  IF NEW.kind = 'FINAL_SENT' THEN
    IF NOT EXISTS (SELECT 1 FROM public.ip_bill b WHERE b.admission_id = c.admission_id AND b.kind = 'FINAL' AND b.status = 'LIVE' AND public.ip_bill_is_current(b.id)) THEN
      RAISE EXCEPTION 'the final approval is asked for on a current final bill' USING ERRCODE = 'HIS35';
    END IF;
  END IF;
  IF NEW.kind = 'CLAIM_SUBMITTED' THEN
    IF adm.status <> 'ENDED' OR public.ins_case_credit_paise(c.id) = 0 THEN
      RAISE EXCEPTION 'the claim is submitted after the stay ended with Payer will pay approved from this case' USING ERRCODE = 'HIS35';
    END IF;
  END IF;
  IF NEW.kind IN ('PAYMENT_RECEIVED', 'DEDUCTION') THEN
    out_before := public.ins_case_outstanding_paise(c.id);
    IF NEW.amount_paise > out_before THEN
      RAISE EXCEPTION 'payments and deductions never exceed the credit' USING ERRCODE = 'HIS35';
    END IF;
  END IF;
  IF NEW.kind = 'CLAIM_REJECTED' AND public.ins_case_outstanding_paise(c.id) <= 0 THEN
    RAISE EXCEPTION 'nothing is outstanding to reject' USING ERRCODE = 'HIS35';
  END IF;
  IF NEW.release_id IS NOT NULL THEN
    SELECT r.origin, r.ins_case_id, r.status, r.created_at INTO rel FROM public.record_release r WHERE r.id = NEW.release_id;
    IF NOT FOUND OR rel.origin <> 'INSURANCE' OR rel.ins_case_id <> c.id OR rel.status <> 'RELEASED' OR rel.created_at <> now() THEN
      RAISE EXCEPTION 'the documents of a step are logged as a release of this case, in the same transaction' USING ERRCODE = 'HIS35';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ins_case_event_guard() FROM PUBLIC;
CREATE TRIGGER ins_case_event_guard BEFORE INSERT OR UPDATE ON ins_case_event FOR EACH ROW EXECUTE FUNCTION ins_case_event_guard();

-- AFTER the event is in: the case follows it. The case's own guard checks the new row against ins_case_after_event.
CREATE FUNCTION ins_case_event_follow() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  c public.ins_case;
  r public.ins_case;
BEGIN
  SELECT * INTO c FROM public.ins_case x WHERE x.id = NEW.case_id;
  r := public.ins_case_after_event(c, NEW);
  UPDATE public.ins_case SET status = r.status, status_since = r.status_since, query_from = r.query_from, requested_paise = r.requested_paise, approved_paise = r.approved_paise,
         final_approved_paise = r.final_approved_paise, final_reference = r.final_reference, co_pay_paise = r.co_pay_paise, non_payable_paise = r.non_payable_paise, version = r.version
   WHERE id = c.id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ins_case_event_follow() FROM PUBLIC;
CREATE TRIGGER ins_case_event_follow AFTER INSERT ON ins_case_event FOR EACH ROW EXECUTE FUNCTION ins_case_event_follow();

-- ---- Eligibility: the payer is the admission's, a policy that ended before the admission needs the warning ticked, an ELIGIBILITY step of this transaction exists.
CREATE FUNCTION ins_case_eligibility_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  c public.ins_case;
  started timestamptz;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a saved eligibility never changes: a correction is a new one' USING ERRCODE = 'HIS35';
  END IF;
  SELECT * INTO c FROM public.ins_case x WHERE x.id = NEW.case_id;
  IF NOT FOUND OR NEW.price_list_id <> c.price_list_id OR NOT EXISTS (SELECT 1 FROM public.encounter e JOIN public.admission a ON a.encounter_id = e.id WHERE a.id = c.admission_id AND e.price_list_id = NEW.price_list_id) THEN
    RAISE EXCEPTION 'the eligibility payer is the payer of the admission' USING ERRCODE = 'HIS35';
  END IF;
  IF NOT public.records_user_holds(uid, 'billing.insurance.write')
     OR NOT EXISTS (SELECT 1 FROM public.ins_case_event x WHERE x.case_id = c.id AND x.kind = 'ELIGIBILITY' AND x.created_at = now()) THEN
    RAISE EXCEPTION 'eligibility is saved with its step, by staff who work the insurance desk' USING ERRCODE = 'HIS35';
  END IF;
  SELECT a.started_at INTO started FROM public.admission a WHERE a.id = c.admission_id;
  IF NEW.policy_valid_until < public.hospital_date(started) AND NOT NEW.policy_warning_acknowledged THEN
    RAISE EXCEPTION 'a policy that ended before the admission is recorded only with the warning acknowledged' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ins_case_eligibility_guard() FROM PUBLIC;
CREATE TRIGGER ins_case_eligibility_guard BEFORE INSERT OR UPDATE ON ins_case_eligibility FOR EACH ROW EXECUTE FUNCTION ins_case_eligibility_guard();

-- ---- The write-off proposal (kind billing.claim_close): proposed by the billing executive for the outstanding amount of a closable case; decided as its approval says.
CREATE FUNCTION ins_claim_close_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  c public.ins_case;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'PENDING' OR NEW.status = 'PENDING' THEN
      RAISE EXCEPTION 'a decided write-off proposal is frozen' USING ERRCODE = 'HIS35';
    END IF;
    IF NEW.version <> OLD.version + 1 OR (to_jsonb(NEW) - ARRAY['status', 'version', 'decided_at', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'decided_at', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a decision changes only the status of a write-off proposal' USING ERRCODE = 'HIS35';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.kind = 'billing.claim_close' AND a.subject_id = NEW.id AND a.status::text = NEW.status) THEN
      RAISE EXCEPTION 'a write-off is decided as its approval request says' USING ERRCODE = 'HIS35';
    END IF;
    NEW.decided_at := now();
    RETURN NEW;
  END IF;
  IF NEW.status <> 'PENDING' OR NEW.version <> 0 OR NEW.decided_at IS NOT NULL THEN
    RAISE EXCEPTION 'a new write-off proposal is pending' USING ERRCODE = 'HIS35';
  END IF;
  SELECT * INTO c FROM public.ins_case x WHERE x.id = NEW.case_id FOR UPDATE;
  IF NOT FOUND OR c.status NOT IN ('DENIED', 'CLAIM_SUBMITTED', 'SETTLED') OR NEW.write_off_paise <> public.ins_case_outstanding_paise(c.id)
     OR NOT public.records_user_holds(uid, 'billing.claim.close.propose') THEN
    RAISE EXCEPTION 'a write-off is proposed for the outstanding amount of a claim that can close' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ins_claim_close_guard() FROM PUBLIC;
CREATE TRIGGER ins_claim_close_guard BEFORE INSERT OR UPDATE ON ins_claim_close FOR EACH ROW EXECUTE FUNCTION ins_claim_close_guard();

-- ---- Claim upload days: set by the billing head for a panel payer of the three insurance types; a new row each time.
CREATE FUNCTION ins_payer_rule_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a payer rule never changes: a change is a new rule' USING ERRCODE = 'HIS35';
  END IF;
  IF NOT public.records_user_holds(public.his_current_user_id(), 'billing.insurance.rules')
     OR NOT EXISTS (SELECT 1 FROM public.price_list p WHERE p.id = NEW.price_list_id AND p.payer_type::text IN ('INSURER', 'TPA', 'GOVT_SCHEME')) THEN
    RAISE EXCEPTION 'claim upload days are set by the billing head for an insurer, TPA or government scheme' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ins_payer_rule_guard() FROM PUBLIC;
CREATE TRIGGER ins_payer_rule_guard BEFORE INSERT OR UPDATE ON ins_payer_rule FOR EACH ROW EXECUTE FUNCTION ins_payer_rule_guard();

CREATE FUNCTION ins_deduction_reason_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'the deduction reasons are a seeded list' USING ERRCODE = 'HIS35';
END $$;
REVOKE ALL ON FUNCTION ins_deduction_reason_guard() FROM PUBLIC;
CREATE TRIGGER ins_deduction_reason_guard BEFORE INSERT OR UPDATE ON ins_deduction_reason FOR EACH ROW EXECUTE FUNCTION ins_deduction_reason_guard();

-- ---- An admission whose payer is an insurer, a TPA or a government scheme opens its case in the same transaction (every path that starts an admission).
CREATE FUNCTION ins_case_open_on_admission() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  e record;
BEGIN
  SELECT x.price_list_id, p.payer_type::text AS payer_type INTO e FROM public.encounter x JOIN public.price_list p ON p.id = x.price_list_id WHERE x.id = NEW.encounter_id;
  IF FOUND AND e.payer_type IN ('INSURER', 'TPA', 'GOVT_SCHEME') THEN
    INSERT INTO public.ins_case (admission_id, patient_id, price_list_id) VALUES (NEW.id, NEW.patient_id, e.price_list_id);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ins_case_open_on_admission() FROM PUBLIC;
CREATE TRIGGER ins_case_open_on_admission AFTER INSERT ON admission FOR EACH ROW EXECUTE FUNCTION ins_case_open_on_admission();

-- Admissions already running on such a payer get their case (the system user stamps it).
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);
INSERT INTO ins_case (admission_id, patient_id, price_list_id)
SELECT a.id, a.patient_id, e.price_list_id FROM admission a JOIN encounter e ON e.id = a.encounter_id JOIN price_list p ON p.id = e.price_list_id
 WHERE p.payer_type::text IN ('INSURER', 'TPA', 'GOVT_SCHEME') AND a.status::text NOT IN ('CANCELLED', 'ENDED');
SELECT set_config('app.user_id', '', false);

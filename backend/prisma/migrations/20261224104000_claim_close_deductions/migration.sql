-- Slice 28 (E7, BL12): a claim closes directly only when it was paid in full. With any deduction, a rejection or money outstanding it closes by an approved close (kind
-- billing.claim_close), which may now be for nothing (write_off 0: the deductions alone), and the limit scope WRITE_OFF checks the write-off plus every deduction on the case (HIS36).
-- ins_case_event_guard starts from its latest definition (20261223230000), ins_claim_close_guard from 20261223110000.

ALTER TABLE ins_claim_close DROP CONSTRAINT ins_claim_close_shape;
ALTER TABLE ins_claim_close
  ADD CONSTRAINT ins_claim_close_shape CHECK (
    status IN ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN') AND version >= 0 AND write_off_paise BETWEEN 0 AND 1000000000
    AND his_is_clean_text(reason) AND char_length(btrim(reason)) BETWEEN 20 AND 300
    AND (status = 'PENDING') = (decided_at IS NULL));

-- A CLOSED step carries the approved close it came from (any amount, 0 included); no other step does, and a close with money written off always does.
ALTER TABLE ins_case_event DROP CONSTRAINT ins_case_event_shape;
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
    AND CASE WHEN kind IN ('PREAUTH_SENT', 'APPROVED', 'ENHANCEMENT_SENT', 'FINAL_RECEIVED', 'PAYMENT_RECEIVED', 'DEDUCTION') THEN amount_paise BETWEEN 1 AND 1000000000
             WHEN kind = 'CLOSED' THEN amount_paise BETWEEN 0 AND 1000000000
             ELSE amount_paise IS NULL END
    AND (kind NOT IN ('PREAUTH_SENT', 'APPROVED', 'FINAL_RECEIVED', 'CLAIM_SUBMITTED', 'PAYMENT_RECEIVED') OR reference IS NOT NULL)
    AND (kind NOT IN ('QUERY_RECEIVED', 'QUERY_ANSWERED', 'DENIED', 'ENHANCEMENT_SENT', 'CLAIM_REJECTED') OR note IS NOT NULL)
    AND (kind NOT IN ('PREAUTH_SENT', 'ENHANCEMENT_SENT', 'FINAL_SENT', 'CLAIM_SUBMITTED') OR how_sent IS NOT NULL)
    AND ((kind = 'DEDUCTION') = (deduction_reason IS NOT NULL))
    AND (deduction_reason IS DISTINCT FROM 'OTHER' OR note IS NOT NULL)
    AND ((kind = 'PAYMENT_RECEIVED') = (received_on IS NOT NULL))
    AND (close_id IS NULL OR kind = 'CLOSED')
    AND (kind <> 'CLOSED' OR amount_paise = 0 OR close_id IS NOT NULL));

CREATE OR REPLACE FUNCTION ins_case_event_guard() RETURNS trigger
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
    -- by the cancelling of the admission (its case goes with it, at any status), or by the payer change that took the payer away, before any step
    IF adm.status = 'CANCELLED' THEN
      RETURN NEW;
    END IF;
    IF c.status <> 'ELIGIBILITY' OR EXISTS (SELECT 1 FROM public.ins_case_event x WHERE x.case_id = c.id)
       OR NOT EXISTS (SELECT 1 FROM public.ip_payer_change p WHERE p.admission_id = c.admission_id AND p.status = 'APPROVED' AND p.decided_at = now() AND p.from_price_list_id = c.price_list_id) THEN
      RAISE EXCEPTION 'a case is cancelled only by an approved payer change, before any step' USING ERRCODE = 'HIS35';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT public.records_user_holds(uid, CASE WHEN NEW.kind = 'CLOSED' AND NEW.close_id IS NOT NULL THEN 'billing.claim.close.approve' ELSE 'billing.insurance.write' END) THEN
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
    IF NEW.close_id IS NULL THEN
      -- Slice 28 (E7): a direct close only when paid in full: nothing outstanding and no deduction recorded.
      IF coalesce(NEW.amount_paise, 0) <> 0 OR out_before <> 0 OR EXISTS (SELECT 1 FROM public.ins_case_event d WHERE d.case_id = c.id AND d.kind = 'DEDUCTION') THEN
        RAISE EXCEPTION 'a claim is closed directly only when it was paid in full; with a deduction or money outstanding it closes by an approved close' USING ERRCODE = 'HIS35';
      END IF;
    ELSIF coalesce(NEW.amount_paise, 0) <> out_before
          OR NOT EXISTS (SELECT 1 FROM public.ins_claim_close x WHERE x.id = NEW.close_id AND x.case_id = c.id AND x.status = 'APPROVED' AND x.decided_at = now() AND x.write_off_paise = out_before) THEN
      RAISE EXCEPTION 'an approved close writes off the outstanding amount, as the billing head approved it' USING ERRCODE = 'HIS35';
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

CREATE OR REPLACE FUNCTION ins_claim_close_guard() RETURNS trigger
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
  -- Slice 28: a close for nothing (the deductions alone) needs at least one deduction on the case; with none and nothing outstanding the claim closes directly.
  IF NEW.write_off_paise = 0 AND NOT EXISTS (SELECT 1 FROM public.ins_case_event d WHERE d.case_id = c.id AND d.kind = 'DEDUCTION') THEN
    RAISE EXCEPTION 'a close for nothing needs a deduction on the case' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NEW;
END $$;

-- ---- The backstop of the limit (HIS36): a close moves to APPROVED only within its approver's WRITE_OFF limit, the write-off plus every deduction on the case.
CREATE FUNCTION ins_claim_close_limit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  amount bigint;
BEGIN
  IF NEW.status = 'APPROVED' AND OLD.status <> 'APPROVED' THEN
    SELECT NEW.write_off_paise + coalesce(sum(e.amount_paise), 0) INTO amount FROM public.ins_case_event e WHERE e.case_id = NEW.case_id AND e.kind = 'DEDUCTION';
    IF NOT public.billing_decider_allows(public.his_current_user_id(), 'WRITE_OFF', amount) THEN
      RAISE EXCEPTION 'a close above the approver''s limit is decided by someone with a higher limit' USING ERRCODE = 'HIS36';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ins_claim_close_limit_guard() FROM PUBLIC;
CREATE TRIGGER ins_claim_close_limit_guard BEFORE UPDATE ON ins_claim_close FOR EACH ROW EXECUTE FUNCTION ins_claim_close_limit_guard();

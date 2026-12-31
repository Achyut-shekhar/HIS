-- Slice 27 fixes (BI-M1, BI-M2, BI-M4/P4, BI-P1, BI-P3). Each function is re-created from its latest definition (20261223110000 and 20261223111000).

-- BI-M1: the payer's credit of a case counts only credits on a LIVE final bill (a final bill made again voids the credit of the old one).
CREATE OR REPLACE FUNCTION ins_case_credit_paise(p_case uuid) RETURNS bigint
LANGUAGE sql VOLATILE SET search_path = pg_catalog AS $$
  SELECT coalesce(sum(c.amount_paise), 0)::bigint FROM public.ip_discharge_credit c JOIN public.ip_bill b ON b.id = c.final_bill_id
   WHERE c.case_id = p_case AND c.status = 'APPROVED' AND b.status = 'LIVE'
$$;

-- BI-M2: the generic Payer will pay is refused for any admission with a case that was not cancelled (a closed, denied case too).
CREATE OR REPLACE FUNCTION ip_discharge_credit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  bill record;
  payer text;
  c public.ins_case;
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
    IF NEW.status = 'APPROVED' AND NEW.amount_paise <> -public.admission_balance_paise(NEW.admission_id) THEN
      RAISE EXCEPTION 'a discharge credit is approved only for the amount still due' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.status = 'APPROVED' AND NEW.case_id IS NOT NULL THEN
      SELECT * INTO c FROM public.ins_case x WHERE x.id = NEW.case_id FOR SHARE;
      IF NOT FOUND OR c.status <> 'FINAL_APPROVED' OR NEW.amount_paise <> least(c.final_approved_paise, -public.admission_balance_paise(NEW.admission_id)) THEN
        RAISE EXCEPTION 'a credit from a case is approved only for the payer''s part of the final approval' USING ERRCODE = 'HIS35';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  SELECT a.status::text AS status, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id FOR SHARE;
  IF NOT FOUND OR NOT public.ip_end_billable(NEW.admission_id) OR adm.patient_id <> NEW.patient_id THEN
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
  IF NEW.case_id IS NOT NULL THEN
    -- Payer will pay from a case: the case of this admission, final approval received, for the payer's part min(approved, due), carrying the approval's reference
    SELECT * INTO c FROM public.ins_case x WHERE x.id = NEW.case_id FOR SHARE;
    IF NOT FOUND OR c.admission_id <> NEW.admission_id OR c.status <> 'FINAL_APPROVED' OR NEW.final_approval_reference IS DISTINCT FROM c.final_reference
       OR NEW.amount_paise <> least(c.final_approved_paise, -public.admission_balance_paise(NEW.admission_id)) THEN
      RAISE EXCEPTION 'a credit from a case is the payer''s part of the case''s final approval, for the amount still due' USING ERRCODE = 'HIS35';
    END IF;
  ELSIF NEW.reason = 'PAYER_WILL_PAY' AND EXISTS (SELECT 1 FROM public.ins_case x WHERE x.admission_id = NEW.admission_id AND x.status <> 'CANCELLED') THEN
    RAISE EXCEPTION 'Payer will pay for an insured admission comes from its insurance case' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NEW;
END $$;

-- BI-M4/P4: the case is cancelled with its admission; no pack of documents is logged for a cancelled admission's case.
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
CREATE OR REPLACE FUNCTION record_release_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  ar record;
  c public.ins_case;
  consent date;
  ml record;
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'a release is written by signed-in staff' USING ERRCODE = 'HIS34';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.origin = 'INSURANCE' THEN
    -- a pack sent to a payer: the case's, with the patient's consent recorded on it; a medico-legal stay needs the superintendent's approved release for the insurer
    SELECT * INTO c FROM public.ins_case x WHERE x.id = NEW.ins_case_id;
    IF NOT FOUND OR c.status IN ('CLOSED', 'CANCELLED') OR EXISTS (SELECT 1 FROM public.admission ad WHERE ad.id = c.admission_id AND ad.status = 'CANCELLED') OR NEW.status <> 'RELEASED' OR NEW.version <> 0 OR NEW.requested_by_staff_id <> acting OR NEW.released_by_staff_id IS DISTINCT FROM acting
       OR NOT public.records_user_holds(uid, 'billing.insurance.write')
       OR NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.merged_into_id IS NULL AND NEW.patient_id = ANY (public.patient_family_ids(c.patient_id))) THEN
      RAISE EXCEPTION 'documents are sent to a payer by the billing desk, for an open insurance case of the patient' USING ERRCODE = 'HIS35';
    END IF;
    SELECT e.consent_signed_on INTO consent FROM public.ins_case_eligibility e WHERE e.case_id = c.id ORDER BY e.created_at DESC, e.id DESC LIMIT 1;
    IF consent IS NULL OR NEW.evidence_date IS DISTINCT FROM consent THEN
      RAISE EXCEPTION 'documents are sent to a payer only with the patient''s consent recorded on the case' USING ERRCODE = 'HIS35';
    END IF;
    IF public.records_stay_medico_legal(c.admission_id) THEN
      SELECT l.status, l.requester_kind, l.origin, l.patient_id INTO ml FROM public.record_release l WHERE l.id = NEW.medico_legal_release_id;
      IF NOT FOUND OR ml.origin <> 'RECORDS' OR ml.requester_kind <> 'INSURER' OR ml.status NOT IN ('APPROVED', 'RELEASED') OR ml.patient_id <> NEW.patient_id
         OR NOT EXISTS (SELECT 1 FROM public.record_release_item i WHERE i.release_id = NEW.medico_legal_release_id AND i.admission_id = c.admission_id) THEN
        RAISE EXCEPTION 'a medico-legal stay sends documents to a payer only on a release the medical superintendent approved for the insurer' USING ERRCODE = 'HIS35';
      END IF;
    ELSIF NEW.medico_legal_release_id IS NOT NULL THEN
      RAISE EXCEPTION 'a release of a stay that is not medico-legal carries no medico-legal link' USING ERRCODE = 'HIS35';
    END IF;
    NEW.released_at := now();
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.origin <> 'RECORDS' OR NEW.status <> 'REQUESTED' OR NEW.version <> 0 OR NEW.approval_request_id IS NOT NULL OR NEW.requested_by_staff_id <> acting
       OR NOT public.records_user_holds(uid, 'records.release.request') THEN
      RAISE EXCEPTION 'a release request starts REQUESTED, entered by the signed-in medical records officer' USING ERRCODE = 'HIS34';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.merged_into_id IS NULL) THEN
      RAISE EXCEPTION 'a release is for the patient record that stays' USING ERRCODE = 'HIS34';
    END IF;
    IF NEW.evidence_date IS NOT NULL AND NEW.evidence_date > public.hospital_today() THEN
      RAISE EXCEPTION 'the date of the evidence is not in the future' USING ERRCODE = 'HIS34';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status NOT IN ('REQUESTED', 'APPROVED') THEN
    RAISE EXCEPTION 'a release that is released, refused or cancelled is frozen' USING ERRCODE = 'HIS34';
  END IF;
  IF NEW.id <> OLD.id OR NEW.number <> OLD.number OR NEW.patient_id <> OLD.patient_id OR NEW.requester_kind <> OLD.requester_kind OR NEW.requester_name <> OLD.requester_name
     OR NEW.relation IS DISTINCT FROM OLD.relation OR NEW.id_proof_type IS DISTINCT FROM OLD.id_proof_type OR NEW.id_proof_last4 IS DISTINCT FROM OLD.id_proof_last4
     OR NEW.purpose <> OLD.purpose OR NEW.legal_basis <> OLD.legal_basis OR NEW.needs_ms <> OLD.needs_ms OR NEW.requested_by_staff_id <> OLD.requested_by_staff_id
     OR NEW.evidence_reference IS DISTINCT FROM OLD.evidence_reference OR NEW.evidence_date IS DISTINCT FROM OLD.evidence_date
     OR NEW.evidence_authority IS DISTINCT FROM OLD.evidence_authority OR NEW.evidence_officer IS DISTINCT FROM OLD.evidence_officer
     OR NEW.origin <> OLD.origin OR NEW.ins_case_id IS DISTINCT FROM OLD.ins_case_id OR NEW.medico_legal_release_id IS DISTINCT FROM OLD.medico_legal_release_id THEN
    RAISE EXCEPTION 'a release request never changes: only its state moves' USING ERRCODE = 'HIS34';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a change to a release counts one version' USING ERRCODE = 'HIS34';
  END IF;

  IF OLD.status = 'REQUESTED' AND NEW.status = 'REQUESTED' THEN
    -- the approval request is attached once
    IF OLD.approval_request_id IS NOT NULL OR NEW.approval_request_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.id = NEW.approval_request_id AND a.kind = 'records.release' AND a.subject_id = NEW.id AND a.status = 'PENDING') THEN
      RAISE EXCEPTION 'a release request is attached to its own pending approval once' USING ERRCODE = 'HIS34';
    END IF;
  ELSIF OLD.status = 'REQUESTED' AND NEW.status IN ('APPROVED', 'REFUSED') THEN
    SELECT a.status::text AS status INTO ar FROM public.approval_request a
     WHERE a.id = OLD.approval_request_id AND a.kind = 'records.release' AND a.subject_id = OLD.id AND a.decided_by_id = uid;
    IF NOT FOUND OR ar.status <> (CASE NEW.status WHEN 'APPROVED' THEN 'APPROVED' ELSE 'REJECTED' END) OR NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id
       OR NEW.decided_by_staff_id IS DISTINCT FROM acting THEN
      RAISE EXCEPTION 'a release is decided as its approval was decided, by the approver' USING ERRCODE = 'HIS34';
    END IF;
    IF NEW.status = 'APPROVED' THEN
      IF EXISTS (SELECT 1 FROM public.record_release_item i JOIN public.admission a ON a.id = i.admission_id
                  WHERE i.release_id = OLD.id AND NOT (a.patient_id = ANY (public.patient_family_ids(OLD.patient_id)))) THEN
        RAISE EXCEPTION 'a stay of this release is no longer of the patient''s record' USING ERRCODE = 'HIS34';
      END IF;
    END IF;
    IF NOT public.records_user_holds(uid, 'records.release.approve')
       OR ((OLD.needs_ms OR EXISTS (SELECT 1 FROM public.record_release_item i WHERE i.release_id = OLD.id AND public.records_stay_medico_legal(i.admission_id)))
           AND NOT public.records_user_holds(uid, 'records.chart.reopen.approve')) THEN
      RAISE EXCEPTION 'a medico-legal release, a police requisition or a court order is decided by the medical superintendent' USING ERRCODE = 'HIS34';
    END IF;
    NEW.decided_at := now();
  ELSIF OLD.status = 'REQUESTED' AND NEW.status = 'CANCELLED' THEN
    IF NEW.cancelled_by_staff_id IS DISTINCT FROM acting OR acting <> OLD.requested_by_staff_id
       OR (OLD.approval_request_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.id = OLD.approval_request_id AND a.status = 'WITHDRAWN')) THEN
      RAISE EXCEPTION 'a release request is cancelled by the officer who made it, with its approval withdrawn' USING ERRCODE = 'HIS34';
    END IF;
    NEW.cancelled_at := now();
  ELSIF OLD.status = 'APPROVED' AND NEW.status = 'RELEASED' THEN
    IF NEW.released_by_staff_id IS DISTINCT FROM acting OR NOT public.records_user_holds(uid, 'records.release.record')
       OR NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id OR NEW.decided_by_staff_id IS DISTINCT FROM OLD.decided_by_staff_id OR NEW.decided_at IS DISTINCT FROM OLD.decided_at THEN
      RAISE EXCEPTION 'an approved release is recorded by a medical records officer' USING ERRCODE = 'HIS34';
    END IF;
    IF EXISTS (SELECT 1 FROM public.record_release_item i JOIN public.admission a ON a.id = i.admission_id
                WHERE i.release_id = OLD.id AND NOT (a.patient_id = ANY (public.patient_family_ids(OLD.patient_id)))) THEN
      RAISE EXCEPTION 'a stay of this release is no longer of the patient''s record' USING ERRCODE = 'HIS34';
    END IF;
    IF NEW.release_mode = 'IN_PERSON' AND OLD.id_proof_type IS NOT NULL AND (NEW.received_id_type IS DISTINCT FROM OLD.id_proof_type OR upper(NEW.received_id_last4) IS DISTINCT FROM upper(OLD.id_proof_last4)) THEN
      RAISE EXCEPTION 'the ID shown at the release is not the one of the request' USING ERRCODE = 'HIS34';
    END IF;
    NEW.released_at := now();
  ELSE
    RAISE EXCEPTION 'a release moves REQUESTED to APPROVED, REFUSED or CANCELLED, and APPROVED to RELEASED' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NEW;
END $$;

-- BI-P1 and BI-P3: a payer gets only what the superintendent approved of a medico-legal stay; an insurer's release may name a stay still open.
CREATE OR REPLACE FUNCTION record_release_item_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  rel record;
  st record;
  ml_docs text[];
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a release item never changes' USING ERRCODE = 'HIS34';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  SELECT r.status, r.patient_id, r.needs_ms, r.requested_by_staff_id, r.origin, r.ins_case_id, r.created_at, r.requester_kind, r.medico_legal_release_id INTO rel FROM public.record_release r WHERE r.id = NEW.release_id FOR SHARE;
  IF acting IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION 'the stays of a release are added by the officer who makes the request, while it is requested' USING ERRCODE = 'HIS34';
  END IF;
  IF rel.origin = 'INSURANCE' THEN
    SELECT a.patient_id, a.status::text AS status, e.kind::text AS kind INTO st
      FROM public.admission a LEFT JOIN public.admission_end e ON e.admission_id = a.id WHERE a.id = NEW.admission_id;
    IF rel.created_at <> now() OR rel.requested_by_staff_id <> acting OR NOT FOUND
       OR NOT EXISTS (SELECT 1 FROM public.ins_case c WHERE c.id = rel.ins_case_id AND c.admission_id = NEW.admission_id)
       OR NOT (st.patient_id = ANY (public.patient_family_ids(rel.patient_id)))
       OR cardinality(NEW.documents) <> cardinality(ARRAY(SELECT DISTINCT d FROM unnest(NEW.documents) d))
       OR (st.kind IS NULL AND NEW.documents && ARRAY['DEATH_CERTIFICATE_COPY', 'REFERRAL_LETTER', 'LAMA_FORM']::text[])
       OR (('DEATH_CERTIFICATE_COPY' = ANY (NEW.documents)) AND st.kind <> 'DEATH') OR (('REFERRAL_LETTER' = ANY (NEW.documents)) AND st.kind <> 'REFERRED')
       OR (('LAMA_FORM' = ANY (NEW.documents)) AND st.kind <> 'LAMA') THEN
      RAISE EXCEPTION 'the documents sent to a payer are of the stay of its case, in the transaction that logs them' USING ERRCODE = 'HIS35';
    END IF;
    IF rel.medico_legal_release_id IS NOT NULL THEN
      -- the stay's own documents go only as far as the superintendent's approval went (the payer's own forms are not records of the stay)
      SELECT i.documents INTO ml_docs FROM public.record_release_item i WHERE i.release_id = rel.medico_legal_release_id AND i.admission_id = NEW.admission_id;
      IF ml_docs IS NULL OR NOT ('FULL_FILE' = ANY (ml_docs)
         OR ARRAY(SELECT d FROM unnest(NEW.documents) d WHERE d = ANY (ARRAY['DISCHARGE_SUMMARY', 'LAB_REPORTS', 'RADIOLOGY_REPORTS', 'OPERATION_NOTES', 'DEATH_CERTIFICATE_COPY', 'REFERRAL_LETTER', 'LAMA_FORM', 'FULL_FILE']::text[])) <@ ml_docs) THEN
        RAISE EXCEPTION 'a payer receives of a medico-legal stay only the documents the medical superintendent approved' USING ERRCODE = 'HIS35';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF rel.status <> 'REQUESTED' OR rel.requested_by_staff_id <> acting THEN
    RAISE EXCEPTION 'the stays of a release are added by the officer who makes the request, while it is requested' USING ERRCODE = 'HIS34';
  END IF;
  SELECT a.patient_id, a.status::text AS status, e.kind::text AS kind INTO st FROM public.admission a LEFT JOIN public.admission_end e ON e.admission_id = a.id WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR NOT ((st.status = 'ENDED' AND st.kind IS NOT NULL) OR (rel.requester_kind = 'INSURER' AND st.status IN ('STARTED', 'ALLOTTED', 'IN_WARD'))) OR NOT (st.patient_id = ANY (public.patient_family_ids(rel.patient_id))) THEN
    RAISE EXCEPTION 'a release is for ended stays of the patient' USING ERRCODE = 'HIS34';
  END IF;
  IF (('DEATH_CERTIFICATE_COPY' = ANY (NEW.documents)) AND st.kind IS DISTINCT FROM 'DEATH') OR (('REFERRAL_LETTER' = ANY (NEW.documents)) AND st.kind IS DISTINCT FROM 'REFERRED')
     OR (('LAMA_FORM' = ANY (NEW.documents)) AND st.kind IS DISTINCT FROM 'LAMA')
     OR NOT (NEW.documents <@ ARRAY['DISCHARGE_SUMMARY', 'LAB_REPORTS', 'RADIOLOGY_REPORTS', 'OPERATION_NOTES', 'DEATH_CERTIFICATE_COPY', 'REFERRAL_LETTER', 'LAMA_FORM', 'FULL_FILE']::text[])
     OR cardinality(NEW.documents) <> cardinality(ARRAY(SELECT DISTINCT d FROM unnest(NEW.documents) d)) THEN
    RAISE EXCEPTION 'those documents do not exist for this stay, or one is listed twice' USING ERRCODE = 'HIS34';
  END IF;
  IF public.records_stay_medico_legal(NEW.admission_id) AND NOT rel.needs_ms THEN
    RAISE EXCEPTION 'a medico-legal stay is released only on the decision of the medical superintendent' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION ins_case_cancel_with_admission() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.ins_case_event (case_id, kind, occurred_at)
  SELECT c.id, 'CANCELLED', now() FROM public.ins_case c WHERE c.admission_id = NEW.id AND c.status NOT IN ('CLOSED', 'CANCELLED');
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ins_case_cancel_with_admission() FROM PUBLIC;
CREATE TRIGGER ins_case_cancel_with_admission AFTER UPDATE OF status ON admission
  FOR EACH ROW WHEN (NEW.status = 'CANCELLED' AND OLD.status IS DISTINCT FROM 'CANCELLED') EXECUTE FUNCTION ins_case_cancel_with_admission();

-- Cases already open on a cancelled admission are cancelled now (the system user stamps them).
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);
INSERT INTO ins_case_event (case_id, kind, occurred_at)
SELECT c.id, 'CANCELLED', now() FROM ins_case c JOIN admission a ON a.id = c.admission_id WHERE a.status = 'CANCELLED' AND c.status NOT IN ('CLOSED', 'CANCELLED');
SELECT set_config('app.user_id', '', false);

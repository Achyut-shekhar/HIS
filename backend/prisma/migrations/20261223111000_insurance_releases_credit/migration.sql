-- Slice 27 backend 2 (E4.4, E6, E9): a pack of documents sent to a payer is a release of copies logged by the cashless case (origin INSURANCE, requester INSURER,
-- basis the patient's consent recorded at eligibility; already RELEASED when written, by the billing desk, BI16); a medico-legal stay needs a linked release of
-- requester INSURER that the medical superintendent approved. And the discharge credit "Payer will pay" comes from the case: it carries the case and the final approval's
-- reference and equals the payer's part (BI12). SQLSTATE HIS35. Hand-written; the columns were added in 20261223110000.

-- ---- The release row: its shape for the two origins.
ALTER TABLE record_release DROP CONSTRAINT record_release_shape;
ALTER TABLE record_release ADD CONSTRAINT record_release_shape CHECK (
  number ~ '^RL-[0-9]{4}-[0-9]{6}$' AND version >= 0
  AND status IN ('REQUESTED', 'APPROVED', 'RELEASED', 'REFUSED', 'CANCELLED')
  AND char_length(btrim(requester_name)) >= 2 AND char_length(btrim(purpose)) >= 3
  AND (relation IS NULL OR char_length(btrim(relation)) >= 2)
  AND origin IN ('RECORDS', 'INSURANCE')
  AND CASE origin
    WHEN 'INSURANCE' THEN
      -- a pack sent to a payer by a cashless case: written already RELEASED, by the billing desk, nobody decides it
      ins_case_id IS NOT NULL AND requester_kind = 'INSURER' AND legal_basis = 'PATIENT_CONSENT' AND relation IS NULL AND id_proof_type IS NULL AND id_proof_last4 IS NULL
      AND evidence_reference IS NOT NULL AND evidence_date IS NOT NULL AND evidence_authority IS NULL AND evidence_officer IS NULL AND NOT needs_ms
      AND status = 'RELEASED' AND decided_by_staff_id IS NULL AND decided_at IS NULL AND approval_request_id IS NULL AND decision_note IS NULL
      AND cancelled_by_staff_id IS NULL AND cancelled_at IS NULL AND cancel_reason IS NULL
      AND released_by_staff_id IS NOT NULL AND released_at IS NOT NULL AND release_mode IN ('POST', 'EMAIL') AND release_copies = 1
      AND char_length(btrim(received_by)) >= 2 AND received_id_type IS NULL AND received_id_last4 IS NULL
    ELSE
      ins_case_id IS NULL AND medico_legal_release_id IS NULL
      -- who asks, and on which basis (MR13)
      AND CASE requester_kind
            WHEN 'PATIENT' THEN legal_basis = 'PATIENT_REQUEST' AND relation IS NULL AND id_proof_type IS NOT NULL
            WHEN 'RELATIVE' THEN legal_basis IN ('PATIENT_CONSENT', 'LEGAL_HEIR') AND relation IS NOT NULL AND id_proof_type IS NOT NULL
            WHEN 'LEGAL_REPRESENTATIVE' THEN legal_basis = 'GUARDIAN_OR_REPRESENTATIVE' AND relation IS NOT NULL AND id_proof_type IS NOT NULL
            WHEN 'INSURER' THEN legal_basis IN ('PATIENT_CONSENT', 'LEGAL_HEIR') AND relation IS NULL
            WHEN 'POLICE' THEN legal_basis = 'POLICE_REQUISITION' AND relation IS NULL
            WHEN 'COURT' THEN legal_basis = 'COURT_ORDER' AND relation IS NULL
            WHEN 'OTHER_HOSPITAL' THEN legal_basis IN ('PATIENT_CONSENT', 'LEGAL_HEIR') AND relation IS NULL
            ELSE false END
      -- the ID proof: its kind and last 4 characters only (MR15)
      AND (id_proof_type IS NULL) = (id_proof_last4 IS NULL)
      AND (id_proof_type IS NULL OR (id_proof_type IN ('AADHAAR', 'VOTER_ID', 'DRIVING_LICENCE', 'PASSPORT', 'PAN', 'OTHER') AND id_proof_last4 ~ '^[A-Za-z0-9]{4}$'
                                     AND (id_proof_type <> 'AADHAAR' OR id_proof_last4 ~ '^[0-9]{4}$')))
      -- the evidence the basis needs, and nothing it does not
      AND CASE legal_basis
            WHEN 'PATIENT_REQUEST' THEN evidence_reference IS NULL AND evidence_date IS NULL AND evidence_authority IS NULL AND evidence_officer IS NULL
            WHEN 'PATIENT_CONSENT' THEN evidence_reference IS NOT NULL AND evidence_date IS NOT NULL AND evidence_authority IS NULL AND evidence_officer IS NULL
            WHEN 'LEGAL_HEIR' THEN evidence_reference IS NOT NULL AND evidence_date IS NULL AND evidence_authority IS NULL AND evidence_officer IS NULL
            WHEN 'GUARDIAN_OR_REPRESENTATIVE' THEN evidence_reference IS NOT NULL AND evidence_date IS NULL AND evidence_authority IS NULL AND evidence_officer IS NULL
            WHEN 'POLICE_REQUISITION' THEN evidence_reference IS NOT NULL AND evidence_date IS NOT NULL AND evidence_authority IS NOT NULL AND evidence_officer IS NOT NULL
            WHEN 'COURT_ORDER' THEN evidence_reference IS NOT NULL AND evidence_date IS NOT NULL AND evidence_authority IS NOT NULL AND evidence_officer IS NULL
            ELSE false END
      AND (legal_basis NOT IN ('POLICE_REQUISITION', 'COURT_ORDER') OR needs_ms)
      -- the facts of each state
      AND CASE status
            WHEN 'REQUESTED' THEN decided_by_staff_id IS NULL AND decided_at IS NULL AND cancelled_at IS NULL AND released_at IS NULL
            WHEN 'APPROVED' THEN decided_by_staff_id IS NOT NULL AND decided_at IS NOT NULL AND approval_request_id IS NOT NULL AND cancelled_at IS NULL AND released_at IS NULL
            WHEN 'REFUSED' THEN decided_by_staff_id IS NOT NULL AND decided_at IS NOT NULL AND approval_request_id IS NOT NULL AND cancelled_at IS NULL AND released_at IS NULL
            WHEN 'CANCELLED' THEN cancelled_by_staff_id IS NOT NULL AND cancelled_at IS NOT NULL AND char_length(btrim(cancel_reason)) >= 5 AND decided_at IS NULL AND released_at IS NULL
            WHEN 'RELEASED' THEN decided_by_staff_id IS NOT NULL AND decided_at IS NOT NULL AND approval_request_id IS NOT NULL AND cancelled_at IS NULL
                                 AND released_by_staff_id IS NOT NULL AND released_at IS NOT NULL AND release_mode IN ('IN_PERSON', 'POST', 'EMAIL')
                                 AND release_copies BETWEEN 1 AND 5000 AND char_length(btrim(received_by)) >= 2
                                 AND CASE release_mode WHEN 'IN_PERSON' THEN received_id_type IS NOT NULL AND received_id_last4 IS NOT NULL ELSE received_id_type IS NULL AND received_id_last4 IS NULL END
            ELSE false END
      AND (status = 'RELEASED' OR (release_mode IS NULL AND release_copies IS NULL AND received_by IS NULL AND received_id_type IS NULL AND received_id_last4 IS NULL AND released_by_staff_id IS NULL))
      AND (received_id_type IS NULL OR (received_id_type IN ('AADHAAR', 'VOTER_ID', 'DRIVING_LICENCE', 'PASSPORT', 'PAN', 'OTHER') AND received_id_last4 ~ '^[A-Za-z0-9]{4}$'
                                        AND (received_id_type <> 'AADHAAR' OR received_id_last4 ~ '^[0-9]{4}$')))
    END);

-- The documents of a stay: the eight of slice 26 and the four payer ones (an insurer's pack).
ALTER TABLE record_release_item DROP CONSTRAINT record_release_item_shape;
ALTER TABLE record_release_item ADD CONSTRAINT record_release_item_shape CHECK (
  cardinality(documents) BETWEEN 1 AND 12
  AND documents <@ ARRAY['DISCHARGE_SUMMARY', 'LAB_REPORTS', 'RADIOLOGY_REPORTS', 'OPERATION_NOTES', 'DEATH_CERTIFICATE_COPY', 'REFERRAL_LETTER', 'LAMA_FORM', 'FULL_FILE',
                         'PREAUTH_FORM', 'ID_AND_CARD_COPIES', 'ESTIMATE', 'CLAIM_FORM']::text[]);

-- ---- The release guard (HIS34 for the records' own rules; HIS35 for the insurer's). Latest definition: 20261222230000, plus the INSURANCE branch of INSERT.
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
    IF NOT FOUND OR c.status IN ('CLOSED', 'CANCELLED') OR NEW.status <> 'RELEASED' OR NEW.version <> 0 OR NEW.requested_by_staff_id <> acting OR NEW.released_by_staff_id IS DISTINCT FROM acting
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

-- ---- The stays of a release. Latest definition: 20261222111000, plus the INSURANCE branch (a stay still in the ward may be named; only documents that exist then).
CREATE OR REPLACE FUNCTION record_release_item_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  rel record;
  st record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a release item never changes' USING ERRCODE = 'HIS34';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  SELECT r.status, r.patient_id, r.needs_ms, r.requested_by_staff_id, r.origin, r.ins_case_id, r.created_at INTO rel FROM public.record_release r WHERE r.id = NEW.release_id FOR SHARE;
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
    RETURN NEW;
  END IF;
  IF rel.status <> 'REQUESTED' OR rel.requested_by_staff_id <> acting THEN
    RAISE EXCEPTION 'the stays of a release are added by the officer who makes the request, while it is requested' USING ERRCODE = 'HIS34';
  END IF;
  SELECT a.patient_id, a.status::text AS status, e.kind::text AS kind INTO st FROM public.admission a JOIN public.admission_end e ON e.admission_id = a.id WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR st.status <> 'ENDED' OR NOT (st.patient_id = ANY (public.patient_family_ids(rel.patient_id))) THEN
    RAISE EXCEPTION 'a release is for ended stays of the patient' USING ERRCODE = 'HIS34';
  END IF;
  IF (('DEATH_CERTIFICATE_COPY' = ANY (NEW.documents)) AND st.kind <> 'DEATH') OR (('REFERRAL_LETTER' = ANY (NEW.documents)) AND st.kind <> 'REFERRED')
     OR (('LAMA_FORM' = ANY (NEW.documents)) AND st.kind <> 'LAMA')
     OR NOT (NEW.documents <@ ARRAY['DISCHARGE_SUMMARY', 'LAB_REPORTS', 'RADIOLOGY_REPORTS', 'OPERATION_NOTES', 'DEATH_CERTIFICATE_COPY', 'REFERRAL_LETTER', 'LAMA_FORM', 'FULL_FILE']::text[])
     OR cardinality(NEW.documents) <> cardinality(ARRAY(SELECT DISTINCT d FROM unnest(NEW.documents) d)) THEN
    RAISE EXCEPTION 'those documents do not exist for this stay, or one is listed twice' USING ERRCODE = 'HIS34';
  END IF;
  IF public.records_stay_medico_legal(NEW.admission_id) AND NOT rel.needs_ms THEN
    RAISE EXCEPTION 'a medico-legal stay is released only on the decision of the medical superintendent' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NEW;
END $$;

-- ---- The discharge credit from a case. Latest definition: 20261221120000, plus the case branches (HIS35).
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
  ELSIF NEW.reason = 'PAYER_WILL_PAY' AND EXISTS (SELECT 1 FROM public.ins_case x WHERE x.admission_id = NEW.admission_id AND x.status NOT IN ('CLOSED', 'CANCELLED')) THEN
    RAISE EXCEPTION 'Payer will pay for an insured admission comes from its insurance case' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NEW;
END $$;

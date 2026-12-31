-- BIV-1: a case's credit is its latest approved credit (a credit on a final bill made again replaces the old one).
CREATE OR REPLACE FUNCTION ins_case_credit_paise(p_case uuid) RETURNS bigint
LANGUAGE sql VOLATILE SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT c.amount_paise FROM public.ip_discharge_credit c WHERE c.case_id = p_case AND c.status = 'APPROVED' ORDER BY c.created_at DESC, c.id DESC LIMIT 1), 0)::bigint
$$;

-- BIV-2: an insurer's release may name an open stay only when the stay has a live insurance case.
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
  IF NOT FOUND OR NOT ((st.status = 'ENDED' AND st.kind IS NOT NULL) OR (rel.requester_kind = 'INSURER' AND st.status IN ('STARTED', 'ALLOTTED', 'IN_WARD') AND EXISTS (SELECT 1 FROM public.ins_case ic WHERE ic.admission_id = NEW.admission_id AND ic.status <> 'CANCELLED'))) OR NOT (st.patient_id = ANY (public.patient_family_ids(rel.patient_id))) THEN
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

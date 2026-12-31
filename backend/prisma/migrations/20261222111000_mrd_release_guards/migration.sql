-- Slice 26 (E7, E8, E9, E12): the guards of reopening, retention and the release of copies, SQLSTATE HIS34. Each rule the services check first is checked here again.

-- ---- Two helpers.
-- Whether the user holds a permission hospital-wide from LIVE grants (as the permission loader counts them: not revoked, not expired, the login active, the role's registration current).
-- SECURITY DEFINER because his_app cannot read the grant tables. Used to tell the medical superintendent from a records officer (records.chart.reopen.approve is the MS's alone).
CREATE FUNCTION records_user_holds(p_user uuid, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.app_user u
      JOIN public.user_role ur ON ur.user_id = u.id AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now()) AND ur.unit_id IS NULL
      JOIN public.role_permission rp ON rp.role_id = ur.role_id AND rp.permission = p_permission
     WHERE u.id = p_user AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())
       AND public.his_user_may_hold_role(u.id, ur.role_id) IS TRUE)
$$;
REVOKE ALL ON FUNCTION records_user_holds(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION records_user_holds(uuid, text) TO his_app;

-- Whether the stay is medico-legal by any of its three sources (an emergency case marked MLC, the death's own flag, the review's flag): the flag only, never the restricted record.
CREATE FUNCTION records_stay_medico_legal(p_admission uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT public.ip_admission_is_mlc(p_admission)
      OR EXISTS (SELECT 1 FROM public.ip_end_record r JOIN public.ip_death_detail d ON d.end_record_id = r.id WHERE r.admission_id = p_admission AND r.status IN ('RECORDED', 'ENDED') AND d.medico_legal)
      OR EXISTS (SELECT 1 FROM public.ip_end_record r JOIN public.case_review c ON c.end_record_id = r.id WHERE r.admission_id = p_admission AND r.status IN ('RECORDED', 'ENDED') AND c.medico_legal)
$$;
REVOKE ALL ON FUNCTION records_stay_medico_legal(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION records_stay_medico_legal(uuid) TO his_app;

-- ---- Reopening (E7). A proposal is made by the signed-in officer for a CLOSED record against its current closing; one waits at a time (the chart row is locked, so two racing
-- proposals serialise).
CREATE FUNCTION mrd_chart_reopen_proposal_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  c record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a proposal never changes' USING ERRCODE = 'HIS34';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  SELECT x.status, x.closure_no INTO c FROM public.mrd_chart x WHERE x.id = NEW.chart_id FOR UPDATE;
  IF acting IS NULL OR NOT FOUND OR c.status <> 'CLOSED' OR c.closure_no <> NEW.closure_no OR NEW.proposed_by_staff_id <> acting THEN
    RAISE EXCEPTION 'a reopening is proposed by the signed-in officer for a closed record, against its current closing' USING ERRCODE = 'HIS34';
  END IF;
  IF NOT public.records_user_holds(uid, 'records.chart.reopen.propose') THEN
    RAISE EXCEPTION 'a reopening is proposed by a medical records officer' USING ERRCODE = 'HIS34';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mrd_chart_reopen_proposal p JOIN public.approval_request a ON a.kind = 'records.chart_reopen' AND a.subject_id = p.id AND a.status = 'PENDING'
              WHERE p.chart_id = NEW.chart_id) THEN
    RAISE EXCEPTION 'a reopening of this record already waits for a decision' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mrd_chart_reopen_proposal_guard() FROM PUBLIC;
CREATE TRIGGER mrd_chart_reopen_proposal_guard BEFORE INSERT OR UPDATE ON mrd_chart_reopen_proposal FOR EACH ROW EXECUTE FUNCTION mrd_chart_reopen_proposal_guard();

-- CLOSED -> REOPENED only on an APPROVED reopening of this chart's current closing, decided by the signed-in medical superintendent (never the proposer: the approval's own CHECK).
CREATE FUNCTION mrd_chart_reopen_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM public.mrd_chart_reopen_proposal p JOIN public.approval_request a ON a.kind = 'records.chart_reopen' AND a.subject_id = p.id
        WHERE p.chart_id = OLD.id AND p.closure_no = OLD.closure_no AND a.status = 'APPROVED' AND a.decided_by_id = uid)
     OR NOT public.records_user_holds(uid, 'records.chart.reopen.approve') THEN
    RAISE EXCEPTION 'a closed record is reopened only by the approved decision of the medical superintendent' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mrd_chart_reopen_guard() FROM PUBLIC;
CREATE TRIGGER mrd_chart_reopen_guard BEFORE UPDATE ON mrd_chart FOR EACH ROW WHEN (OLD.status = 'CLOSED' AND NEW.status = 'REOPENED') EXECUTE FUNCTION mrd_chart_reopen_guard();

-- ---- Retention (E8). A proposal: by the signed-in officer, from today or later, one waiting per class. A rule: only the content of an APPROVED proposal, entered by the approver.
CREATE FUNCTION mrd_retention_proposal_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a proposal never changes' USING ERRCODE = 'HIS34';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL OR NEW.proposed_by_staff_id <> acting OR NOT public.records_user_holds(uid, 'records.retention.propose') THEN
    RAISE EXCEPTION 'a retention change is proposed by the signed-in medical records officer' USING ERRCODE = 'HIS34';
  END IF;
  IF NEW.effective_from < public.hospital_today() THEN
    RAISE EXCEPTION 'a retention rule starts today or later' USING ERRCODE = 'HIS34';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('mrd_retention_proposal:' || NEW.class, 0));
  IF EXISTS (SELECT 1 FROM public.mrd_retention_proposal p JOIN public.approval_request a ON a.kind = 'records.retention_change' AND a.subject_id = p.id AND a.status = 'PENDING'
              WHERE p.class = NEW.class) THEN
    RAISE EXCEPTION 'a change of this class already waits for a decision' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mrd_retention_proposal_guard() FROM PUBLIC;
CREATE TRIGGER mrd_retention_proposal_guard BEFORE INSERT OR UPDATE ON mrd_retention_proposal FOR EACH ROW EXECUTE FUNCTION mrd_retention_proposal_guard();

-- The four defaults were inserted by the migration before this trigger existed.
CREATE FUNCTION mrd_retention_rule_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a retention rule never changes: a change is a new rule' USING ERRCODE = 'HIS34';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL OR NEW.approved_by_staff_id IS DISTINCT FROM acting OR NEW.approval_request_id IS NULL OR NOT public.records_user_holds(uid, 'records.retention.approve')
     OR NOT EXISTS (SELECT 1 FROM public.approval_request a JOIN public.mrd_retention_proposal p ON p.id = a.subject_id
                     WHERE a.id = NEW.approval_request_id AND a.kind = 'records.retention_change' AND a.status = 'APPROVED' AND a.decided_by_id = uid
                       AND p.class = NEW.class AND p.hold = NEW.hold AND p.years IS NOT DISTINCT FROM NEW.years AND p.minor_until_age IS NOT DISTINCT FROM NEW.minor_until_age
                       AND p.effective_from = NEW.effective_from) THEN
    RAISE EXCEPTION 'a retention rule is the approved content of a proposal, entered by the approver' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mrd_retention_rule_guard() FROM PUBLIC;
CREATE TRIGGER mrd_retention_rule_guard BEFORE INSERT OR UPDATE ON mrd_retention_rule FOR EACH ROW EXECUTE FUNCTION mrd_retention_rule_guard();

-- ---- Releases (E9). One function for the request; the states move only through their own facts.
CREATE FUNCTION record_release_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  ar record;
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'a release is written by signed-in staff' USING ERRCODE = 'HIS34';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'REQUESTED' OR NEW.version <> 0 OR NEW.approval_request_id IS NOT NULL OR NEW.requested_by_staff_id <> acting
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
     OR NEW.evidence_authority IS DISTINCT FROM OLD.evidence_authority OR NEW.evidence_officer IS DISTINCT FROM OLD.evidence_officer THEN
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
    IF NOT public.records_user_holds(uid, 'records.release.approve') OR (OLD.needs_ms AND NOT public.records_user_holds(uid, 'records.chart.reopen.approve')) THEN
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
    IF NEW.release_mode = 'IN_PERSON' AND OLD.id_proof_type IS NOT NULL AND (NEW.received_id_type IS DISTINCT FROM OLD.id_proof_type OR NEW.received_id_last4 IS DISTINCT FROM OLD.id_proof_last4) THEN
      RAISE EXCEPTION 'the ID shown at the release is not the one of the request' USING ERRCODE = 'HIS34';
    END IF;
    NEW.released_at := now();
  ELSE
    RAISE EXCEPTION 'a release moves REQUESTED to APPROVED, REFUSED or CANCELLED, and APPROVED to RELEASED' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION record_release_guard() FROM PUBLIC;
CREATE TRIGGER record_release_guard BEFORE INSERT OR UPDATE ON record_release FOR EACH ROW EXECUTE FUNCTION record_release_guard();

-- A stay of a release: while the request is REQUESTED, an ENDED stay of the patient's family, documents that exist for its end, and the medical superintendent's decision
-- when the stay is medico-legal.
CREATE FUNCTION record_release_item_guard() RETURNS trigger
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
  SELECT r.status, r.patient_id, r.needs_ms, r.requested_by_staff_id INTO rel FROM public.record_release r WHERE r.id = NEW.release_id FOR SHARE;
  IF acting IS NULL OR NOT FOUND OR rel.status <> 'REQUESTED' OR rel.requested_by_staff_id <> acting THEN
    RAISE EXCEPTION 'the stays of a release are added by the officer who makes the request, while it is requested' USING ERRCODE = 'HIS34';
  END IF;
  SELECT a.patient_id, a.status::text AS status, e.kind::text AS kind INTO st FROM public.admission a JOIN public.admission_end e ON e.admission_id = a.id WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR st.status <> 'ENDED' OR NOT (st.patient_id = ANY (public.patient_family_ids(rel.patient_id))) THEN
    RAISE EXCEPTION 'a release is for ended stays of the patient' USING ERRCODE = 'HIS34';
  END IF;
  IF (('DEATH_CERTIFICATE_COPY' = ANY (NEW.documents)) AND st.kind <> 'DEATH') OR (('REFERRAL_LETTER' = ANY (NEW.documents)) AND st.kind <> 'REFERRED')
     OR (('LAMA_FORM' = ANY (NEW.documents)) AND st.kind <> 'LAMA')
     OR cardinality(NEW.documents) <> cardinality(ARRAY(SELECT DISTINCT d FROM unnest(NEW.documents) d)) THEN
    RAISE EXCEPTION 'those documents do not exist for this stay, or one is listed twice' USING ERRCODE = 'HIS34';
  END IF;
  IF public.records_stay_medico_legal(NEW.admission_id) AND NOT rel.needs_ms THEN
    RAISE EXCEPTION 'a medico-legal stay is released only on the decision of the medical superintendent' USING ERRCODE = 'HIS34';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION record_release_item_guard() FROM PUBLIC;
CREATE TRIGGER record_release_item_guard BEFORE INSERT OR UPDATE ON record_release_item FOR EACH ROW EXECUTE FUNCTION record_release_item_guard();

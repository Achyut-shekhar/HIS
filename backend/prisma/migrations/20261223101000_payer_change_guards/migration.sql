-- Slice 27 (E2): the payer of an admission changes before its first charge, through an approved payer change. admission_guard and encounter_guard are re-created from
-- their latest definitions (20261220221000_discharge_departure): the payer columns (price_list_id, payer_kind, panel_reference) leave their frozen tuples and may change
-- only through ip_payer_change_check, which takes the encounter row FOR UPDATE (a charge insert holds a key share lock on it, so a charge posted by another
-- transaction either commits first and is seen, or waits for the change), refuses once a charge, a charge exception or a bill exists, and needs an APPROVED
-- ip_payer_change of this admission decided in this transaction. A deferred check says the admission and its encounter agree on the payer at commit.

GRANT UPDATE (price_list_id, payer_kind, panel_reference) ON admission TO his_app;
GRANT UPDATE (price_list_id, payer_kind, panel_reference) ON encounter TO his_app;

CREATE FUNCTION ip_payer_change_check(p_admission uuid, p_to uuid, p_kind text, p_ref text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  pl record;
BEGIN
  SELECT a.encounter_id, a.status::text AS status INTO adm FROM public.admission a WHERE a.id = p_admission;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a payer change is of an admission' USING ERRCODE = 'HIS35';
  END IF;
  PERFORM 1 FROM public.encounter e WHERE e.id = adm.encounter_id FOR UPDATE;
  IF adm.status NOT IN ('STARTED', 'ALLOTTED', 'IN_WARD') THEN
    RAISE EXCEPTION 'the payer changes only while the admission is not ended' USING ERRCODE = 'HIS35';
  END IF;
  IF EXISTS (SELECT 1 FROM public.charge c WHERE c.encounter_id = adm.encounter_id)
     OR EXISTS (SELECT 1 FROM public.charge_exception x WHERE x.encounter_id = adm.encounter_id)
     OR EXISTS (SELECT 1 FROM public.ip_bill b WHERE b.admission_id = p_admission) THEN
    RAISE EXCEPTION 'the payer of an admission cannot change once a charge, a charge exception or a bill exists' USING ERRCODE = 'HIS35';
  END IF;
  SELECT p.payer_type::text AS payer_type, p.active INTO pl FROM public.price_list p WHERE p.id = p_to;
  IF NOT FOUND OR NOT pl.active OR ((p_kind = 'CASH') <> (pl.payer_type = 'CASH')) OR ((p_kind = 'PANEL') <> (p_ref IS NOT NULL)) THEN
    RAISE EXCEPTION 'the new payer is an active price list of the kind the admission says' USING ERRCODE = 'HIS35';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ip_payer_change c WHERE c.admission_id = p_admission AND c.to_price_list_id = p_to AND c.status = 'APPROVED' AND c.decided_at = now()) THEN
    RAISE EXCEPTION 'the payer of an admission changes by an approved payer change' USING ERRCODE = 'HIS35';
  END IF;
END $$;
REVOKE ALL ON FUNCTION ip_payer_change_check(uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_payer_change_check(uuid, uuid, text, text) TO his_app;

CREATE OR REPLACE FUNCTION public.admission_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  rq record;
  enc record;
  fy_start integer;
  label text;
  issued bigint;
  expected_no text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT q.status, q.patient_id, q.ward_type, q.urgency, e.type AS source_type INTO rq
      FROM public.admission_request q JOIN public.encounter e ON e.id = q.source_encounter_id WHERE q.id = NEW.admission_request_id;
    IF NOT FOUND OR rq.status <> 'REQUESTED' OR rq.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'an admission is started from a waiting request of the same patient (admission_not_startable)' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.requested_ward_type <> rq.ward_type OR NEW.urgency <> rq.urgency OR NEW.is_emergency IS DISTINCT FROM (rq.source_type = 'EMERGENCY') THEN
      RAISE EXCEPTION 'an admission repeats its request''s ward type, urgency and origin' USING ERRCODE = 'HIS23';
    END IF;
    SELECT e.type, e.status, e.patient_id, e.department_id, e.doctor_staff_id, e.payer_kind, e.price_list_id, e.panel_reference INTO enc
      FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF NOT FOUND OR enc.type <> 'IPD' OR enc.status <> 'WAITING' OR enc.patient_id <> NEW.patient_id OR enc.department_id <> NEW.department_id
       OR enc.doctor_staff_id <> NEW.consultant_staff_id OR enc.payer_kind <> NEW.payer_kind OR enc.price_list_id <> NEW.price_list_id
       OR enc.panel_reference IS DISTINCT FROM NEW.panel_reference THEN
      RAISE EXCEPTION 'an admission has a new inpatient encounter of its patient, department, consultant and payer' USING ERRCODE = 'HIS23';
    END IF;
    IF EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'MERGED') THEN
      RAISE EXCEPTION 'a merged record takes no new admission' USING ERRCODE = 'HIS22';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.staff st WHERE st.id = NEW.consultant_staff_id AND st.status IN ('ACTIVE', 'NOTICE') AND st.department_id = NEW.department_id) THEN
      RAISE EXCEPTION 'the consultant is serving staff of the department' USING ERRCODE = 'HIS23';
    END IF;
    IF EXISTS (SELECT 1 FROM public.admission a WHERE a.patient_id = ANY(public.patient_family_ids(NEW.patient_id)) AND a.status NOT IN ('CANCELLED', 'ENDED')) THEN
      RAISE EXCEPTION 'this patient already has an admission in progress (admission_live_exists)' USING ERRCODE = 'HIS23';
    END IF;
    fy_start := extract(year FROM public.hospital_today())::integer - CASE WHEN extract(month FROM public.hospital_today()) < 4 THEN 1 ELSE 0 END;
    label := lpad((fy_start % 100)::text, 2, '0') || lpad(((fy_start + 1) % 100)::text, 2, '0');
    SELECT c.last_value INTO issued FROM public.number_series_counter c WHERE c.series = 'inpatient.admission' AND c.period = label;
    expected_no := 'IP-' || label || '-' || (CASE WHEN issued < 1000000 THEN lpad(issued::text, 6, '0') ELSE issued::text END);
    IF expected_no IS NULL OR NEW.admission_no <> expected_no THEN
      RAISE EXCEPTION 'an admission''s number is the one its year''s counter handed out' USING ERRCODE = 'HIS23';
    END IF;
    NEW.status := 'STARTED';
    NEW.version := 0;
    NEW.started_at := now();
    NEW.allotted_at := NULL;
    NEW.ward_arrived_at := NULL;
    NEW.cancelled_at := NULL;
    NEW.cancel_reason := NULL;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.admission_no, NEW.admission_request_id, NEW.patient_id, NEW.encounter_id, NEW.department_id, NEW.consultant_staff_id,
      NEW.is_emergency, NEW.requested_ward_type, NEW.urgency, NEW.started_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.admission_no, OLD.admission_request_id, OLD.patient_id, OLD.encounter_id, OLD.department_id, OLD.consultant_staff_id,
      OLD.is_emergency, OLD.requested_ward_type, OLD.urgency, OLD.started_at, OLD.created_at) THEN
    RAISE EXCEPTION 'what an admission is never changes' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of an admission moves its version by one' USING ERRCODE = 'HIS23';
  END IF;
  NEW.allotted_at := OLD.allotted_at;
  NEW.ward_arrived_at := OLD.ward_arrived_at;
  NEW.cancelled_at := OLD.cancelled_at;
  -- Slice 27 (E2): the payer (price list, payer kind, panel reference) changes only by an approved payer change, before the first charge (HIS35).
  IF (NEW.price_list_id, NEW.payer_kind, NEW.panel_reference) IS DISTINCT FROM (OLD.price_list_id, OLD.payer_kind, OLD.panel_reference) THEN
    IF NEW.status IS DISTINCT FROM OLD.status OR NEW.cancel_reason IS DISTINCT FROM OLD.cancel_reason THEN
      RAISE EXCEPTION 'a change of payer changes nothing else of the admission' USING ERRCODE = 'HIS35';
    END IF;
    PERFORM public.ip_payer_change_check(OLD.id, NEW.price_list_id, NEW.payer_kind::text, NEW.panel_reference);
    RETURN NEW;
  END IF;
  IF OLD.status = 'STARTED' AND NEW.status = 'ALLOTTED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = OLD.id AND s.ended_at IS NULL AND s.voided_at IS NULL AND s.started_at = now()) THEN
      RAISE EXCEPTION 'a bed is allotted in the transaction that starts its stay' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'an allotment changes only the status' USING ERRCODE = 'HIS23';
    END IF;
    NEW.allotted_at := now();
  ELSIF OLD.status = 'ALLOTTED' AND NEW.status = 'STARTED' THEN
    IF EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = OLD.id AND s.ended_at IS NULL AND s.voided_at IS NULL)
       OR NOT EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = OLD.id AND s.voided_at = now()) THEN
      RAISE EXCEPTION 'an allotment is undone in the transaction that voids its stay' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'an undone allotment changes only the status' USING ERRCODE = 'HIS23';
    END IF;
    NEW.allotted_at := NULL;
  ELSIF OLD.status = 'ALLOTTED' AND NEW.status = 'IN_WARD' THEN
    IF NOT EXISTS (SELECT 1 FROM public.nursing_assessment n WHERE n.admission_id = OLD.id AND n.identity_checked) THEN
      RAISE EXCEPTION 'the ward receives a patient with the initial assessment and the band checked' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'receiving the patient changes only the status' USING ERRCODE = 'HIS23';
    END IF;
    NEW.ward_arrived_at := now();
  ELSIF OLD.status IN ('STARTED', 'ALLOTTED') AND NEW.status = 'CANCELLED' THEN
    IF NEW.cancel_reason IS NULL THEN
      RAISE EXCEPTION 'a cancelled admission has a reason' USING ERRCODE = 'HIS23';
    END IF;
    IF EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = OLD.id AND s.ended_at IS NULL AND s.voided_at IS NULL) THEN
      RAISE EXCEPTION 'an admission is cancelled once its stay is voided' USING ERRCODE = 'HIS23';
    END IF;
    NEW.cancelled_at := now();
  ELSIF OLD.status = 'IN_WARD' AND NEW.status = 'ENDED' THEN
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'ending the stay changes only the status' USING ERRCODE = 'HIS32';
    END IF;
    IF EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = OLD.id AND s.ended_at IS NULL AND s.voided_at IS NULL)
       OR NOT EXISTS (SELECT 1 FROM public.admission_end e WHERE e.admission_id = OLD.id AND e.ended_at = now()) THEN
      RAISE EXCEPTION 'an admission ends in the transaction that ends its stay and writes its end record' USING ERRCODE = 'HIS32';
    END IF;
  ELSE
    RAISE EXCEPTION 'this change of an admission is not allowed' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.status <> 'CANCELLED' THEN
    NEW.cancel_reason := NULL;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.encounter_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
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
    IF NEW.type = 'EMERGENCY' AND (NEW.status <> 'WAITING' OR NEW.token_no IS NOT NULL OR NEW.doctor_staff_id IS NOT NULL OR NEW.referral_id IS NOT NULL) THEN
      RAISE EXCEPTION 'a new emergency case is WAITING, with no token, no doctor and no referral' USING ERRCODE = 'HIS21';
    END IF;
    IF NEW.type = 'IPD' AND (NEW.status <> 'WAITING' OR NEW.token_no IS NOT NULL OR NEW.referral_id IS NOT NULL) THEN
      RAISE EXCEPTION 'a new inpatient encounter is WAITING, with no token and no referral' USING ERRCODE = 'HIS23';
    END IF;
    NEW.version := 0;
    NEW.token_issued_at := CASE WHEN NEW.status = 'WAITING' AND NEW.type = 'OPD' THEN now() END;
    NEW.called_at := NULL;
    NEW.completed_at := NULL;
    NEW.cancelled_at := NULL;
    IF EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'MERGED') THEN
      RAISE EXCEPTION 'a merged record takes no new visit (it is read through its survivor)' USING ERRCODE = 'HIS22';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'a visit is for an active patient record (a merged one is read through its survivor)' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.department d WHERE d.id = NEW.department_id AND d.active) THEN
      RAISE EXCEPTION 'a visit is to an active department' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.billable_service s
                    WHERE s.id = NEW.consultation_service_id AND s.active AND s.category = 'CONSULTATION'
                      AND (s.department_id = NEW.department_id OR NEW.type = 'IPD')) THEN
      RAISE EXCEPTION 'a visit''s consultation is an active consultation of its department' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.type IN ('OPD', 'IPD') AND NOT EXISTS (SELECT 1 FROM public.staff st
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
                      WHERE r.id = NEW.referral_id AND r.status = 'OPEN' AND r.patient_id = ANY(public.patient_family_ids(NEW.patient_id))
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

  IF (NEW.id, NEW.visit_no, NEW.type, NEW.patient_id, NEW.department_id, NEW.consultation_service_id,
      NEW.visit_type, NEW.service_date, NEW.referral_id)
     IS DISTINCT FROM
     (OLD.id, OLD.visit_no, OLD.type, OLD.patient_id, OLD.department_id, OLD.consultation_service_id,
      OLD.visit_type, OLD.service_date, OLD.referral_id)
     OR (NEW.type IN ('OPD', 'IPD') AND NEW.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id) THEN
    RAISE EXCEPTION 'what a visit is never changes' USING ERRCODE = 'HIS11';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a visit moves its version by one' USING ERRCODE = 'HIS11';
  END IF;
  -- Slice 27: only an inpatient encounter changes payer, and only through an approved payer change (HIS35).
  IF (NEW.payer_kind, NEW.price_list_id, NEW.panel_reference) IS DISTINCT FROM (OLD.payer_kind, OLD.price_list_id, OLD.panel_reference) AND NEW.type <> 'IPD' THEN
    RAISE EXCEPTION 'what a visit is never changes' USING ERRCODE = 'HIS11';
  END IF;
  NEW.token_issued_at := OLD.token_issued_at;
  NEW.called_at := OLD.called_at;
  NEW.completed_at := OLD.completed_at;
  NEW.cancelled_at := OLD.cancelled_at;
  NEW.not_seen_at := OLD.not_seen_at;

  IF NEW.type = 'EMERGENCY' THEN
    IF NEW.token_no IS NOT NULL OR NEW.cancel_reason IS NOT NULL OR NEW.status NOT IN ('WAITING', 'IN_CONSULTATION', 'COMPLETED') THEN
      RAISE EXCEPTION 'an emergency case has no token and is never cancelled or closed as not seen' USING ERRCODE = 'HIS21';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ed_case c WHERE c.encounter_id = OLD.id AND c.departed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'the emergency case has been handed over: nothing about it changes' USING ERRCODE = 'HIS21';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF NEW.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id THEN
      IF NEW.doctor_staff_id IS NULL OR acting_staff IS DISTINCT FROM NEW.doctor_staff_id OR NOT EXISTS (
           SELECT 1 FROM public.ed_doctor_assignment a JOIN public.ed_case c ON c.id = a.ed_case_id
            WHERE c.encounter_id = OLD.id AND a.doctor_staff_id = NEW.doctor_staff_id AND a.previous_staff_id IS NOT DISTINCT FROM OLD.doctor_staff_id
              AND a.assigned_at = now()) THEN
        RAISE EXCEPTION 'a case changes doctor only when that doctor takes it (the assignment is written in the same transaction)' USING ERRCODE = 'HIS21';
      END IF;
    END IF;
    IF OLD.status = 'WAITING' AND NEW.status = 'IN_CONSULTATION' THEN
      IF OLD.doctor_staff_id IS NOT NULL OR NEW.doctor_staff_id IS NULL THEN
        RAISE EXCEPTION 'a waiting case is taken by a doctor' USING ERRCODE = 'HIS21';
      END IF;
      NEW.called_at := now();
    ELSIF OLD.status = 'IN_CONSULTATION' AND NEW.status = 'IN_CONSULTATION' THEN
      IF NEW.doctor_staff_id IS NOT DISTINCT FROM OLD.doctor_staff_id THEN
        RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS21';
      END IF;
    ELSIF OLD.status = 'IN_CONSULTATION' AND NEW.status = 'COMPLETED' THEN
      IF NEW.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id OR acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
        RAISE EXCEPTION 'only the case''s doctor finishes it' USING ERRCODE = 'HIS21';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.consultation_note n WHERE n.encounter_id = OLD.id AND n.current_version >= 1) THEN
        RAISE EXCEPTION 'a case cannot be finished without a signed consultation note' USING ERRCODE = 'HIS21';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.ed_case c JOIN public.ed_disposition d ON d.ed_case_id = c.id WHERE c.encounter_id = OLD.id) THEN
        RAISE EXCEPTION 'a case cannot be finished without its disposition' USING ERRCODE = 'HIS21';
      END IF;
      NEW.completed_at := now();
    ELSE
      RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS21';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.type = 'IPD' THEN
    -- An inpatient encounter follows its admission (admission_consistent checks the pair at commit): WAITING while the admission is
    -- started or has a bed, IN_CONSULTATION once the ward received the patient, CANCELLED with a cancelled admission. No token, no
    -- fee, no doctor call-in, and a deposit receipt does not stop the cancel (the deposit is refunded).
    IF NEW.token_no IS NOT NULL OR NEW.referral_id IS NOT NULL OR NEW.not_seen_reason IS NOT NULL THEN
      RAISE EXCEPTION 'an inpatient encounter has no token, referral or not-seen close' USING ERRCODE = 'HIS23';
    END IF;
    IF (NEW.payer_kind, NEW.price_list_id, NEW.panel_reference) IS DISTINCT FROM (OLD.payer_kind, OLD.price_list_id, OLD.panel_reference) THEN
      IF NEW.status IS DISTINCT FROM OLD.status OR NEW.cancel_reason IS DISTINCT FROM OLD.cancel_reason THEN
        RAISE EXCEPTION 'a change of payer changes nothing else of the visit' USING ERRCODE = 'HIS35';
      END IF;
      PERFORM public.ip_payer_change_check((SELECT a.id FROM public.admission a WHERE a.encounter_id = OLD.id), NEW.price_list_id, NEW.payer_kind::text, NEW.panel_reference);
      RETURN NEW;
    END IF;
    IF OLD.status = 'WAITING' AND NEW.status = 'IN_CONSULTATION' THEN
      IF NEW.cancel_reason IS NOT NULL THEN
        RAISE EXCEPTION 'the ward receives the patient: nothing else changes' USING ERRCODE = 'HIS23';
      END IF;
      NEW.called_at := now();
    ELSIF OLD.status = 'WAITING' AND NEW.status = 'CANCELLED' THEN
      IF NEW.cancel_reason IS NULL THEN
        RAISE EXCEPTION 'a cancelled admission has a reason' USING ERRCODE = 'HIS23';
      END IF;
      NEW.cancelled_at := now();
    ELSIF OLD.status = 'IN_CONSULTATION' AND NEW.status = 'COMPLETED' THEN
      IF NEW.cancel_reason IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.admission a WHERE a.encounter_id = OLD.id AND a.status = 'ENDED') THEN
        RAISE EXCEPTION 'an inpatient encounter is completed when its admission ends' USING ERRCODE = 'HIS32';
      END IF;
      NEW.completed_at := now();
    ELSE
      RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS23';
    END IF;
    RETURN NEW;
  END IF;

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
END $function$;

-- At commit: the admission and its encounter name the same payer (the two rows change in one transaction).
CREATE FUNCTION admission_payer_agrees() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm_id uuid := (to_jsonb(NEW) ->> CASE TG_TABLE_NAME WHEN 'admission' THEN 'id' ELSE 'admission_id' END)::uuid;
BEGIN
  IF TG_TABLE_NAME = 'encounter' THEN
    SELECT a.id INTO adm_id FROM public.admission a WHERE a.encounter_id = NEW.id;
    IF adm_id IS NULL THEN
      RETURN NULL;
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.admission a JOIN public.encounter e ON e.id = a.encounter_id
                  WHERE a.id = adm_id AND e.price_list_id = a.price_list_id AND e.payer_kind = a.payer_kind AND e.panel_reference IS NOT DISTINCT FROM a.panel_reference) THEN
    RAISE EXCEPTION 'an admission and its encounter have the same payer' USING ERRCODE = 'HIS35';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION admission_payer_agrees() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER admission_payer_agrees AFTER UPDATE ON admission DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION admission_payer_agrees();
CREATE CONSTRAINT TRIGGER admission_payer_agrees AFTER UPDATE ON encounter DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.type = 'IPD') EXECUTE FUNCTION admission_payer_agrees();

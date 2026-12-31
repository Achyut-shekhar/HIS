-- Slice 35 verifier fix FC-V1: the patient login never locks a row that staff writes wait on. his_feedback_submit numbered its complaints from the shared 'quality.complaint' counter, so
-- a transaction left open by the patient login after a submit held that counter row and every staff complaint answered 503. Online complaints now take their own counter,
-- 'quality.complaint.online', and a number of the form CP-<FY>-P<6 digits>; staff complaints and paper forms keep 'quality.complaint' and CP-<FY>-<6 digits>.
-- The cost: a second number form. Each function starts from its latest definition (20261231230000).

DO $$
DECLARE d text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO d FROM pg_constraint WHERE conrelid = 'public.qa_complaint'::regclass AND conname = 'qa_complaint_shape';
  IF d IS NULL OR position('^CP-[0-9]{4}-[0-9]{6,}$' IN d) = 0 THEN RAISE EXCEPTION 'qa_complaint_shape not as expected'; END IF;
  d := replace(d, '^CP-[0-9]{4}-[0-9]{6,}$', '^CP-[0-9]{4}-P?[0-9]{6,}$');
  ALTER TABLE public.qa_complaint DROP CONSTRAINT qa_complaint_shape;
  EXECUTE 'ALTER TABLE public.qa_complaint ADD CONSTRAINT qa_complaint_shape ' || d;
END $$;

CREATE OR REPLACE FUNCTION qa_complaint_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  actor uuid := public.his_user_staff_id(public.his_current_user_id());
  today date := public.hospital_today();
  common text[] := ARRAY['version', 'updated_at', 'updated_by_id'];
  allowed text[];
  manage boolean;
  head boolean;
  resp RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a complaint is never deleted' USING ERRCODE = 'HIS43'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN' OR NEW.version <> 0 THEN RAISE EXCEPTION 'a complaint is opened as OPEN' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.received_on > today THEN RAISE EXCEPTION 'a complaint cannot be received in the future' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.received_on < today - 30 THEN RAISE EXCEPTION 'a complaint is received at most 30 days back' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.reply_due_on <> NEW.received_on + 7 THEN RAISE EXCEPTION 'a complaint is opened with its reply due 7 days after it was received' USING ERRCODE = 'HIS43'; END IF;
    -- An online complaint (the patient page, his_patient) is numbered from its own counter, CP-<FY>-P<6 digits>, so that the patient login never locks the row staff complaints wait on.
    IF NEW.number IS DISTINCT FROM (SELECT 'CP-' || c.period || '-' || CASE WHEN NEW.received_via = 'ONLINE_FORM' THEN 'P' ELSE '' END
                                           || CASE WHEN c.last_value < 1000000 THEN lpad(c.last_value::text, 6, '0') ELSE c.last_value::text END
                                      FROM public.number_series_counter c
                                     WHERE c.series = CASE WHEN NEW.received_via = 'ONLINE_FORM' THEN 'quality.complaint.online' ELSE 'quality.complaint' END
                                       AND c.period = public.his_financial_year_label(today)) THEN
      RAISE EXCEPTION 'a complaint carries the number the counter stands at in this transaction' USING ERRCODE = 'HIS43';
    END IF;
    IF NEW.response_id IS NOT NULL THEN
      SELECT r.channel, r.encounter_id, r.admission_id, r.patient_id, r.department_id, r.wants_contact, r.overall INTO resp FROM public.qa_feedback_response r WHERE r.id = NEW.response_id;
      IF NOT FOUND OR NEW.department_id <> resp.department_id OR NEW.patient_id IS DISTINCT FROM resp.patient_id OR NEW.encounter_id IS DISTINCT FROM resp.encounter_id
         OR NEW.admission_id IS DISTINCT FROM resp.admission_id OR NEW.wants_contact <> resp.wants_contact OR NEW.category <> 'OTHER' THEN
        RAISE EXCEPTION 'a complaint from a response says what the response says' USING ERRCODE = 'HIS43';
      END IF;
      IF NEW.source = 'LOW_SCORE' AND resp.overall > 2 THEN RAISE EXCEPTION 'a low-score complaint comes from a score of 1 or 2' USING ERRCODE = 'HIS43'; END IF;
      IF uid = '7c1e9a42-3b8d-4f65-a0d7-5e2b6c9f1a38'::uuid THEN
        IF resp.channel <> 'ONLINE' OR NEW.received_via <> 'ONLINE_FORM' OR NEW.recorded_by_staff_id IS NOT NULL THEN RAISE EXCEPTION 'the patient page opens complaints from its own online responses' USING ERRCODE = 'HIS43'; END IF;
      ELSE
        IF actor IS NULL OR resp.channel <> 'PAPER' OR NEW.received_via <> 'PAPER_FORM' OR NEW.recorded_by_staff_id IS DISTINCT FROM actor THEN
          RAISE EXCEPTION 'a complaint from a paper form is opened by the member of staff who entered it' USING ERRCODE = 'HIS43';
        END IF;
      END IF;
    ELSIF actor IS NULL OR NEW.recorded_by_staff_id IS DISTINCT FROM actor THEN
      RAISE EXCEPTION 'a recorded complaint is written by the signed-in member of staff' USING ERRCODE = 'HIS43';
    END IF;
    RETURN NEW;
  END IF;
  -- Update: what was received never changes, and nothing changes after CLOSED or WITHDRAWN.
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'department_id', 'reply_due_on', 'replied_at', 'replied_by_staff_id', 'reply_method', 'reply_text', 'closed_at', 'closed_by_staff_id', 'outcome', 'close_note',
                            'withdrawn_at', 'withdrawn_by_staff_id', 'withdrawn_reason', 'updated_at', 'updated_by_id'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status', 'version', 'department_id', 'reply_due_on', 'replied_at', 'replied_by_staff_id', 'reply_method', 'reply_text', 'closed_at', 'closed_by_staff_id', 'outcome', 'close_note',
                            'withdrawn_at', 'withdrawn_by_staff_id', 'withdrawn_reason', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'what was received never changes' USING ERRCODE = 'HIS43';
  END IF;
  IF OLD.status IN ('CLOSED', 'WITHDRAWN') THEN RAISE EXCEPTION 'a closed or withdrawn complaint does not change' USING ERRCODE = 'HIS43'; END IF;
  IF NEW.version <> OLD.version + 1 THEN RAISE EXCEPTION 'each change of a complaint moves its version by one' USING ERRCODE = 'HIS43'; END IF;
  IF actor IS NULL THEN RAISE EXCEPTION 'a complaint is changed by a signed-in member of staff' USING ERRCODE = 'HIS43'; END IF;
  manage := public.ipd_pharmacist_may(uid, 'quality.complaint.manage');
  head := public.ipd_pharmacist_may(uid, 'quality.complaint.handle')
          AND EXISTS (SELECT 1 FROM public.staff s WHERE s.id = actor AND s.department_id = OLD.department_id);
  IF OLD.status = 'OPEN' AND NEW.status = 'OPEN' THEN
    allowed := common || ARRAY['department_id', 'reply_due_on'];
    IF NOT manage THEN RAISE EXCEPTION 'a complaint is reassigned and its due date changed by a manager' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.department_id IS NOT DISTINCT FROM OLD.department_id AND NEW.reply_due_on IS NOT DISTINCT FROM OLD.reply_due_on THEN
      RAISE EXCEPTION 'this change of a complaint is not allowed' USING ERRCODE = 'HIS43';
    END IF;
    IF NEW.reply_due_on < OLD.received_on OR NEW.reply_due_on > OLD.received_on + 30 THEN RAISE EXCEPTION 'the reply is due from the day received to 30 days after' USING ERRCODE = 'HIS43'; END IF;
  ELSIF OLD.status = 'OPEN' AND NEW.status = 'REPLIED' THEN
    allowed := common || ARRAY['status', 'replied_at', 'replied_by_staff_id', 'reply_method', 'reply_text'];
    IF NOT (manage OR head) THEN RAISE EXCEPTION 'a complaint is replied to by a head of its department or a manager' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.replied_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a reply is recorded by the signed-in person' USING ERRCODE = 'HIS43'; END IF;
    NEW.replied_at := now();
  ELSIF OLD.status IN ('OPEN', 'REPLIED') AND NEW.status = 'CLOSED' THEN
    allowed := common || ARRAY['status', 'closed_at', 'closed_by_staff_id', 'outcome', 'close_note'];
    IF NOT (manage OR head) THEN RAISE EXCEPTION 'a complaint is closed by a head of its department or a manager' USING ERRCODE = 'HIS43'; END IF;
    IF OLD.status = 'OPEN' AND OLD.wants_contact THEN RAISE EXCEPTION 'reply to the patient before closing' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.closed_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a complaint is closed by the signed-in person' USING ERRCODE = 'HIS43'; END IF;
    NEW.closed_at := now();
  ELSIF OLD.status IN ('OPEN', 'REPLIED') AND NEW.status = 'WITHDRAWN' THEN
    allowed := common || ARRAY['status', 'withdrawn_at', 'withdrawn_by_staff_id', 'withdrawn_reason'];
    IF NOT manage THEN RAISE EXCEPTION 'a complaint is withdrawn by a manager' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.withdrawn_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a complaint is withdrawn by the signed-in person' USING ERRCODE = 'HIS43'; END IF;
    NEW.withdrawn_at := now();
  ELSE
    RAISE EXCEPTION 'this change of a complaint is not allowed' USING ERRCODE = 'HIS43';
  END IF;
  IF (to_jsonb(NEW) - allowed) IS DISTINCT FROM (to_jsonb(OLD) - allowed) THEN RAISE EXCEPTION 'this change of a complaint changes more than the step allows' USING ERRCODE = 'HIS43'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION his_feedback_submit(p_token_hash bytea, p_answers jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  patient_uid constant uuid := '7c1e9a42-3b8d-4f65-a0d7-5e2b6c9f1a38';
  today date := public.hospital_today();
  old_uid text := current_setting('app.user_id', true);
  asp jsonb := coalesce(p_answers -> 'aspects', '{}'::jsonb);
  c jsonb := p_answers -> 'comment';
  ct jsonb := p_answers -> 'complaintText';
  ticked boolean;
  wants boolean;
  overall int;
  comment_text text;
  lnk RECORD;
  allowed_aspects text[];
  k text;
  v jsonb;
  resp_id uuid;
  cpl_text text;
  cpl_source text;
  label text;
  n bigint;
  num text := NULL;
  cpl_id uuid;
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN RAISE EXCEPTION 'feedback_link_not_found' USING ERRCODE = 'HIS43'; END IF;
  -- The answers, strictly (shared/src/feedback-rules.js and contracts/feedback.js): only the known keys, whole scores 1 to 5, clean text of the right length.
  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_answers) q WHERE q <> ALL (ARRAY['overall', 'aspects', 'comment', 'wantsContact', 'complaint', 'complaintText'])) THEN
    RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43';
  END IF;
  IF jsonb_typeof(p_answers -> 'overall') IS DISTINCT FROM 'number' OR (p_answers ->> 'overall') !~ '^[1-5]$' THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  overall := (p_answers ->> 'overall')::int;
  IF jsonb_typeof(asp) <> 'object' THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(asp) LOOP
    IF k <> ALL (ARRAY['doctorCare', 'waitingTime', 'frontDesk', 'cleanliness', 'nursingCare', 'food', 'billingDischarge']) OR jsonb_typeof(v) IS DISTINCT FROM 'number' OR (asp ->> k) !~ '^[1-5]$' THEN
      RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43';
    END IF;
  END LOOP;
  IF c IS NOT NULL AND jsonb_typeof(c) NOT IN ('null', 'string') THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  comment_text := CASE WHEN c IS NULL OR jsonb_typeof(c) = 'null' THEN NULL ELSE p_answers ->> 'comment' END;
  IF comment_text IS NOT NULL AND NOT (public.his_is_clean_text(comment_text) AND char_length(comment_text) <= 1000) THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  IF (p_answers -> 'wantsContact') IS NOT NULL AND jsonb_typeof(p_answers -> 'wantsContact') <> 'boolean' THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  IF (p_answers -> 'complaint') IS NOT NULL AND jsonb_typeof(p_answers -> 'complaint') <> 'boolean' THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  wants := coalesce((p_answers ->> 'wantsContact')::boolean, false);
  ticked := coalesce((p_answers ->> 'complaint')::boolean, false);
  IF ct IS NOT NULL AND jsonb_typeof(ct) NOT IN ('null', 'string') THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  cpl_text := CASE WHEN ct IS NULL OR jsonb_typeof(ct) = 'null' THEN NULL ELSE p_answers ->> 'complaintText' END;
  IF ticked THEN
    IF cpl_text IS NULL OR NOT (public.his_is_clean_text(cpl_text) AND char_length(cpl_text) BETWEEN 10 AND 2000) THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  ELSIF cpl_text IS NOT NULL THEN
    RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43';
  END IF;

  -- The link, locked: a second submit of the same link waits here and then finds it used.
  SELECT l.id, l.status, l.kind, l.encounter_id, l.admission_id, l.patient_id, l.department_id, l.doctor_staff_id, l.service_date, l.expires_on INTO lnk
    FROM public.qa_feedback_link l WHERE l.token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR lnk.status = 'VOID' THEN RAISE EXCEPTION 'feedback_link_not_found' USING ERRCODE = 'HIS43'; END IF;
  IF lnk.status = 'USED' THEN RAISE EXCEPTION 'feedback_already_answered' USING ERRCODE = 'HIS43'; END IF;
  IF today > lnk.expires_on THEN RAISE EXCEPTION 'feedback_link_expired' USING ERRCODE = 'HIS43'; END IF;
  allowed_aspects := CASE lnk.kind
    WHEN 'OPD_VISIT' THEN ARRAY['doctorCare', 'waitingTime', 'frontDesk', 'cleanliness']
    ELSE ARRAY['doctorCare', 'nursingCare', 'food', 'cleanliness', 'billingDischarge']
  END;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(asp) q WHERE q <> ALL (allowed_aspects)) THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;

  PERFORM set_config('app.user_id', patient_uid::text, true);
  INSERT INTO public.qa_feedback_response (link_id, kind, encounter_id, admission_id, patient_id, department_id, doctor_staff_id, service_date, channel, overall,
                                           doctor_care, waiting_time, front_desk, cleanliness, nursing_care, food, billing_discharge, comment, wants_contact, received_on)
  VALUES (lnk.id, lnk.kind, lnk.encounter_id, lnk.admission_id, lnk.patient_id, lnk.department_id, lnk.doctor_staff_id, lnk.service_date, 'ONLINE', overall,
          (asp ->> 'doctorCare')::smallint, (asp ->> 'waitingTime')::smallint, (asp ->> 'frontDesk')::smallint, (asp ->> 'cleanliness')::smallint,
          (asp ->> 'nursingCare')::smallint, (asp ->> 'food')::smallint, (asp ->> 'billingDischarge')::smallint, comment_text, wants, today)
  RETURNING id INTO resp_id;

  -- The complaint a response opens (FC8, FC9): the patient's own words when they ticked the box, else a score of 1 or 2 with the comment (or "No comment was given").
  IF ticked THEN
    cpl_source := 'PATIENT_FORM';
  ELSIF overall <= 2 THEN
    cpl_source := 'LOW_SCORE';
    cpl_text := coalesce(comment_text, 'No comment was given');
  END IF;
  IF cpl_source IS NOT NULL THEN
    label := public.his_financial_year_label(today);
    INSERT INTO public.number_series_counter (series, period, last_value) VALUES ('quality.complaint.online', label, 1)
    ON CONFLICT (series, period) DO UPDATE SET last_value = number_series_counter.last_value + 1
    RETURNING last_value INTO n;
    num := 'CP-' || label || '-P' || CASE WHEN n < 1000000 THEN lpad(n::text, 6, '0') ELSE n::text END;
    INSERT INTO public.qa_complaint (number, source, received_via, department_id, patient_id, encounter_id, admission_id, response_id, category, text, wants_contact, received_on, reply_due_on)
    VALUES (num, cpl_source, 'ONLINE_FORM', lnk.department_id, lnk.patient_id, lnk.encounter_id, lnk.admission_id, resp_id, 'OTHER', cpl_text, wants, today, today + 7)
    RETURNING id INTO cpl_id;
    INSERT INTO public.qa_complaint_event (complaint_id, kind, by_staff_id) VALUES (cpl_id, 'RECEIVED', NULL);
  END IF;
  UPDATE public.qa_feedback_link SET status = 'USED' WHERE id = lnk.id;
  PERFORM set_config('app.user_id', coalesce(old_uid, ''), true);
  RETURN num;
END $$;

-- Reports never read the online complaint counter either (as with 'quality.complaint').
CREATE OR REPLACE VIEW report_audit_event WITH (security_barrier = true) AS
  SELECT id, occurred_at, table_name, row_id, action, user_id, request_id, changed_fields, row_digest
    FROM audit_event
   WHERE table_name NOT IN ('mlc_record', 'mlc_record_version', 'qa_incident', 'qa_incident_action', 'qa_incident_event', 'alert', 'alert_recipient', 'alert_event',
                            'qa_feedback_link', 'qa_feedback_response', 'qa_complaint', 'qa_complaint_event')
     AND NOT (table_name = 'ed_case' AND 'is_mlc' = ANY (changed_fields))
     AND NOT (table_name = 'number_series_counter' AND (row_id LIKE 'quality.incident:%' OR row_id LIKE 'ed.mlc:%' OR row_id LIKE 'quality.complaint:%' OR row_id LIKE 'quality.complaint.online:%'));

CREATE OR REPLACE VIEW report_number_series_counter WITH (security_barrier = true) AS
  SELECT * FROM number_series_counter WHERE series NOT IN ('ed.mlc', 'quality.incident', 'quality.complaint', 'quality.complaint.online');

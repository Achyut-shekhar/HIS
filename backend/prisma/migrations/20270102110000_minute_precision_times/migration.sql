-- Minute-precision times (Phase 2 integration testing). The screens record whole minutes, but the server stamps seconds, so a time
-- entered in the same minute as an earlier stamp looked earlier than it. Two guards now agree with the screens and the API:
--  * the OT check-in stamps the time in the theatre on the minute (as the screen's Now), so a first operation time in that minute is not before it;
--  * an emergency patient may leave in the minute of the disposition (departed_at is compared with the disposition's minute).
-- Nothing is weakened beyond the minute. (The emergency arrival is stamped on the minute by the application, so no guard changes for it.)

-- OT
CREATE OR REPLACE FUNCTION ot_case_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  bk record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT b.status, b.start_at, b.patient_id, a.status AS adm_status, t.unit_id INTO bk
      FROM public.ot_booking b JOIN public.admission a ON a.id = b.admission_id JOIN public.ot_theatre t ON t.id = b.theatre_id
     WHERE b.id = NEW.booking_id;
    IF NOT FOUND OR bk.status <> 'CONFIRMED' THEN
      RAISE EXCEPTION 'a case is opened for a confirmed booking' USING ERRCODE = 'HIS30';
    END IF;
    IF bk.adm_status <> 'IN_WARD' THEN
      RAISE EXCEPTION 'a case is opened while the patient is in the ward' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.patient_id <> bk.patient_id THEN
      RAISE EXCEPTION 'a case is of its booking''s patient' USING ERRCODE = 'HIS30';
    END IF;
    IF now() < bk.start_at - interval '2 hours' - interval '1 minute' THEN
      RAISE EXCEPTION 'check-in opens 2 hours before the start' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT public.ipd_unit_may(bk.unit_id, uid, 'ot.case.run') THEN
      RAISE EXCEPTION 'a case is opened by the OT nurse of the unit' USING ERRCODE = 'HIS30';
    END IF;
    NEW.in_ot_at := coalesce(NEW.in_ot_at, date_trunc('minute', now()));
    IF NOT public.ot_time_entry_ok(NULL, NEW.in_ot_at) THEN
      RAISE EXCEPTION 'a time is entered up to 2 hours late and never in the future' USING ERRCODE = 'HIS30';
    END IF;
    NEW.anaesthesia_start_at := NULL;
    NEW.incision_at := NULL;
    NEW.closure_at := NULL;
    NEW.anaesthesia_end_at := NULL;
    NEW.out_ot_at := NULL;
    NEW.out_to := NULL;
    NEW.out_to_text := NULL;
    NEW.status := 'IN_PROGRESS';
    NEW.closed_by_id := NULL;
    NEW.closed_at := NULL;
    NEW.version := 0;
    RETURN NEW;
  END IF;

  IF OLD.status = 'CLOSED' THEN
    RAISE EXCEPTION 'a closed case never changes' USING ERRCODE = 'HIS30';
  END IF;
  IF (NEW.id, NEW.booking_id, NEW.patient_id, NEW.created_at, NEW.created_by_id) IS DISTINCT FROM (OLD.id, OLD.booking_id, OLD.patient_id, OLD.created_at, OLD.created_by_id) THEN
    RAISE EXCEPTION 'what a case says about its booking and patient never changes' USING ERRCODE = 'HIS30';
  END IF;
  SELECT t.unit_id INTO bk FROM public.ot_booking b JOIN public.ot_theatre t ON t.id = b.theatre_id WHERE b.id = NEW.booking_id;
  IF NOT public.ipd_unit_may(bk.unit_id, uid, 'ot.case.run') THEN
    RAISE EXCEPTION 'a case is changed by the OT nurse of the unit' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT (public.ot_time_entry_ok(OLD.in_ot_at, NEW.in_ot_at) AND public.ot_time_entry_ok(OLD.anaesthesia_start_at, NEW.anaesthesia_start_at)
          AND public.ot_time_entry_ok(OLD.incision_at, NEW.incision_at) AND public.ot_time_entry_ok(OLD.closure_at, NEW.closure_at)
          AND public.ot_time_entry_ok(OLD.anaesthesia_end_at, NEW.anaesthesia_end_at) AND public.ot_time_entry_ok(OLD.out_ot_at, NEW.out_ot_at)) THEN
    RAISE EXCEPTION 'a time is entered up to 2 hours late and never in the future, and is never cleared' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.incision_at IS DISTINCT FROM OLD.incision_at
     AND NOT EXISTS (SELECT 1 FROM public.ot_checklist_phase p WHERE p.case_id = NEW.id AND p.phase = 'TIME_OUT' AND date_trunc('minute', p.completed_at) <= NEW.incision_at) THEN
    RAISE EXCEPTION 'the incision is recorded only after the time-out is complete' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.out_ot_at IS DISTINCT FROM OLD.out_ot_at
     AND NOT EXISTS (SELECT 1 FROM public.ot_checklist_phase p WHERE p.case_id = NEW.id AND p.phase = 'SIGN_OUT' AND date_trunc('minute', p.completed_at) <= NEW.out_ot_at) THEN
    RAISE EXCEPTION 'the patient leaves the theatre only after the sign-out is complete' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.status <> OLD.status THEN
    IF NEW.status <> 'CLOSED' THEN
      RAISE EXCEPTION 'a case moves only from in progress to closed' USING ERRCODE = 'HIS30';
    END IF;
    IF (SELECT count(*) FROM public.ot_checklist_phase p WHERE p.case_id = NEW.id) <> 3 THEN
      RAISE EXCEPTION 'a case is closed only with the sign-in, time-out and sign-out complete' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.ot_anaesthesia_record r WHERE r.case_id = NEW.id AND r.status = 'SIGNED') THEN
      RAISE EXCEPTION 'a case is closed only with the anaesthesia record signed' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.ot_operation_note n WHERE n.case_id = NEW.id AND n.status = 'SIGNED') THEN
      RAISE EXCEPTION 'a case is closed only with the operation note signed' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.in_ot_at IS NULL OR NEW.incision_at IS NULL OR NEW.closure_at IS NULL OR NEW.out_ot_at IS NULL THEN
      RAISE EXCEPTION 'a case is closed only with the times in the theatre, incision, closure and out of the theatre set' USING ERRCODE = 'HIS30';
    END IF;
    NEW.closed_by_id := uid;
    NEW.closed_at := now();
  ELSIF (NEW.closed_by_id, NEW.closed_at) IS DISTINCT FROM (OLD.closed_by_id, OLD.closed_at) THEN
    RAISE EXCEPTION 'who closed a case is written by the close' USING ERRCODE = 'HIS30';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_case_guard() FROM PUBLIC;


-- Emergency hand-over
CREATE OR REPLACE FUNCTION ed_handover_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  cs record;
  acting uuid;
BEGIN
  SELECT c.disposed_at, c.departed_at, d.kind INTO cs FROM public.ed_case c LEFT JOIN public.ed_disposition d ON d.ed_case_id = c.id WHERE c.id = NEW.ed_case_id;
  IF NOT FOUND OR cs.disposed_at IS NULL THEN
    RAISE EXCEPTION 'a case is handed over only after its disposition' USING ERRCODE = 'HIS21';
  END IF;
  IF cs.departed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a case is handed over once' USING ERRCODE = 'HIS21';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS NULL OR acting <> NEW.handed_over_by_staff_id THEN
    RAISE EXCEPTION 'a nurse hands over a case for themselves' USING ERRCODE = 'HIS21';
  END IF;
  IF NEW.departed_at < date_trunc('minute', cs.disposed_at) OR NEW.departed_at > now() THEN
    RAISE EXCEPTION 'a patient leaves between the disposition and now' USING ERRCODE = 'HIS21';
  END IF;
  IF (cs.kind = 'LAMA') <> NEW.lama_form_signed THEN
    RAISE EXCEPTION 'the LAMA form is signed for a LAMA case, and only for one' USING ERRCODE = 'HIS21';
  END IF;
  NEW.handed_over_by_id := public.his_current_user_id();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ed_handover_guard() FROM PUBLIC;
ALTER TABLE ed_case DROP CONSTRAINT ed_case_time_order;
ALTER TABLE ed_case ADD CONSTRAINT ed_case_time_order CHECK (
  (first_triaged_at IS NULL OR first_triaged_at >= arrived_at)
  AND (doctor_first_seen_at IS NULL OR doctor_first_seen_at >= arrived_at)
  AND (disposed_at IS NULL OR (doctor_first_seen_at IS NOT NULL AND disposed_at >= doctor_first_seen_at AND (first_triaged_at IS NULL OR disposed_at >= first_triaged_at)))
  AND (departed_at IS NULL OR (disposed_at IS NOT NULL AND departed_at >= date_trunc('minute', disposed_at))));

-- Ward care: a time taken or an event time is compared with the minute the patient reached the ward (the screens record whole minutes;
-- the arrival is stamped with seconds). The same rule is in shared/src/ews-rules.js and stay-end-rules.js.

CREATE OR REPLACE FUNCTION ip_fluid_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  acting uuid;
  rec_at timestamptz;
  rec_by uuid;
  may boolean;
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id, a.ward_arrived_at INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'intake and output are recorded only while the patient is in the ward' USING ERRCODE = 'HIS27';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  -- The ward's nurse (inpatient.observation.record), or the holder of inpatient.icu.chart.record for a line that belongs to an ICU entry: the
  -- ICU observation of the same admission, time, person and transaction (a fluid line takes the entry's time and is written with it).
  may := acting IS NOT NULL AND public.ipd_nurse_may(NEW.admission_id, public.his_current_user_id(), 'inpatient.observation.record');
  IF acting IS NOT NULL AND NOT may AND public.ipd_nurse_may(NEW.admission_id, public.his_current_user_id(), 'inpatient.icu.chart.record') THEN
    rec_at := CASE WHEN TG_OP = 'INSERT' THEN now() ELSE OLD.recorded_at END;
    rec_by := CASE WHEN TG_OP = 'INSERT' THEN acting ELSE OLD.recorded_by_staff_id END;
    may := EXISTS (SELECT 1 FROM public.ip_observation o
                    WHERE o.admission_id = NEW.admission_id AND o.icu_entry AND o.observed_at = NEW.observed_at
                      AND o.recorded_at = rec_at AND o.recorded_by_staff_id = rec_by);
  END IF;
  IF NOT may THEN
    RAISE EXCEPTION 'intake and output are recorded by a nurse of the ward the patient is in' USING ERRCODE = 'HIS27';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version', 'updated_at', 'updated_by_id'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'an entry never changes: it can only be entered in error' USING ERRCODE = 'HIS27';
    END IF;
    IF OLD.status <> 'ACTIVE' OR NEW.status <> 'ENTERED_IN_ERROR' THEN
      RAISE EXCEPTION 'an entry is entered in error once, and never back' USING ERRCODE = 'HIS27';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of an entry moves its version by one' USING ERRCODE = 'HIS27';
    END IF;
    NEW.error_at := now();
    NEW.error_by_staff_id := acting;
    RETURN NEW;
  END IF;
  IF adm.encounter_id <> NEW.encounter_id OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'an entry is for its admission''s encounter and patient' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.recorded_by_staff_id <> acting OR NEW.status <> 'ACTIVE' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'an entry is recorded, active, by the signed-in nurse' USING ERRCODE = 'HIS27';
  END IF;
  IF adm.ward_arrived_at IS NULL OR NEW.observed_at < date_trunc('minute', adm.ward_arrived_at) THEN
    RAISE EXCEPTION 'an entry cannot be measured before the patient reached the ward' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.observed_at > now() + interval '3 minutes' THEN
    RAISE EXCEPTION 'an entry cannot be measured in the future' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.observed_at < now() - interval '121 minutes' THEN
    RAISE EXCEPTION 'an entry is recorded within 2 hours of being measured' USING ERRCODE = 'HIS27';
  END IF;
  NEW.recorded_at := now();
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION ip_observation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  acting uuid;
  sc record;
  p text;
  v integer;
  pts integer;
  n integer := 0;
  total integer := 0;
  hi integer := 0;
  calc jsonb := '{}'::jsonb;
  bnd text;
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id, a.ward_arrived_at INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'observations are recorded only while the patient is in the ward' USING ERRCODE = 'HIS27';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  -- An ICU entry's observation is written by whoever holds inpatient.icu.chart.record for the unit (the ICU nurse and the ICU doctor); an
  -- ordinary one by a nurse holding inpatient.observation.record.
  IF acting IS NULL OR NOT public.ipd_nurse_may(NEW.admission_id, public.his_current_user_id(),
       CASE WHEN (CASE WHEN TG_OP = 'UPDATE' THEN OLD.icu_entry ELSE NEW.icu_entry END) THEN 'inpatient.icu.chart.record' ELSE 'inpatient.observation.record' END) THEN
    RAISE EXCEPTION 'observations are recorded by a nurse of the ward the patient is in' USING ERRCODE = 'HIS27';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version', 'updated_at', 'updated_by_id'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'an observation never changes: it can only be entered in error' USING ERRCODE = 'HIS27';
    END IF;
    IF OLD.status <> 'ACTIVE' OR NEW.status <> 'ENTERED_IN_ERROR' THEN
      RAISE EXCEPTION 'an observation is entered in error once, and never back' USING ERRCODE = 'HIS27';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of an observation moves its version by one' USING ERRCODE = 'HIS27';
    END IF;
    NEW.error_at := now();
    NEW.error_by_staff_id := acting;
    RETURN NEW;
  END IF;
  IF adm.encounter_id <> NEW.encounter_id OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'an observation is for its admission''s encounter and patient' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.recorded_by_staff_id <> acting THEN
    RAISE EXCEPTION 'an observation is recorded by the signed-in nurse' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.status <> 'ACTIVE' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a new observation is active' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.observed_at > now() + interval '3 minutes' THEN
    RAISE EXCEPTION 'an observation cannot be taken in the future' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.observed_at < now() - interval '121 minutes' THEN
    RAISE EXCEPTION 'an observation is recorded within 2 hours of being taken' USING ERRCODE = 'HIS27';
  END IF;
  IF adm.ward_arrived_at IS NULL OR NEW.observed_at < date_trunc('minute', adm.ward_arrived_at) THEN
    RAISE EXCEPTION 'an observation cannot be taken before the patient reached the ward' USING ERRCODE = 'HIS27';
  END IF;
  SELECT s.id, s.medium_from, s.high_from, s.single_parameter_points INTO sc
    FROM public.ews_scale_version s ORDER BY s.version DESC LIMIT 1;
  IF NOT FOUND OR sc.id <> NEW.scale_version_id THEN
    RAISE EXCEPTION 'an observation is scored against the latest early-warning scale' USING ERRCODE = 'HIS27';
  END IF;
  FOR p IN SELECT unnest(ARRAY['RESPIRATORY_RATE', 'SPO2', 'OXYGEN', 'SYSTOLIC_BP', 'PULSE', 'CONSCIOUSNESS', 'TEMPERATURE']) LOOP
    v := CASE p
      WHEN 'RESPIRATORY_RATE' THEN NEW.respiratory_rate
      WHEN 'SPO2' THEN NEW.spo2
      WHEN 'OXYGEN' THEN CASE WHEN NEW.on_oxygen IS NULL THEN NULL WHEN NEW.on_oxygen THEN 1 ELSE 0 END
      WHEN 'SYSTOLIC_BP' THEN NEW.systolic_bp
      WHEN 'PULSE' THEN NEW.pulse
      WHEN 'CONSCIOUSNESS' THEN CASE WHEN NEW.consciousness IS NULL THEN NULL WHEN NEW.consciousness = 'ALERT' THEN 0 ELSE 1 END
      ELSE NEW.temperature_tenths END;
    IF v IS NOT NULL THEN
      n := n + 1;
      SELECT b.points INTO pts FROM public.ews_scale_band b
       WHERE b.version_id = sc.id AND b.parameter = p AND (b.low IS NULL OR v >= b.low) AND (b.high IS NULL OR v <= b.high)
       ORDER BY b.points DESC LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'the early-warning scale has no band for this value' USING ERRCODE = 'HIS27';
      END IF;
      calc := calc || jsonb_build_object(p, pts);
      total := total + pts;
      IF pts > hi THEN hi := pts; END IF;
    END IF;
  END LOOP;
  IF n = 7 THEN
    bnd := CASE WHEN total >= sc.high_from THEN 'HIGH' WHEN total >= sc.medium_from THEN 'MEDIUM'
                WHEN hi >= sc.single_parameter_points THEN 'LOW_MEDIUM' WHEN total = 0 THEN 'ZERO' ELSE 'LOW' END;
    IF NOT NEW.score_calculated OR NEW.points IS DISTINCT FROM calc OR NEW.total_points IS DISTINCT FROM total
       OR NEW.highest_single_points IS DISTINCT FROM hi OR NEW.band IS DISTINCT FROM bnd THEN
      RAISE EXCEPTION 'the stored score is not what the early-warning scale gives' USING ERRCODE = 'HIS27';
    END IF;
  ELSIF NEW.score_calculated OR NEW.points IS NOT NULL OR NEW.total_points IS NOT NULL OR NEW.highest_single_points IS NOT NULL OR NEW.band IS NOT NULL THEN
    RAISE EXCEPTION 'a score is calculated only when all seven parameters are recorded' USING ERRCODE = 'HIS27';
  END IF;
  NEW.recorded_at := now();
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION ip_end_record_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  adm record;
  perm text;
  ok boolean;
  bal bigint;
  free_cols text[] := ARRAY['status', 'version', 'ended_at', 'withdrawn_at', 'withdrawn_by_staff_id', 'withdraw_reason', 'voided_at', 'voided_by_staff_id',
                            'void_reason', 'void_approval_request_id', 'updated_at', 'updated_by_id'];
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'an end record is written by a signed-in member of staff' USING ERRCODE = 'HIS33';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT a.status, a.patient_id, a.encounter_id, a.ward_arrived_at, a.payer_kind INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
    IF NOT FOUND OR adm.status <> 'IN_WARD' OR adm.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a stay ends in one of these ways only for a patient in the ward' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.recorded_by_staff_id <> acting THEN
      RAISE EXCEPTION 'an end record is written by the signed-in person' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.kind = 'ABSCONDED' THEN
      ok := public.ipd_nurse_may(NEW.admission_id, uid, 'inpatient.abscond.record');
    ELSE
      perm := CASE NEW.kind WHEN 'LAMA' THEN 'inpatient.lama.record' WHEN 'REFERRED' THEN 'inpatient.referral_out.record' ELSE 'inpatient.death.record' END;
      ok := public.ipd_doctor_may(adm.encounter_id, uid, perm);
    END IF;
    IF NOT coalesce(ok, false) THEN
      RAISE EXCEPTION 'this end is recorded by a doctor of the patient (an absconding by the nurse of the ward)' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.status <> 'RECORDED' OR NEW.version <> 0 OR NEW.ended_at IS NOT NULL OR NEW.withdrawn_at IS NOT NULL OR NEW.voided_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new end record is RECORDED, version 0' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.event_at > now() + interval '2 minutes' OR NEW.event_at < date_trunc('minute', adm.ward_arrived_at) THEN
      RAISE EXCEPTION 'the time of the event is not in the future and not before the patient reached the ward' USING ERRCODE = 'HIS33';
    END IF;
    bal := public.admission_balance_paise(NEW.admission_id);
    NEW.balance_paise := bal;
    NEW.dues_status := CASE WHEN adm.payer_kind = 'PANEL' THEN 'PANEL' WHEN bal >= 0 THEN 'SETTLED' ELSE 'OUTSTANDING' END;
    NEW.recorded_at := now();
    RETURN NEW;
  END IF;

  -- UPDATE: only a RECORDED record moves, to ENDED, WITHDRAWN or VOIDED.
  IF (to_jsonb(NEW) - free_cols) IS DISTINCT FROM (to_jsonb(OLD) - free_cols) THEN
    RAISE EXCEPTION 'what an end record says never changes' USING ERRCODE = 'HIS33';
  END IF;
  IF OLD.status <> 'RECORDED' OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'only a recorded end changes, and each change moves its version by one' USING ERRCODE = 'HIS33';
  END IF;
  SELECT a.status, a.encounter_id INTO adm FROM public.admission a WHERE a.id = OLD.admission_id;
  IF NEW.status = 'ENDED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.admission_end e WHERE e.admission_id = OLD.admission_id AND e.end_record_id = OLD.id AND e.ended_at = now())
       OR (to_jsonb(NEW) - ARRAY['status', 'version', 'ended_at', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'ended_at', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'an end is marked ended in the transaction that ends the stay' USING ERRCODE = 'HIS33';
    END IF;
    NEW.ended_at := now();
  ELSIF NEW.status = 'WITHDRAWN' THEN
    IF adm.status <> 'IN_WARD' OR NEW.withdrawn_by_staff_id IS DISTINCT FROM acting THEN
      RAISE EXCEPTION 'a LAMA or a referral is withdrawn by the signed-in doctor while the patient is in the ward' USING ERRCODE = 'HIS33';
    END IF;
    perm := CASE OLD.kind WHEN 'LAMA' THEN 'inpatient.lama.record' WHEN 'REFERRED' THEN 'inpatient.referral_out.record' END;
    IF perm IS NULL OR NOT public.ipd_doctor_may(adm.encounter_id, uid, perm) THEN
      RAISE EXCEPTION 'a LAMA or a referral is withdrawn by a doctor of the patient' USING ERRCODE = 'HIS33';
    END IF;
    NEW.withdrawn_at := now();
  ELSIF NEW.status = 'VOIDED' THEN
    IF OLD.kind <> 'DEATH' OR adm.status <> 'IN_WARD' OR NEW.voided_by_staff_id IS DISTINCT FROM acting THEN
      RAISE EXCEPTION 'a death is voided, before the body leaves the ward, by the person who decided the approval' USING ERRCODE = 'HIS33';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.approval_request r WHERE r.id = NEW.void_approval_request_id AND r.kind = 'inpatient.death_void'
                    AND r.status = 'APPROVED' AND EXISTS (SELECT 1 FROM public.ip_death_void_proposal p WHERE p.id = r.subject_id AND p.end_record_id = OLD.id AND p.reason = NEW.void_reason)) THEN
      RAISE EXCEPTION 'a death is voided on an approved request' USING ERRCODE = 'HIS33';
    END IF;
    NEW.voided_at := now();
  ELSE
    RAISE EXCEPTION 'this change of an end record is not allowed' USING ERRCODE = 'HIS33';
  END IF;
  RETURN NEW;
END $$;

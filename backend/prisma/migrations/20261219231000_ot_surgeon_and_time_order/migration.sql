-- Slice 22 fixes OT-F6 and OT-F7.
-- F6 (O1, O5.3, OT11): the surgeon of the booking, not any doctor of the department, completes a checklist phase and writes a LOCAL anaesthesia record
-- (and its addenda). The doctor still has to be of the admission's department and hold ot.booking.write; the booking must name him as its surgeon.
-- F7 (O6): the incision is not earlier than the completed time-out, nor the patient's leaving the theatre earlier than the completed sign-out.

-- Whether this user is the booking's surgeon (a staff member of the booking's admission's department, named on the booking).
CREATE FUNCTION ot_user_is_surgeon(p_booking uuid, p_encounter uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT public.ipd_doctor_may(p_encounter, p_user, 'ot.booking.write')
     AND EXISTS (SELECT 1 FROM public.ot_booking b JOIN public.app_user u ON u.id = p_user WHERE b.id = p_booking AND b.surgeon_staff_id = u.staff_id)
$$;
REVOKE ALL ON FUNCTION ot_user_is_surgeon(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ot_user_is_surgeon(uuid, uuid, uuid) TO his_app;

CREATE OR REPLACE FUNCTION ot_anaesthesia_may(p_case uuid, p_user uuid, p_type text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT public.ipd_unit_may(NULL, p_user, 'ot.pac.record')
      OR (p_type = 'LOCAL' AND EXISTS (SELECT 1 FROM public.ot_case c JOIN public.ot_booking b ON b.id = c.booking_id JOIN public.admission a ON a.id = b.admission_id
                                        WHERE c.id = p_case AND public.ot_user_is_surgeon(b.id, a.encounter_id, p_user)))
$$;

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
    NEW.in_ot_at := coalesce(NEW.in_ot_at, now());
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
     AND NOT EXISTS (SELECT 1 FROM public.ot_checklist_phase p WHERE p.case_id = NEW.id AND p.phase = 'TIME_OUT' AND p.completed_at <= NEW.incision_at) THEN
    RAISE EXCEPTION 'the incision is recorded only after the time-out is complete' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.out_ot_at IS DISTINCT FROM OLD.out_ot_at
     AND NOT EXISTS (SELECT 1 FROM public.ot_checklist_phase p WHERE p.case_id = NEW.id AND p.phase = 'SIGN_OUT' AND p.completed_at <= NEW.out_ot_at) THEN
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

CREATE OR REPLACE FUNCTION ot_checklist_phase_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  cs record;
  idx integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a completed checklist phase never changes' USING ERRCODE = 'HIS30';
  END IF;
  SELECT c.status, c.booking_id, a.encounter_id, t.unit_id INTO cs
    FROM public.ot_case c JOIN public.ot_booking b ON b.id = c.booking_id JOIN public.admission a ON a.id = b.admission_id JOIN public.ot_theatre t ON t.id = b.theatre_id
   WHERE c.id = NEW.case_id;
  IF NOT FOUND OR cs.status <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'a checklist phase is completed on a case in progress' USING ERRCODE = 'HIS30';
  END IF;
  IF NOT (public.ipd_unit_may(cs.unit_id, uid, 'ot.case.run') OR public.ot_user_is_surgeon(cs.booking_id, cs.encounter_id, uid) OR public.ipd_unit_may(NULL, uid, 'ot.pac.record')) THEN
    RAISE EXCEPTION 'a checklist phase is completed by the OT nurse of the unit, the surgeon or an anaesthetist' USING ERRCODE = 'HIS30';
  END IF;
  idx := array_position(ARRAY['SIGN_IN', 'TIME_OUT', 'SIGN_OUT'], NEW.phase);
  IF (SELECT count(*) FROM public.ot_checklist_phase p WHERE p.case_id = NEW.case_id AND array_position(ARRAY['SIGN_IN', 'TIME_OUT', 'SIGN_OUT'], p.phase) < idx) <> idx - 1 THEN
    RAISE EXCEPTION 'the checklist phases are completed in order: sign-in, time-out, sign-out' USING ERRCODE = 'HIS30';
  END IF;
  NEW.completed_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ot_checklist_phase_guard() FROM PUBLIC;

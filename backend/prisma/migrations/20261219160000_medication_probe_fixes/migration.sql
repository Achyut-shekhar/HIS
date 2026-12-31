-- Slice 20 probe fixes (backend): ML-1 a scanned code that does not match is never overridden; ML-2 a when-needed dose only inside its order's
-- course; ML-3 a dose on a scan override is attributed to a label line (so cancel and return see it); ML-5 a stopped order takes a record for a
-- dose time before its stop; ML-4 a STAT order whose one dose was given (or is over 24 hours old) is not dispensed again. HIS28.

-- ML-3: the override branch of the outcome CHECK may carry the line and the dose (counted units) the guard attributes it to.
ALTER TABLE ip_med_administration DROP CONSTRAINT ip_med_administration_outcome;
ALTER TABLE ip_med_administration ADD CONSTRAINT ip_med_administration_outcome CHECK (
    (outcome = 'GIVEN' AND held_reason IS NULL
       AND ((scan_override_reason IS NOT NULL AND wristband_matched IS NULL AND label_matched IS NULL)
         OR (scan_override_reason IS NULL AND wristband_matched AND label_matched AND wristband_code IS NOT NULL AND label_code IS NOT NULL AND line_id IS NOT NULL)))
    OR (outcome = 'HELD' AND held_reason IS NOT NULL AND (held_reason <> 'OTHER' OR note IS NOT NULL)
       AND wristband_code IS NULL AND label_code IS NULL AND wristband_matched IS NULL AND label_matched IS NULL AND scan_override_reason IS NULL
       AND timing_reason IS NULL AND line_id IS NULL AND dose_milli IS NULL)
    OR (outcome = 'REFUSED' AND held_reason IS NULL AND note IS NOT NULL
       AND wristband_code IS NULL AND label_code IS NULL AND wristband_matched IS NULL AND label_matched IS NULL AND scan_override_reason IS NULL
       AND timing_reason IS NULL AND line_id IS NULL AND dose_milli IS NULL)
    OR (outcome = 'MISSED' AND held_reason IS NULL AND note IS NOT NULL AND scheduled_for IS NOT NULL
       AND wristband_code IS NULL AND label_code IS NULL AND wristband_matched IS NULL AND label_matched IS NULL AND scan_override_reason IS NULL
       AND timing_reason IS NULL AND line_id IS NULL AND dose_milli IS NULL));

CREATE OR REPLACE FUNCTION ip_med_administration_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  adm record;
  o record;
  pat record;
  ln record;
  qty integer;
  wm boolean;
  given_milli bigint;
  returned bigint;
  counted boolean;
  doseml bigint;
  w_start timestamptz;
  w_end timestamptz;
  loc timestamp;
  day timestamp;
  hr integer;
  shift_end timestamptz;
  last_given timestamptz;
  cand record;
  found_line boolean := false;
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'doses are charted only while the patient is in the ward' USING ERRCODE = 'HIS28';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL OR NOT public.ipd_nurse_may(NEW.admission_id, uid, 'inpatient.medication.administer') THEN
    RAISE EXCEPTION 'doses are charted by a nurse of the ward the patient is in' USING ERRCODE = 'HIS28';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version', 'updated_at', 'updated_by_id'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a charted dose never changes: it can only be entered in error' USING ERRCODE = 'HIS28';
    END IF;
    IF OLD.status <> 'ACTIVE' OR NEW.status <> 'ENTERED_IN_ERROR' THEN
      RAISE EXCEPTION 'a dose record is entered in error once, and never back' USING ERRCODE = 'HIS28';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of a dose record moves its version by one' USING ERRCODE = 'HIS28';
    END IF;
    NEW.error_at := now();
    NEW.error_by_staff_id := acting;
    RETURN NEW;
  END IF;

  -- INSERT
  IF adm.encounter_id <> NEW.encounter_id OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a dose record is for its admission''s encounter and patient' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.recorded_by_staff_id <> acting THEN
    RAISE EXCEPTION 'a dose is charted by the signed-in nurse' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.status <> 'ACTIVE' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a new dose record is active' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.administered_at > now() + interval '3 minutes' THEN
    RAISE EXCEPTION 'a dose cannot be charted as given in the future' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.administered_at < now() - interval '121 minutes' THEN
    RAISE EXCEPTION 'a dose is charted within 2 hours of being given' USING ERRCODE = 'HIS28';
  END IF;

  -- The order: of this admission, verified (so not stopped, rejected or waiting), locked so charting and SOS intervals are serialised.
  SELECT x.admission_id, x.encounter_id, x.patient_id, x.status, x.frequency, x.start_at, x.stop_at, x.stopped_at, x.min_interval_hours, x.dose, x.dose_unit
    INTO o FROM public.ip_med_order x WHERE x.id = NEW.order_id FOR NO KEY UPDATE;
  IF NOT FOUND OR o.admission_id <> NEW.admission_id OR o.encounter_id <> NEW.encounter_id OR o.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a dose record is for an order of its admission' USING ERRCODE = 'HIS28';
  END IF;
  -- A stopped order still takes a record for a dose time before its stop (ip_med_slots ends there); nothing else.
  IF NOT (o.status = 'VERIFIED' OR (o.status = 'STOPPED' AND NEW.scheduled_for IS NOT NULL AND o.stopped_at IS NOT NULL AND NEW.scheduled_for < o.stopped_at)) THEN
    RAISE EXCEPTION 'only a verified order, and for a stopped one a dose time before its stop, is charted' USING ERRCODE = 'HIS28';
  END IF;

  -- The dose time: a real slot of the order (SOS: none, and only a given dose).
  IF o.frequency = 'SOS' THEN
    IF NEW.scheduled_for IS NOT NULL OR NEW.outcome <> 'GIVEN' THEN
      RAISE EXCEPTION 'a when-needed order has no dose times: only given doses are charted, with no slot' USING ERRCODE = 'HIS28';
    END IF;
    IF NEW.administered_at < o.start_at OR (o.stop_at IS NOT NULL AND NEW.administered_at >= o.stop_at) THEN
      RAISE EXCEPTION 'a when-needed dose is charted only within its order''s course' USING ERRCODE = 'HIS28';
    END IF;
  ELSE
    IF NEW.scheduled_for IS NULL OR NOT EXISTS (
         SELECT 1 FROM public.ip_med_slots(NEW.order_id, NEW.scheduled_for, NEW.scheduled_for + interval '1 millisecond') s WHERE s = NEW.scheduled_for) THEN
      RAISE EXCEPTION 'that time is not a dose time of the order' USING ERRCODE = 'HIS28';
    END IF;
    w_start := NEW.scheduled_for - CASE WHEN o.frequency = 'STAT' THEN interval '0' ELSE interval '60 minutes' END;
    w_end := NEW.scheduled_for + CASE WHEN o.frequency = 'STAT' THEN interval '30 minutes' ELSE interval '60 minutes' END;
  END IF;

  IF NEW.outcome = 'GIVEN' THEN
    -- Who and what: the wristband against the patient's UHID, the label against a live line of this order; or an override reason.
    SELECT p.uhid INTO pat FROM public.patient p WHERE p.id = NEW.patient_id;
    counted := o.dose_unit IN ('TABLET', 'CAPSULE');
    doseml := round(o.dose * 1000);
    IF NEW.scan_override_reason IS NULL THEN
      wm := NEW.wristband_code IS NOT NULL AND NEW.wristband_code = pat.uhid;
      IF NOT wm THEN
        RAISE EXCEPTION 'wrong patient: the wristband is not this patient''s' USING ERRCODE = 'HIS28';
      END IF;
      SELECT l.id, l.quantity, l.cancelled_at INTO ln
        FROM public.ip_dispense_line l JOIN public.ip_dispense d ON d.id = l.dispense_id
       WHERE l.label_code = NEW.label_code AND d.admission_id = NEW.admission_id AND l.order_id = NEW.order_id;
      IF NOT FOUND OR ln.cancelled_at IS NOT NULL THEN
        RAISE EXCEPTION 'wrong medicine: the label is not a live line of this order' USING ERRCODE = 'HIS28';
      END IF;
      SELECT l.quantity INTO qty FROM public.ip_dispense_line l WHERE l.id = ln.id FOR NO KEY UPDATE; -- serialise with returns and cancel
      NEW.line_id := ln.id;
      NEW.wristband_matched := true;
      NEW.label_matched := true;
      SELECT coalesce(sum(r.units), 0) INTO returned FROM public.ip_med_return r WHERE r.line_id = ln.id;
      IF counted THEN
        given_milli := public.ip_line_given_milli(ln.id);
        IF qty::bigint * 1000 - given_milli - returned * 1000 < doseml THEN
          RAISE EXCEPTION 'no units left on this label' USING ERRCODE = 'HIS28';
        END IF;
        NEW.dose_milli := doseml;
      ELSE
        IF qty - returned < 1 THEN
          RAISE EXCEPTION 'no units left on this label' USING ERRCODE = 'HIS28';
        END IF;
        NEW.dose_milli := NULL;
      END IF;
    ELSE
      -- A scan override stands in for the scan that could not be made, never for one that was made and does not match.
      IF NEW.line_id IS NOT NULL OR NEW.wristband_matched IS NOT NULL OR NEW.label_matched IS NOT NULL THEN
        RAISE EXCEPTION 'a dose given on a scan override carries no matched flags and no line of its own' USING ERRCODE = 'HIS28';
      END IF;
      IF NEW.wristband_code IS NOT NULL AND NEW.wristband_code <> pat.uhid THEN
        RAISE EXCEPTION 'wrong patient: the wristband is not this patient''s' USING ERRCODE = 'HIS28';
      END IF;
      IF NEW.label_code IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM public.ip_dispense_line l JOIN public.ip_dispense d ON d.id = l.dispense_id
            WHERE l.label_code = NEW.label_code AND d.admission_id = NEW.admission_id AND l.order_id = NEW.order_id AND l.cancelled_at IS NULL) THEN
        RAISE EXCEPTION 'wrong medicine: the label is not a live line of this order' USING ERRCODE = 'HIS28';
      END IF;
      -- Which line the dose came from: the scanned label's, else the order's oldest live line that still holds the dose. None: no units.
      FOR cand IN
        SELECT l.id FROM public.ip_dispense_line l JOIN public.ip_dispense d ON d.id = l.dispense_id
         WHERE d.admission_id = NEW.admission_id AND l.order_id = NEW.order_id AND l.cancelled_at IS NULL
           AND (NEW.label_code IS NULL OR l.label_code = NEW.label_code)
         ORDER BY l.created_at, l.id
      LOOP
        SELECT l.quantity INTO qty FROM public.ip_dispense_line l WHERE l.id = cand.id FOR NO KEY UPDATE;
        SELECT coalesce(sum(r.units), 0) INTO returned FROM public.ip_med_return r WHERE r.line_id = cand.id;
        IF counted THEN
          given_milli := public.ip_line_given_milli(cand.id);
          found_line := qty::bigint * 1000 - given_milli - returned * 1000 >= doseml;
        ELSE
          found_line := qty - returned >= 1;
        END IF;
        IF found_line THEN
          NEW.line_id := cand.id;
          NEW.dose_milli := CASE WHEN counted THEN doseml ELSE NULL END;
          EXIT;
        END IF;
      END LOOP;
      IF NOT found_line THEN
        RAISE EXCEPTION 'no units left on a label of this order' USING ERRCODE = 'HIS28';
      END IF;
    END IF;
    -- When: outside the due window (or sooner than an SOS order's interval) needs a timing reason.
    IF o.frequency = 'SOS' THEN
      SELECT max(a.administered_at) INTO last_given FROM public.ip_med_administration a
       WHERE a.order_id = NEW.order_id AND a.outcome = 'GIVEN' AND a.status = 'ACTIVE';
      IF last_given IS NOT NULL AND NEW.administered_at < last_given + o.min_interval_hours * interval '1 hour' AND NEW.timing_reason IS NULL THEN
        RAISE EXCEPTION 'sooner than the least hours between doses: a timing reason is needed' USING ERRCODE = 'HIS28';
      END IF;
    ELSIF (NEW.administered_at < w_start OR NEW.administered_at > w_end) AND NEW.timing_reason IS NULL THEN
      RAISE EXCEPTION 'outside the due window: a timing reason is needed' USING ERRCODE = 'HIS28';
    END IF;
  ELSIF NEW.outcome = 'MISSED' THEN
    -- Only a slot already missed: past its window and past the end of its shift.
    loc := NEW.scheduled_for AT TIME ZONE 'Asia/Kolkata';
    day := date_trunc('day', loc);
    hr := extract(hour FROM loc);
    shift_end := (CASE WHEN hr < 8 THEN day + interval '8 hours' WHEN hr < 14 THEN day + interval '14 hours'
                       WHEN hr < 20 THEN day + interval '20 hours' ELSE day + interval '32 hours' END) AT TIME ZONE 'Asia/Kolkata';
    IF NOT (now() > w_end AND now() >= shift_end) THEN
      RAISE EXCEPTION 'a dose is closed as missed only after its shift has ended' USING ERRCODE = 'HIS28';
    END IF;
  END IF;
  NEW.recorded_at := now();
  RETURN NEW;
END $$;

-- ML-4: a STAT order is one dose. It is done for dispensing once that dose was charted given (not in error) or its start is over 24 hours old.
CREATE FUNCTION ip_stat_order_done(p_order uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT o.frequency = 'STAT' AND (o.start_at < now() - interval '24 hours'
                    OR EXISTS (SELECT 1 FROM public.ip_med_administration m WHERE m.order_id = o.id AND m.outcome = 'GIVEN' AND m.status = 'ACTIVE'))
                     FROM public.ip_med_order o WHERE o.id = p_order), false)
$$;
REVOKE ALL ON FUNCTION ip_stat_order_done(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_stat_order_done(uuid) TO his_app;

CREATE OR REPLACE FUNCTION ip_dispense_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  h record;
  o record;
BEGIN
  SELECT d.admission_id, d.dispensed_at INTO h FROM public.ip_dispense d WHERE d.id = NEW.dispense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a ward dispense line belongs to a ward dispense' USING ERRCODE = 'HIS28';
  END IF;
  IF NOT public.ipd_pharmacist_may(uid, 'pharmacy.ward.dispense') THEN
    RAISE EXCEPTION 'only a pharmacist dispenses to the ward' USING ERRCODE = 'HIS28';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['cancelled_at', 'cancelled_by_id', 'cancel_reason', 'version', 'updated_at', 'updated_by_id'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['cancelled_at', 'cancelled_by_id', 'cancel_reason', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a ward dispense line never changes but to be cancelled' USING ERRCODE = 'HIS28';
    END IF;
    IF OLD.cancelled_at IS NOT NULL OR NEW.cancelled_at IS NULL OR NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'a line is cancelled once, moving its version by one' USING ERRCODE = 'HIS28';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.admission a WHERE a.id = h.admission_id AND a.status = 'IN_WARD') THEN
      RAISE EXCEPTION 'a line is cancelled while the patient is in the ward' USING ERRCODE = 'HIS28';
    END IF;
    IF public.ip_line_doses_charted(OLD.id) THEN
      RAISE EXCEPTION 'a line with a dose charted from it is not cancelled' USING ERRCODE = 'HIS28';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ip_med_return r WHERE r.line_id = OLD.id) THEN
      RAISE EXCEPTION 'a line with a return is not cancelled' USING ERRCODE = 'HIS28';
    END IF;
    NEW.cancelled_at := now();
    NEW.cancelled_by_id := uid;
    RETURN NEW;
  END IF;
  IF h.dispensed_at <> now() THEN
    RAISE EXCEPTION 'lines are written with their dispense, in the same transaction' USING ERRCODE = 'HIS28';
  END IF;
  SELECT x.admission_id, x.item_id, x.status, x.stop_at INTO o FROM public.ip_med_order x WHERE x.id = NEW.order_id;
  IF NOT FOUND OR o.admission_id <> h.admission_id OR o.item_id <> NEW.item_id THEN
    RAISE EXCEPTION 'a ward dispense line is for an order of its admission, and the order''s drug' USING ERRCODE = 'HIS28';
  END IF;
  IF o.status <> 'VERIFIED' OR (o.stop_at IS NOT NULL AND o.stop_at <= now()) OR public.ip_stat_order_done(NEW.order_id) THEN
    RAISE EXCEPTION 'Only verified orders can be dispensed' USING ERRCODE = 'HIS28';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.drug_batch b WHERE b.id = NEW.batch_id AND b.item_id = NEW.item_id AND b.expiry_date >= public.hospital_today()) THEN
    RAISE EXCEPTION 'a line takes its units from one batch of the drug that is not expired' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.cancelled_at IS NOT NULL OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a new line is not cancelled' USING ERRCODE = 'HIS28';
  END IF;
  RETURN NEW;
END $$;

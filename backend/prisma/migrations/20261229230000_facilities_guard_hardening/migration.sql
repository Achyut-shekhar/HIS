-- Slice 33 hardening (probe findings FH-M1 to FH-M7, FH-P2). Re-created from their latest definitions (20261229100000, 20261229110000); HIS41 is reused.
--  * dates a licence or duty can really have: 1900 to 2199 (a next due date may pass 2199 by up to 60 months: due_on to 2299)
--  * a round is missed only by the job (the system user), after its day has passed AND its window has ended (a window may run past midnight)
--  * a corrected waste entry keeps the recorded time of the bags it corrects (the 48-hour storage clock does not restart); only the recorder or the in-charge voids an entry;
--    the correction is recorded by the person who voided the original, in the same transaction

ALTER TABLE fac_licence_term
  ADD CONSTRAINT fac_licence_term_near_dates CHECK (valid_from BETWEEN DATE '1900-01-01' AND DATE '2199-12-31' AND (valid_until IS NULL OR valid_until BETWEEN DATE '1900-01-01' AND DATE '2199-12-31'));
ALTER TABLE fac_statutory_duty
  ADD CONSTRAINT fac_statutory_duty_near_dates CHECK (first_due_on BETWEEN DATE '1900-01-01' AND DATE '2199-12-31' AND (due_on IS NULL OR due_on BETWEEN DATE '1900-01-01' AND DATE '2299-12-31'));

CREATE OR REPLACE FUNCTION fac_clean_round_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
  sl RECORD;
  orig RECORD;
  area_active boolean;
  win integer;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a cleaning round is never deleted' USING ERRCODE = 'HIS41'; END IF;
  actor := public.his_user_staff_id(public.his_current_user_id());
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'DUE' THEN RAISE EXCEPTION 'a round is made due' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.round_on > public.hospital_today() THEN RAISE EXCEPTION 'rounds are made for today or an earlier day' USING ERRCODE = 'HIS41'; END IF;
    SELECT a.active INTO area_active FROM public.fac_clean_area a WHERE a.id = NEW.area_id;
    IF NOT FOUND OR NOT area_active THEN RAISE EXCEPTION 'an inactive area takes no new round' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.kind IN ('ROUTINE', 'DEEP') THEN
      SELECT s.area_id, s.active, s.kind, s.starts_on, s.weekday_mask, s.window_minutes, s.time_of_day INTO sl FROM public.fac_clean_slot s WHERE s.id = NEW.slot_id;
      IF NOT FOUND OR sl.area_id <> NEW.area_id OR NOT sl.active THEN RAISE EXCEPTION 'a scheduled round follows an active slot of its area' USING ERRCODE = 'HIS41'; END IF;
      IF sl.kind::text <> NEW.kind::text THEN RAISE EXCEPTION 'a round has the kind of its slot' USING ERRCODE = 'HIS41'; END IF;
      IF sl.starts_on > NEW.round_on OR (sl.weekday_mask & (1 << (extract(isodow FROM NEW.round_on)::integer - 1))) = 0 THEN RAISE EXCEPTION 'the slot makes no round on this day' USING ERRCODE = 'HIS41'; END IF;
      IF NEW.window_minutes <> sl.window_minutes OR NEW.due_at <> ((NEW.round_on::timestamp + sl.time_of_day::time) AT TIME ZONE 'Asia/Kolkata') THEN
        RAISE EXCEPTION 'a round has the due time and window of its slot' USING ERRCODE = 'HIS41';
      END IF;
    ELSIF NEW.kind = 'EXTRA' THEN
      IF NEW.due_at <> now() OR NEW.requested_at <> now() THEN RAISE EXCEPTION 'an extra cleaning is due when it is asked for' USING ERRCODE = 'HIS41'; END IF;
      IF NEW.requested_by_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'an extra cleaning is asked for by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
      win := CASE NEW.urgency WHEN 'URGENT' THEN 30 ELSE 120 END;
      IF NEW.window_minutes <> win THEN RAISE EXCEPTION 'an extra cleaning has the window of its urgency' USING ERRCODE = 'HIS41'; END IF;
    ELSE
      IF NEW.due_at <> now() OR NEW.window_minutes <> 60 THEN RAISE EXCEPTION 'a redo round is due now with a 60-minute window' USING ERRCODE = 'HIS41'; END IF;
      SELECT r.state, r.area_id INTO orig FROM public.fac_clean_round r WHERE r.id = NEW.redo_of_id;
      IF NOT FOUND OR orig.state <> 'FAILED' OR orig.area_id <> NEW.area_id THEN RAISE EXCEPTION 'a redo round follows a failed round of the same area' USING ERRCODE = 'HIS41'; END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.slot_id IS DISTINCT FROM OLD.slot_id OR NEW.area_id IS DISTINCT FROM OLD.area_id OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.round_on IS DISTINCT FROM OLD.round_on OR NEW.due_at IS DISTINCT FROM OLD.due_at OR NEW.window_minutes IS DISTINCT FROM OLD.window_minutes
     OR NEW.requested_at IS DISTINCT FROM OLD.requested_at OR NEW.requested_by_id IS DISTINCT FROM OLD.requested_by_id OR NEW.urgency IS DISTINCT FROM OLD.urgency
     OR NEW.request_reason IS DISTINCT FROM OLD.request_reason OR NEW.redo_of_id IS DISTINCT FROM OLD.redo_of_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'what a round was made with never changes' USING ERRCODE = 'HIS41';
  END IF;
  IF OLD.state IN ('PASSED', 'FAILED', 'MISSED', 'CANCELLED') THEN RAISE EXCEPTION 'a finished round does not change' USING ERRCODE = 'HIS41'; END IF;
  IF OLD.state = 'DUE' AND NEW.state = 'DONE' THEN
    IF NEW.done_by_id IS DISTINCT FROM actor OR actor IS NULL THEN RAISE EXCEPTION 'a round is marked done by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.done_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a round is done now' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.done_at < OLD.due_at - interval '30 minutes' THEN RAISE EXCEPTION 'a round is marked done from 30 minutes before it is due' USING ERRCODE = 'HIS41'; END IF;
  ELSIF OLD.state = 'DUE' AND NEW.state = 'MISSED' THEN
    IF public.his_current_user_id() IS DISTINCT FROM '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid THEN RAISE EXCEPTION 'only the job marks a round missed' USING ERRCODE = 'HIS41'; END IF;
    IF NOT (OLD.round_on < public.hospital_today()) THEN RAISE EXCEPTION 'a round is missed only when its day has passed' USING ERRCODE = 'HIS41'; END IF;
    IF NOT (now() > OLD.due_at + make_interval(mins => OLD.window_minutes)) THEN RAISE EXCEPTION 'a round is missed only after its window has ended' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.missed_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a round is missed now' USING ERRCODE = 'HIS41'; END IF;
  ELSIF OLD.state = 'DUE' AND NEW.state = 'CANCELLED' THEN
    IF NEW.cancelled_by_id IS DISTINCT FROM actor OR actor IS NULL THEN RAISE EXCEPTION 'a round is cancelled by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.cancelled_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a round is cancelled now' USING ERRCODE = 'HIS41'; END IF;
  ELSIF OLD.state = 'DONE' AND NEW.state IN ('PASSED', 'FAILED') THEN
    IF NEW.done_at IS DISTINCT FROM OLD.done_at OR NEW.done_by_id IS DISTINCT FROM OLD.done_by_id OR NEW.done_note IS DISTINCT FROM OLD.done_note THEN
      RAISE EXCEPTION 'an inspection changes nothing of what was done' USING ERRCODE = 'HIS41';
    END IF;
    IF NEW.inspected_by_id IS DISTINCT FROM actor OR actor IS NULL THEN RAISE EXCEPTION 'a round is inspected by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.inspected_by_id = OLD.done_by_id THEN RAISE EXCEPTION 'nobody inspects a round they did' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.inspected_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a round is inspected now' USING ERRCODE = 'HIS41'; END IF;
  ELSE
    RAISE EXCEPTION 'a round does not move from % to %', OLD.state, NEW.state USING ERRCODE = 'HIS41';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION fac_waste_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
  orig RECORD;
  h_at timestamptz;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a waste entry is never deleted' USING ERRCODE = 'HIS41'; END IF;
  actor := public.his_user_staff_id(public.his_current_user_id());
  IF TG_OP = 'INSERT' THEN
    IF actor IS NULL OR NEW.recorded_by_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'an entry is recorded by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.voided_at IS NOT NULL OR NEW.handover_id IS NOT NULL THEN RAISE EXCEPTION 'an entry is recorded waiting' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.entry_date > public.hospital_today() THEN RAISE EXCEPTION 'an entry is not dated in the future' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.replaces_id IS NULL THEN
      IF NEW.recorded_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'an entry is recorded now' USING ERRCODE = 'HIS41'; END IF;
      IF NEW.entry_date < public.hospital_today() - 1 THEN RAISE EXCEPTION 'an entry is dated today or yesterday' USING ERRCODE = 'HIS41'; END IF;
    ELSE
      SELECT e.unit_id, e.entry_date, e.voided_at, e.voided_by_id, e.recorded_at, e.handover_id INTO orig FROM public.fac_waste_entry e WHERE e.id = NEW.replaces_id;
      IF FOUND AND (orig.voided_by_id IS DISTINCT FROM actor OR orig.voided_at IS DISTINCT FROM now()) THEN
        RAISE EXCEPTION 'a corrected entry is recorded by the person who voided the original, in the same transaction' USING ERRCODE = 'HIS41';
      END IF;
      IF FOUND AND NEW.recorded_at IS DISTINCT FROM orig.recorded_at THEN RAISE EXCEPTION 'a corrected entry keeps the recorded time of the entry it replaces' USING ERRCODE = 'HIS41'; END IF;
      IF NOT FOUND OR orig.voided_at IS NULL OR orig.handover_id IS NOT NULL OR orig.unit_id IS DISTINCT FROM NEW.unit_id OR orig.entry_date IS DISTINCT FROM NEW.entry_date THEN
        RAISE EXCEPTION 'a corrected entry replaces a voided one of the same unit and date' USING ERRCODE = 'HIS41';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.unit_id IS DISTINCT FROM OLD.unit_id OR NEW.entry_date IS DISTINCT FROM OLD.entry_date OR NEW.category IS DISTINCT FROM OLD.category
     OR NEW.bags IS DISTINCT FROM OLD.bags OR NEW.grams IS DISTINCT FROM OLD.grams OR NEW.recorded_at IS DISTINCT FROM OLD.recorded_at OR NEW.recorded_by_id IS DISTINCT FROM OLD.recorded_by_id
     OR NEW.replaces_id IS DISTINCT FROM OLD.replaces_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'what an entry recorded never changes' USING ERRCODE = 'HIS41';
  END IF;
  IF OLD.voided_at IS NOT NULL THEN RAISE EXCEPTION 'a voided entry never changes' USING ERRCODE = 'HIS41'; END IF;
  IF OLD.handover_id IS NOT NULL THEN RAISE EXCEPTION 'a handed-over entry never changes' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.voided_at IS NOT NULL THEN
    IF NEW.handover_id IS NOT NULL THEN RAISE EXCEPTION 'an entry is voided or handed over, not both' USING ERRCODE = 'HIS41'; END IF;
    IF actor IS NULL OR NEW.voided_by_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'an entry is voided by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.voided_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'an entry is voided now' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.voided_by_id IS DISTINCT FROM OLD.recorded_by_id AND NOT public.ipd_unit_may(NULL, public.his_current_user_id(), 'facilities.waste.handover') THEN
      RAISE EXCEPTION 'only the recorder or the waste in-charge voids an entry' USING ERRCODE = 'HIS41';
    END IF;
  ELSIF NEW.handover_id IS NOT NULL THEN
    IF NEW.voided_by_id IS NOT NULL OR NEW.void_reason IS NOT NULL THEN RAISE EXCEPTION 'a handed-over entry is not voided' USING ERRCODE = 'HIS41'; END IF;
    SELECT h.handed_over_at INTO h_at FROM public.fac_waste_handover h WHERE h.id = NEW.handover_id;
    IF NOT FOUND OR h_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'an entry is handed over in the transaction that makes the handover' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.recorded_at > h_at THEN RAISE EXCEPTION 'a handover takes only entries recorded before it started' USING ERRCODE = 'HIS41'; END IF;
  ELSE
    RAISE EXCEPTION 'an entry changes only by being voided or handed over' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NEW;
END $$;

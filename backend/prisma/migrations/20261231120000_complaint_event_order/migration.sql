-- Slice 35 (complaints): the timeline of a complaint is read oldest first, and several entries are written in one transaction (RECEIVED and ALERT_RAISED when a complaint is
-- recorded, REASSIGNED and ALERT_RAISED when it moves). now() is the same for all of them, so the order was a tie. The guard stamps each entry with clock_timestamp(): the time it was
-- actually written, in order. Everything else in the guard is as migration feedback_complaints made it.
CREATE OR REPLACE FUNCTION qa_complaint_event_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  actor uuid := public.his_user_staff_id(public.his_current_user_id());
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'the timeline of a complaint is only ever added to' USING ERRCODE = 'HIS43'; END IF;
  IF actor IS NULL THEN
    IF NEW.by_staff_id IS NOT NULL OR uid NOT IN ('7c1e9a42-3b8d-4f65-a0d7-5e2b6c9f1a38'::uuid, '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid) THEN
      RAISE EXCEPTION 'a timeline entry is written by the signed-in person' USING ERRCODE = 'HIS43';
    END IF;
  ELSIF NEW.by_staff_id IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'a timeline entry is written by the signed-in person' USING ERRCODE = 'HIS43';
  END IF;
  NEW.at := clock_timestamp();
  RETURN NEW;
END $$;

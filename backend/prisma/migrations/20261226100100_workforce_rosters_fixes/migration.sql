-- Slice 30 part 1, fix: the statement triggers that move a roster's version up run an UPDATE of hr_roster, which fires the stamp trigger (his_stamp); that function finds
-- his_current_user_id() through the search path of the session, so these two functions keep `public` on it (as the other rule triggers that write do), instead of pg_catalog alone.
-- Re-created from their definitions in 20261226100000_workforce_rosters, changing only the search path.
CREATE OR REPLACE FUNCTION hr_roster_entry_bump_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.hr_roster SET version = version + 1 WHERE id IN (SELECT DISTINCT roster_id FROM new_rows);
  RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION hr_roster_entry_bump_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.hr_roster SET version = version + 1 WHERE id IN (SELECT DISTINCT roster_id FROM new_rows);
  RETURN NULL;
END $$;

-- Each rule trigger's function is named after its trigger (the database tests rely on it): the amendment's own function, keeping the rule of 20261226100000 (inserted, never changed, by the
-- roster's keeper, on a PUBLISHED roster), and the acknowledgement's function keeps only its own.
DROP TRIGGER hr_roster_amendment_guard ON hr_roster_amendment;
CREATE FUNCTION hr_roster_amendment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r record;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'an amendment is never changed' USING ERRCODE = 'HIS39'; END IF;
  SELECT ro.unit_id, ro.department_id, ro.status::text AS status INTO r FROM public.hr_roster ro WHERE ro.id = NEW.roster_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'the roster does not exist' USING ERRCODE = 'HIS39'; END IF;
  IF NOT public.hr_user_keeps(public.his_current_user_id(), 'hr.roster.write', r.unit_id, r.department_id) THEN
    RAISE EXCEPTION 'a roster is amended by whoever keeps it' USING ERRCODE = 'HIS39';
  END IF;
  IF r.status <> 'PUBLISHED' THEN RAISE EXCEPTION 'only a published roster is amended' USING ERRCODE = 'HIS39'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hr_roster_amendment_guard() FROM PUBLIC;
CREATE TRIGGER hr_roster_amendment_guard BEFORE INSERT OR UPDATE ON hr_roster_amendment FOR EACH ROW EXECUTE FUNCTION hr_roster_amendment_guard();
CREATE OR REPLACE FUNCTION hr_roster_ack_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r record;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'an acknowledgement is never changed' USING ERRCODE = 'HIS39'; END IF;
  SELECT ro.unit_id, ro.department_id, ro.week_start INTO r FROM public.hr_roster ro WHERE ro.id = NEW.roster_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'the roster does not exist' USING ERRCODE = 'HIS39'; END IF;
  IF NOT public.hr_user_keeps(public.his_current_user_id(), 'hr.roster.write', r.unit_id, r.department_id) THEN
    RAISE EXCEPTION 'a shortfall is acknowledged by whoever keeps the roster' USING ERRCODE = 'HIS39';
  END IF;
  IF NEW.date < r.week_start OR NEW.date > r.week_start + 6 OR (r.unit_id IS NOT NULL AND NEW.shift = 'GENERAL') THEN
    RAISE EXCEPTION 'a shortfall is on a date of the roster week and a shift the roster uses' USING ERRCODE = 'HIS39';
  END IF;
  RETURN NEW;
END $$;

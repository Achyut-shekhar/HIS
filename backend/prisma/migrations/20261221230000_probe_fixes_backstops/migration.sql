-- Probe fixes of slice 25 (SE-C4, SE-C3): backstops in the database.
-- SE-C4: no new diet order after a recorded death (the function reads NEW.admission_id, as for the other tables).
CREATE TRIGGER after_death_refuse BEFORE INSERT ON ip_diet_order FOR EACH ROW EXECUTE FUNCTION after_death_refuse();

-- SE-C3: a review of an inpatient LAMA, referral or death is closed only once its stay has ended (its end record is ENDED): until then the LAMA can be
-- withdrawn and the death voided, and a closed review would stay closed after that. A separate trigger, so case_review_guard is left as it is.
CREATE FUNCTION case_review_close_after_end() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status = 'CLOSED' AND OLD.status = 'OPEN' AND NEW.end_record_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.ip_end_record r WHERE r.id = NEW.end_record_id AND r.status = 'ENDED') THEN
    RAISE EXCEPTION 'a review is closed once the stay has ended' USING ERRCODE = 'HIS33';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION case_review_close_after_end() FROM PUBLIC;
CREATE TRIGGER case_review_close_after_end BEFORE UPDATE ON case_review FOR EACH ROW EXECUTE FUNCTION case_review_close_after_end();

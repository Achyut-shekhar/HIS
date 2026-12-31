-- Slice 14, E4.4 and E5.8: identifying an unknown patient. The app may clear patient.is_unknown (never set it: patient_unknown_guard),
-- and only together with a patient_revision of reason IDENTIFIED written for that very change, checked at commit.
GRANT UPDATE (is_unknown) ON patient TO his_app;

CREATE FUNCTION patient_identified_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.sex = 'UNKNOWN' THEN
    RAISE EXCEPTION 'an identified patient has a real sex' USING ERRCODE = 'HIS21';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patient_revision r
                  WHERE r.patient_id = NEW.id AND r.from_version = OLD.version AND r.reason = 'IDENTIFIED') THEN
    RAISE EXCEPTION 'a patient is identified together with its IDENTIFIED revision' USING ERRCODE = 'HIS21';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION patient_identified_revision() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER patient_identified_revision AFTER UPDATE ON patient DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.is_unknown AND NOT NEW.is_unknown) EXECUTE FUNCTION patient_identified_revision();

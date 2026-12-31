-- Ensure every rule trigger has a uniquely named 1-to-1 trigger function (db-guarantees convention).

DROP TRIGGER patient_allergy_state_consistency ON patient_allergy;

CREATE FUNCTION patient_allergy_state_sync() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_state public.patient_allergy_state_kind;
  v_has_active boolean;
BEGIN
  SELECT s.state INTO v_state FROM public.patient_allergy_state s WHERE s.patient_id = NEW.patient_id;
  SELECT EXISTS (SELECT 1 FROM public.patient_allergy a WHERE a.patient_id = NEW.patient_id AND a.status = 'ACTIVE') INTO v_has_active;
  IF v_has_active AND v_state IS DISTINCT FROM 'HAS_ALLERGIES' THEN
    RAISE EXCEPTION 'a patient with an active allergy must have state HAS_ALLERGIES' USING ERRCODE = 'HIS14';
  END IF;
  IF v_state = 'NONE_KNOWN' AND v_has_active THEN
    RAISE EXCEPTION 'cannot record No known allergies while an active allergy exists' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION patient_allergy_state_sync() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER patient_allergy_state_sync AFTER INSERT OR UPDATE ON patient_allergy
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION patient_allergy_state_sync();

DROP TRIGGER consultation_diagnosis_principal_check ON consultation_diagnosis;

CREATE FUNCTION consultation_diagnosis_principal_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_total int;
  v_principal int;
BEGIN
  SELECT count(*)::int, count(*) FILTER (WHERE is_principal)::int
    INTO v_total, v_principal
    FROM public.consultation_diagnosis d
   WHERE d.note_version_id = NEW.note_version_id;
  IF v_total < 1 OR v_principal <> 1 THEN
    RAISE EXCEPTION 'every signed note version must have at least one diagnosis and exactly one principal' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION consultation_diagnosis_principal_check() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER consultation_diagnosis_principal_check AFTER INSERT OR UPDATE ON consultation_diagnosis
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION consultation_diagnosis_principal_check();

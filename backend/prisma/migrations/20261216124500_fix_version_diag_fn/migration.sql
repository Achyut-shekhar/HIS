-- Avoid referencing note_version_id on consultation_note_version (which only has id).
CREATE OR REPLACE FUNCTION consultation_version_diagnoses_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_total int;
  v_principal int;
BEGIN
  SELECT count(*)::int, count(*) FILTER (WHERE is_principal)::int
    INTO v_total, v_principal
    FROM public.consultation_diagnosis d
   WHERE d.note_version_id = NEW.id;
  IF v_total < 1 OR v_principal <> 1 THEN
    RAISE EXCEPTION 'every signed note version must have at least one diagnosis and exactly one principal' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NULL;
END $$;

-- Slice 19 verifier fixes.
-- D1 (HIS27): the early-warning scale in use is never replaced by the app role; a new version waits for the masters approval step.
CREATE OR REPLACE FUNCTION ews_scale_version_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status <> 'PROVISIONAL' THEN
    RAISE EXCEPTION 'a new early-warning scale version starts PROVISIONAL; approval is a separate maker-checker step' USING ERRCODE = 'HIS27';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ews_scale_version) THEN
    RAISE EXCEPTION 'the early-warning scale in use is never replaced directly: a new version comes with the masters approval step' USING ERRCODE = 'HIS27';
  END IF;
  RETURN NEW;
END $$;

-- D2 (HIS11): one uncancelled order of a service per OPD or emergency visit, also across midnight.
CREATE FUNCTION clinical_order_item_one_per_visit() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.encounter e WHERE e.id = NEW.encounter_id AND e.type <> 'IPD')
     AND EXISTS (SELECT 1 FROM public.clinical_order_item x WHERE x.encounter_id = NEW.encounter_id AND x.service_id = NEW.service_id
                   AND x.status = 'ORDERED' AND x.ordered_on < public.hospital_today()) THEN
    RAISE EXCEPTION 'an OPD or emergency visit has one uncancelled order of a service' USING ERRCODE = 'HIS11';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clinical_order_item_one_per_visit() FROM PUBLIC;
CREATE TRIGGER clinical_order_item_one_per_visit BEFORE INSERT ON clinical_order_item FOR EACH ROW EXECUTE FUNCTION clinical_order_item_one_per_visit();

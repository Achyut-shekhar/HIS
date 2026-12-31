-- Early-warning scale master (slice 19, W5/W12, HIS27): the app role cannot add bands to an existing version
-- or insert a version already APPROVED. Approval stays a separate step by the owner.
CREATE FUNCTION ews_scale_version_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status <> 'PROVISIONAL' THEN
    RAISE EXCEPTION 'a new early-warning scale version starts PROVISIONAL; approval is a separate maker-checker step' USING ERRCODE = 'HIS27';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ews_scale_version_guard() FROM PUBLIC;
CREATE TRIGGER ews_scale_version_guard BEFORE INSERT ON ews_scale_version FOR EACH ROW EXECUTE FUNCTION ews_scale_version_guard();

CREATE FUNCTION ews_scale_band_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'an early-warning band never changes: write a new scale version' USING ERRCODE = 'HIS27';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ews_scale_version s WHERE s.id = NEW.version_id AND s.created_at = now()) THEN
    RAISE EXCEPTION 'bands can be added only in the transaction that creates their scale version' USING ERRCODE = 'HIS27';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ews_scale_band_guard() FROM PUBLIC;
CREATE TRIGGER ews_scale_band_guard BEFORE INSERT OR UPDATE ON ews_scale_band FOR EACH ROW EXECUTE FUNCTION ews_scale_band_guard();

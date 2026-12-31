-- A transfer holds a bed exactly while it is BED_HELD. transfer_consistent checks that when the transfer row changes; this checks it when
-- the HOLD changes (a hold released or inserted without the transfer moving), at commit.
CREATE FUNCTION transfer_hold_consistent() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  st public.transfer_status;
  live_holds integer;
BEGIN
  SELECT t.status INTO st FROM public.transfer t WHERE t.id = NEW.transfer_id;
  IF st IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT count(*) INTO live_holds FROM public.bed_reservation r WHERE r.transfer_id = NEW.transfer_id AND r.released_at IS NULL;
  IF live_holds <> (CASE st WHEN 'BED_HELD' THEN 1 ELSE 0 END) THEN
    RAISE EXCEPTION 'a transfer holds a bed exactly while it is BED_HELD' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION transfer_hold_consistent() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER transfer_hold_consistent AFTER INSERT OR UPDATE ON bed_reservation DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.transfer_id IS NOT NULL) EXECUTE FUNCTION transfer_hold_consistent();

-- The class and bed history rows are written only by the change they record (AFTER triggers on bed_class and bed), never by the application.
CREATE FUNCTION bed_history_event_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF pg_trigger_depth() < 2 OR NEW.at <> now() THEN
    RAISE EXCEPTION 'a class or bed history row is written only by the change it records' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION bed_history_event_guard() FROM PUBLIC;
CREATE TRIGGER bed_history_event_guard BEFORE INSERT ON bed_class_service_event FOR EACH ROW EXECUTE FUNCTION bed_history_event_guard();
CREATE TRIGGER bed_history_event_guard BEFORE INSERT ON bed_active_event FOR EACH ROW EXECUTE FUNCTION bed_history_event_guard();

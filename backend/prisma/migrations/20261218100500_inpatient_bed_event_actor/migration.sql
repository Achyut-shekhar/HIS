-- bed_guard writes the bed_state_event under search_path = pg_catalog, where the column default his_current_user_id() does not resolve:
-- the actor is now named with its schema. Same rules.
CREATE OR REPLACE FUNCTION bed_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'VACANT_CLEAN' THEN
      RAISE EXCEPTION 'a new bed is vacant and clean' USING ERRCODE = 'HIS23';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.unit u WHERE u.id = NEW.unit_id AND u.kind IN ('WARD', 'ICU') AND u.active) THEN
      RAISE EXCEPTION 'a bed is in an active ward or ICU unit' USING ERRCODE = 'HIS23';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.bed_class c WHERE c.id = NEW.bed_class_id AND c.active) THEN
      RAISE EXCEPTION 'a bed is of an active bed class' USING ERRCODE = 'HIS23';
    END IF;
    NEW.version := 0;
    NEW.state_since := now();
    NEW.blocked_reason := NULL;
    NEW.change_via := NULL;
    NEW.change_reason := NULL;
    NEW.change_admission_id := NULL;
    NEW.change_transfer_id := NULL;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.code, NEW.unit_id, NEW.bed_class_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.code, OLD.unit_id, OLD.bed_class_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what a bed is never changes' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a bed moves its version by one' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state THEN
    IF NOT EXISTS (
      SELECT 1 FROM (VALUES
        ('VACANT_CLEAN', 'RESERVED', 'RESERVE'), ('VACANT_CLEAN', 'OCCUPIED', 'ALLOT'), ('VACANT_CLEAN', 'BLOCKED', 'BLOCK'),
        ('RESERVED', 'VACANT_CLEAN', 'RELEASE'), ('RESERVED', 'VACANT_CLEAN', 'EXPIRE'), ('RESERVED', 'OCCUPIED', 'ALLOT'),
        ('OCCUPIED', 'VACANT_DIRTY', 'STAY_ENDED'), ('OCCUPIED', 'VACANT_CLEAN', 'STAY_VOIDED'),
        ('VACANT_DIRTY', 'CLEANING', 'START_CLEANING'), ('VACANT_DIRTY', 'BLOCKED', 'BLOCK'),
        ('CLEANING', 'VACANT_CLEAN', 'MARK_READY'), ('CLEANING', 'BLOCKED', 'BLOCK'),
        ('BLOCKED', 'VACANT_DIRTY', 'UNBLOCK')) AS t(f, t, v)
       WHERE t.f = OLD.state::text AND t.t = NEW.state::text AND t.v = NEW.change_via) THEN
      RAISE EXCEPTION 'a bed does not move from % to % that way (bed_transition_refused)', OLD.state, NEW.state USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.change_via IN ('ALLOT', 'STAY_ENDED', 'STAY_VOIDED') AND NEW.change_admission_id IS NULL THEN
      RAISE EXCEPTION 'a bed taken or freed by a stay names the admission' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.change_via = 'BLOCK' THEN
      IF NEW.change_reason IS NULL THEN
        RAISE EXCEPTION 'a blocked bed has a reason' USING ERRCODE = 'HIS23';
      END IF;
      NEW.blocked_reason := NEW.change_reason;
    ELSE
      NEW.blocked_reason := NULL;
    END IF;
    INSERT INTO public.bed_state_event (bed_id, from_state, to_state, via, reason, admission_id, transfer_id, created_by_id)
    VALUES (NEW.id, OLD.state, NEW.state, NEW.change_via, NEW.change_reason, NEW.change_admission_id, NEW.change_transfer_id, public.his_current_user_id());
    NEW.state_since := now();
  ELSE
    NEW.state_since := OLD.state_since;
    NEW.blocked_reason := OLD.blocked_reason;
  END IF;
  NEW.change_via := NULL;
  NEW.change_reason := NULL;
  NEW.change_admission_id := NULL;
  NEW.change_transfer_id := NULL;
  RETURN NEW;
END $$;

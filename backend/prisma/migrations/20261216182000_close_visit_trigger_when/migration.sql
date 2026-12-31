-- The not-seen completeness check (HIS11, at commit) is queued only for a row that is NOT_SEEN: every other
-- update of a visit leaves no pending trigger event (a pending event forbids ALTER TABLE in the same
-- transaction, which the guard tests rely on), and the check costs nothing on the doctor's and cashier's updates.
DROP TRIGGER encounter_not_seen_reversed ON encounter;
CREATE CONSTRAINT TRIGGER encounter_not_seen_reversed AFTER UPDATE ON encounter
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status = 'NOT_SEEN') EXECUTE FUNCTION encounter_not_seen_reversed();

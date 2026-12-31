-- Slice 24: the constraint trigger that checks an admission against its end record is named after its function (admission_consistent), as on bed_stay.
DROP TRIGGER admission_end_consistent ON admission_end;
CREATE CONSTRAINT TRIGGER admission_consistent AFTER INSERT ON admission_end DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION admission_consistent();

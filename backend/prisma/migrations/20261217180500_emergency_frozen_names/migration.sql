-- Slice 14: each rule trigger's function is named after its trigger and may be called by no one but the owner (db-guarantees).
-- The freeze triggers keep the name aa_ed_frozen where they look the case up by encounter, and the other four are
-- aa_ed_frozen_by_case (they look it up by the case); the first letters keep them first among the BEFORE triggers.
ALTER FUNCTION ed_frozen_guard() RENAME TO aa_ed_frozen;
ALTER FUNCTION ed_frozen_by_case_guard() RENAME TO aa_ed_frozen_by_case;
ALTER TRIGGER aa_ed_frozen ON ed_triage RENAME TO aa_ed_frozen_by_case;
ALTER TRIGGER aa_ed_frozen ON ed_doctor_assignment RENAME TO aa_ed_frozen_by_case;
ALTER TRIGGER aa_ed_frozen ON ed_medication_given RENAME TO aa_ed_frozen_by_case;
ALTER TRIGGER aa_ed_frozen ON ed_disposition RENAME TO aa_ed_frozen_by_case;
REVOKE ALL ON FUNCTION aa_ed_frozen() FROM PUBLIC;
REVOKE ALL ON FUNCTION aa_ed_frozen_by_case() FROM PUBLIC;

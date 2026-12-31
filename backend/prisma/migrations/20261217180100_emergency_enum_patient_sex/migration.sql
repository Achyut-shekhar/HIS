-- Slice 14 (emergency): the sex of an arrival nobody could identify. Its own migration (see the encounter type one); the CHECK that
-- allows UNKNOWN only on an is_unknown patient is in emergency_tables.
ALTER TYPE patient_sex ADD VALUE 'UNKNOWN';

-- Slice 14 (emergency): an unknown patient is named by the server "Unknown male, about 35" ("Unknown female, ...", "Unknown person, ...",
-- "..., under 1 year"). The name shape of a patient allowed letters only, so it now has two shapes: a known patient's (as before) and
-- the unknown patient's own. Identifying the patient (is_unknown false) needs a real name again: the CHECK refuses the old one.
ALTER TABLE patient DROP CONSTRAINT patient_full_name_shape;
ALTER TABLE patient ADD CONSTRAINT patient_full_name_shape CHECK (
  full_name = btrim(full_name) AND full_name !~ '  ' AND name_key <> ''
  AND CASE WHEN is_unknown THEN full_name ~ '^Unknown (male|female|person), (about [0-9]{1,3}|under 1 year)$'
           ELSE full_name ~ '^[A-Za-z][A-Za-z .''-]{1,99}$' END);

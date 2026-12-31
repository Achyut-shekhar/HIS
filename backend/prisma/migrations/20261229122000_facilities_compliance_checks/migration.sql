-- The CHECKs of migration 20261229120000_facilities_compliance on a reason that is required in one state (a no-expiry term, a surrendered licence, an abandoned renewal, an inactive duty) let a
-- missing reason through: char_length(btrim(NULL)) BETWEEN 5 AND 300 is NULL, and a CHECK passes on NULL. Each is re-made with IS NOT NULL in front of the length test.
ALTER TABLE fac_licence DROP CONSTRAINT fac_licence_shape;
ALTER TABLE fac_licence
  ADD CONSTRAINT fac_licence_shape CHECK (
    char_length(btrim(name)) BETWEEN 3 AND 120 AND char_length(btrim(authority)) BETWEEN 3 AND 120
    AND lead_days BETWEEN 15 AND 365 AND version >= 0
    AND ((state = 'ACTIVE' AND surrendered_at IS NULL AND surrendered_by_id IS NULL AND surrender_reason IS NULL)
      OR (state = 'SURRENDERED' AND surrendered_at IS NOT NULL AND surrendered_by_id IS NOT NULL
          AND surrender_reason IS NOT NULL AND char_length(btrim(surrender_reason)) BETWEEN 5 AND 300)));

ALTER TABLE fac_licence_term DROP CONSTRAINT fac_licence_term_shape;
ALTER TABLE fac_licence_term
  ADD CONSTRAINT fac_licence_term_shape CHECK (
    char_length(btrim(licence_number)) BETWEEN 1 AND 80 AND char_length(btrim(filed_at)) BETWEEN 3 AND 200
    AND ((valid_until IS NULL AND no_expiry_reason IS NOT NULL AND char_length(btrim(no_expiry_reason)) BETWEEN 5 AND 200)
      OR (valid_until IS NOT NULL AND valid_until >= valid_from AND no_expiry_reason IS NULL)));

ALTER TABLE fac_licence_renewal DROP CONSTRAINT fac_licence_renewal_shape;
ALTER TABLE fac_licence_renewal
  ADD CONSTRAINT fac_licence_renewal_shape CHECK (
    char_length(btrim(application_ref)) BETWEEN 3 AND 80 AND (note IS NULL OR char_length(btrim(note)) >= 3)
    AND ((status = 'OPEN' AND closed_at IS NULL AND closed_by_id IS NULL AND abandon_reason IS NULL AND term_id IS NULL)
      OR (status = 'RENEWED' AND closed_at IS NOT NULL AND closed_by_id IS NOT NULL AND abandon_reason IS NULL AND term_id IS NOT NULL)
      OR (status = 'ABANDONED' AND closed_at IS NOT NULL AND closed_by_id IS NOT NULL
          AND abandon_reason IS NOT NULL AND char_length(btrim(abandon_reason)) BETWEEN 5 AND 300 AND term_id IS NULL)));

ALTER TABLE fac_statutory_duty DROP CONSTRAINT fac_statutory_duty_shape;
ALTER TABLE fac_statutory_duty
  ADD CONSTRAINT fac_statutory_duty_shape CHECK (
    char_length(btrim(name)) BETWEEN 3 AND 120 AND lead_days BETWEEN 7 AND 180 AND version >= 0
    AND (frequency_months IS NULL OR frequency_months BETWEEN 1 AND 60)
    AND (frequency_months IS NOT NULL OR mode = 'FROM_DONE')
    AND (due_on IS NOT NULL OR frequency_months IS NULL)
    AND ((active AND deactivated_at IS NULL AND deactivated_by_id IS NULL AND deactivated_reason IS NULL)
      OR (NOT active AND deactivated_at IS NOT NULL AND deactivated_by_id IS NOT NULL
          AND deactivated_reason IS NOT NULL AND char_length(btrim(deactivated_reason)) BETWEEN 5 AND 300)));

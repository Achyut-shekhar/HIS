-- FH-V2: a FIXED duty whose next due date passed 2199 through Record done must still accept a frequency or mode change (which copies due_on into first_due_on):
-- first_due_on may be as far as due_on (2299). The API still limits what a person types to 2199.
ALTER TABLE fac_statutory_duty DROP CONSTRAINT fac_statutory_duty_near_dates;
ALTER TABLE fac_statutory_duty
  ADD CONSTRAINT fac_statutory_duty_near_dates CHECK (first_due_on BETWEEN DATE '1900-01-01' AND DATE '2299-12-31' AND (due_on IS NULL OR due_on BETWEEN DATE '1900-01-01' AND DATE '2299-12-31'));

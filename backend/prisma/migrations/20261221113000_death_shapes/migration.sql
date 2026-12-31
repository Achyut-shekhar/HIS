-- Slice 25 (E6, E10, E12): death. Shapes, audit and grants of the death tables and the patient's deceased mark (the tables are in death_records, the guards in death_guards).
-- The causes are laid out as on the medical certificate (SE6): (a) the immediate cause, (b) and (c) antecedent causes, the underlying cause the last line filled.

ALTER TABLE ip_death_detail ADD CONSTRAINT ip_death_detail_shape CHECK (
  manner_of_death IN ('NATURAL', 'ACCIDENT', 'SUICIDE', 'HOMICIDE', 'PENDING_INVESTIGATION')
  AND underlying_line IN ('A', 'B', 'C') AND char_length(btrim(cause_immediate)) >= 3 AND char_length(btrim(underlying_text)) >= 3
  AND (cause_b IS NOT NULL OR (cause_b_interval IS NULL AND cause_c IS NULL))
  AND (cause_c IS NOT NULL OR cause_c_interval IS NULL)
  AND (cause_b IS NULL OR char_length(btrim(cause_b)) >= 3) AND (cause_c IS NULL OR char_length(btrim(cause_c)) >= 3)
  AND underlying_line = CASE WHEN cause_c IS NOT NULL THEN 'C' WHEN cause_b IS NOT NULL THEN 'B' ELSE 'A' END
  AND underlying_text = CASE WHEN cause_c IS NOT NULL THEN cause_c WHEN cause_b IS NOT NULL THEN cause_b ELSE cause_immediate END
  AND (resuscitation_attempted = (resuscitation_note IS NOT NULL)) AND (resuscitation_note IS NULL OR char_length(btrim(resuscitation_note)) >= 3)
  AND (NOT medico_legal_auto OR medico_legal) AND (medico_legal OR medico_legal_note IS NULL)
  AND ((relatives_recorded_at IS NULL) = (relatives_none_known IS NULL)) AND ((relatives_recorded_at IS NULL) = (relatives_informed_by_staff_id IS NULL))
  AND (relatives_none_known IS NULL OR CASE WHEN relatives_none_known
        THEN relatives_name IS NULL AND relatives_relation IS NULL AND relatives_phone IS NULL AND relatives_informed_at IS NULL
             AND relatives_note IS NOT NULL AND char_length(btrim(relatives_note)) >= 10
        ELSE relatives_name IS NOT NULL AND relatives_relation IS NOT NULL AND relatives_informed_at IS NOT NULL END)
  AND (relatives_recorded_at IS NOT NULL OR (relatives_name IS NULL AND relatives_relation IS NULL AND relatives_phone IS NULL AND relatives_informed_at IS NULL AND relatives_note IS NULL))
  AND ((body_left_at IS NULL) = (body_destination IS NULL)) AND ((body_left_at IS NULL) = (body_left_by_staff_id IS NULL))
  AND (body_destination IS NULL OR body_destination IN ('MORTUARY', 'HANDED_OVER')));
ALTER TABLE ip_death_certificate ADD CONSTRAINT ip_death_certificate_shape CHECK (
  version_no >= 1 AND ((version_no = 1) = (amendment_reason IS NULL)) AND (amendment_reason IS NULL OR char_length(btrim(amendment_reason)) >= 10)
  AND manner_of_death IN ('NATURAL', 'ACCIDENT', 'SUICIDE', 'HOMICIDE', 'PENDING_INVESTIGATION')
  AND char_length(btrim(cause_immediate)) >= 3
  AND (cause_b IS NOT NULL OR (cause_b_interval IS NULL AND cause_c IS NULL)) AND (cause_c IS NOT NULL OR cause_c_interval IS NULL)
  AND underlying_line = CASE WHEN cause_c IS NOT NULL THEN 'C' WHEN cause_b IS NOT NULL THEN 'B' ELSE 'A' END
  AND underlying_text = CASE WHEN cause_c IS NOT NULL THEN cause_c WHEN cause_b IS NOT NULL THEN cause_b ELSE cause_immediate END);
ALTER TABLE ip_body_handover ADD CONSTRAINT ip_body_handover_shape CHECK (
  handed_to IN ('RELATIVES', 'POLICE') AND handed_by_staff_id <> witness_staff_id
  AND CASE handed_to
        WHEN 'RELATIVES' THEN relative_name IS NOT NULL AND relative_relation IS NOT NULL AND id_proof_type IN ('AADHAAR', 'VOTER_ID', 'DRIVING_LICENCE', 'PASSPORT', 'PAN', 'OTHER')
                              AND id_proof_last4 ~ '^[A-Za-z0-9]{4}$' AND relative_phone IS NOT NULL
                              AND officer_name IS NULL AND officer_rank IS NULL AND badge_no IS NULL AND police_station IS NULL AND police_reference IS NULL
        ELSE officer_name IS NOT NULL AND officer_rank IS NOT NULL AND badge_no IS NOT NULL AND police_station IS NOT NULL AND police_reference IS NOT NULL
             AND relative_name IS NULL AND relative_relation IS NULL AND id_proof_type IS NULL AND id_proof_last4 IS NULL AND relative_phone IS NULL END);
ALTER TABLE ip_death_registration ADD CONSTRAINT ip_death_registration_shape CHECK (char_length(btrim(registration_reference)) >= 1);

SELECT his_enable_audit('ip_death_detail', 'full', ARRAY['end_record_id']);
SELECT his_enable_audit('ip_death_certificate', 'full');
SELECT his_enable_audit('ip_body_handover', 'full', ARRAY['end_record_id']);
SELECT his_enable_audit('ip_death_registration', 'full', ARRAY['end_record_id']);
REVOKE ALL ON ip_death_detail, ip_death_certificate, ip_body_handover, ip_death_registration FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ip_death_detail, ip_death_certificate, ip_body_handover, ip_death_registration TO his_app;
-- Never DELETE. The certificate, the handover and the registration are insert-only. The death detail moves only for the steps set once (relatives informed,
-- the body leaving the ward) and the medico-legal flag (false to true only).
GRANT UPDATE (medico_legal, medico_legal_note, relatives_recorded_at, relatives_informed_by_staff_id, relatives_none_known, relatives_name, relatives_relation, relatives_phone,
              relatives_informed_at, relatives_note, body_left_at, body_destination, body_left_by_staff_id) ON ip_death_detail TO his_app;

-- The patient's deceased mark (E10): set by an inpatient death or an emergency DEATH disposition, cleared only by the death void; the guard is in death_guards.
GRANT UPDATE (deceased_at, deceased_source, deceased_source_id) ON patient TO his_app;
ALTER TABLE patient ADD CONSTRAINT patient_deceased_shape CHECK (
  ((deceased_at IS NULL) = (deceased_source IS NULL)) AND ((deceased_at IS NULL) = (deceased_source_id IS NULL))
  AND (deceased_source IS NULL OR deceased_source IN ('INPATIENT_DEATH', 'ED_DEATH')));

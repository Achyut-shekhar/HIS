-- Slice 14: no one but the owner may call a rule trigger's function (db-guarantees); the guards of emergency_tables had kept the default PUBLIC execute.
REVOKE ALL ON FUNCTION ed_case_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION encounter_ed_case_exists() FROM PUBLIC;
REVOKE ALL ON FUNCTION ed_triage_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION ed_doctor_assignment_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION ed_medication_given_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION ed_disposition_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION ed_handover_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION patient_unknown_guard() FROM PUBLIC;

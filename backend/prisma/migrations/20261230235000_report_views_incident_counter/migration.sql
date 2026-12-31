-- The report role must not read who took an incident number or registered a medico-legal case: the counter rows carry the login and the time.
CREATE OR REPLACE VIEW report_audit_event WITH (security_barrier = true) AS
  SELECT id, occurred_at, table_name, row_id, action, user_id, request_id, changed_fields, row_digest
    FROM audit_event
   WHERE table_name NOT IN ('mlc_record', 'mlc_record_version', 'qa_incident', 'qa_incident_action', 'qa_incident_event', 'alert', 'alert_recipient', 'alert_event')
     AND NOT (table_name = 'ed_case' AND 'is_mlc' = ANY (changed_fields))
     AND NOT (table_name = 'number_series_counter' AND (row_id LIKE 'quality.incident:%' OR row_id LIKE 'ed.mlc:%'));

CREATE OR REPLACE VIEW report_number_series_counter WITH (security_barrier = true) AS
  SELECT * FROM number_series_counter WHERE series NOT IN ('ed.mlc', 'quality.incident');

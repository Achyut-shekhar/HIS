-- Slice 14: his_record_access (SECURITY DEFINER, so it runs as the owner) checks the row exists before it logs an open: the owner's read
-- is filtered by the same test, on the acting user's grants. An owner connection with no acting user (a console, a migration)
-- therefore sees no medico-legal row at all.
DROP POLICY mlc_record_read ON mlc_record;
DROP POLICY mlc_version_read ON mlc_record_version;
CREATE POLICY mlc_record_read ON mlc_record FOR SELECT TO his_app, his_owner
  USING (his_mlc_can_read(unit_id) OR his_mlc_can_write(ed_case_id));
CREATE POLICY mlc_version_read ON mlc_record_version FOR SELECT TO his_app, his_owner
  USING (EXISTS (SELECT 1 FROM mlc_record r WHERE r.id = mlc_record_id));

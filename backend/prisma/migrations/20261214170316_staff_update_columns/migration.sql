-- =====================================================================
-- Hand-written: what the app may change on a staff record (Phase 0 slice A;
-- docs/specs/phase-0-admin-logins-2fa.md, section 4, PATCH /hr/staff/:id).
-- Nothing here changes what Prisma models, so the drift check is unaffected.
-- test/access-db.test.js ("staff updates") tries every column.
-- =====================================================================

-- Until now his_app could UPDATE every staff column. HR edits only the name,
-- designation, department and status (with the row version); the employee
-- number and the joining date never change once the record exists, and the
-- last working date belongs to the staff exit (a later slice, which grants it
-- when it is built). The stamp columns are written by his_stamp, which needs
-- no grant. The column grants also let his_app lock a staff row
-- (SELECT ... FOR UPDATE), as creating a login does.
REVOKE UPDATE ON staff FROM his_app;
GRANT UPDATE (full_name, designation_id, department_id, status, version) ON staff TO his_app;

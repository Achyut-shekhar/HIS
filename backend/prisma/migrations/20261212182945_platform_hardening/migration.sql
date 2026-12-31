-- =====================================================================
-- Hand-written: hardening from the Phase 0 security review.
-- Nothing here changes a table Prisma models, so the drift check is unaffected.
-- =====================================================================

-- 1. The audit trigger runs with its owner's rights (SECURITY DEFINER). With
-- pg_temp last on its search_path, no temporary table or function created by a
-- caller can stand in for public.audit_event or his_current_user_id().
ALTER FUNCTION his_audit() SET search_path = pg_catalog, public, pg_temp;

-- Nobody but the owner creates objects in "public" (PostgreSQL 15+ already
-- defaults to this; stated here so an older or hand-made database gets it too).
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- No role but the owner may create temporary objects in this database.
DO $$
BEGIN
  EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM his_app, his_report', current_database());
END $$;

-- 2. The reporting role reads records, never secrets. Before this it could SELECT
-- every table, including password hashes, refresh-token hashes and login
-- counters. Now it is granted table by table, and app_user column by column, so
-- a new table or column is invisible to reports until a migration grants it.
REVOKE SELECT ON ALL TABLES IN SCHEMA public FROM his_report;
REVOKE SELECT ON ALL TABLES IN SCHEMA his_partitions FROM his_report;
REVOKE USAGE ON SCHEMA his_partitions FROM his_report; -- reports read audit_event through the parent

GRANT SELECT ON
  role, role_permission, user_role, department, unit, designation, staff,
  audit_event, security_event
  TO his_report;

GRANT SELECT (
  id, username, display_name, kind, status, password_changed_at, must_change_password,
  access_ends_at, staff_id, version, created_at, created_by_id, updated_at, updated_by_id
) ON app_user TO his_report;
-- Not granted to his_report: app_user.password_hash, app_user.token_version,
-- session, refresh_token, rate_limit, _prisma_migrations.

-- 3. The hospital's calendar date of any instant, so SQL can turn a timestamp
-- into a date the same way the app does (shared/src/dates.js) and tests can
-- check it at fixed instants. IMMUTABLE so it can be used in indexes.
CREATE FUNCTION hospital_date(ts timestamptz) RETURNS date
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT (ts AT TIME ZONE 'Asia/Kolkata')::date $$;

CREATE OR REPLACE FUNCTION hospital_today() RETURNS date
LANGUAGE sql STABLE PARALLEL SAFE AS $$ SELECT public.hospital_date(now()) $$;

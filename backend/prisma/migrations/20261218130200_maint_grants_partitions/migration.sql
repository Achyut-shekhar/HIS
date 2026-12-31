-- Phase 2 slice 17, the housekeeping jobs (spec W8, W9): his_maint (until now a role that could only CONNECT) gets exactly what the
-- three purges and the audit-partition job need, and nothing else. `npm run db:bootstrap` gives the role its login and password; this
-- migration only grants. A test lists these grants and fails on any other.

-- The purges' WHERE clauses read a few columns; the DELETEs are the only writes. No UPDATE, INSERT or TRUNCATE anywhere, no other table.
GRANT USAGE ON SCHEMA public TO his_maint;
GRANT DELETE ON refresh_token, rate_limit, idempotency_key TO his_maint;
GRANT SELECT (id, session_id) ON refresh_token TO his_maint;
GRANT SELECT (id, revoked_at, absolute_expires_at) ON session TO his_maint;
GRANT SELECT (key, expire) ON rate_limit TO his_maint;
GRANT SELECT (id, created_at) ON idempotency_key TO his_maint;

-- Audit partitions ahead (W9). his_ensure_audit_partitions (foundation migration) creates the missing monthly partitions of audit_event
-- and is idempotent, but creating a table needs the owner. This wrapper runs as its owner (his_owner), pins its search path, creates
-- nothing but those partitions, and is callable by his_maint only. It returns how many rows sit in the default partition (rows that
-- arrived before their month's partition existed; they are not moved: a partition cannot be cut out of rows already in the default one),
-- so his_maint never needs SELECT on audit_event.
CREATE FUNCTION his_job_audit_partitions(months_ahead int DEFAULT 3) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  in_default bigint;
BEGIN
  IF months_ahead IS NULL OR months_ahead < 0 OR months_ahead > 12 THEN
    RAISE EXCEPTION 'months_ahead must be from 0 to 12' USING ERRCODE = '22023';
  END IF;
  PERFORM public.his_ensure_audit_partitions(months_ahead);
  SELECT count(*) INTO in_default FROM his_partitions.audit_event_default;
  RETURN in_default;
END $$;
REVOKE ALL ON FUNCTION his_job_audit_partitions(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION his_job_audit_partitions(int) TO his_maint;

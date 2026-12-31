// What PUBLIC may execute in a HIS database, narrowed (slice 35, FC-P2). PostgreSQL lets every role run the advisory-lock functions and the large-object
// functions. The staff API's named locks (platform/db/locks.js) are advisory locks on public names, so the patient feedback login (his_patient), the only
// login a patient-facing process holds, could freeze registration or billing hospital-wide, and could fill pg_largeobject without limit. Only the owner of
// the functions (the superuser who made the cluster) can take that execute right away from PUBLIC, so `npm run db:bootstrap` does it, in his_dev and in the
// base template database his_base that the test and e2e databases are copied from. The three logins that need the functions get them back.
export const BASE_TEMPLATE = "his_base";

// The functions are found by name in pg_catalog, every argument form (xact and shared locks, try and unlock variants).
export const RESTRICT_BUILTINS_SQL = `
DO $do$
DECLARE f regprocedure;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_catalog.pg_proc p
     WHERE p.pronamespace = 'pg_catalog'::regnamespace
       AND (p.proname LIKE 'pg\\_advisory\\_%' OR p.proname LIKE 'pg\\_try\\_advisory\\_%'
            OR p.proname IN ('lo_create', 'lo_creat', 'lo_from_bytea', 'lo_open', 'lowrite', 'lo_put', 'lo_truncate', 'lo_truncate64', 'lo_unlink'))
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO his_owner, his_app, his_maint', f);
  END LOOP;
END $do$`;

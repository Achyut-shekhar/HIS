-- =====================================================================
-- Hand-written: every session in this database defaults to UTC.
-- =====================================================================
-- Prisma's Postgres adapter assumes UTC sessions (see src/platform/db/client.js).
-- The app also sets TimeZone=UTC on each connection; this default covers every
-- other client (reports, psql, scripts) and a connection that forgets. The
-- hospital's local date always comes from hospital_date(), which names
-- Asia/Kolkata itself and does not depend on the session zone.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'UTC');
END $$;

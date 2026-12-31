-- The two triggers that keep rad_machine_block in step write a row whose own stamp trigger (his_stamp) has no search path of its own and
-- calls his_current_user_id() by its bare name, so under the caller's "pg_catalog" alone it fails with "function does not exist". Like
-- stock_ledger_guard (which writes the balance rows), they keep public on their path. Nothing else about them changes.
ALTER FUNCTION rad_booking_block_sync() SET search_path = pg_catalog, public;
ALTER FUNCTION rad_downtime_block_sync() SET search_path = pg_catalog, public;

-- bed_guard writes the bed_state_event, and the stamp trigger of that row has no search path of its own (it needs public for
-- his_current_user_id()), as stock_ledger_guard before it: this one guard function also pins public.
ALTER FUNCTION bed_guard() SET search_path = pg_catalog, public;

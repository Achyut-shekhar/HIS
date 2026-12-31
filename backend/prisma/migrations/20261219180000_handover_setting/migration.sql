-- Slice 21 (H4): the handover_first_date setting, YYYY-MM-DD hospital date, registered like census_first_date. The "not handed over" flag fires
-- only for shifts starting on or after it (unset: off). Re-creates both CHECKs of app_setting from their latest definitions (20261219101000 and
-- 20261218130100): the value's shape, and "the date exists" (2026-02-31 matches the pattern, the cast refuses it) for both date keys.
ALTER TABLE app_setting DROP CONSTRAINT app_setting_value;
ALTER TABLE app_setting
  ADD CONSTRAINT app_setting_value CHECK (
    CASE key
      WHEN 'census_first_date' THEN value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      WHEN 'handover_first_date' THEN value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      WHEN 'refresh_token_retention_days' THEN value ~ '^[1-9][0-9]{0,3}$'
      WHEN 'round_due_time' THEN value ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      ELSE false
    END
  );
ALTER TABLE app_setting DROP CONSTRAINT app_setting_date_exists;
ALTER TABLE app_setting
  ADD CONSTRAINT app_setting_date_exists CHECK (CASE WHEN key IN ('census_first_date', 'handover_first_date') THEN to_char(value::date, 'YYYY-MM-DD') = value ELSE true END);

// Settings the API and the worker must agree on, kept in the database (table app_setting), not in an environment variable two
// processes would each read. Known keys only: the database refuses any other key or a malformed value (app_setting_value CHECK).
// Reads work on a Prisma client or a transaction; writes belong inside withTx (the table is audited).
import { isDateOnly } from "@his/shared/dates";
import { REFRESH_TOKEN_RETENTION_DAYS_DEFAULT } from "@his/shared/census-rules";
import { isRoundDueTime, ROUND_DUE_TIME_DEFAULT } from "@his/shared/ews-rules";

export const SETTING_KEYS = Object.freeze({
  /** YYYY-MM-DD: the first date the midnight census runs for. Unset: the census is not switched on. */
  CENSUS_FIRST_DATE: "census_first_date",
  /** Whole days a refresh token is kept after its session ended (open decision L10). Unset: 90. */
  REFRESH_TOKEN_RETENTION_DAYS: "refresh_token_retention_days",
  /** HH:MM hospital time: after it, an admitted patient with no round note today is "Not seen today" (slice 19, W9). Unset: 12:00. */
  ROUND_DUE_TIME: "round_due_time",
  /** YYYY-MM-DD: the first shift date the "handover not done" flag applies to (slice 21, H4). Unset: that flag is off. */
  HANDOVER_FIRST_DATE: "handover_first_date",
});

const KNOWN = new Set(Object.values(SETTING_KEYS));

/** The raw value of a setting, or null when it is not set. */
export async function getSetting(db, key) {
  if (!KNOWN.has(key)) throw new TypeError(`unknown setting ${key}`);
  const row = await db.appSetting.findUnique({ where: { key }, select: { value: true } });
  return row?.value ?? null;
}

/** census_first_date as YYYY-MM-DD, or null when the census is not switched on. */
export async function getCensusFirstDate(db) {
  const value = await getSetting(db, SETTING_KEYS.CENSUS_FIRST_DATE);
  return value !== null && isDateOnly(value) ? value : null;
}

/** handover_first_date as YYYY-MM-DD, or null when the "handover not done" flag is off. */
export async function getHandoverFirstDate(db) {
  const value = await getSetting(db, SETTING_KEYS.HANDOVER_FIRST_DATE);
  return value !== null && isDateOnly(value) ? value : null;
}

/** refresh_token_retention_days as a whole number (default 90). */
export async function getRefreshTokenRetentionDays(db) {
  const value = await getSetting(db, SETTING_KEYS.REFRESH_TOKEN_RETENTION_DAYS);
  const n = value === null ? NaN : Number(value);
  return Number.isInteger(n) && n >= 1 ? n : REFRESH_TOKEN_RETENTION_DAYS_DEFAULT;
}

/** round_due_time as HH:MM (default 12:00). */
export async function getRoundDueTime(db) {
  const value = await getSetting(db, SETTING_KEYS.ROUND_DUE_TIME);
  return value !== null && isRoundDueTime(value) ? value : ROUND_DUE_TIME_DEFAULT;
}

/** Sets a setting (inside withTx). The database checks the key and the value's shape. */
export async function setSetting(tx, key, value) {
  if (!KNOWN.has(key)) throw new TypeError(`unknown setting ${key}`);
  const text = String(value);
  await tx.appSetting.upsert({ where: { key }, create: { key, value: text }, update: { value: text } });
}

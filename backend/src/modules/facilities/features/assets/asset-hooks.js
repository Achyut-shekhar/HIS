// The places the asset page and the asset lists are completed by the parts of this slice that own other tables (PM and calibration, breakdowns, requests). Each registers once, at import:
//
//   registerAssetDetailExtra(async (db, { row, today, now, caller }) => partial)   the partial is merged into the AssetDetail (lastPmOn, calibrationValidUntil, pmHistory, calibrations,
//                                                                                    openBreakdown, breakdowns, requests, requestsLast30Days, and youCan keys to override under `youCan`)
//   setUpkeepDatesSource(async (db, assetIds) => Map(assetId -> { lastPmOn, latestValidUntil, calibrationDueFrom }))   the dates the next PM and calibration are counted from (default: none done)
//   setUpkeepFlagSql((flag, today) => Prisma.Sql | null)   the SQL condition (alias a = fac_asset) of a PM or calibration flag filter on the asset list (default: counted from the commissioning date)
//
// The defaults are right while no PM or calibration has been recorded, so the asset register works before those parts are built.
import { Prisma } from "@prisma/client";
import { FLAG_SOON_DAYS } from "@his/shared/facilities-rules";

const extras = [];
export const registerAssetDetailExtra = (fn) => {
  if (typeof fn !== "function") throw new TypeError("registerAssetDetailExtra needs a function");
  extras.push(fn);
};
export async function assetDetailExtras(db, ctx) {
  const parts = [];
  for (const fn of extras) parts.push((await fn(db, ctx)) ?? {});
  return parts;
}

let datesSource = async () => new Map();
export const setUpkeepDatesSource = (fn) => {
  datesSource = fn;
};
export const upkeepDatesOf = (db, assetIds) => datesSource(db, assetIds);

const dueSql = (column, today, flag) => {
  const due = Prisma.sql`(a.commissioned_on + make_interval(months => ${column}))::date`;
  const open = Prisma.sql`a.status <> 'RETIRED' AND ${column} IS NOT NULL`;
  return flag === "OVERDUE"
    ? Prisma.sql`(${open} AND ${due} < ${today}::date)`
    : Prisma.sql`(${open} AND ${due} >= ${today}::date AND ${due} <= ${today}::date + ${FLAG_SOON_DAYS}::int)`;
};
let flagSql = (flag, today) => {
  const pm = Prisma.raw("a.pm_every_months");
  const cal = Prisma.raw("a.calibration_every_months");
  if (flag === "PM_OVERDUE") return dueSql(pm, today, "OVERDUE");
  if (flag === "PM_DUE_SOON") return dueSql(pm, today, "SOON");
  if (flag === "CALIBRATION_OVERDUE") return dueSql(cal, today, "OVERDUE");
  if (flag === "CALIBRATION_DUE_SOON") return dueSql(cal, today, "SOON");
  return null;
};
export const setUpkeepFlagSql = (fn) => {
  flagSql = fn;
};
export const upkeepFlagSql = (flag, today) => flagSql(flag, today);

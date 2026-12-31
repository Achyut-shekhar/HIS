// Building the monthly pack of a month that is over (slice 37, M5, M6, M7). As the system user, in one transaction: the pack, the value of every hospital KPI, a scorecard for each doctor with activity in the
// month (with the scorecard KPIs), the department figures (only where at least 3 doctors have a scorecard), and the alerts. Before that, any day of the month with no frozen daily numbers is frozen, so the month is
// complete. Every number is worked out by the shared kpiResult and departmentFigure, and is STORED only when its KPI has a signed definition whose formula version is the catalogue's: an unsigned KPI has
// no number in the pack, not even a numerator.
import { ALERT_KINDS, ROLE_MEDICAL_SUPERINTENDENT } from "@his/shared/alert-rules";
import { startOfHospitalDay } from "@his/shared/dates";
import {
  DEPARTMENT_MIN_DOCTORS,
  MONTHLY_MEASURE_CODES,
  MONTHLY_PACK_DEADLINE_MINUTES,
  PACK_KPI_CODES,
  SCORECARD_KPI_CODES,
  KPI_BY_CODE,
  departmentFigure,
  kpiResult,
  monthDays,
  monthFirstDay,
  monthLabel,
  monthRange,
  nextMonth,
  packAudience,
  releaseAtOf,
} from "@his/shared/kpi-rules";
import { raiseAlert } from "#platform/alerts/index.js";
import { freezeDate } from "../snapshots/snapshots.service.js";
import * as repo from "./monthly.repo.js";

export const BUILT_TITLE = (month, audience) => `The monthly MIS for ${monthLabel(month)} is built (${audience === "LIVE" ? "live" : "shadow"})`;
export const READY_TITLE = (month) => `Your scorecard for ${monthLabel(month)} is ready`;

/** A monthly definition's answer as a whole number from 0 or null. Anything else is a bug in the definition. */
function countOf(code, v) {
  if (v === null || v === undefined) return null;
  const n = typeof v === "bigint" ? Number(v) : v;
  if (!Number.isSafeInteger(n) || n < 0) throw new TypeError(`monthly measure ${code} counted ${String(v)}: a count is a whole number from 0 or null`);
  return n;
}

/** The staff who count as doctors for a month's scorecards: those with OPD consultations, admissions, stays ended or OT cases closed above 0. */
const ACTIVITY_CODES = ["opd.consultations", "ip.admissions", "ip.stays_ended", "ot.cases_closed"];

/**
 * Works out everything a pack holds, without writing: { hospital: [{ code, ...result }], doctors: Map staffId -> Map code -> value, notRegistered }. `signed` is the signed version in force of each KPI.
 */
export async function compute({ db, monthly, month, signed, logger }) {
  const { from, to } = monthRange(month);
  const sums = await repo.dailySums(db, from, to);
  const values = Object.fromEntries(sums);
  const byDoctor = new Map(); // code -> Map<staffId, integer>
  const notRegistered = [];
  for (const code of MONTHLY_MEASURE_CODES) {
    const def = monthly.get(code);
    if (!def) {
      notRegistered.push(code);
      logger?.warn({ measure: code }, "monthly measure not registered: its KPIs have no data");
      continue;
    }
    values[code] = countOf(code, await def.hospital(db, { from, to }));
    if (typeof def.byDoctor === "function") {
      const m = await def.byDoctor(db, { from, to });
      byDoctor.set(code, new Map([...m].map(([staffId, v]) => [staffId, countOf(code, v)]).filter(([, v]) => v !== null && v > 0)));
    }
  }
  const hospital = PACK_KPI_CODES.map((code) => ({ code, ...kpiResult(KPI_BY_CODE[code], signed.get(code) ?? null, values) }));
  const staffIds = new Set();
  for (const code of ACTIVITY_CODES) for (const id of byDoctor.get(code)?.keys() ?? []) staffIds.add(id);
  const doctors = new Map();
  for (const staffId of staffIds) {
    const own = {};
    for (const [code, m] of byDoctor) own[code] = m.get(staffId) ?? 0; // absent means 0
    doctors.set(staffId, own);
  }
  return { hospital, doctors, notRegistered };
}

/** What a stored row holds: the number only when the status is SIGNED (the database says the same). */
const storable = (r, signed) => ({
  version: signed?.version ?? null,
  status: r.status,
  value: r.status === "SIGNED" ? r.value : null,
  numerator: r.status === "SIGNED" ? r.numerator : null,
  denominator: r.status === "SIGNED" ? r.denominator : null,
});

/**
 * Builds the pack of `month` at `now`. `db` reads; `runTx(fn)` writes in one system transaction. `monthly` is the registry of monthly definitions and `measures` that of the daily ones (to freeze the days).
 * Returns { built: false, existed: true } when the month has a pack, else { built: true, id, audience, late, scorecards, alerts, notRegistered }.
 */
export async function buildPack({ db, runTx, monthly, measures, month, now, logger }) {
  if (await repo.packIdOfMonth(db, month)) return { built: false, existed: true };
  // 1. Every day of the month has its frozen numbers (the same code as the snapshot job).
  for (const date of monthDays(month)) await freezeDate({ db, runTx, registry: measures, date, now, logger });
  // 2. Everything the pack holds, worked out from the frozen numbers and the monthly measures.
  const signed = await repo.signedVersions(db);
  const { hospital, doctors, notRegistered } = await compute({ db, monthly, month, signed, logger });
  const facts = await repo.staffFacts(db, [...doctors.keys()]);
  const cards = [...doctors.entries()].map(([staffId, own]) => ({
    staffId,
    departmentId: facts.get(staffId)?.departmentId ?? null,
    hasLogin: facts.get(staffId)?.hasLogin === true,
    results: SCORECARD_KPI_CODES.map((code) => ({ code, ...kpiResult(KPI_BY_CODE[code], signed.get(code) ?? null, own) })),
  }));
  // The department figures: the same KPI over the department's doctors, for a KPI with a signed definition, only where at least DEPARTMENT_MIN_DOCTORS doctors have a scorecard.
  const departments = [];
  const byDepartment = new Map();
  for (const c of cards) if (c.departmentId) (byDepartment.get(c.departmentId) ?? byDepartment.set(c.departmentId, []).get(c.departmentId)).push(c);
  for (const [departmentId, group] of byDepartment) {
    if (group.length < DEPARTMENT_MIN_DOCTORS) continue;
    for (const code of SCORECARD_KPI_CODES) {
      if (!signed.has(code) || signed.get(code).formulaVersion !== KPI_BY_CODE[code].formulaVersion) continue;
      const fig = departmentFigure(KPI_BY_CODE[code], group.map((g) => g.results.find((r) => r.code === code)));
      departments.push({ departmentId, code, doctorCount: group.length, ...fig });
    }
  }
  // 3. The audience, lateness and the doctor window.
  const setting = await repo.settingInForce(db, now);
  const audience = packAudience(setting?.liveFromMonth ?? null, month);
  const late = now.getTime() > startOfHospitalDay(monthFirstDay(nextMonth(month))).getTime() + MONTHLY_PACK_DEADLINE_MINUTES * 60_000;
  const releaseAt = releaseAtOf(now);
  // 4. One transaction: the pack and all of it, then the alerts.
  const out = await runTx(async (tx) => {
    const id = await repo.insertPack(tx, { month, builtAt: now, audience, late, releaseAt });
    if (id === null) return { id: null };
    for (const r of hospital) await repo.insertValue(tx, { packId: id, code: r.code, ...storable(r, signed.get(r.code)) });
    const cardIds = new Map();
    for (const c of cards) {
      const scorecardId = await repo.insertScorecard(tx, { packId: id, staffId: c.staffId, departmentId: c.departmentId });
      cardIds.set(c.staffId, scorecardId);
      for (const r of c.results) await repo.insertScorecardValue(tx, { scorecardId, code: r.code, ...storable(r, signed.get(r.code)) });
    }
    for (const d of departments) await repo.insertDepartmentValue(tx, { packId: id, departmentId: d.departmentId, code: d.code, value: d.value, numerator: d.numerator, denominator: d.denominator, doctorCount: d.doctorCount });
    // The medical superintendent is told of every build; each doctor with a login is told of their own scorecard (LIVE only: a shadow pack has no doctor alert).
    await raiseAlert(tx, { kind: "mis.monthly_built", sourceKind: ALERT_KINDS["mis.monthly_built"].sourceKind, sourceId: id, title: BUILT_TITLE(month, audience), recipientRoles: [ROLE_MEDICAL_SUPERINTENDENT], now });
    let alerts = 1;
    if (audience === "LIVE") {
      for (const c of cards) {
        if (!c.hasLogin) continue;
        await raiseAlert(tx, { kind: "mis.scorecard_ready", sourceKind: ALERT_KINDS["mis.scorecard_ready"].sourceKind, sourceId: cardIds.get(c.staffId), title: READY_TITLE(month), namedStaffId: c.staffId, now });
        alerts += 1;
      }
    }
    return { id, alerts };
  });
  if (out.id === null) return { built: false, existed: true };
  return { built: true, id: out.id, audience, late, scorecards: cards.length, alerts: out.alerts, notRegistered: notRegistered.length };
}

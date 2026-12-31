// Test fixtures of the roster screens (slice 30): answers built to be valid against the shared response schemas (they are parsed on the way out, so a
// fixture that drifts from the contract fails), and the route checker that fails a test on any call the header of shared/src/contracts/workforce.js
// does not list. Dates are relative to the hospital's today, never fixed.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { addDays, hospitalDate } from "@his/shared/dates";
import { candidatesAnswer, rosterAnswer, rosterScopesAnswer, rostersAnswer, staffingNormsAnswer } from "@his/shared/contracts/workforce";
import { allowedWeekRange, mondayOf } from "@his/shared/roster-rules";

export const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const WEEK = mondayOf(hospitalDate());
export const NEXT_WEEK = addDays(WEEK, 7);

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/workforce.js"), "utf8");
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const ROUTES = HEADER.split("\n")
  .map((l) => /^\/\/\s{1,4}(GET|POST)\s+(\/hr\/\S+)/.exec(l))
  .filter(Boolean)
  .map(([, method, path]) => ({ method, path: path.split("?")[0].replace(/:[A-Za-z]+/g, ":id") }));

/** Fails the calling test for any recorded call the header does not list. */
export function noStrangeCalls(api, expect) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me") continue;
    const path = c.path.replace(UUID, ":id").split("?")[0];
    expect(
      ROUTES.some((r) => r.method === c.method && r.path === path),
      `${c.method} ${c.path} is not in the header of shared/src/contracts/workforce.js`,
    ).toBe(true);
  }
}

export const staff = (n, fullName, designation = "Staff Nurse") => ({ id: uuid(100 + n), fullName, employeeNo: `EMP-${2000 + n}`, designation });
export const NURSES = [staff(1, "Asha Rawat"), staff(2, "Binita Negi"), staff(3, "Chitra Bisht")];

export const WARD = { kind: "UNIT", id: uuid(1), code: "WARD-X", name: "Ward X", unitKind: "WARD" };
export const MEDICINE = { kind: "DEPARTMENT", id: uuid(2), code: "MEDICINE", name: "Medicine", unitKind: null };

export function scopes(rows = [{ ...WARD, activeBeds: 12, canWrite: true, canSetNorms: true }]) {
  return rosterScopesAnswer.parse({ scopes: rows });
}

export function entry(n, person, date, shift, extra = {}) {
  const hour = { MORNING: 2, EVENING: 8, NIGHT: 14, GENERAL: 3 }[shift];
  return {
    id: uuid(500 + n),
    staff: person,
    date,
    shift,
    startsAt: `${date}T0${hour}:30:00.000Z`,
    endsAt: `${date}T1${hour}:30:00.000Z`,
    status: "ON_DUTY",
    source: "PLANNED",
    note: null,
    leaveId: null,
    ...extra,
  };
}

export function roster(over = {}) {
  const entries = over.entries ?? [entry(1, NURSES[0], WEEK, "MORNING"), entry(2, NURSES[1], WEEK, "MORNING"), entry(3, NURSES[0], addDays(WEEK, 1), "NIGHT", { source: "SWAP" })];
  return {
    id: uuid(900),
    scope: WARD,
    weekStart: WEEK,
    status: "DRAFT",
    version: 3,
    publishedAt: null,
    publishedByName: null,
    activeBeds: 12,
    entries,
    coverage: [
      { date: WEEK, shift: "MORNING", required: 3, rostered: 2 },
      { date: addDays(WEEK, 1), shift: "MORNING", required: 3, rostered: 0 },
    ],
    shortfalls: [
      { date: WEEK, shift: "MORNING", required: 3, rostered: 2, acknowledged: false, note: null, afterPublishing: false },
      { date: addDays(WEEK, 1), shift: "MORNING", required: 3, rostered: 0, acknowledged: true, note: "Two nurses on training that day", afterPublishing: false },
    ],
    warnings: [{ kind: "REST_UNDER_8H", staffId: NURSES[0].id, staffName: NURSES[0].fullName, date: addDays(WEEK, 1), shift: "NIGHT", hours: null }],
    acknowledgements: [{ date: addDays(WEEK, 1), shift: "MORNING", required: 3, rostered: 0, note: "Two nurses on training that day", byName: "Kusum Dimri", at: "2026-12-20T05:00:00.000Z" }],
    youCan: { write: true, publish: true, amend: false, mark: false },
    ...over,
  };
}
export const rosterBody = (over) => rosterAnswer.parse({ roster: roster(over) });
export const published = (over = {}) => rosterBody({ status: "PUBLISHED", publishedAt: "2026-12-20T06:00:00.000Z", publishedByName: "Kusum Dimri", youCan: { write: true, publish: false, amend: true, mark: false }, ...over });

export const listBody = (rows) => rostersAnswer.parse({ rosters: rows, nextCursor: null });
export const summary = (over = {}) => ({ id: uuid(900), scope: WARD, weekStart: WEEK, status: "DRAFT", version: 3, entryCount: 3, shortfallCount: 1, publishedAt: null, ...over });
export const candidates = () => candidatesAnswer.parse({ staff: NURSES });

export function normsBody(over = {}) {
  const norm = { id: uuid(700), shift: "MORNING", patientsPerStaff: 6, minimumStaff: 1, validFrom: "2026-01-01", required: 2, setByName: "Kusum Dimri", setAt: "2026-01-01T05:00:00.000Z" };
  return staffingNormsAnswer.parse({ scope: WARD, activeBeds: 12, asOf: hospitalDate(), norms: [norm], history: [norm], youCan: { set: true }, ...over });
}

/** The exact path the rosters page reads for the ward (the fake matches the whole path, query included). */
export const rostersPath = () => {
  const range = allowedWeekRange(hospitalDate());
  return `/hr/rosters?unitId=${WARD.id}&from=${addDays(range.first, -84)}&to=${addDays(range.last, 6)}`;
};
export const normsPath = () => `/hr/staffing-norms?unitId=${WARD.id}&asOf=${hospitalDate()}`;

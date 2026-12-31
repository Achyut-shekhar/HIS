// Synthetic data and a strict fake API for the request screens' tests (slice 32, requests builder). Every answer is parsed with the shared answer schema
// (shared/src/contracts/facilities.js), so a fixture the contract would not send fails the test; every route the fake answers must be one of the header's exact
// paths, and a call to anything else fails the test.
import { expect } from "vitest";
import { countsAnswer, escalationsAnswer, limitAnswer, limitsAnswer, lookupAssetsAnswer, lookupsAnswer, requestAnswer, requestsAnswer } from "@his/shared/contracts/facilities";
import { mockApi } from "../../../test/render.jsx";

export const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;
export const staffRef = (n, fullName, over = {}) => ({ id: uuid(`5a${n}`), fullName, employeeNo: `EMP-${8000 + Number(n)}`, ...over });
export const RAJESH = staffRef("01", "Zq Rajesh Negi");
export const SUMAN = staffRef("02", "Zq Suman Bisht");
export const TECH = staffRef("03", "Zq Tara Technician");
export const BME = staffRef("04", "Zq Bimal Engineer");
export const WARD = { id: uuid("a01"), name: "Zq Ward A" };
export const ICU = { id: uuid("a02"), name: "Zq ICU" };
export const VENT = { id: uuid("b01"), code: "BME-00001", name: "Zq Ventilator", kind: "BIOMEDICAL", category: "VENTILATOR", status: "IN_SERVICE" };
export const LIFT = { id: uuid("b02"), code: "FAC-00002", name: "Zq Lift 2", kind: "FACILITY", category: "LIFT", status: "IN_SERVICE" };

export const summary = (over = {}) => ({
  id: uuid("c01"),
  number: "MR-2627-000001",
  state: "NEW",
  priority: "NORMAL",
  suggestedPriority: "NORMAL",
  category: "ELECTRICAL",
  unit: WARD,
  place: "Zq Room 4, bathroom",
  description: "Zq the light flickers",
  asset: null,
  raisedAt: "2026-12-23T04:00:00.000Z",
  raisedBy: RAJESH,
  assignee: null,
  assignedAt: null,
  doneAt: null,
  closedAt: null,
  overdue: [],
  escalated: [],
  repeatFault: false,
  waitingForParts: false,
  reopenCount: 0,
  closedWithoutSignOff: false,
  hasPhoto: false,
  ...over,
});
const none = { assign: false, reassign: false, start: false, waitingParts: false, workDone: false, signOff: false, closeWithoutSignOff: false, cancel: false, addPhoto: false, logBreakdown: false };
export const detail = (over = {}, can = {}) => ({
  ...summary(),
  events: [{ id: uuid("e01"), kind: "RAISED", at: "2026-12-23T04:00:00.000Z", by: RAJESH, fromState: null, toState: "NEW", note: null }],
  escalations: [],
  limits: { assignWithinMinutes: 480, doneWithinMinutes: 4320, assignDueAt: "2026-12-23T12:00:00.000Z", doneDueAt: "2026-12-26T04:00:00.000Z" },
  repeatFaultCount: 0,
  actionTaken: null,
  partsNote: null,
  waitingForPartsSince: null,
  closeWithoutSignOffOpensAt: null,
  photo: null,
  openBreakdownId: null,
  ...over,
  youCan: { ...none, ...can },
});
export const limitOf = (priority, a, d, over = {}) => ({ priority, assignWithinMinutes: a, doneWithinMinutes: d, version: 1, history: [], ...over });
export const LIMITS = [limitOf("CRITICAL", 30, 240), limitOf("HIGH", 120, 1440), limitOf("NORMAL", 480, 4320), limitOf("LOW", 1440, 10080)];
export const COUNTS = { new: 3, assigned: 2, inProgress: 1, waitingForSignOff: 4, escalated: 5, criticalEscalated: 1, myWork: 2, toSignOff: 1 };

const ok = (schema, body, status = 200) => ({ status, body: schema.parse(body) });
export const answers = {
  lookups: (units = [WARD, ICU], technicians = []) => ok(lookupsAnswer, { units: units.map((u) => ({ ...u, code: u.name.slice(3, 6).toUpperCase(), kind: "WARD" })), technicians }),
  lookupAssets: (assets) => ok(lookupAssetsAnswer, { assets }),
  requests: (requests, nextCursor = null) => ok(requestsAnswer, { requests, nextCursor }),
  request: (r, status = 200) => ok(requestAnswer, { request: r }, status),
  counts: (over = {}) => ok(countsAnswer, { ...COUNTS, ...over }),
  escalations: (escalations, nextCursor = null) => ok(escalationsAnswer, { escalations, nextCursor }),
  limits: (limits = LIMITS) => ok(limitsAnswer, { limits }),
  limit: (l) => ok(limitAnswer, { limit: l }),
};

const ID = "[0-9a-f-]{36}";
const KNOWN = [
  /^GET \/auth\/me$/,
  /^POST \/facilities\/requests$/,
  /^POST \/facilities\/requests\/(search|mine\/search|work\/search|sign-off\/search)$/,
  /^GET \/facilities\/requests\/counts$/,
  new RegExp(`^GET /facilities/requests/${ID}$`),
  new RegExp(`^(PUT|GET) /facilities/requests/${ID}/photo$`),
  new RegExp(`^POST /facilities/requests/${ID}/(assign|reassign|start|waiting-parts|done|sign-off|close|cancel)$`),
  /^POST \/facilities\/escalations\/search$/,
  /^GET \/facilities\/limits$/,
  /^PUT \/facilities\/limits\/(CRITICAL|HIGH|NORMAL|LOW)$/,
  /^GET \/facilities\/lookups$/,
  /^POST \/facilities\/lookups\/assets$/,
];
export const isKnownRoute = (key) => KNOWN.some((re) => re.test(key));

export function strictApi(routes) {
  for (const key of Object.keys(routes)) expect(isKnownRoute(key), `${key} is not a route of the contract header`).toBe(true);
  // Counts are polled by the screens that show them: answer them unless a test says otherwise.
  const api = mockApi({ "GET /facilities/requests/counts": answers.counts(), ...routes });
  return {
    ...api,
    check: () => {
      for (const c of api.calls) if (c.path !== "/auth/csrf") expect(isKnownRoute(`${c.method} ${c.path}`), `unexpected call ${c.method} ${c.path}`).toBe(true);
    },
  };
}

// Synthetic data and a strict fake API for the alert screens' tests (slice 34, alerts builder). Every answer is parsed with the shared answer schema
// (shared/src/contracts/alerts.js), so a fixture the contract would not send fails the test; every route the fake answers must be one of the header's exact
// paths, and a call to anything else fails the test.
import { expect } from "vitest";
import { ALERT_KINDS, alertOpenPath } from "@his/shared/alert-rules";
import { ackTimesAnswer, alertAnswer, alertsAnswer, countAnswer, lookupsAnswer, myAlertsAnswer, settingsAnswer } from "@his/shared/contracts/alerts";
import { mockApi } from "../../test/render.jsx";

export const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;
export const STAFF = { staffId: uuid("5a0") };
export const person = (n, fullName) => ({ staffId: uuid(`5b${n}`), fullName });
export const ANIL = person("1", "Zq Anil Doctor");
export const SURENDRA = person("2", "Zq Surendra Head");

const LAB_SOURCE = uuid("d01");
export const myRow = (over = {}) => ({
  id: uuid("a01"),
  kind: "lab.critical_value",
  kindLabel: "Lab critical value",
  severity: "CRITICAL",
  title: "Critical value: Zq Potassium HIGH",
  raisedAt: "2026-12-23T04:00:00.000Z",
  level: 1,
  levelStartedAt: "2026-12-23T04:00:00.000Z",
  levelDueAt: "2026-12-23T04:30:00.000Z",
  status: "OPEN",
  overdue: false,
  patient: { id: uuid("e01"), uhid: "UH-0000001", fullName: "Zq Patient One" },
  openPath: alertOpenPath("lab.critical_value", LAB_SOURCE),
  acknowledgedAt: null,
  youCan: { acknowledge: true },
  ...over,
});
export const listRow = (over = {}) => ({
  id: uuid("a02"),
  kind: "quality.serious_incident",
  kindLabel: "Serious incident",
  severity: "HIGH",
  title: "Serious incident IR-2627-000001: Fall in Zq Ward A",
  raisedAt: "2026-12-23T03:00:00.000Z",
  level: 1,
  levelDueAt: "2026-12-23T03:30:00.000Z",
  status: "OPEN",
  overdue: true,
  noRecipients: false,
  acknowledgedBy: null,
  acknowledgedAt: null,
  minutesToAcknowledge: null,
  ...over,
});
export const detail = (over = {}) => ({
  ...myRow(),
  sourceKind: "lab_critical_entry",
  sourceId: LAB_SOURCE,
  named: ANIL,
  department: { id: uuid("f01"), name: "Zq Medicine" },
  unit: null,
  ackNote: null,
  acknowledgedBy: null,
  settledAt: null,
  settledReason: null,
  noRecipients: false,
  recipients: [{ staffId: ANIL.staffId, fullName: ANIL.fullName, designation: "Consultant", level: 1, addedAt: "2026-12-23T04:00:00.000Z", isMe: false }],
  timeline: [{ kind: "RAISED", level: 1, at: "2026-12-23T04:00:00.000Z", by: null, note: null }],
  ...over,
});
export const settingRow = (kind, level, minutes, over = {}) => {
  const spec = ALERT_KINDS[kind].levels.find((l) => l.level === level);
  return { kind, kindLabel: ALERT_KINDS[kind].label, level, recipientType: spec.type, defaultMinutes: spec.defaultMinutes, minutes, effectiveFrom: null, history: [], ...over };
};
export const SETTINGS = [settingRow("quality.serious_incident", 1, 30), settingRow("lab.critical_value", 1, 30), settingRow("lab.critical_value", 2, 15), settingRow("radiology.critical_finding", 1, 30), settingRow("radiology.critical_finding", 2, 15)];

const ok = (schema, body, status = 200) => ({ status, body: schema.parse(body) });
export const answers = {
  count: (open) => ok(countAnswer, { open }),
  mine: (rows, nextCursor = null) => ok(myAlertsAnswer, { rows, nextCursor }),
  list: (rows, nextCursor = null) => ok(alertsAnswer, { rows, nextCursor }),
  alert: (a, status = 200) => ok(alertAnswer, { alert: a }, status),
  lookups: () =>
    ok(lookupsAnswer, {
      kinds: Object.entries(ALERT_KINDS).map(([kind, k]) => ({ kind, label: k.label, severity: k.severity, levels: k.levels.map((l) => ({ level: l.level, recipientType: l.type, defaultMinutes: l.defaultMinutes })) })),
    }),
  ackTimes: (over = {}) =>
    ok(ackTimesAnswer, {
      from: "2026-11-24",
      to: "2026-12-23",
      rows: Object.entries(ALERT_KINDS).map(([kind, k]) => ({ kind, kindLabel: k.label, raised: 0, acknowledged: 0, acknowledgedByLevel: [], medianMinutes: null, p90Minutes: null, stillOpen: 0, settledBySource: 0, cancelled: 0 })),
      ...over,
    }),
  settings: (settings = SETTINGS, change = false) => ok(settingsAnswer, { settings, youCan: { change } }),
};
export const problem = (status, code, title = "Refused") => ({ status, body: { code, title } });

const ID = "[0-9a-f-]{36}";
const KNOWN = [
  /^GET \/auth\/me$/,
  /^GET \/alerts\/mine\/count$/,
  /^GET \/quality\/incidents\/counts$/, // the Quality menu counts of the incidents screens (the app shell reads it; not an alert route)
  /^POST \/(lab|radiology)\/critical\/search$/, // the critical-list menu badges the app shell reads for a login with a critical-list permission (not alert routes)
  /^POST \/alerts\/mine\/search$/,
  /^GET \/alerts\/lookups$/,
  /^POST \/alerts\/search$/,
  /^POST \/alerts\/report\/ack-times$/,
  /^(GET|POST) \/alerts\/settings$/,
  new RegExp(`^GET /alerts/${ID}$`),
  new RegExp(`^POST /alerts/${ID}/acknowledge$`),
];
export const isKnownRoute = (key) => KNOWN.some((re) => re.test(key));

export function strictApi(routes) {
  for (const key of Object.keys(routes)) expect(isKnownRoute(key), `${key} is not a route of the contract header`).toBe(true);
  const api = mockApi({ "GET /alerts/mine/count": answers.count(0), ...routes });
  return {
    ...api,
    check: () => {
      for (const c of api.calls) if (c.path !== "/auth/csrf") expect(isKnownRoute(`${c.method} ${c.path}`), `unexpected call ${c.method} ${c.path}`).toBe(true);
    },
  };
}

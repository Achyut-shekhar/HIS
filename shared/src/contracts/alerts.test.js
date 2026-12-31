import { describe, expect, it } from "vitest";
import {
  ackTimesAnswer,
  ackTimesRequest,
  acknowledgeRequest,
  alertAnswer,
  alertIdParams,
  alertsAnswer,
  alertsSearchRequest,
  changeSettingRequest,
  countAnswer,
  lookupsAnswer,
  myAlertsAnswer,
  myAlertsSearchRequest,
  settingsAnswer,
} from "./alerts.js";

const ID = "6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b11";
const T = "2026-12-20T10:00:00.000Z";
const bad = (schema, input) => expect(schema.safeParse(input).success, JSON.stringify(input)).toBe(false);
const ok = (schema, input) => {
  const r = schema.safeParse(input);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  return r.data;
};
// Free text may legitimately hold markup or SQL-looking words (it is stored as data and shown as text), so HOSTILE leaves those out; ids and enums are also tried with MARKUP.
const HOSTILE = [null, undefined, "", " ", 0, -1, 1.5, NaN, Infinity, "\u202e", "a\u0000b", [], {}, true, "\u200b"];
const MARKUP = ["<script>", "' OR 1=1 --"];

describe("requests", () => {
  it("ids take a uuid only", () => {
    ok(alertIdParams, { id: ID.toUpperCase() });
    for (const h of [...HOSTILE, ...MARKUP]) bad(alertIdParams, { id: h });
    bad(alertIdParams, { id: ID, extra: 1 });
  });
  it("my alerts default to the Open tab", () => {
    expect(ok(myAlertsSearchRequest, {}).tab).toBe("OPEN");
    ok(myAlertsSearchRequest, { tab: "LAST_7_DAYS", cursor: "x" });
    for (const h of HOSTILE.filter((v) => v !== undefined)) bad(myAlertsSearchRequest, { tab: h });
    bad(myAlertsSearchRequest, { tab: "OPEN", staffId: ID });
  });
  it("the all-alerts search takes filters and a range of at most 92 days, both ends together", () => {
    ok(alertsSearchRequest, {});
    ok(alertsSearchRequest, { kind: "lab.critical_value", status: "OPEN", level: 3, overdue: true, from: "2026-09-23", to: "2026-12-23" });
    bad(alertsSearchRequest, { from: "2026-09-22", to: "2026-12-23" });
    bad(alertsSearchRequest, { from: "2026-12-24", to: "2026-12-23" });
    bad(alertsSearchRequest, { from: "2026-12-23" });
    bad(alertsSearchRequest, { level: 4 });
    bad(alertsSearchRequest, { level: 0 });
    bad(alertsSearchRequest, { kind: "lab.other" });
    bad(alertsSearchRequest, { kind: "__proto__" });
    for (const m of MARKUP) bad(alertsSearchRequest, { kind: m });
    for (const h of HOSTILE.filter((v) => v !== undefined)) {
      bad(alertsSearchRequest, { kind: h });
      bad(alertsSearchRequest, { status: h });
      bad(alertsSearchRequest, { overdue: h === true ? "true" : h });
    }
    bad(alertsSearchRequest, { patient: "Rana" });
  });
  it("the report needs both dates and at most 92 days", () => {
    ok(ackTimesRequest, { from: "2026-09-23", to: "2026-12-23" });
    bad(ackTimesRequest, { from: "2026-09-22", to: "2026-12-23" });
    bad(ackTimesRequest, { from: "2026-12-23" });
    bad(ackTimesRequest, {});
    for (const h of HOSTILE) bad(ackTimesRequest, { from: h, to: "2026-12-23" });
    bad(ackTimesRequest, { from: "2026-02-30", to: "2026-03-01" });
  });
  it("a setting takes minutes 5 to 1440 in steps of 5, a level of 1 to 3, a known kind and a reason", () => {
    const s = { kind: "lab.critical_value", level: 1, minutes: 20, reason: "Shorter wait" };
    ok(changeSettingRequest, s);
    ok(changeSettingRequest, { ...s, minutes: 5 });
    ok(changeSettingRequest, { ...s, minutes: 1440 });
    for (const m of [0, 4, 6, 1441, 1445, -5, 7.5, "20", null, undefined, NaN, Infinity]) bad(changeSettingRequest, { ...s, minutes: m });
    for (const l of [0, 4, 1.5, "1", null]) bad(changeSettingRequest, { ...s, level: l });
    for (const h of HOSTILE) {
      bad(changeSettingRequest, { ...s, kind: h });
      bad(changeSettingRequest, { ...s, reason: h });
    }
    bad(changeSettingRequest, { ...s, reason: "ab" });
    bad(changeSettingRequest, { ...s, reason: "x".repeat(301) });
    bad(changeSettingRequest, { ...s, effectiveFrom: T });
    bad(changeSettingRequest, { ...s, setBy: ID });
  });
  it("an acknowledgement takes an optional note of 3 to 500 characters and nothing else", () => {
    expect(ok(acknowledgeRequest, {}).note).toBeNull();
    expect(ok(acknowledgeRequest, { note: "  " }).note).toBeNull();
    expect(ok(acknowledgeRequest, { note: "Called the ward" }).note).toBe("Called the ward");
    bad(acknowledgeRequest, { note: "ab" });
    bad(acknowledgeRequest, { note: "x".repeat(501) });
    bad(acknowledgeRequest, { note: "\u202e" });
    bad(acknowledgeRequest, { note: "a\u0000b" });
    bad(acknowledgeRequest, { acknowledgedBy: ID });
    bad(acknowledgeRequest, { acknowledgedAt: T });
    bad(acknowledgeRequest, { note: 5 });
  });
});

describe("answers", () => {
  const person = { staffId: ID, fullName: "A" };
  const row = {
    id: ID,
    kind: "lab.critical_value",
    kindLabel: "Lab critical value",
    severity: "CRITICAL",
    title: "Critical value: Potassium high",
    raisedAt: T,
    level: 1,
    levelStartedAt: T,
    levelDueAt: T,
    status: "OPEN",
    overdue: false,
    patient: { id: ID, uhid: "U1", fullName: "P" },
    openPath: "/lab/critical",
    acknowledgedAt: null,
    youCan: { acknowledge: true },
  };
  it("the bell count and my alerts", () => {
    ok(countAnswer, { open: 0 });
    bad(countAnswer, { open: "0" });
    ok(myAlertsAnswer, { rows: [row, { ...row, patient: null, openPath: null, levelDueAt: null }], nextCursor: null });
    bad(myAlertsAnswer, { rows: [{ ...row, kind: "other" }], nextCursor: null });
    bad(myAlertsAnswer, { rows: [{ ...row, severity: "LOW" }], nextCursor: null });
    bad(myAlertsAnswer, { rows: [{ ...row, youCan: {} }], nextCursor: null });
  });
  it("the all-alerts list carries no patient field in its shape", () => {
    const r = { id: ID, kind: "quality.serious_incident", kindLabel: "Serious incident", severity: "HIGH", title: "t", raisedAt: T, level: 1, levelDueAt: T, status: "OPEN", overdue: true, noRecipients: false, acknowledgedBy: null, acknowledgedAt: null, minutesToAcknowledge: null };
    const parsed = ok(alertsAnswer, { rows: [{ ...r, patient: { uhid: "U1" } }], nextCursor: null });
    expect("patient" in parsed.rows[0]).toBe(false);
  });
  it("the detail, the report, the settings and the lookups", () => {
    ok(alertAnswer, {
      alert: {
        ...row,
        sourceKind: "lab_critical_entry",
        sourceId: ID,
        named: person,
        department: { id: ID, name: "Medicine" },
        unit: null,
        ackNote: null,
        acknowledgedBy: null,
        settledAt: null,
        settledReason: null,
        noRecipients: false,
        recipients: [{ staffId: ID, fullName: "A", designation: null, level: 1, addedAt: T, isMe: true }],
        timeline: [{ kind: "RAISED", level: 1, at: T, by: null, note: null }],
      },
    });
    ok(ackTimesAnswer, {
      from: "2026-12-01",
      to: "2026-12-23",
      rows: [{ kind: "lab.critical_value", kindLabel: "x", raised: 3, acknowledged: 2, acknowledgedByLevel: [{ level: 1, count: 2 }], medianMinutes: 4.5, p90Minutes: null, stillOpen: 1, settledBySource: 0, cancelled: 0 }],
    });
    ok(settingsAnswer, {
      settings: [{ kind: "lab.critical_value", kindLabel: "x", level: 1, recipientType: "NAMED", defaultMinutes: 30, minutes: 20, effectiveFrom: T, history: [{ minutes: 20, effectiveFrom: T, reason: "r", setBy: person }] }],
      youCan: { change: true },
    });
    bad(settingsAnswer, { settings: [] });
    ok(lookupsAnswer, { kinds: [{ kind: "lab.critical_value", label: "x", severity: "CRITICAL", levels: [{ level: 3, recipientType: "ROLE_HOLDERS", defaultMinutes: null }] }] });
    bad(lookupsAnswer, { kinds: [{ kind: "lab.critical_value", label: "x", severity: "CRITICAL", levels: [{ level: 3, recipientType: "EVERYONE", defaultMinutes: null }] }] });
  });
});

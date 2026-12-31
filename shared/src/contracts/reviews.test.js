import { describe, expect, it } from "vitest";
import {
  actionAnswer,
  actionDoneRequest,
  actionsAnswer,
  actionsQuery,
  addendumRequest,
  closeReviewRequest,
  reviewActionIdParams,
  reviewAnswer,
  reviewIdParams,
  reviewsAnswer,
  reviewsQuery,
  saveReviewDraftRequest,
} from "./reviews.js";

const ID = "6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b11";
const ID2 = "7a2d2f1f-9b63-4e3c-8e9f-4b2e8e1b2c22";
const T = "2026-12-20T10:00:00.000Z";
const bad = (schema, input) => expect(schema.safeParse(input).success, JSON.stringify(input)).toBe(false);
const ok = (schema, input) => {
  const r = schema.safeParse(input);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  return r.data;
};
const HOSTILE = [null, undefined, "", " ", 0, -1, 1.5, NaN, Infinity, "<script>", "\u202e", "a\u0000b", [], {}, true, "' OR 1=1 --", "\u200b"];
const person = { staffId: ID, fullName: "Dr A" };
const findings = "The team reviewed the case and found the care followed protocol.";

describe("ids and queries", () => {
  it("take a uuid, enums and ids only", () => {
    for (const s of [reviewIdParams, reviewActionIdParams]) {
      ok(s, { id: ID.toUpperCase() });
      for (const h of HOSTILE) bad(s, { id: h });
      bad(s, { id: ID, extra: 1 });
    }
    expect(ok(reviewsQuery, {})).toEqual({ tab: "DEATH_LAMA", filter: "OPEN" });
    ok(reviewsQuery, { tab: "REFERRALS", filter: "OVERDUE", departmentId: ID, cursor: "abc" });
    for (const h of HOSTILE.filter((v) => v !== undefined)) {
      bad(reviewsQuery, { tab: h });
      bad(reviewsQuery, { filter: h });
      bad(reviewsQuery, { departmentId: h });
    }
    bad(reviewsQuery, { tab: "DEATH" });
    bad(reviewsQuery, { patient: "Asha" });
    expect(ok(actionsQuery, {}).filter).toBe("OVERDUE");
    bad(actionsQuery, { filter: "CLOSED" });
  });
});

const action = { text: "Retrain the night staff", ownerId: ID, dueDate: "2027-01-05" };
describe("saving a draft", () => {
  it("may be nearly empty", () => {
    const d = ok(saveReviewDraftRequest, { version: 0 });
    expect(d).toMatchObject({ meetingDate: null, attendees: null, findings: null, actions: [], deathClassification: null, lamaPreventable: null });
  });
  it("takes the flat classification fields and actions", () => {
    ok(saveReviewDraftRequest, { version: 1, meetingDate: "2026-12-19", attendees: "A, B", findings: "short", lamaMainReason: "FINANCIAL", lamaPreventable: false, actions: [action] });
    ok(saveReviewDraftRequest, { version: 1, referralAppropriate: false, referralGap: "NONE" });
    ok(saveReviewDraftRequest, { version: 1, deathClassification: "PREVENTABLE" });
  });
  it("refuses a bad enum, a bad date, a bad action and unknown keys (status, kind, due date, closedLate)", () => {
    bad(saveReviewDraftRequest, { version: 1, deathClassification: "LIKELY" });
    bad(saveReviewDraftRequest, { version: 1, referralGap: "MONEY" });
    bad(saveReviewDraftRequest, { version: 1, lamaMainReason: "BORED" });
    bad(saveReviewDraftRequest, { version: 1, meetingDate: "2026-02-30" });
    bad(saveReviewDraftRequest, { version: 1, lamaPreventable: "no" });
    bad(saveReviewDraftRequest, { version: 1, actions: [{ ...action, text: "x" }] });
    bad(saveReviewDraftRequest, { version: 1, actions: [{ ...action, ownerId: "me" }] });
    bad(saveReviewDraftRequest, { version: 1, actions: [{ ...action, dueDate: "soon" }] });
    bad(saveReviewDraftRequest, { version: 1, actions: [{ ...action, status: "DONE" }] });
    bad(saveReviewDraftRequest, { version: 1, actions: Array.from({ length: 21 }, () => action) });
    for (const k of ["status", "kind", "dueDate", "closedLate", "closedAt", "patientId"]) bad(saveReviewDraftRequest, { version: 1, [k]: "x" });
    bad(saveReviewDraftRequest, {});
  });
});

describe("closing", () => {
  const close = { version: 2, meetingDate: "2026-12-19", findings, deathClassification: "EXPECTED" };
  it("needs the meeting date and at least 30 characters of findings", () => {
    ok(closeReviewRequest, close);
    bad(closeReviewRequest, { ...close, findings: "x".repeat(29) });
    ok(closeReviewRequest, { ...close, findings: "x".repeat(30) });
    bad(closeReviewRequest, { ...close, findings: "x".repeat(4001) });
    bad(closeReviewRequest, { ...close, meetingDate: null });
    bad(closeReviewRequest, { ...close, meetingDate: "19-12-2026" });
    const { findings: _f, ...rest } = close;
    bad(closeReviewRequest, rest);
  });
  it("leaves the kind's classification to the server (reviewCloseProblems), but refuses hostile values", () => {
    ok(closeReviewRequest, { version: 1, meetingDate: "2026-12-19", findings });
    for (const h of HOSTILE.filter((v) => v !== null && v !== undefined)) bad(closeReviewRequest, { version: 1, meetingDate: "2026-12-19", findings, deathClassification: h });
    bad(closeReviewRequest, { ...close, closedLate: true });
  });
});

describe("addendum and action done", () => {
  it("an addendum needs 5 characters", () => {
    ok(addendumRequest, { version: 3, text: "Update." });
    bad(addendumRequest, { version: 3, text: "abcd" });
    bad(addendumRequest, { version: 3, text: "x".repeat(2001) });
    bad(addendumRequest, { text: "Update." });
    bad(addendumRequest, { version: 3, text: "Update.", addedBy: ID });
  });
  it("an action is marked done with a note of 3 characters, and nothing else", () => {
    ok(actionDoneRequest, { version: 0, note: "Done" });
    bad(actionDoneRequest, { version: 0, note: "ok" });
    bad(actionDoneRequest, { version: 0, note: "x".repeat(501) });
    bad(actionDoneRequest, { version: 0 });
    bad(actionDoneRequest, { version: 0, note: "Done", doneAt: T });
  });
});

const row = {
  id: ID,
  kind: "DEATH",
  status: "OPEN",
  patient: { id: ID, uhid: "U1", fullName: "P" },
  department: { id: ID2, name: "Medicine" },
  source: "INPATIENT",
  eventAt: T,
  dueDate: "2026-12-27",
  daysLeft: 7,
  daysText: "7 days left",
  overdue: false,
  closedAt: null,
  closedLate: null,
  medicoLegal: false,
  broughtDead: null,
  actions: { total: 0, open: 0, overdue: 0 },
};
const actionRow = { id: ID, version: 0, reviewId: ID2, kind: "DEATH", text: "Retrain", owner: person, dueDate: "2027-01-05", status: "OPEN", overdue: false, doneAt: null, doneNote: null, patient: null };
const detail = {
  ...row,
  actions: [actionRow],
  version: 1,
  admissionId: ID2,
  edCaseId: null,
  meetingDate: null,
  attendees: null,
  findings: null,
  classification: { deathClassification: null, lamaMainReason: null, lamaPreventable: null, referralAppropriate: null, referralGap: null },
  addenda: [],
  closedBy: null,
  youCan: { saveDraft: true, close: true, addAddendum: false },
};
describe("answers", () => {
  it("a review needs every named field; the MLC flag is a boolean", () => {
    ok(reviewAnswer, { review: detail });
    for (const k of Object.keys(detail)) {
      const { [k]: _gone, ...rest } = detail;
      bad(reviewAnswer, { review: rest });
    }
    bad(reviewAnswer, { review: { ...detail, medicoLegal: "yes" } });
    bad(reviewAnswer, { review: { ...detail, kind: "ABSCONDED" } });
    bad(reviewAnswer, { review: { ...detail, daysLeft: 1.5 } });
    bad(reviewAnswer, { review: { ...detail, dueDate: "2026-02-30" } });
  });
  it("the list carries rows with counts", () => {
    const a = { now: T, today: "2026-12-20", tab: "DEATH_LAMA", filter: "OPEN", departments: [], rows: [row], nextCursor: null };
    ok(reviewsAnswer, a);
    bad(reviewsAnswer, { ...a, rows: [{ ...row, actions: 0 }] });
    bad(reviewsAnswer, { ...a, tab: "ALL" });
  });
  it("an action answer and the actions list", () => {
    ok(actionAnswer, { action: actionRow });
    ok(actionsAnswer, { now: T, today: "2026-12-20", rows: [{ ...actionRow, patient: { id: ID, uhid: "U1", fullName: "P" } }], nextCursor: null });
    bad(actionAnswer, { action: { ...actionRow, status: "LATE" } });
    bad(actionAnswer, { action: { ...actionRow, owner: null } });
  });
});

import { describe, expect, it } from "vitest";
import {
  clash,
  mergeDetail,
  mergeDetailAnswer,
  mergeIdParams,
  mergePreviewAnswer,
  mergePreviewRequest,
  mergeRow,
  mergeSearchAnswer,
  mergeSearchRequest,
  mergeSummary,
  patientMergeFields,
  proposeMergeRequest,
  proposeReversalRequest,
  mergeApprovalPayload,
  unmergeApprovalPayload,
} from "./patient-merge.js";

// Synthetic values only.
const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const RLM = String.fromCharCode(0x200f);
const ZWSP = String.fromCharCode(0x200b);
const ok = (schema, v) => schema.safeParse(v).success;
const unrecognised = (schema, v) => {
  const r = schema.safeParse(v);
  return !r.success && JSON.stringify(r.error.issues).includes("unrecognized_keys");
};
const AT = "2026-12-17T10:00:00Z";

const propose = (over = {}) => ({ survivorId: ID(1), mergedId: ID(2), survivorVersion: 3, mergedVersion: 0, reason: "Same man, identified by his wife", ...over });

describe("mergePreviewRequest", () => {
  it("takes two record ids and nothing else", () => {
    expect(ok(mergePreviewRequest, { survivorId: ID(1), mergedId: ID(2) })).toBe(true);
    expect(unrecognised(mergePreviewRequest, { survivorId: ID(1), mergedId: ID(2), uhid: "x" })).toBe(true);
    expect(ok(mergePreviewRequest, { survivorId: ID(1) })).toBe(false);
    expect(ok(mergePreviewRequest, { survivorId: "4821 9937 010", mergedId: ID(2) })).toBe(false);
    expect(ok(mergePreviewRequest, { survivorId: ID(1), mergedId: ["x"] })).toBe(false);
  });
});

describe("proposeMergeRequest", () => {
  it("accepts a proposal and defaults the acknowledged warnings to none", () => {
    expect(proposeMergeRequest.parse(propose()).acknowledgedWarnings).toEqual([]);
    expect(ok(proposeMergeRequest, propose({ acknowledgedWarnings: ["SEX_DIFFERS", "BIRTH_DATES_FAR_APART"] }))).toBe(true);
  });
  it("refuses a merge into itself, even in another letter case", () => {
    expect(ok(proposeMergeRequest, propose({ mergedId: ID(1) }))).toBe(false);
    expect(ok(proposeMergeRequest, propose({ survivorId: ID(1).toUpperCase(), mergedId: ID(1) }))).toBe(false);
  });
  it("refuses blocking codes, unknown codes, duplicates and a non-array in acknowledgedWarnings", () => {
    expect(ok(proposeMergeRequest, propose({ acknowledgedWarnings: ["IDENTIFIER_CONFLICT"] }))).toBe(false);
    expect(ok(proposeMergeRequest, propose({ acknowledgedWarnings: ["SEX_DIFFERS", "SEX_DIFFERS"] }))).toBe(false);
    expect(ok(proposeMergeRequest, propose({ acknowledgedWarnings: ["NOPE"] }))).toBe(false);
    expect(ok(proposeMergeRequest, propose({ acknowledgedWarnings: "SEX_DIFFERS" }))).toBe(false);
    expect(ok(proposeMergeRequest, propose({ acknowledgedWarnings: Array(5).fill("SEX_DIFFERS") }))).toBe(false);
  });
  it("needs a real reason of 3 to 500 characters, with no hidden characters", () => {
    expect(ok(proposeMergeRequest, propose({ reason: "ab" }))).toBe(false);
    expect(ok(proposeMergeRequest, propose({ reason: "   " }))).toBe(false);
    expect(ok(proposeMergeRequest, propose({ reason: "x".repeat(501) }))).toBe(false);
    expect(ok(proposeMergeRequest, propose({ reason: "x".repeat(500) }))).toBe(true);
    expect(ok(proposeMergeRequest, propose({ reason: `Same${RLM}person` }))).toBe(false);
    expect(ok(proposeMergeRequest, propose({ reason: `Same${ZWSP}person` }))).toBe(false);
    expect(ok(proposeMergeRequest, propose({ reason: null }))).toBe(false);
    expect(proposeMergeRequest.parse(propose({ reason: "  Same   man  " })).reason).toBe("Same man");
  });
  it("needs both versions as whole numbers from 0", () => {
    for (const v of [-1, 1.5, "3", null, 2 ** 31]) {
      expect(ok(proposeMergeRequest, propose({ survivorVersion: v }))).toBe(false);
      expect(ok(proposeMergeRequest, propose({ mergedVersion: v }))).toBe(false);
    }
    const { survivorVersion: _a, ...noVersion } = propose();
    expect(ok(proposeMergeRequest, noVersion)).toBe(false);
  });
  it("is strict: no status, approver, demographics or moved rows", () => {
    for (const extra of [{ status: "MERGED" }, { approvedBy: ID(3) }, { survivorName: "X" }, { moved: [] }, { survivorUhid: "1" }, { price: 5 }]) {
      expect(unrecognised(proposeMergeRequest, propose(extra))).toBe(true);
    }
    expect(ok(proposeMergeRequest, null)).toBe(false);
    expect(ok(proposeMergeRequest, [])).toBe(false);
  });
});

describe("mergeSearchRequest and params", () => {
  it("takes an optional status and cursor", () => {
    expect(ok(mergeSearchRequest, {})).toBe(true);
    expect(ok(mergeSearchRequest, { status: "REVERSED", cursor: "abc" })).toBe(true);
    expect(ok(mergeSearchRequest, { status: "PENDING" })).toBe(false);
    expect(ok(mergeSearchRequest, { cursor: "x".repeat(101) })).toBe(false);
    expect(unrecognised(mergeSearchRequest, { uhid: "48219937010" })).toBe(true);
    expect(unrecognised(mergeSearchRequest, { name: "Rakesh" })).toBe(true);
  });
  it("params are a uuid and nothing else", () => {
    expect(ok(mergeIdParams, { id: ID(1) })).toBe(true);
    expect(ok(mergeIdParams, { id: "1" })).toBe(false);
    expect(unrecognised(mergeIdParams, { id: ID(1), x: 1 })).toBe(true);
  });
});

describe("proposeReversalRequest and the approval payloads", () => {
  it("needs only a reason", () => {
    expect(ok(proposeReversalRequest, { reason: "They are two different people" })).toBe(true);
    expect(ok(proposeReversalRequest, { reason: "no" })).toBe(false);
    expect(ok(proposeReversalRequest, {})).toBe(false);
    expect(unrecognised(proposeReversalRequest, { reason: "Wrong match", mergeId: ID(1) })).toBe(true);
    expect(ok(proposeReversalRequest, { reason: `Wrong${RLM}match` })).toBe(false);
  });
  it("the stored payloads are exactly the PM7 shapes", () => {
    expect(ok(mergeApprovalPayload, propose({ acknowledgedWarnings: ["SEX_DIFFERS"] }))).toBe(true);
    expect(unrecognised(mergeApprovalPayload, propose({ extra: 1 }))).toBe(true);
    expect(ok(unmergeApprovalPayload, { mergeId: ID(1), reason: "Wrong match" })).toBe(true);
    expect(unrecognised(unmergeApprovalPayload, { mergeId: ID(1), reason: "Wrong match", survivorId: ID(2) })).toBe(true);
    expect(ok(unmergeApprovalPayload, { mergeId: "x", reason: "Wrong match" })).toBe(false);
  });
});

const summary = (over = {}) => ({
  id: ID(1),
  uhid: "48219937010",
  fullName: "Rakesh Bisht",
  sex: "MALE",
  ageText: "40 years",
  mobile: null,
  isUnknown: false,
  status: "ACTIVE",
  version: 2,
  registeredAt: AT,
  identifiers: [{ kind: "AADHAAR_LAST4", value: "1234" }],
  counts: { visits: 3, emergencyCases: 1, allergies: 0 },
  ...over,
});
const person = { staffId: ID(7), fullName: "Meena Negi" };
const row = (over = {}) => ({
  id: ID(5),
  status: "MERGED",
  mergedAt: AT,
  reversedAt: null,
  survivor: { id: ID(1), uhid: "48219937010", fullName: "Rakesh Bisht" },
  merged: { id: ID(2), uhid: "73920184562", fullName: "Unknown male 1" },
  reason: "Identified by his wife",
  proposedBy: person,
  approvedBy: person,
  reversalPending: false,
  ...over,
});

describe("answer shapes", () => {
  it("accept the documented shapes and refuse drift", () => {
    expect(ok(mergeSummary, summary())).toBe(true);
    expect(ok(mergeSummary, summary({ sex: "X" }))).toBe(false);
    expect(unrecognised(mergeSummary, summary({ diagnosis: "x" }))).toBe(true);
    expect(ok(mergePreviewAnswer, { preview: { survivor: summary(), merged: summary({ id: ID(2) }), clashes: [] } })).toBe(true);
    expect(ok(mergeRow, row())).toBe(true);
    expect(ok(mergeSearchAnswer, { merges: [row()], nextCursor: null })).toBe(true);
    const detail = { ...row(), mergeRequestId: ID(6), reversal: null, moved: { identifiers: 1, allergies: 2, flattened: 0, allergyStateChanged: true }, warningsAcknowledged: ["SEX_DIFFERS"], canReverse: true };
    expect(ok(mergeDetail, detail)).toBe(true);
    expect(ok(mergeDetailAnswer, { merge: detail })).toBe(true);
    expect(ok(mergeDetail, { ...detail, moved: { ...detail.moved, allergies: -1 } })).toBe(false);
  });
  it("a clash must state blocking consistently with its code", () => {
    expect(ok(clash, { code: "IDENTIFIER_CONFLICT", blocking: true, detail: { kinds: ["AADHAAR_LAST4"] } })).toBe(true);
    expect(ok(clash, { code: "IDENTIFIER_CONFLICT", blocking: false, detail: {} })).toBe(false);
    expect(ok(clash, { code: "SEX_DIFFERS", blocking: true, detail: {} })).toBe(false);
    expect(ok(clash, { code: "SEX_DIFFERS", blocking: false, detail: {} })).toBe(true);
    expect(ok(clash, { code: "NOT_A_CLASH", blocking: false, detail: {} })).toBe(false);
    expect(ok(clash, { code: "SEX_DIFFERS", blocking: false, detail: { nested: { a: 1 } } })).toBe(false);
  });
  it("the patient additions carry status, mergedInto, mergedRecords and mergePending", () => {
    const f = { status: "MERGED", mergedInto: { id: ID(1), uhid: "48219937010", mergedAt: AT }, mergePending: false };
    expect(patientMergeFields.parse(f).mergedRecords).toEqual([]);
    expect(ok(patientMergeFields, { ...f, status: "DELETED" })).toBe(false);
    expect(ok(patientMergeFields, { ...f, mergedRecords: [{ mergeId: ID(5), id: ID(2), uhid: "73920184562", mergedAt: AT, reason: null }] })).toBe(true);
  });
});

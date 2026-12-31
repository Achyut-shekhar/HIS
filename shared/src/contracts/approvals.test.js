import { describe, expect, it } from "vitest";
import { approvalIdParams, APPROVAL_STATUSES, approveRequest, mineQuery, MINE_FILTERS, rejectRequest, withdrawRequest } from "./approvals.js";

const HASH = "0123456789abcdef".repeat(4);

function errorsOf(schema, value) {
  const r = schema.safeParse(value);
  if (r.success) return null;
  const out = {};
  for (const i of r.error.issues) (out[i.path.join(".")] ??= []).push(i.message);
  return out;
}

describe("approval contracts", () => {
  it("statuses match the database enum", () => {
    expect(APPROVAL_STATUSES).toEqual(["PENDING", "APPROVED", "REJECTED", "WITHDRAWN"]);
    expect(MINE_FILTERS).toEqual(["PENDING", "DECIDED"]);
  });

  it("approveRequest carries the lower-case SHA-256 the approver saw, and an optional note", () => {
    expect(approveRequest.parse({ expectedPayloadHash: HASH })).toEqual({ expectedPayloadHash: HASH, note: null });
    expect(approveRequest.parse({ expectedPayloadHash: HASH, note: "  Checked  against the circular " }).note).toBe("Checked against the circular");
    for (const bad of [HASH.toUpperCase(), HASH.slice(1), `${HASH}0`, "", undefined, `${HASH.slice(1)}g`]) {
      expect(errorsOf(approveRequest, { expectedPayloadHash: bad }), String(bad)).toEqual({
        expectedPayloadHash: ["Reload the request: its fingerprint is missing or malformed"],
      });
    }
    expect(errorsOf(approveRequest, { expectedPayloadHash: HASH, note: "ok" })).toEqual({ note: ["Write at least 3 characters"] });
    expect(errorsOf(approveRequest, { expectedPayloadHash: HASH, kind: "x" })).not.toBeNull();
  });

  it("rejectRequest needs a note of 3 to 500 clean characters", () => {
    expect(rejectRequest.parse({ note: " Wrong  list " })).toEqual({ note: "Wrong list" });
    for (const bad of [{}, { note: null }, { note: "" }, { note: "   " }, { note: "no" }]) {
      expect(errorsOf(rejectRequest, bad), JSON.stringify(bad)).toEqual({ note: ["Say why, so the requester can correct it"] });
    }
    expect(errorsOf(rejectRequest, { note: "x".repeat(501) })).toEqual({ note: ["Use at most 500 characters"] });
    expect(errorsOf(rejectRequest, { note: "Wrong\u0007 list" })).toEqual({ note: ["Remove hidden characters (control or text-direction marks)"] });
  });

  it("withdrawRequest takes an optional note", () => {
    expect(withdrawRequest.parse({})).toEqual({ note: null });
    expect(withdrawRequest.parse({ note: "Proposed by mistake" })).toEqual({ note: "Proposed by mistake" });
    expect(errorsOf(withdrawRequest, { note: "no" })).toEqual({ note: ["Write at least 3 characters"] });
  });

  it("mineQuery defaults to PENDING and bounds the cursor", () => {
    expect(mineQuery.parse({})).toEqual({ status: "PENDING" });
    expect(mineQuery.parse({ status: "DECIDED", cursor: "abc" })).toEqual({ status: "DECIDED", cursor: "abc" });
    expect(errorsOf(mineQuery, { status: "APPROVED" })).toEqual({ status: ["Choose PENDING or DECIDED"] });
    expect(errorsOf(mineQuery, { cursor: "c".repeat(101) })).toEqual({ cursor: ["Not a valid page"] });
    expect(errorsOf(mineQuery, { cursor: ["a", "b"] })).toEqual({ cursor: ["Not a valid page"] });
  });

  it("approvalIdParams is a UUID, kept lower-case", () => {
    expect(approvalIdParams.parse({ id: "8F3B1C2A-1D2E-4F5A-9B6C-7D8E9F0A1B2C" })).toEqual({ id: "8f3b1c2a-1d2e-4f5a-9b6c-7d8e9f0a1b2c" });
    expect(errorsOf(approvalIdParams, { id: "inbox" })).toEqual({ id: ["Not a valid request id"] });
  });
});

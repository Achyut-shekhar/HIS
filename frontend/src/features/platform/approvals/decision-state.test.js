// Decisions on an approval request, without a screen.
import { describe, expect, it } from "vitest";
import { DOCTOR_INELIGIBLE_REASONS } from "@his/shared/contracts/billing";
import { availableDecisions, DECISION, decisionOutcome, decisionReducer, decisionRequest, initDecision } from "./decision-state.js";

const HASH = "ab".repeat(32);
const request = (o = {}) => ({ status: "PENDING", mine: false, canDecide: true, payloadHash: HASH, ...o });
const err = (code, problem = {}) => ({ code, problem: { code, ...problem } });

describe("decision-state", () => {
  it("offers Approve and Reject to a checker, Withdraw to the maker, nothing once decided", () => {
    expect(availableDecisions(request())).toEqual(["approve", "reject"]);
    expect(availableDecisions(request({ mine: true, canDecide: false }))).toEqual(["withdraw"]);
    expect(availableDecisions(request({ canDecide: false }))).toEqual([]);
    for (const status of ["APPROVED", "REJECTED", "WITHDRAWN"]) {
      expect(availableDecisions(request({ status }))).toEqual([]);
      expect(availableDecisions(request({ status, mine: true }))).toEqual([]);
    }
    expect(availableDecisions(null)).toEqual([]);
  });

  it("a stale final bill or refund offers Reject", () => {
    for (const code of ["bill_not_current", "not_refundable"]) {
      const out = decisionOutcome(err(code));
      expect(out.offerReject).toBe(true);
      expect(out.message).toMatch(/Reject this and have it proposed again/);
    }
  });

  it("approve signs the loaded payload hash, and is refused without it", () => {
    expect(decisionRequest(DECISION.APPROVE, "", request())).toEqual({ ok: true, body: { expectedPayloadHash: HASH, note: null } });
    expect(decisionRequest(DECISION.APPROVE, "", request({ payloadHash: undefined })).ok).toBe(false);
    expect(decisionRequest(DECISION.APPROVE, "", request({ payloadHash: "AB".repeat(32) })).ok).toBe(false);
    expect(decisionRequest(DECISION.APPROVE, "Fine", request()).body).toEqual({ expectedPayloadHash: HASH, note: "Fine" });
  });

  it("reject needs a note of at least 3 characters", () => {
    expect(decisionRequest(DECISION.REJECT, "", request())).toEqual({ ok: false, message: "Say why, so the requester can correct it" });
    expect(decisionRequest(DECISION.REJECT, "   ", request())).toEqual({ ok: false, message: "Say why, so the requester can correct it" });
    expect(decisionRequest(DECISION.REJECT, "no", request()).ok).toBe(false);
    expect(decisionRequest(DECISION.REJECT, "Wrong panel", request())).toEqual({ ok: true, body: { note: "Wrong panel" } });
    expect(decisionRequest(DECISION.REJECT, "Wrong panel", request()).body).not.toHaveProperty("expectedPayloadHash");
  });

  it("withdraw and approve take an optional note, at least 3 characters when given", () => {
    expect(decisionRequest(DECISION.WITHDRAW, "", request())).toEqual({ ok: true, body: { note: null } });
    expect(decisionRequest(DECISION.WITHDRAW, "ab", request())).toEqual({ ok: false, message: "Write at least 3 characters, or leave the note empty" });
    expect(() => decisionRequest("delete", "", request())).toThrow(TypeError);
  });

  it("the reducer opens one decision at a time, keeps its note to 500 characters, and cancels", () => {
    let s = initDecision();
    expect(decisionReducer(s, { type: "note", note: "x" })).toBe(s); // no decision open
    s = decisionReducer(s, { type: "open", mode: "reject" });
    s = decisionReducer(s, { type: "note", note: "y".repeat(600) });
    expect(s).toEqual({ mode: "reject", note: "y".repeat(500) });
    expect(decisionReducer(s, { type: "open", mode: "reject" }).note).toHaveLength(500);
    expect(decisionReducer(s, { type: "open", mode: "approve" })).toEqual({ mode: "approve", note: "" });
    expect(decisionReducer(s, { type: "open", mode: "explode" })).toBe(s);
    expect(decisionReducer(s, { type: "cancel" })).toEqual(initDecision());
  });

  describe("refusals in words", () => {
    const words = { lineCodeWords: { changed_since_proposed: "it has changed since this was proposed", prices_in_force: "it now has prices in force" } };

    it.each([
      ["APPROVED", true, "Already approved (by you)."],
      ["REJECTED", false, "Already rejected (by someone else)."],
      ["WITHDRAWN", false, "Already withdrawn (by someone else)."],
    ])("already decided: %s", (status, decidedByYou, message) => {
      expect(decisionOutcome(err("approval_already_decided", { status, decidedByYou }))).toMatchObject({ message, offerReject: false });
    });

    it("effective date passed: the date, and only Reject", () => {
      const o = decisionOutcome(err("effective_date_passed", { effectiveFrom: "2026-12-10", today: "2026-12-14" }));
      expect(o.message).toBe("This change was meant to start on 10 Dec 2026. It can no longer be approved: reject it with a note so it is proposed again.");
      expect(o.offerReject).toBe(true);
    });

    it("tariff change stale: the lines and why", () => {
      const o = decisionOutcome(err("tariff_change_stale", { lines: [{ line: 3, code: "changed_since_proposed" }, { line: 1, code: "price_list_inactive" }] }), words);
      expect(o.message).toBe("Prices changed since this was proposed (lines 1, 3). Reject it; the requester proposes again.");
      expect(o.lines).toEqual([
        { line: 3, text: "it has changed since this was proposed" },
        { line: 1, text: "price list inactive" },
      ]);
      expect(o.offerReject).toBe(true);
    });

    it("doctor not eligible: who and why", () => {
      const o = decisionOutcome(err("doctor_not_eligible", { lines: [{ line: 2, employeeNo: "E-0077", reason: "NO_ACTIVE_LOGIN" }] }));
      expect(o.message).toBe("These doctors can no longer have their own price: E-0077: has no working login (lines 2). Reject it; the requester proposes again.");
    });

    it("doctor not eligible: every reason has words, never the fallback; no current registration is said as such", () => {
      for (const reason of DOCTOR_INELIGIBLE_REASONS) {
        const o = decisionOutcome(err("doctor_not_eligible", { lines: [{ line: 1, employeeNo: "E-0001", reason }] }));
        expect(o.lines[0].text, reason).not.toBe("E-0001: not eligible");
        expect(o.message, reason).not.toContain(reason);
      }
      const o = decisionOutcome(err("doctor_not_eligible", { lines: [{ line: 4, employeeNo: "E-0078", reason: "NO_CURRENT_REGISTRATION" }] }));
      expect(o.message).toBe(
        "These doctors can no longer have their own price: E-0078: has no current verified medical registration (lines 4). Reject it; the requester proposes again.",
      );
    });

    it("catalogue change stale and payload changed", () => {
      expect(decisionOutcome(err("catalogue_change_stale", { lines: [{ line: 1, code: "prices_in_force" }] }), words)).toMatchObject({
        message: "The catalogue changed since this was proposed (lines 1). Reject it; the requester proposes again.",
        lines: [{ line: 1, text: "it now has prices in force" }],
      });
      expect(decisionOutcome(err("approval_payload_changed"))).toMatchObject({ message: "This request is not the one on your screen. Reload it.", offerReject: false });
    });

    it("privileged access: your own login, a password not confirmed, and what can only be rejected now", () => {
      expect(decisionOutcome(err("self_change_forbidden"))).toMatchObject({ message: "You cannot approve or reject a request about your own login.", offerReject: false });
      expect(decisionOutcome(err("reauth_required"))).toMatchObject({ message: "Not done: your password was not confirmed.", offerReject: false });
      expect(decisionOutcome(err("last_admin"))).toMatchObject({ offerReject: true });
      expect(decisionOutcome(err("grant_exists"))).toMatchObject({ message: "This login already holds that role there. Reject this request.", offerReject: true });
      expect(decisionOutcome(err("separation_of_duties"))).toMatchObject({ offerReject: true });
      expect(decisionOutcome({ ...err("conflict"), message: "This login is disabled; reject this request" })).toMatchObject({
        message: "This login is disabled; reject this request",
        offerReject: true,
      });
    });

    it("professional registration: a last valid day passed, and a clinical role without a registration, can only be rejected", () => {
      expect(decisionOutcome(err("registration_expired", { validUntil: "2026-12-01", today: "2026-12-15" }))).toMatchObject({
        message: "The last valid day of this registration (1 Dec 2026) has passed. Reject it; HR enters the renewed registration.",
        offerReject: true,
      });
      expect(decisionOutcome(err("registration_required", { profession: "MEDICAL" }))).toMatchObject({
        message: "This role needs a current verified professional registration, and the person has none. Reject this request.",
        offerReject: true,
      });
    });

    it("a kind's own words come first, for its codes only", () => {
      const outcomeWords = { self_change_forbidden: () => ({ message: "Not about your own registration.", offerReject: false }), conflict: (p) => ({ message: `Left on ${p.on}.`, offerReject: true }) };
      expect(decisionOutcome(err("self_change_forbidden"), { outcomeWords })).toEqual({ code: "self_change_forbidden", message: "Not about your own registration.", lines: [], offerReject: false });
      expect(decisionOutcome(err("conflict", { on: "1 Dec" }), { outcomeWords })).toMatchObject({ message: "Left on 1 Dec.", offerReject: true });
      expect(decisionOutcome(err("last_admin"), { outcomeWords })).toMatchObject({ offerReject: true }); // not the kind's: the words below
      expect(decisionOutcome(err("try_again"), { outcomeWords })).toBeNull();
    });

    it("leaves other errors to the generic message", () => {
      expect(decisionOutcome(err("try_again"))).toBeNull();
      expect(decisionOutcome(null)).toBeNull();
    });
  });
});

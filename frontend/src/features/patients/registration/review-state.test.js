import { describe, expect, it } from "vitest";
import { registerPatientRequest } from "@his/shared/contracts/patients";
import {
  askPrompt,
  BAND,
  canRegister,
  cardKeyAction,
  comparisonRows,
  focusTarget,
  initReview,
  isDecided,
  noteError,
  reasonWords,
  reviewDecisions,
  reviewReducer,
} from "./review-state.js";

const TODAY = "2026-12-13";
const ID = {
  likely1: "11111111-1111-4111-8111-111111111111",
  likely2: "22222222-2222-4222-8222-222222222222",
  possible: "33333333-3333-4333-8333-333333333333",
  same: "44444444-4444-4444-8444-444444444444",
};

function candidate(id, band, overrides = {}) {
  return {
    band,
    score: band === BAND.POSSIBLE ? 50 : 90,
    reasons: ["same_name", "birth_close", "same_mobile"],
    patient: {
      id,
      uhid: "48219937010",
      status: "ACTIVE",
      mergedInto: null,
      fullName: "Qwerty Asdfgh",
      sex: "FEMALE",
      birthDate: "1990-05-12",
      birthDateEstimated: false,
      relative: { relation: "HUSBAND", name: "Zxcvbn Poiuyt" },
      mobileLast4: "3210",
      cityOrVillage: "Dehradun",
      pinCode: "248001",
      ...overrides,
    },
  };
}

const run = (state, ...actions) => actions.reduce(reviewReducer, state);
const twoLikely = () => initReview([candidate(ID.likely1, BAND.LIKELY), candidate(ID.likely2, BAND.LIKELY), candidate(ID.possible, BAND.POSSIBLE)]);

describe("review-state", () => {
  it("Register is enabled only when every LIKELY card is decided", () => {
    let s = twoLikely();
    expect(canRegister(s)).toBe(false);
    s = run(s, { type: "different", id: ID.likely1 }, { type: "reason", id: ID.likely1, reason: "TWIN" });
    expect(canRegister(s)).toBe(false);
    s = run(s, { type: "different", id: ID.likely2 }, { type: "reason", id: ID.likely2, reason: "FAMILY_MEMBER" });
    expect(canRegister(s)).toBe(true);
    s = run(s, { type: "undo", id: ID.likely2 });
    expect(canRegister(s)).toBe(false);
  });

  it("more than 10 LIKELY cards: every one must be decided, and all the decisions pass the shared contract", () => {
    const ids = Array.from({ length: 11 }, (_, i) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, "0")}`);
    let s = initReview([...ids.map((id) => candidate(id, BAND.LIKELY)), candidate(ID.possible, BAND.POSSIBLE)]);
    for (const id of ids.slice(0, 10)) s = run(s, { type: "different", id }, { type: "reason", id, reason: "TWIN" });
    expect(canRegister(s)).toBe(false);
    expect(focusTarget(s)).toBe(ids[10]);
    s = run(s, { type: "different", id: ids[10] }, { type: "reason", id: ids[10], reason: "TWIN" });
    expect(canRegister(s)).toBe(true);
    const decisions = reviewDecisions(s);
    expect(decisions.map((d) => d.candidateId)).toEqual(ids);
    const body = { patient: { fullName: "Qwerty Asdfgh", sex: "FEMALE", birth: { kind: "AGE", years: 36 }, noMobile: true }, duplicateReview: { seen: true, decisions } };
    expect(registerPatientRequest.safeParse(body).success).toBe(true);
  });

  it("POSSIBLE cards need no decision", () => {
    const s = initReview([candidate(ID.possible, BAND.POSSIBLE)]);
    expect(canRegister(s)).toBe(true);
    expect(reviewDecisions(s)).toEqual([]);
    expect(focusTarget(s)).toBe("register");
  });

  it("OTHER needs a note of at least 3 characters", () => {
    let s = run(twoLikely(), { type: "different", id: ID.likely1 }, { type: "reason", id: ID.likely1, reason: "OTHER" });
    expect(isDecided(s, ID.likely1)).toBe(false);
    expect(noteError(s, ID.likely1)).toMatch(/at least 3/);
    s = run(s, { type: "note", id: ID.likely1, note: "  ab  " });
    expect(isDecided(s, ID.likely1)).toBe(false);
    s = run(s, { type: "note", id: ID.likely1, note: " abc " });
    expect(isDecided(s, ID.likely1)).toBe(true);
    expect(noteError(s, ID.likely1)).toBeNull();
    expect(reviewDecisions(s)).toEqual([{ candidateId: ID.likely1, reason: "OTHER", note: "abc" }]);
  });

  it("a note is sent only with OTHER, and the decisions pass the shared contract", () => {
    let s = run(twoLikely(), { type: "different", id: ID.likely1 }, { type: "reason", id: ID.likely1, reason: "OTHER" });
    s = run(s, { type: "note", id: ID.likely1, note: "seen the card" }, { type: "reason", id: ID.likely1, reason: "TWIN" });
    s = run(s, { type: "different", id: ID.likely2 }, { type: "reason", id: ID.likely2, reason: "DIFFERENT_BIRTH_DATE" });
    const decisions = reviewDecisions(s);
    expect(decisions).toEqual([
      { candidateId: ID.likely1, reason: "TWIN", note: null },
      { candidateId: ID.likely2, reason: "DIFFERENT_BIRTH_DATE", note: null },
    ]);
    const body = {
      patient: { fullName: "Qwerty Asdfgh", sex: "FEMALE", birth: { kind: "AGE", years: 36 }, noMobile: true },
      duplicateReview: { seen: true, decisions },
    };
    expect(registerPatientRequest.safeParse(body).success).toBe(true);
  });

  it("SAME_IDENTIFIER can never be overridden", () => {
    let s = initReview([candidate(ID.same, BAND.SAME_IDENTIFIER), candidate(ID.possible, BAND.POSSIBLE)]);
    expect(canRegister(s)).toBe(false);
    s = run(s, { type: "different", id: ID.same }, { type: "reason", id: ID.same, reason: "TWIN" }, { type: "note", id: ID.same, note: "override" });
    expect(s.decisions).toEqual({});
    expect(s.choosing).toBeNull();
    expect(canRegister(s)).toBe(false);
    expect(reviewDecisions(s)).toEqual([]);
    expect(cardKeyAction(s, ID.same, "n")).toBeNull();
    expect(cardKeyAction(s, ID.same, "1")).toBeNull();
    expect(cardKeyAction(s, ID.same, "Enter")).toEqual({ type: "open", id: ID.same });
  });

  it("Enter on a card yields open; N then 1-5 decide; Esc cancels, then closes", () => {
    let s = twoLikely();
    expect(cardKeyAction(s, ID.likely1, "Enter")).toEqual({ type: "open", id: ID.likely1 });
    expect(cardKeyAction(s, ID.possible, "Enter")).toEqual({ type: "open", id: ID.possible });
    expect(cardKeyAction(s, ID.likely1, "1")).toBeNull(); // no reason before N
    expect(cardKeyAction(s, ID.possible, "n")).toBeNull(); // POSSIBLE needs no decision
    s = run(s, cardKeyAction(s, ID.likely1, "N"));
    expect(s.choosing).toBe(ID.likely1);
    expect(cardKeyAction(s, ID.likely1, "Escape")).toEqual({ type: "cancel" });
    expect(cardKeyAction(s, ID.likely1, "1")).toEqual({ type: "reason", id: ID.likely1, reason: "DIFFERENT_RELATIVE" });
    expect(cardKeyAction(s, ID.likely1, "5")).toEqual({ type: "reason", id: ID.likely1, reason: "OTHER" });
    expect(cardKeyAction(s, ID.likely1, "6")).toBeNull();
    s = run(s, cardKeyAction(s, ID.likely1, "2"));
    expect(s.decisions[ID.likely1].reason).toBe("DIFFERENT_BIRTH_DATE");
    expect(s.choosing).toBeNull();
    expect(cardKeyAction(s, ID.likely1, "Escape")).toEqual({ type: "close" });
    expect(cardKeyAction(s, "99999999-9999-4999-8999-999999999999", "Enter")).toBeNull();
  });

  it("focus starts on the first undecided LIKELY card, then moves to Register", () => {
    let s = twoLikely();
    expect(focusTarget(s)).toBe(ID.likely1);
    s = run(s, { type: "different", id: ID.likely1 }, { type: "reason", id: ID.likely1, reason: "TWIN" });
    expect(focusTarget(s)).toBe(ID.likely2);
    s = run(s, { type: "different", id: ID.likely2 }, { type: "reason", id: ID.likely2, reason: "TWIN" });
    expect(focusTarget(s)).toBe("register");
    expect(focusTarget(initReview([candidate(ID.same, BAND.SAME_IDENTIFIER)]))).toBe(ID.same);
  });

  it("a resubmit's new 409 keeps decisions about LIKELY cards still listed, and only those", () => {
    let s = run(twoLikely(), { type: "different", id: ID.likely1 }, { type: "reason", id: ID.likely1, reason: "TWIN" });
    s = run(s, { type: "different", id: ID.likely2 }, { type: "reason", id: ID.likely2, reason: "TWIN" });
    const again = run(s, { type: "init", keep: true, candidates: [candidate(ID.likely1, BAND.LIKELY), candidate(ID.same, BAND.SAME_IDENTIFIER)] });
    expect(Object.keys(again.decisions)).toEqual([ID.likely1]);
    const fresh = run(s, { type: "init", keep: false, candidates: [candidate(ID.likely1, BAND.LIKELY)] });
    expect(fresh.decisions).toEqual({});
  });

  it("ignores unknown reasons and actions", () => {
    const s = twoLikely();
    expect(run(s, { type: "reason", id: ID.likely1, reason: "SAME_PERSON" })).toBe(s);
    expect(run(s, { type: "note", id: ID.likely1, note: "no decision yet" })).toBe(s);
    expect(run(s, { type: "explode" })).toBe(s);
  });

  it("compares the typed patient with the stored one, field by field", () => {
    const typed = {
      fullName: "qwerty  asdfgh",
      sex: "FEMALE",
      birth: { kind: "DATE", date: "1990-05-12" },
      mobile: "9876543210",
      relative: null,
      pinCode: "248002",
      cityOrVillage: null,
    };
    const rows = comparisonRows(typed, candidate(ID.likely1, BAND.LIKELY), TODAY);
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.state]));
    expect(byLabel).toEqual({
      Name: "match",
      Age: "match",
      Sex: "match",
      Mobile: "match",
      "Father or husband": "unknown",
      "PIN code": "differ",
      "City or village": "unknown",
    });
    expect(askPrompt(rows)).toBe("Ask: father's or husband's name?");
    expect(rows.find((r) => r.label === "Mobile").typed).not.toContain("98765");
  });

  it("says the scorer's reasons in words", () => {
    expect(reasonWords("same_mobile")).toBe("Same mobile");
    expect(reasonWords("new_reason_code")).toBe("new reason code");
  });
});

import { describe, expect, it } from "vitest";
import {
  ACCEPTABLE_ITEM_IDS,
  applicableItemIds,
  BASES_BY_REQUESTER,
  BASIS_EVIDENCE,
  chartOverdue,
  codingProblems,
  COMPLETENESS_ITEM_IDS,
  DEFAULT_RETENTION_RULES,
  deficiencyAudience,
  documentAllowedFor,
  dueForReview,
  daysSinceEnd,
  idLast4Valid,
  isExternalCauseCode,
  isInjuryCode,
  itemResolved,
  LEGAL_BASES,
  MANUAL_ITEM_IDS,
  needsExternalCause,
  releaseBasisProblems,
  releaseNeedsMs,
  REQUESTER_KINDS,
  requesterBases,
  retainUntil,
  retentionClassFor,
  retentionRuleProblems,
  ruleInForce,
} from "./records-rules.js";

const codes = (problems) => problems.map((p) => p.code);

describe("completeness items", () => {
  it("every item has a label and an owner, and the manual ones are the two the officer ticks", () => {
    expect(MANUAL_ITEM_IDS).toEqual(["FILE_RECEIVED", "PAPER_FILED"]);
    expect(ACCEPTABLE_ITEM_IDS).toEqual(COMPLETENESS_ITEM_IDS);
  });
  it("depends on the end kind, OT cases and medico-legal", () => {
    const base = applicableItemIds({ endKind: "DISCHARGED" });
    expect(base).toContain("DISCHARGE_SUMMARY_SIGNED");
    expect(base).not.toContain("DEATH_CERTIFICATE_SIGNED");
    expect(base).not.toContain("OT_NOTE_SIGNED");
    expect(base).not.toContain("MLC_REGISTER_COMPLETE");
    expect(applicableItemIds({ endKind: "DISCHARGED", hasOtCases: true, medicoLegal: true })).toEqual(expect.arrayContaining(["OT_CHECKLIST", "OT_NOTE_SIGNED", "OT_CONSENT", "MLC_REGISTER_COMPLETE"]));
    expect(applicableItemIds({ endKind: "DEATH" })).toEqual(expect.arrayContaining(["DEATH_CERTIFICATE_SIGNED", "DEATH_SUMMARY_SIGNED", "RELATIVES_INFORMED", "BODY_HANDED_OVER", "REGISTRAR_REPORT"]));
    expect(applicableItemIds({ endKind: "LAMA" })).toEqual(expect.arrayContaining(["LAMA_RECORD", "PATIENT_LEFT"]));
    expect(applicableItemIds({ endKind: "REFERRED" })).toEqual(expect.arrayContaining(["REFERRAL_SUMMARY_SIGNED", "REFERRAL_LETTER"]));
    expect(applicableItemIds({ endKind: "ABSCONDED" })).toContain("MS_ACKNOWLEDGED");
    for (const kind of ["DISCHARGED", "LAMA", "DEATH", "REFERRED", "ABSCONDED"]) expect(applicableItemIds({ endKind: kind })).toEqual(expect.arrayContaining(["GENERAL_CONSENT", "FILE_RECEIVED", "PAPER_FILED"]));
  });
  it("refuses an unknown end kind", () => {
    expect(() => applicableItemIds({ endKind: "GONE" })).toThrow(TypeError);
    expect(() => applicableItemIds({ endKind: undefined })).toThrow(TypeError);
  });
  it("an item is resolved when ok or accepted", () => {
    expect(itemResolved({ status: "ok", accepted: null })).toBe(true);
    expect(itemResolved({ status: "missing", accepted: { reason: "x" } })).toBe(true);
    expect(itemResolved({ status: "missing", accepted: null })).toBe(false);
  });
  it("routes items to the clinicians' list or the nursing list", () => {
    expect(deficiencyAudience("DOCTOR")).toBe("DOCTOR");
    expect(deficiencyAudience("OT_TEAM")).toBe("DOCTOR");
    expect(deficiencyAudience("NURSE")).toBe("NURSING");
    expect(deficiencyAudience("MS")).toBeNull();
    expect(deficiencyAudience("RECORDS")).toBeNull();
  });
});

describe("ICD-10 ranges", () => {
  it("injury is S00 to T98 inclusive", () => {
    for (const c of ["S00", "S00.0", "S72.0", "T14.9", "T98", "T98.3"]) expect(isInjuryCode(c), c).toBe(true);
    for (const c of ["R99", "T99", "U00", "J06.9", "V01", "s00x", "", "S0", "S000", null, undefined, 5]) expect(isInjuryCode(c), String(c)).toBe(false);
  });
  it("external cause is V01 to Y98 inclusive", () => {
    for (const c of ["V01", "V01.1", "W19", "X59.9", "Y98", "Y98.0"]) expect(isExternalCauseCode(c), c).toBe(true);
    for (const c of ["U99", "Y99", "V00", "Z00", "S72", "T98", "A00"]) expect(isExternalCauseCode(c), c).toBe(false);
  });
  it("lower case is accepted as the same code", () => {
    expect(isInjuryCode("s72.0")).toBe(true);
  });
  it("an injury among the secondary diagnoses needs an external cause too", () => {
    expect(needsExternalCause({ principal: "J06.9", secondary: ["S72.0"] })).toBe(true);
    expect(needsExternalCause({ principal: "J06.9", secondary: ["I10"] })).toBe(false);
    expect(needsExternalCause({ principal: null })).toBe(false);
  });
});

describe("codingProblems", () => {
  const ok = { principal: "J06.9", secondary: ["I10"], externalCause: null, underlyingCause: null, procedures: [] };
  it("a draft may leave parts out; closing may not", () => {
    expect(codingProblems({ principal: null }, { endKind: "DISCHARGED" })).toEqual([]);
    expect(codes(codingProblems({ principal: null }, { endKind: "DISCHARGED", forClose: true }))).toEqual(["PRINCIPAL_MISSING"]);
    expect(codingProblems(ok, { endKind: "DISCHARGED", forClose: true })).toEqual([]);
  });
  it("an injury needs an external cause to close, in V01 to Y98", () => {
    const injury = { ...ok, principal: "S72.0" };
    expect(codes(codingProblems(injury, { endKind: "DISCHARGED", forClose: true }))).toEqual(["EXTERNAL_CAUSE_MISSING"]);
    expect(codingProblems({ ...injury, externalCause: "V29.9" }, { endKind: "DISCHARGED", forClose: true })).toEqual([]);
    expect(codes(codingProblems({ ...injury, externalCause: "T98.0" }, { endKind: "DISCHARGED", forClose: true }))).toEqual(["EXTERNAL_CAUSE_RANGE"]);
  });
  it("a death needs the underlying cause; a survivor must not have one", () => {
    expect(codes(codingProblems(ok, { endKind: "DEATH", forClose: true }))).toEqual(["UNDERLYING_MISSING"]);
    expect(codingProblems({ ...ok, underlyingCause: "I21.9" }, { endKind: "DEATH", forClose: true })).toEqual([]);
    expect(codes(codingProblems({ ...ok, underlyingCause: "I21.9" }, { endKind: "DISCHARGED" }))).toEqual(["UNDERLYING_ON_SURVIVOR"]);
  });
  it("refuses repeats, the principal among the secondary, and too many", () => {
    expect(codes(codingProblems({ ...ok, secondary: ["J06.9"] }, {}))).toEqual(["PRINCIPAL_REPEATED"]);
    expect(codes(codingProblems({ ...ok, secondary: ["I10", "I10"] }, {}))).toEqual(["SECONDARY_REPEATED"]);
    const many = Array.from({ length: 21 }, (_, i) => `A${String(i).padStart(2, "0")}`);
    expect(codingProblems({ ...ok, secondary: many }, {}).map((p) => p.code)).toContain("SECONDARY_TOO_MANY");
    expect(codingProblems({ ...ok, secondary: many.slice(0, 20) }, {})).toEqual([]);
    expect(codes(codingProblems({ ...ok, procedures: [{ code: "P1", doneOn: "2026-12-01" }, { code: "P1", doneOn: "2026-12-01" }] }, {}))).toEqual(["PROCEDURE_REPEATED"]);
    expect(codingProblems({ ...ok, procedures: [{ code: "P1", doneOn: "2026-12-01" }, { code: "P1", doneOn: "2026-12-02" }] }, {})).toEqual([]);
  });
});

describe("the 7-day turnaround", () => {
  it("day 7 is on time and day 8 is overdue, in hospital days", () => {
    expect(chartOverdue({ endedAt: "2026-12-01", today: "2026-12-08", closed: false })).toBe(false);
    expect(chartOverdue({ endedAt: "2026-12-01", today: "2026-12-09", closed: false })).toBe(true);
    expect(chartOverdue({ endedAt: "2026-12-01", today: "2026-12-30", closed: true })).toBe(false);
  });
  it("counts the hospital date of an instant: 18:29 UTC is still the same IST day, 18:30 UTC is the next", () => {
    expect(daysSinceEnd("2026-12-01T18:29:59Z", "2026-12-08")).toBe(7);
    expect(daysSinceEnd("2026-12-01T18:30:00Z", "2026-12-08")).toBe(6);
    expect(chartOverdue({ endedAt: "2026-12-01T18:30:00Z", today: "2026-12-09", closed: false })).toBe(false);
    expect(chartOverdue({ endedAt: "2026-12-01T18:29:00Z", today: "2026-12-09", closed: false })).toBe(true);
  });
  it("never negative", () => {
    expect(daysSinceEnd("2026-12-10", "2026-12-01")).toBe(0);
  });
});

describe("requesters and legal bases", () => {
  it("every requester has at least one basis, and every basis has an evidence table", () => {
    for (const k of REQUESTER_KINDS) expect(BASES_BY_REQUESTER[k].length).toBeGreaterThan(0);
    for (const b of LEGAL_BASES) expect(BASIS_EVIDENCE[b]).toBeDefined();
  });
  it("LEGAL_HEIR only for a deceased patient, PATIENT_CONSENT only for a living one", () => {
    expect(requesterBases("RELATIVE", { patientDeceased: false })).toEqual(["PATIENT_CONSENT"]);
    expect(requesterBases("RELATIVE", { patientDeceased: true })).toEqual(["LEGAL_HEIR"]);
    expect(requesterBases("POLICE")).toEqual(["POLICE_REQUISITION"]);
    expect(requesterBases("NOBODY")).toEqual([]);
  });
  const patient = { requesterKind: "PATIENT", relation: null, idProof: { type: "AADHAAR", last4: "1234" }, legalBasis: "PATIENT_REQUEST", evidence: {} };
  it("accepts each complete shape", () => {
    expect(releaseBasisProblems(patient)).toEqual([]);
    expect(releaseBasisProblems({ requesterKind: "RELATIVE", relation: "Son", idProof: { type: "PASSPORT", last4: "A12B" }, legalBasis: "PATIENT_CONSENT", evidence: { reference: "C-1", date: "2026-12-01" } })).toEqual([]);
    expect(releaseBasisProblems({ requesterKind: "RELATIVE", relation: "Son", idProof: { type: "PAN", last4: "123K" }, legalBasis: "LEGAL_HEIR", evidence: { reference: "H-1" } }, { patientDeceased: true })).toEqual([]);
    expect(releaseBasisProblems({ requesterKind: "INSURER", relation: null, idProof: null, legalBasis: "PATIENT_CONSENT", evidence: { reference: "C-2", date: "2026-12-01" } })).toEqual([]);
    expect(releaseBasisProblems({ requesterKind: "POLICE", relation: null, idProof: null, legalBasis: "POLICE_REQUISITION", evidence: { reference: "R/1", date: "2026-12-01", authority: "Station", officer: "SI Rao" } })).toEqual([]);
    expect(releaseBasisProblems({ requesterKind: "COURT", relation: null, idProof: null, legalBasis: "COURT_ORDER", evidence: { reference: "O/1", date: "2026-12-01", authority: "District court" } })).toEqual([]);
    expect(releaseBasisProblems({ requesterKind: "LEGAL_REPRESENTATIVE", relation: "Guardian", idProof: { type: "VOTER_ID", last4: "9999" }, legalBasis: "GUARDIAN_OR_REPRESENTATIVE", evidence: { reference: "G-1" } })).toEqual([]);
  });
  it("refuses a basis that does not fit the requester or the patient's state", () => {
    expect(codes(releaseBasisProblems({ ...patient, legalBasis: "COURT_ORDER" }))).toEqual(["BASIS_NOT_ALLOWED"]);
    expect(codes(releaseBasisProblems({ requesterKind: "RELATIVE", relation: "Son", idProof: patient.idProof, legalBasis: "LEGAL_HEIR", evidence: { reference: "x1" } }))).toEqual(["BASIS_NOT_ALLOWED"]);
    expect(codes(releaseBasisProblems({ requesterKind: "POLICE", legalBasis: "PATIENT_REQUEST", evidence: {} }))).toEqual(["BASIS_NOT_ALLOWED"]);
    expect(codes(releaseBasisProblems({ requesterKind: "ALIEN", legalBasis: "PATIENT_REQUEST" }))).toEqual(["REQUESTER_UNKNOWN"]);
  });
  it("needs the relation, the ID proof and the evidence the basis asks for", () => {
    expect(codes(releaseBasisProblems({ requesterKind: "RELATIVE", relation: null, idProof: null, legalBasis: "PATIENT_CONSENT", evidence: {} }))).toEqual(["RELATION_MISSING", "ID_PROOF_MISSING", "EVIDENCE_MISSING", "EVIDENCE_MISSING"]);
    expect(codes(releaseBasisProblems({ ...patient, relation: "Self" }))).toEqual(["RELATION_NOT_NEEDED"]);
    expect(codes(releaseBasisProblems({ ...patient, evidence: { reference: "x" } }))).toEqual(["EVIDENCE_NOT_NEEDED"]);
    expect(codes(releaseBasisProblems({ requesterKind: "POLICE", relation: null, idProof: null, legalBasis: "POLICE_REQUISITION", evidence: { reference: "R", date: "2026-12-01", authority: "S" } }))).toEqual(["EVIDENCE_MISSING"]);
  });
  it("checks evidence dates", () => {
    const base = { requesterKind: "COURT", relation: null, idProof: null, legalBasis: "COURT_ORDER" };
    expect(codes(releaseBasisProblems({ ...base, evidence: { reference: "O", date: "2026-02-30", authority: "C" } }))).toEqual(["EVIDENCE_DATE_INVALID"]);
    expect(codes(releaseBasisProblems({ ...base, evidence: { reference: "O", date: "2026-12-22", authority: "C" } }, { today: "2026-12-21" }))).toEqual(["EVIDENCE_DATE_FUTURE"]);
    expect(releaseBasisProblems({ ...base, evidence: { reference: "O", date: "2026-12-21", authority: "C" } }, { today: "2026-12-21" })).toEqual([]);
  });
  it("validates the ID proof's last 4", () => {
    expect(idLast4Valid("AADHAAR", "1234")).toBe(true);
    expect(idLast4Valid("AADHAAR", "123A")).toBe(false);
    expect(idLast4Valid("PASSPORT", "A12B")).toBe(true);
    for (const bad of ["123", "12345", "12 4", "12-4", "", " 123", "１２３４", null, 1234]) expect(idLast4Valid("PAN", bad), String(bad)).toBe(false);
    expect(idLast4Valid("RATION_CARD", "1234")).toBe(false);
    expect(codes(releaseBasisProblems({ ...patient, idProof: { type: "AADHAAR", last4: "12" } }))).toEqual(["ID_PROOF_INVALID"]);
  });
  it("the medical superintendent decides medico-legal stays, police and courts", () => {
    expect(releaseNeedsMs({})).toBe(false);
    expect(releaseNeedsMs({ anyMedicoLegal: true, legalBasis: "PATIENT_REQUEST" })).toBe(true);
    expect(releaseNeedsMs({ legalBasis: "POLICE_REQUISITION" })).toBe(true);
    expect(releaseNeedsMs({ legalBasis: "COURT_ORDER" })).toBe(true);
    expect(releaseNeedsMs({ legalBasis: "PATIENT_CONSENT" })).toBe(false);
  });
  it("some documents exist only for some end kinds", () => {
    expect(documentAllowedFor("DEATH_CERTIFICATE_COPY", "DEATH")).toBe(true);
    expect(documentAllowedFor("DEATH_CERTIFICATE_COPY", "DISCHARGED")).toBe(false);
    expect(documentAllowedFor("LAMA_FORM", "LAMA")).toBe(true);
    expect(documentAllowedFor("REFERRAL_LETTER", "LAMA")).toBe(false);
    expect(documentAllowedFor("FULL_FILE", "ABSCONDED")).toBe(true);
  });
});

describe("retention", () => {
  const rule = (o) => ({ class: "GENERAL", years: 10, minorUntilAge: null, hold: false, ...o });
  it("picks the class in the order MLC, DEATH, MINOR, GENERAL", () => {
    expect(retentionClassFor({ medicoLegal: true, endKind: "DEATH", birthDate: "2020-01-01", admittedOn: "2026-01-01" })).toBe("MLC");
    expect(retentionClassFor({ endKind: "DEATH", birthDate: "2020-01-01", admittedOn: "2026-01-01" })).toBe("DEATH");
    expect(retentionClassFor({ endKind: "DISCHARGED", birthDate: "2020-01-01", admittedOn: "2026-01-01" })).toBe("MINOR");
    expect(retentionClassFor({ endKind: "DISCHARGED", birthDate: "1990-01-01", admittedOn: "2026-01-01" })).toBe("GENERAL");
    expect(retentionClassFor({ endKind: "DISCHARGED" })).toBe("GENERAL");
  });
  it("the 18th birthday makes an adult (age at admission)", () => {
    expect(retentionClassFor({ endKind: "DISCHARGED", birthDate: "2008-12-21", admittedOn: "2026-12-20" })).toBe("MINOR");
    expect(retentionClassFor({ endKind: "DISCHARGED", birthDate: "2008-12-21", admittedOn: "2026-12-21" })).toBe("GENERAL");
    expect(retentionClassFor({ endKind: "DISCHARGED", birthDate: "2008-02-29", admittedOn: "2026-02-27" })).toBe("MINOR");
    expect(retentionClassFor({ endKind: "DISCHARGED", birthDate: "2008-02-29", admittedOn: "2026-02-28" })).toBe("GENERAL");
  });
  it("adds years to the end date, clamping 29 February", () => {
    expect(retainUntil({ rule: rule({}), endedOn: "2026-12-21" })).toBe("2036-12-21");
    expect(retainUntil({ rule: rule({}), endedOn: "2028-02-29" })).toBe("2038-02-28");
    expect(retainUntil({ rule: rule({ years: 4 }), endedOn: "2024-02-29" })).toBe("2028-02-29");
    expect(retainUntil({ rule: rule({ class: "DEATH" }), endedOn: "2026-12-31" })).toBe("2036-12-31");
  });
  it("a hold has no date", () => {
    expect(retainUntil({ rule: rule({ class: "MLC", years: null, hold: true }), endedOn: "2026-12-21" })).toBeNull();
    expect(dueForReview({ retainUntil: null, today: "2999-01-01" })).toBe(false);
  });
  it("a minor is kept to the age or the years, whichever is later", () => {
    const minor = rule({ class: "MINOR", minorUntilAge: 21 });
    expect(retainUntil({ rule: minor, endedOn: "2026-12-21", birthDate: "2020-05-10" })).toBe("2041-05-10");
    expect(retainUntil({ rule: minor, endedOn: "2026-12-21", birthDate: "2008-12-22" })).toBe("2036-12-21");
    expect(retainUntil({ rule: minor, endedOn: "2026-12-21", birthDate: "2005-12-21" })).toBe("2036-12-21");
    expect(retainUntil({ rule: minor, endedOn: "2026-12-21", birthDate: "2008-02-29" })).toBe("2036-12-21");
    expect(retainUntil({ rule: minor, endedOn: "2026-01-01", birthDate: "2016-02-29" })).toBe("2037-02-28");
    expect(() => retainUntil({ rule: minor, endedOn: "2026-12-21" })).toThrow(TypeError);
  });
  it("refuses an impossible date", () => {
    expect(() => retainUntil({ rule: rule({}), endedOn: "2026-02-30" })).toThrow(TypeError);
  });
  it("due for review once the date has passed, not on it", () => {
    expect(dueForReview({ retainUntil: "2026-12-20", today: "2026-12-21" })).toBe(true);
    expect(dueForReview({ retainUntil: "2026-12-21", today: "2026-12-21" })).toBe(false);
  });
  it("the rule in force is the latest effective on the closing date", () => {
    const rules = [rule({ effectiveFrom: "2020-01-01", years: 10 }), rule({ effectiveFrom: "2027-01-01", years: 15 }), rule({ class: "DEATH", effectiveFrom: "2020-01-01" })];
    expect(ruleInForce(rules, "GENERAL", "2026-12-31").years).toBe(10);
    expect(ruleInForce(rules, "GENERAL", "2027-01-01").years).toBe(15);
    expect(ruleInForce(rules, "GENERAL", "2019-12-31")).toBeNull();
    expect(ruleInForce(rules, "MLC", "2027-01-01")).toBeNull();
  });
  it("the defaults are valid rules", () => {
    for (const r of DEFAULT_RETENTION_RULES) expect(retentionRuleProblems(r), r.class).toEqual([]);
    expect(DEFAULT_RETENTION_RULES.map((r) => r.class)).toEqual(["GENERAL", "MINOR", "DEATH", "MLC"]);
  });
  it("checks proposed rules", () => {
    expect(codes(retentionRuleProblems(rule({ years: 0 })))).toEqual(["YEARS_INVALID"]);
    expect(codes(retentionRuleProblems(rule({ years: 101 })))).toEqual(["YEARS_INVALID"]);
    expect(codes(retentionRuleProblems(rule({ years: 2.5 })))).toEqual(["YEARS_INVALID"]);
    expect(codes(retentionRuleProblems(rule({ class: "MINOR", minorUntilAge: null })))).toEqual(["MINOR_AGE_INVALID"]);
    expect(codes(retentionRuleProblems(rule({ class: "MINOR", minorUntilAge: 17 })))).toEqual(["MINOR_AGE_INVALID"]);
    expect(codes(retentionRuleProblems(rule({ minorUntilAge: 21 })))).toEqual(["MINOR_AGE_NOT_NEEDED"]);
    expect(codes(retentionRuleProblems(rule({ hold: true })))).toEqual(["HOLD_HAS_PERIOD"]);
    expect(retentionRuleProblems(rule({ hold: true, years: null }))).toEqual([]);
    expect(codes(retentionRuleProblems(rule({ class: "OTHER" })))).toEqual(["CLASS_UNKNOWN"]);
  });
});

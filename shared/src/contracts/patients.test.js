import { describe, expect, it } from "vitest";
import {
  CHANGE_REASONS,
  emailAddress,
  legacyMrn,
  MAX_DUPLICATE_DECISIONS,
  mobileNumber,
  NOT_DUPLICATE_REASONS,
  patientFields,
  patientIdParams,
  patientSearchRequest,
  personName,
  pinCode,
  registerPatientRequest,
  updatePatientRequest,
} from "./patients.js";

// Synthetic values only.
const UUID_A = "8f3b1c2a-1d2e-4f5a-9b6c-7d8e9f0a1b2c";
const UUID_B = "1c9e2d4b-7a3f-4e21-8d5c-0b6a9f8e7d61";
const draft = (over = {}) => ({
  fullName: "Laxmi Devi",
  sex: "FEMALE",
  birth: { kind: "AGE", years: 40 },
  mobile: "9876543210",
  ...over,
});

/** { field: [messages] } for a failed parse, or null when it passes. */
function errorsOf(schema, value) {
  const r = schema.safeParse(value);
  if (r.success) return null;
  const out = {};
  for (const i of r.error.issues) (out[i.path.join(".")] ??= []).push(i.message);
  return out;
}

describe("personName", () => {
  it("accepts initials with a full word, apostrophes and hyphens; collapses inner spaces", () => {
    expect(personName.parse("K. S. Ramesh")).toBe("K. S. Ramesh");
    expect(personName.parse("D'Souza")).toBe("D'Souza");
    expect(personName.parse("Mary-Ann  D'Souza")).toBe("Mary-Ann D'Souza");
    expect(personName.parse("  Ramesh \t  Kumar\n Singh ")).toBe("Ramesh Kumar Singh");
  });

  it("refuses letters from other scripts and digits", () => {
    expect(errorsOf(personName, "L\u0430xmi")).toEqual({ "": ["Use English letters, spaces, dots, apostrophes and hyphens"] }); // Cyrillic a
    expect(errorsOf(personName, "Ramesh2")).not.toBeNull();
    expect(errorsOf(personName, "Rämesh")).not.toBeNull();
    expect(errorsOf(personName, "Ramesh\u200bKumar")).not.toBeNull(); // zero-width space
    expect(errorsOf(personName, ".Ramesh")).not.toBeNull();
  });

  it("refuses titles, written any way, but not names that start like one", () => {
    for (const titled of ["Mr. Ramesh", "Smt Sunita", "Mr.Ramesh", "MRS Sunita", "Dr", "miss-Rani", "Ms Priya"]) {
      expect(errorsOf(personName, titled), titled).toEqual({ "": ["Leave out titles such as Mr or Smt"] });
    }
    for (const name of ["Mrinal Sen", "Drishti", "Smita Rao", "Missy Lal", "Msizi Dube"]) {
      expect(personName.parse(name)).toBe(name);
    }
  });

  it("refuses initials only, and too short or too long names", () => {
    expect(errorsOf(personName, "K S")).toEqual({ "": ["Enter at least one full word, not only initials"] });
    expect(errorsOf(personName, "K. S.")).toEqual({ "": ["Enter at least one full word, not only initials"] });
    expect(errorsOf(personName, "   ")).toEqual({ "": ["Enter the name"] });
    expect(errorsOf(personName, "K")).toEqual({ "": ["Enter at least 2 letters"] });
    expect(personName.parse("A".repeat(100))).toHaveLength(100);
    expect(errorsOf(personName, "A".repeat(101))).toEqual({ "": ["Use at most 100 characters"] });
    expect(errorsOf(personName, 42)).toEqual({ "": ["Enter the name"] });
  });
});

describe("mobile, PIN and old hospital number", () => {
  it("reduces Indian mobile formats to 10 digits", () => {
    for (const typed of ["+91 98765 43210", "098765 43210", "919876543210", "0091-98765-43210", "98765-43210", "9876543210"]) {
      expect(mobileNumber.parse(typed), typed).toBe("9876543210");
    }
    expect(mobileNumber.parse("9198765432")).toBe("9198765432"); // 10 digits starting 91 is a number, not a prefix
  });

  it("refuses numbers that are not Indian mobiles", () => {
    for (const bad of ["5876543210", "987654321", "98765432101", "+1 9876543210", "98765 4321O", "٩876543210", ""]) {
      expect(errorsOf(mobileNumber, bad), bad).toEqual({ "": ["Enter a 10-digit mobile number starting with 6, 7, 8 or 9"] });
    }
  });

  it("accepts a 6-digit PIN not starting with 0", () => {
    expect(pinCode.parse(" 248001 ")).toBe("248001");
    for (const bad of ["012345", "24800", "2480011", "24800a"]) {
      expect(errorsOf(pinCode, bad), bad).toEqual({ "": ["A PIN code has 6 digits and does not start with 0"] });
    }
  });

  it("upper-cases an old hospital number and removes spaces", () => {
    expect(legacyMrn.parse(" dn 2019/ 4471-b ")).toBe("DN2019/4471-B");
    expect(legacyMrn.parse("A".repeat(32))).toHaveLength(32);
    for (const bad of ["/123", "-A1", "A".repeat(33), "AB#12", "ıD123", "ABſ1"]) {
      // ı and ſ upper-case to I and S: refused before upper-casing.
      expect(errorsOf(legacyMrn, bad), bad).not.toBeNull();
    }
  });
});

describe("patientFields", () => {
  it("fills defaults and normalises", () => {
    expect(patientFields.parse(draft({ mobile: "+91 98765 43210" }))).toEqual({
      fullName: "Laxmi Devi",
      sex: "FEMALE",
      birth: { kind: "AGE", years: 40, months: 0, days: 0 },
      mobile: "9876543210",
      noMobile: false,
      relative: null,
      relativePhone: null,
      email: null,
      addressLine: null,
      cityOrVillage: null,
      pinCode: null,
      legacyMrn: null,
    });
  });

  it("needs exactly one of a mobile or No mobile", () => {
    expect(errorsOf(patientFields, draft({ mobile: undefined }))).toEqual({ mobile: ["Enter a mobile number or tick 'No mobile'"] });
    expect(errorsOf(patientFields, draft({ mobile: null }))).toEqual({ mobile: ["Enter a mobile number or tick 'No mobile'"] });
    expect(errorsOf(patientFields, draft({ noMobile: true }))).toEqual({ noMobile: ["Clear the mobile number or untick 'No mobile'"] });
    expect(patientFields.parse(draft({ mobile: null, noMobile: true })).mobile).toBeNull();
    // A badly typed number keeps its own message on `mobile`.
    expect(errorsOf(patientFields, draft({ mobile: "123", noMobile: true }))).toEqual({
      mobile: ["Enter a 10-digit mobile number starting with 6, 7, 8 or 9"],
      noMobile: ["Clear the mobile number or untick 'No mobile'"],
    });
  });

  it("treats blank optional fields as absent", () => {
    const p = patientFields.parse(draft({ mobile: " ", noMobile: true, relativePhone: " ", email: "  ", pinCode: "", legacyMrn: "  ", addressLine: "   ", cityOrVillage: "" }));
    expect(p).toMatchObject({ mobile: null, relativePhone: null, email: null, pinCode: null, legacyMrn: null, addressLine: null, cityOrVillage: null });
  });

  it("normalises optional relativePhone and email and validates their shapes", () => {
    const p = patientFields.parse(draft({ relativePhone: "+91 98765 11111", email: "  Patient.Test+1@Example.COM  " }));
    expect(p.relativePhone).toBe("9876511111");
    expect(p.email).toBe("patient.test+1@example.com");

    expect(errorsOf(patientFields, draft({ relativePhone: "12345" }))).toEqual({
      relativePhone: ["Enter a 10-digit mobile number starting with 6, 7, 8 or 9"],
    });
    expect(errorsOf(patientFields, draft({ email: "not-an-email" }))).toEqual({
      email: ["Enter a valid email address"],
    });
    expect(errorsOf(emailAddress, "a\u200Bb@example.com")).toEqual({
      "": ["Remove hidden characters (control or text-direction marks)"],
    });
    expect(errorsOf(emailAddress, `${"a".repeat(245)}@example.com`)).toEqual({
      "": ["Use at most 254 characters"],
    });
  });

  it("trims free text, caps its length and refuses hidden characters", () => {
    expect(patientFields.parse(draft({ addressLine: "  12,  MG   Road\n Near  Clock Tower " })).addressLine).toBe(
      "12, MG Road Near Clock Tower",
    );
    expect(patientFields.parse(draft({ cityOrVillage: "देहरादून" })).cityOrVillage).toBe("देहरादून");
    expect(errorsOf(patientFields, draft({ addressLine: "x".repeat(201) }))).toEqual({ addressLine: ["Use at most 200 characters"] });
    expect(errorsOf(patientFields, draft({ cityOrVillage: "y".repeat(101) }))).toEqual({ cityOrVillage: ["Use at most 100 characters"] });
    // Then format characters: a zero-width space, a soft hyphen, a tag character.
    for (const hidden of ["Road\u0000 7", "Lane \u202Eevil", "a\u0007b", "x\u2066y", "a\u200Fb", "a\u061Cb", "Lane \uD800 7", "a\u200Bb", "a\u00ADb", "a\u{E0041}b"]) {
      expect(errorsOf(patientFields, draft({ addressLine: hidden })), JSON.stringify(hidden)).toEqual({
        addressLine: ["Remove hidden characters (control or text-direction marks)"],
      });
    }
  });

  it("needs a relation and a name together", () => {
    expect(patientFields.parse(draft({ relative: { relation: "HUSBAND", name: "Ramesh  Kumar" } })).relative).toEqual({
      relation: "HUSBAND",
      name: "Ramesh Kumar",
    });
    expect(errorsOf(patientFields, draft({ relative: { relation: "FATHER" } }))).toEqual({ "relative.name": ["Enter the name"] });
    expect(errorsOf(patientFields, draft({ relative: { name: "Ramesh Kumar" } }))).toEqual({ "relative.relation": ["Choose the relation"] });
    expect(errorsOf(patientFields, draft({ relative: { relation: "UNCLE", name: "Ramesh Kumar" } }))).toEqual({
      "relative.relation": ["Choose the relation"],
    });
    expect(errorsOf(patientFields, draft({ relative: { relation: "FATHER", name: "Mr Ramesh" } }))).toEqual({
      "relative.name": ["Leave out titles such as Mr or Smt"],
    });
  });

  it("takes a birth date or an age, never an empty age", () => {
    expect(patientFields.parse(draft({ birth: { kind: "DATE", date: "1986-12-14" } })).birth).toEqual({ kind: "DATE", date: "1986-12-14" });
    expect(patientFields.parse(draft({ birth: { kind: "AGE", years: 0, months: 8 } })).birth).toEqual({ kind: "AGE", years: 0, months: 8, days: 0 });
    expect(errorsOf(patientFields, draft({ birth: { kind: "AGE", years: 0, months: 0, days: 0 } }))).toEqual({
      birth: ["For a newborn, enter the date of birth"],
    });
    expect(errorsOf(patientFields, draft({ birth: { kind: "AGE", years: 1, months: 12 } }))).toEqual({
      "birth.months": ["Months must be a whole number from 0 to 11"],
    });
    expect(errorsOf(patientFields, draft({ birth: { kind: "AGE", years: 121 } }))).toEqual({
      "birth.years": ["Years must be a whole number from 0 to 120"],
    });
    expect(errorsOf(patientFields, draft({ birth: { kind: "AGE", years: 3.5 } }))).not.toBeNull();
    expect(errorsOf(patientFields, draft({ birth: { kind: "AGE", years: "34" } }))).not.toBeNull();
    expect(errorsOf(patientFields, draft({ birth: { kind: "AGE", years: 2, days: 31 } }))).not.toBeNull();
    expect(errorsOf(patientFields, draft({ birth: { kind: "DATE", date: "1990-02-30" } }))).toEqual({
      "birth.date": ["Enter a real date as YYYY-MM-DD"],
    });
    expect(errorsOf(patientFields, draft({ birth: { kind: "DATE", date: "12/05/1990" } }))).not.toBeNull();
    expect(errorsOf(patientFields, draft({ birth: undefined }))).toEqual({ birth: ["Enter the age or the date of birth"] });
    expect(errorsOf(patientFields, draft({ birth: { kind: "GUESS" } }))).toEqual({ "birth.kind": ["Enter the age or the date of birth"] });
    expect(errorsOf(patientFields, draft({ birth: { kind: "DATE", date: "1990-01-01", years: 3 } }))).not.toBeNull();
  });

  it("refuses fields the client may not set (strict)", () => {
    for (const key of ["uhid", "nameKey", "status", "version", "mergedIntoId", "createdById"]) {
      const errors = errorsOf(patientFields, draft({ [key]: "x" }));
      expect(errors, key).toEqual({ "": [`Unrecognized key: "${key}"`] });
    }
  });
});

describe("registerPatientRequest", () => {
  it("defaults the duplicate review to unseen with no decisions, a fresh object each time", () => {
    const a = registerPatientRequest.parse({ patient: draft() });
    expect(a.duplicateReview).toEqual({ seen: false, decisions: [] });
    a.duplicateReview.decisions.push("tampered");
    expect(registerPatientRequest.parse({ patient: draft() }).duplicateReview).toEqual({ seen: false, decisions: [] });
  });

  it("reports nested fields with their full path", () => {
    expect(errorsOf(registerPatientRequest, { patient: draft({ birth: { kind: "DATE", date: "x" } }) })).toEqual({
      "patient.birth.date": ["Enter a real date as YYYY-MM-DD"],
    });
  });

  it("accepts decisions with a reason, and a note for Other", () => {
    const r = registerPatientRequest.parse({
      patient: draft(),
      duplicateReview: {
        seen: true,
        decisions: [
          { candidateId: UUID_A.toUpperCase(), reason: "OTHER", note: "  Different  village " },
          { candidateId: UUID_B, reason: "TWIN" },
        ],
      },
    });
    expect(r.duplicateReview.decisions).toEqual([
      { candidateId: UUID_A, reason: "OTHER", note: "Different village" },
      { candidateId: UUID_B, reason: "TWIN", note: null },
    ]);
  });

  it("refuses Other without a note, short notes, unknown reasons and bad ids", () => {
    const review = (decisions) => ({ patient: draft(), duplicateReview: { seen: true, decisions } });
    for (const note of [undefined, null, "", "   "]) {
      expect(errorsOf(registerPatientRequest, review([{ candidateId: UUID_A, reason: "OTHER", note }]))).toEqual({
        "duplicateReview.decisions.0.note": ["Add a note when the reason is Other"],
      });
    }
    expect(errorsOf(registerPatientRequest, review([{ candidateId: UUID_A, reason: "TWIN", note: "ok" }]))).toEqual({
      "duplicateReview.decisions.0.note": ["Write at least 3 characters"],
    });
    expect(errorsOf(registerPatientRequest, review([{ candidateId: UUID_A, reason: "SAME" }]))).toEqual({
      "duplicateReview.decisions.0.reason": ["Choose why this is a different person"],
    });
    expect(errorsOf(registerPatientRequest, review([{ candidateId: "nope", reason: "TWIN" }]))).toEqual({
      "duplicateReview.decisions.0.candidateId": ["Not a valid candidate"],
    });
    expect(NOT_DUPLICATE_REASONS).toContain("OTHER");
  });

  it("refuses a candidate decided twice, even in different letter case", () => {
    const decisions = [
      { candidateId: UUID_A, reason: "TWIN" },
      { candidateId: UUID_A.toUpperCase(), reason: "FAMILY_MEMBER" },
    ];
    expect(errorsOf(registerPatientRequest, { patient: draft(), duplicateReview: { seen: true, decisions } })).toEqual({
      "duplicateReview.decisions": ["Each candidate can be decided only once"],
    });
  });

  it(`allows at most ${MAX_DUPLICATE_DECISIONS} decisions`, () => {
    const many = (n) =>
      Array.from({ length: n }, (_, i) => ({ candidateId: `8f3b1c2a-1d2e-4f5a-9b6c-${String(i).padStart(12, "0")}`, reason: "TWIN" }));
    const ok = registerPatientRequest.safeParse({ patient: draft(), duplicateReview: { seen: true, decisions: many(MAX_DUPLICATE_DECISIONS) } });
    expect(ok.success).toBe(true);
    expect(errorsOf(registerPatientRequest, { patient: draft(), duplicateReview: { seen: true, decisions: many(MAX_DUPLICATE_DECISIONS + 1) } })).toEqual({
      "duplicateReview.decisions": [`At most ${MAX_DUPLICATE_DECISIONS} decisions`],
    });
  });

  it("refuses unknown keys at every level", () => {
    expect(errorsOf(registerPatientRequest, { patient: draft(), uhid: "48219937010" })).toEqual({ "": ['Unrecognized key: "uhid"'] });
    expect(errorsOf(registerPatientRequest, { patient: draft(), duplicateReview: { seen: true, force: true } })).toEqual({
      duplicateReview: ['Unrecognized key: "force"'],
    });
    expect(errorsOf(registerPatientRequest, { patient: draft(), duplicateReview: { decisions: [{ candidateId: UUID_A, reason: "TWIN", band: "LIKELY" }] } })).toEqual({
      "duplicateReview.decisions.0": ['Unrecognized key: "band"'],
    });
  });
});

describe("patientSearchRequest", () => {
  it("finds by a UHID typed with spaces or hyphens", () => {
    expect(patientSearchRequest.parse({ by: "uhid", uhid: "4821 9937 010" })).toEqual({ by: "uhid", uhid: "48219937010" });
    expect(patientSearchRequest.parse({ by: "uhid", uhid: "4821-9937-010" })).toEqual({ by: "uhid", uhid: "48219937010" });
  });

  it("explains what is wrong with a UHID", () => {
    expect(errorsOf(patientSearchRequest, { by: "uhid", uhid: "4821 9937 016" })).toEqual({
      uhid: ["One digit of this UHID is wrong; check the card"],
    });
    expect(errorsOf(patientSearchRequest, { by: "uhid", uhid: "4821993701" })).toEqual({
      uhid: ["A UHID has 11 digits and does not start with 0"],
    });
    expect(errorsOf(patientSearchRequest, { by: "uhid", uhid: "ramesh" })).toEqual({ uhid: ["A UHID has 11 digits"] });
    expect(errorsOf(patientSearchRequest, { by: "uhid" })).toEqual({ uhid: ["Enter the UHID"] });
  });

  it("finds by mobile and old number, normalised", () => {
    expect(patientSearchRequest.parse({ by: "mobile", mobile: "+91 98765 43210" })).toEqual({ by: "mobile", mobile: "9876543210" });
    expect(patientSearchRequest.parse({ by: "legacyMrn", legacyMrn: "dn 4471" })).toEqual({ by: "legacyMrn", legacyMrn: "DN4471" });
  });

  it("needs an age or a birth date with a name; sex is optional", () => {
    expect(errorsOf(patientSearchRequest, { by: "name", name: "laxmi devi" })).toEqual({ birth: ["Enter the age or the date of birth"] });
    expect(patientSearchRequest.parse({ by: "name", name: "  mr.  laxmi   devi ", birth: { kind: "AGE", years: 40 }, sex: "FEMALE" })).toEqual({
      by: "name",
      name: "mr. laxmi devi",
      birth: { kind: "AGE", years: 40, months: 0, days: 0 },
      sex: "FEMALE",
    });
    expect(errorsOf(patientSearchRequest, { by: "name", name: "k s", birth: { kind: "AGE", years: 40 } })).toEqual({
      name: ["Enter at least one full word, not only initials"],
    });
    expect(errorsOf(patientSearchRequest, { by: "name", name: "laxmi", birth: { kind: "AGE", years: 40 }, sex: "F" })).toEqual({
      sex: ["Choose the sex"],
    });
  });

  it("refuses unknown modes and extra keys", () => {
    expect(errorsOf(patientSearchRequest, { by: "aadhaar", aadhaar: "123412341234" })).toEqual({
      by: ["Search by uhid, mobile, legacyMrn or name"],
    });
    expect(errorsOf(patientSearchRequest, { by: "mobile", mobile: "9876543210", name: "x" })).toEqual({ "": ['Unrecognized key: "name"'] });
  });
});

describe("updatePatientRequest", () => {
  const edit = (over = {}) => ({ version: 3, reason: "SPELLING_CORRECTION", changes: { fullName: "Lakshmi Devi" }, ...over });

  it("keeps only the fields sent, so an absent field stays unchanged", () => {
    expect(updatePatientRequest.parse(edit())).toEqual({
      version: 3,
      reason: "SPELLING_CORRECTION",
      note: null,
      changes: { fullName: "Lakshmi Devi" },
    });
    const cleared = updatePatientRequest.parse(edit({ reason: "CONTACT_UPDATE", changes: { mobile: null, pinCode: "", addressLine: " " } }));
    expect(cleared.changes).toEqual({ mobile: null, pinCode: null, addressLine: null });
    expect(updatePatientRequest.parse(edit({ changes: { relative: null } })).changes).toEqual({ relative: null });
  });

  it("needs at least one change", () => {
    expect(errorsOf(updatePatientRequest, edit({ changes: {} }))).toEqual({ changes: ["Change at least one field"] });
    // ...but does not hide a real error behind it.
    expect(errorsOf(updatePatientRequest, edit({ changes: { pinCode: "012345" } }))).toEqual({
      "changes.pinCode": ["A PIN code has 6 digits and does not start with 0"],
    });
  });

  it("needs a note when the reason is Other", () => {
    expect(errorsOf(updatePatientRequest, edit({ reason: "OTHER" }))).toEqual({ note: ["Add a note when the reason is Other"] });
    expect(updatePatientRequest.parse(edit({ reason: "OTHER", note: "Patient's request" })).note).toBe("Patient's request");
    expect(errorsOf(updatePatientRequest, edit({ reason: "MERGE" }))).toEqual({ reason: ["Choose the reason for the change"] });
    expect(CHANGE_REASONS).toContain("OTHER");
  });

  it("refuses identity and bookkeeping fields (strict)", () => {
    for (const key of ["uhid", "status", "nameKey", "legacyMrn", "noMobile", "mergedIntoId"]) {
      expect(errorsOf(updatePatientRequest, edit({ changes: { fullName: "Lakshmi Devi", [key]: "x" } })), key).toEqual({
        changes: [`Unrecognized key: "${key}"`],
      });
    }
    expect(errorsOf(updatePatientRequest, edit({ uhid: "48219937010" }))).toEqual({ "": ['Unrecognized key: "uhid"'] });
  });

  it("needs a whole, non-negative version that fits the database", () => {
    for (const version of [-1, 1.5, 2_147_483_648, "3", undefined]) {
      expect(errorsOf(updatePatientRequest, edit({ version })), String(version)).toHaveProperty("version");
    }
    expect(updatePatientRequest.parse(edit({ version: 2_147_483_647 })).version).toBe(2_147_483_647);
  });
});

describe("patientIdParams", () => {
  it("takes a UUID, lower-cased", () => {
    expect(patientIdParams.parse({ id: UUID_A.toUpperCase() })).toEqual({ id: UUID_A });
    expect(errorsOf(patientIdParams, { id: "nope" })).toEqual({ id: ["Not a valid patient id"] });
    expect(errorsOf(patientIdParams, { id: UUID_A, extra: "1" })).not.toBeNull();
  });
});

describe("hidden characters", () => {
  it("allows zero-width joiners inside Indian-script words", () => {
    const conjunct = "\u0915\u094D\u200D\u0937"; // Devanagari half-form with a zero-width joiner
    expect(patientFields.parse(draft({ cityOrVillage: conjunct })).cityOrVillage).toBe(conjunct);
  });

  it("refuses them in a name search", () => {
    for (const hidden of ["laxmi\u0000devi", "laxmi \u202Edevi", "laxmi \uDC00devi", "laxmi\u200Edevi"]) {
      expect(errorsOf(patientSearchRequest, { by: "name", name: hidden, birth: { kind: "AGE", years: 40 } }), JSON.stringify(hidden)).toEqual({
        name: ["Remove hidden characters (control or text-direction marks)"],
      });
    }
  });
});

describe("hostile input", () => {
  const schemas = {
    personName,
    mobileNumber,
    pinCode,
    legacyMrn,
    patientFields,
    registerPatientRequest,
    patientSearchRequest,
    updatePatientRequest,
    patientIdParams,
  };
  const leaves = [
    undefined,
    null,
    true,
    0,
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    2 ** 53,
    "",
    " ",
    "x",
    "\u0000",
    "\uD800",
    "__proto__",
    "A".repeat(10_000),
    [],
    [null],
    [1],
    {},
    { a: 1 },
    Object.create(null),
    JSON.parse('{"__proto__":{"uhid":"1"}}'),
  ];
  const shapes = (leaf) => [
    leaf,
    { patient: leaf },
    { patient: draft({ birth: leaf }) },
    { patient: draft({ birth: { kind: "AGE", years: leaf, months: leaf, days: leaf } }) },
    { patient: draft({ birth: { kind: "DATE", date: leaf } }) },
    { patient: draft({ relative: leaf, mobile: leaf, noMobile: leaf, pinCode: leaf, legacyMrn: leaf, addressLine: leaf }) },
    { patient: draft({ relative: { relation: leaf, name: leaf } }) },
    { patient: draft(), duplicateReview: leaf },
    { patient: draft(), duplicateReview: { seen: true, decisions: leaf } },
    { patient: draft(), duplicateReview: { seen: true, decisions: [leaf, leaf] } },
    { patient: draft(), duplicateReview: { seen: leaf, decisions: [{ candidateId: leaf, reason: "OTHER", note: leaf }] } },
    { by: leaf },
    { by: "uhid", uhid: leaf },
    { by: "name", name: leaf, birth: leaf, sex: leaf },
    { version: leaf, reason: "OTHER", note: leaf, changes: leaf },
    { version: 1, reason: "OTHER", changes: { fullName: leaf, birth: leaf, relative: leaf, mobile: leaf, addressLine: leaf } },
    { id: leaf },
  ];

  it("every schema returns a result and never throws (a throw would be a 500, not a 422)", () => {
    let tried = 0;
    for (const [name, schema] of Object.entries(schemas)) {
      for (const leaf of leaves) {
        for (const input of shapes(leaf)) {
          tried++;
          let result;
          expect(() => {
            result = schema.safeParse(input);
          }, name).not.toThrow();
          expect(typeof result.success, name).toBe("boolean");
        }
      }
    }
    expect(tried).toBe(9 * leaves.length * 17);
  });

  it("refuses a __proto__ key instead of copying it", () => {
    const body = JSON.parse(`{"patient":${JSON.stringify(draft())},"__proto__":{"uhid":"48219937010"}}`);
    expect(errorsOf(registerPatientRequest, body)).toEqual({ "": ['Unrecognized key: "__proto__"'] });
    const nested = JSON.parse(`{"patient":${JSON.stringify(draft()).replace(/}$/, ',"__proto__":{"status":"MERGED"}}')}}`);
    expect(errorsOf(registerPatientRequest, nested)).toEqual({ patient: ['Unrecognized key: "__proto__"'] });
  });
});

describe("messages", () => {
  it("never repeat the typed value", () => {
    const typed = { fullName: "Zorawar9 Qadirkhan", mobile: "5123498765", pinCode: "012399", legacyMrn: "#QX77", relativeName: "Smt Yashodhara" };
    const r = registerPatientRequest.safeParse({
      patient: draft({
        fullName: typed.fullName,
        mobile: typed.mobile,
        pinCode: typed.pinCode,
        legacyMrn: typed.legacyMrn,
        relative: { relation: "MOTHER", name: typed.relativeName },
        birth: { kind: "DATE", date: "1986-13-01" },
      }),
    });
    expect(r.success).toBe(false);
    const text = JSON.stringify(r.error.issues);
    expect(r.error.issues.length).toBeGreaterThanOrEqual(6);
    for (const v of [...Object.values(typed), "1986-13-01", "Zorawar", "Yashodhara", "QX77"]) expect(text).not.toContain(v);
  });
});

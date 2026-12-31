// The patients module's database rules, each tried against the real database:
// the derived name key, the CHECKs, the uniques, the trigram index, auditing,
// and the UHID CHECK compared with the shared JS on real inserts.
// Non-ASCII test strings are built from code points, so this file is plain
// ASCII and says exactly which characters it uses.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HIDDEN } from "@his/shared/contracts/common";
import { isValidUhid, makeUhid } from "@his/shared/uhid";
import { verhoeffCheckDigit } from "@his/shared/verhoeff";
import { createPrisma } from "#platform/db/client.js";
import { toDbDate } from "#platform/db/dates.js";
import { pgCode, SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { ownerClient, testDb } from "#test/helpers.js";

const cp = (...points) => String.fromCodePoint(...points);
const TAB = cp(0x09);
const NEWLINE = cp(0x0a);
const ESC = cp(0x1b);
const DEL = cp(0x7f);
const NEL = cp(0x85); // a C1 control
const ALM = cp(0x61c); // Arabic letter mark
const LRM = cp(0x200e); // left-to-right mark
const RLM = cp(0x200f); // right-to-left mark
const LINE_SEPARATOR = cp(0x2028);
const LRE = cp(0x202a); // left-to-right embedding
const RLO = cp(0x202e); // right-to-left override
const LRI = cp(0x2066); // left-to-right isolate
const PDI = cp(0x2069); // pop directional isolate
const ZWJ = cp(0x200d);
const ZWNJ = cp(0x200c); // zero-width non-joiner
const ZWSP = cp(0x200b); // zero-width space
const SOFT_HYPHEN = cp(0xad);
const BOM = cp(0xfeff); // byte-order mark (zero-width no-break space)
const WORD_JOINER = cp(0x2060);
const TAG_A = cp(0xe0041); // a tag character, outside the BMP
const CYRILLIC_A = cp(0x430);
const DEVANAGARI_RAM = cp(0x930, 0x93e, 0x92e);
const HINDI_KSHA = cp(0x915, 0x94d) + ZWJ + cp(0x937); // a conjunct written with a zero-width joiner

let prisma;
let owner;
const CLERK = randomUUID();

beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 3 });
  owner = await ownerClient();
});

afterAll(async () => {
  await prisma.$disconnect();
  await owner.end();
});

// ---- Synthetic patients: random 6-9 letter words and a 6xxxxxxxxx mobile,
// so test patients never resemble each other or anyone real.
const LETTERS = "abcdefghijklmnopqrstuvwxyz";
function token() {
  let s = "";
  const n = 6 + randomInt(4);
  while (s.length < n) s += LETTERS[randomInt(26)];
  return s[0].toUpperCase() + s.slice(1);
}
const syntheticName = () => `${token()} ${token()} ${token()}`;
const syntheticMobile = () => `6${String(randomInt(1_000_000_000)).padStart(9, "0")}`;
function syntheticPatient(over = {}) {
  return {
    uhid: makeUhid(randomInt),
    fullName: syntheticName(),
    sex: "FEMALE",
    birthDate: toDbDate("1990-05-17"),
    birthDateEstimated: false,
    mobile: syntheticMobile(),
    ...over,
  };
}
const SELECT = {
  id: true, uhid: true, status: true, mergedIntoId: true, fullName: true, nameKey: true, mobile: true,
  version: true, createdById: true, updatedById: true,
};
const insertPatient = (over = {}, userId = CLERK) =>
  withTx(prisma, { userId }, (tx) => tx.patient.create({ data: syntheticPatient(over), select: SELECT }));
const updatePatient = (id, data, userId = CLERK) =>
  withTx(prisma, { userId }, (tx) => tx.patient.update({ where: { id }, data, select: SELECT }));
/** The SQLSTATE a promise fails with (the error itself if it has none), or null when it succeeds. */
const failure = (promise) => promise.then(() => null, (e) => pgCode(e) ?? e);
const nameKey = async (s) => (await prisma.$queryRaw`SELECT his_name_key(${s}::text) AS k`)[0].k;

/** SQL as the owner (fixtures only the merge slice may write), attributed to the system user. */
async function asOwner(sql, params = []) {
  await owner.query("BEGIN");
  try {
    await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    const result = await owner.query(sql, params);
    await owner.query("COMMIT");
    return result;
  } catch (err) {
    await owner.query("ROLLBACK");
    throw err;
  }
}

const wrongCheckDigit = (uhid) => uhid.slice(0, 10) + String((Number(uhid[10]) + 1) % 10);
function leadingZeroUhid() {
  let body = "0";
  while (body.length < 10) body += String(randomInt(10));
  return body + verhoeffCheckDigit(body); // a correct check digit; only the leading 0 is wrong
}

describe("patient_before_write", () => {
  it("a new patient is ACTIVE, unmerged and version 0 whatever the insert says, and its name_key is derived", async () => {
    const other = await insertPatient();
    const p = await insertPatient({ status: "MERGED", mergedIntoId: other.id, version: 7, nameKey: "forged" });
    expect(p).toMatchObject({ status: "ACTIVE", mergedIntoId: null, version: 0, createdById: CLERK, updatedById: null });
    expect(p.nameKey).toBe(await nameKey(p.fullName));
    expect(p.nameKey).not.toBe("forged");
  });

  it("an edit of the name recomputes the key", async () => {
    const surname = token();
    const p = await insertPatient({ fullName: `Laxmi Devi ${surname}` });
    const editor = randomUUID();
    const respelled = await updatePatient(p.id, { fullName: `Lakshmi Devi ${surname}`, version: { increment: 1 } }, editor);
    expect(respelled).toMatchObject({ version: 1, createdById: CLERK, updatedById: editor });
    expect(respelled.nameKey).toBe(p.nameKey); // Laxmi and Lakshmi fold together
    const renamed = await updatePatient(p.id, { fullName: syntheticName(), version: { increment: 1 } });
    expect(renamed.nameKey).not.toBe(p.nameKey);
    expect(renamed.nameKey).toBe(await nameKey(renamed.fullName));
  });

  it("the app cannot write the key or the UHID (42501); the status and the merge pointer need an approved merge (HIS22: test/patient-merge-db.test.js)", async () => {
    const p = await insertPatient();
    const other = await insertPatient();
    expect(await failure(updatePatient(p.id, { nameKey: "forged" }))).toBe("42501");
    expect(await failure(updatePatient(p.id, { status: "MERGED", mergedIntoId: other.id }))).toBe("HIS22");
    expect(await failure(updatePatient(p.id, { uhid: makeUhid(randomInt) }))).toBe("42501");
  });

  it("even the owner cannot forge the key: every update recomputes it", async () => {
    const p = await insertPatient();
    await asOwner("UPDATE patient SET name_key = 'forged' WHERE id = $1", [p.id]);
    const { rows } = await owner.query("SELECT name_key FROM patient WHERE id = $1", [p.id]);
    expect(rows[0].name_key).toBe(p.nameKey);
  });
});

describe("patient CHECK constraints (23514)", () => {
  it.each([
    ["a UHID with a wrong check digit", () => ({ uhid: wrongCheckDigit(makeUhid(randomInt)) })],
    ["a UHID starting with 0, even with a correct check digit", () => ({ uhid: leadingZeroUhid() })],
    ["a UHID of 10 digits", () => ({ uhid: makeUhid(randomInt).slice(0, 10) })],
    ["a UHID with a letter", () => ({ uhid: `${makeUhid(randomInt).slice(0, 10)}A` })],
    ["a UHID with a space", () => ({ uhid: `${makeUhid(randomInt).slice(0, 5)} ${makeUhid(randomInt).slice(0, 5)}` })],
    ["a mobile starting with 5", () => ({ mobile: "5876543210" })],
    ["a mobile with a space", () => ({ mobile: "98765 4321" })],
    ["a mobile of 9 digits", () => ({ mobile: "987654321" })],
    ["a PIN starting with 0", () => ({ pinCode: "012345" })],
    ["a PIN with a letter", () => ({ pinCode: "24800A" })],
    ["a name with a digit", () => ({ fullName: `Ramesh1 ${token()}` })],
    ["a name with a Cyrillic look-alike letter", () => ({ fullName: `R${CYRILLIC_A}mesh ${token()}` })],
    ["a name in Devanagari", () => ({ fullName: `${DEVANAGARI_RAM} ${DEVANAGARI_RAM}` })],
    ["a name with a trailing space", () => ({ fullName: `${token()} ${token()} ` })],
    ["a name with two spaces inside", () => ({ fullName: `${token()}  ${token()}` })],
    ["a name of one letter", () => ({ fullName: "R" })],
    ["a name of titles only (its key would be empty)", () => ({ fullName: "Mr Dr" })],
    ["a relative's name with a digit", () => ({ relativeRelation: "FATHER", relativeName: `Suresh2 ${token()}` })],
    ["a relative's name with two spaces inside", () => ({ relativeRelation: "FATHER", relativeName: `${token()}  ${token()}` })],
    ["a relation without a name", () => ({ relativeRelation: "FATHER" })],
    ["a relative's name without a relation", () => ({ relativeName: `${token()} ${token()}` })],
    ["an address with a tab", () => ({ addressLine: `12 Rajpur Road${TAB}Dehradun` })],
    ["an address with a line break", () => ({ addressLine: `12 Rajpur Road${NEWLINE}Dehradun` })],
    ["an address with a C1 control", () => ({ addressLine: `12 Rajpur Road${NEL}` })],
    ["an address with a right-to-left override", () => ({ addressLine: `12 ${RLO}daoR rupjaR` })],
    ["an address with a direction isolate", () => ({ addressLine: `12 ${LRI}Rajpur${PDI} Road` })],
    ["an address with a direction mark", () => ({ addressLine: `12${LRM} Rajpur Road` })],
    ["a city with a line separator", () => ({ cityOrVillage: `Dehra${LINE_SEPARATOR}dun` })],
    ["an empty address", () => ({ addressLine: "" })],
    ["an address with a leading space", () => ({ addressLine: " 12 Rajpur Road" })],
    ["a city with a trailing space", () => ({ cityOrVillage: "Dehradun " })],
    ["a relative phone starting with 5", () => ({ relativePhone: "5876543210" })],
    ["an upper-case email", () => ({ email: "Patient@Example.com" })],
    ["a malformed email", () => ({ email: "not-an-email" })],
    ["an email with a zero-width space", () => ({ email: `a${ZWSP}b@example.com` })],
    ["a birth date before 1900", () => ({ birthDate: toDbDate("1899-12-31") })],
  ])("refuses a patient with %s", async (_label, over) => {
    expect(await failure(insertPatient(over()))).toBe("23514");
  });

  it("accepts a well-formed patient with initials, an apostrophe, a hyphen, a relative and Hindi text in the address", async () => {
    const fullName = `K. S. D'Souza-${token()}`;
    const relativeName = `${token()} ${token()}`;
    const addressLine = `${HINDI_KSHA} Nagar, 12 Rajpur Road`;
    const created = await withTx(prisma, { userId: CLERK }, (tx) =>
      tx.patient.create({
        data: syntheticPatient({
          fullName, sex: "MALE", birthDate: toDbDate("1900-01-01"), relativeRelation: "WIFE", relativeName,
          addressLine, cityOrVillage: "Dehradun", pinCode: "248001",
        }),
        select: { id: true, fullName: true, relativeName: true, addressLine: true, pinCode: true },
      }),
    );
    expect(created).toMatchObject({ fullName, relativeName, addressLine, pinCode: "248001" });
  });

  it("refuses a birth date after the hospital's today, at registration and on an edit; today (a newborn) is fine", async () => {
    const [{ today, tomorrow }] = await prisma.$queryRaw`SELECT hospital_today()::text AS today, (hospital_today() + 1)::text AS tomorrow`;
    expect(await failure(insertPatient({ birthDate: toDbDate(tomorrow) }))).toBe("23514");
    const newborn = await insertPatient({ birthDate: toDbDate(today) });
    expect(await failure(updatePatient(newborn.id, { birthDate: toDbDate(tomorrow) }))).toBe("23514");
  });

  it("refuses a negative version", async () => {
    const p = await insertPatient();
    expect(await failure(updatePatient(p.id, { version: -1 }))).toBe("23514");
  });

  it("MERGED needs a pointer to another patient, and a pointer needs MERGED (set as the owner, the only role allowed to)", async () => {
    const a = await insertPatient();
    const b = await insertPatient();
    const set = (status, into) =>
      failure(asOwner("UPDATE patient SET status = $1::patient_status, merged_into_id = $2::uuid WHERE id = $3", [status, into, a.id]));
    expect(await set("MERGED", null)).toBe("23514");
    expect(await set("MERGED", a.id)).toBe("23514"); // pointing at itself
    expect(await set("ACTIVE", b.id)).toBe("23514"); // a pointer while ACTIVE
    expect(await set("MERGED", b.id)).toBeNull();
  });
});

describe("the UHID CHECK agrees with isValidUhid (shared) on real inserts", () => {
  // Each input is inserted as a patient inside a subtransaction that is then
  // undone; the answer is whether patient_uhid_valid let it in.
  const PROBE = `
    CREATE FUNCTION pg_temp.uhid_accepted(u text) RETURNS boolean LANGUAGE plpgsql AS $fn$
    DECLARE c text;
    BEGIN
      BEGIN
        INSERT INTO public.patient (uhid, full_name, sex, birth_date, birth_date_estimated)
        VALUES (u, 'Verhoeff Probe', 'FEMALE', DATE '1990-01-01', false);
        RAISE EXCEPTION 'undo the probe insert' USING ERRCODE = 'HIP99';
      EXCEPTION
        WHEN check_violation THEN
          GET STACKED DIAGNOSTICS c = CONSTRAINT_NAME;
          IF c = 'patient_uhid_valid' THEN RETURN false; END IF;
          RAISE;
        WHEN SQLSTATE 'HIP99' THEN
          RETURN true;
      END;
    END $fn$`;

  function sample() {
    const inputs = [];
    for (let n = 0; n < 100; n++) {
      const uhid = makeUhid(randomInt);
      inputs.push(uhid);
      for (let i = 0; i < uhid.length; i++) {
        for (let d = 0; d <= 9; d++) if (String(d) !== uhid[i]) inputs.push(uhid.slice(0, i) + d + uhid.slice(i + 1)); // every single-digit error
      }
      for (let i = 0; i < uhid.length - 1; i++) {
        if (uhid[i] !== uhid[i + 1]) inputs.push(uhid.slice(0, i) + uhid[i + 1] + uhid[i] + uhid.slice(i + 2)); // every adjacent swap
      }
    }
    const valid = makeUhid(randomInt);
    const asDigits = (s, zero) => [...s].map((d) => cp(zero + Number(d))).join("");
    inputs.push(
      "", "0", leadingZeroUhid(), ` ${valid.slice(0, 10)}`, `${valid.slice(0, 10)} `, `${valid.slice(0, 4)}-${valid.slice(4, 10)}`,
      asDigits(valid, 0x0660), // Arabic-Indic digits
      asDigits(valid, 0x0966), // Devanagari digits
      asDigits(valid, 0xff10), // full-width digits
    );
    return inputs;
  }

  it("on 100 random UHIDs, every single-digit error, every adjacent swap and odd inputs", async () => {
    const inputs = sample();
    let answers;
    await owner.query("BEGIN");
    try {
      await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      await owner.query(PROBE);
      const { rows } = await owner.query(
        "SELECT array_agg(pg_temp.uhid_accepted(x) ORDER BY i) AS answers FROM unnest($1::text[]) WITH ORDINALITY AS t(x, i)",
        [inputs],
      );
      answers = rows[0].answers;
    } finally {
      await owner.query("ROLLBACK"); // drops the probe function too
    }
    expect(answers).toHaveLength(inputs.length);
    expect(inputs.filter((x, i) => answers[i] !== isValidUhid(x))).toEqual([]);
    expect(answers.filter((a) => a === true).length).toBeGreaterThanOrEqual(100);
    expect(answers.filter((a) => a === false).length).toBeGreaterThan(10_000);
  });
});

describe("patient_identifier", () => {
  const mrn = () => `MRN/${randomInt(1_000_000_000)}-${token().toUpperCase()}`;
  const addIdentifier = (patientId, { kind = "LEGACY_MRN", value = mrn(), revokedAt = null, revokedReason = null, version = 0 } = {}) =>
    withTx(prisma, { userId: CLERK }, (tx) => tx.$queryRaw`
      INSERT INTO patient_identifier (patient_id, kind, value, revoked_at, revoked_reason, version)
      VALUES (${patientId}::uuid, ${kind}::patient_identifier_kind, ${value}, ${revokedAt}::timestamptz, ${revokedReason}, ${version}::int)
      RETURNING id::text AS id`);
  let p;
  beforeAll(async () => {
    p = await insertPatient();
  });

  it.each([
    ["a lower-case legacy MRN", { value: "ab-12345" }],
    ["a legacy MRN starting with a slash", { value: "/AB12345" }],
    ["a legacy MRN with a space", { value: "AB 12345" }],
    ["a revocation time without a reason", { revokedAt: new Date() }],
    ["a revocation reason without a time", { revokedReason: "Entered on the wrong patient" }],
    ["a revocation reason with a right-to-left override", { revokedAt: new Date(), revokedReason: `Wrong ${RLO}tneitap` }],
    ["a negative version", { version: -1 }],
  ])("refuses %s (23514)", async (_label, fields) => {
    expect(await failure(addIdentifier(p.id, fields))).toBe("23514");
  });

  it("an active legacy MRN belongs to one patient (23505), and is free again once the owner revokes it", async () => {
    const other = await insertPatient();
    const value = mrn();
    expect(await failure(addIdentifier(p.id, { value }))).toBeNull();
    expect(await failure(addIdentifier(other.id, { value }))).toBe("23505");
    expect(await failure(addIdentifier(p.id, { value }))).toBe("23505");
    await asOwner("UPDATE patient_identifier SET revoked_at = now(), revoked_reason = 'Entered on the wrong patient' WHERE value = $1", [value]);
    expect(await failure(addIdentifier(other.id, { value }))).toBeNull();
    const { rows } = await owner.query("SELECT count(*)::int AS n FROM patient_identifier WHERE value = $1 AND revoked_at IS NULL", [value]);
    expect(rows[0].n).toBe(1);
  });
});

describe("uniques", () => {
  it("a UHID is issued once (23505)", async () => {
    const p = await insertPatient();
    expect(await failure(insertPatient({ uhid: p.uhid }))).toBe("23505");
  });
});

describe("patient_duplicate_decision", () => {
  const decide = (patientId, candidateId, over = {}) => {
    const d = { band: "LIKELY", score: 80, scorerVersion: 1, reasons: "{same_name,same_mobile}", clerkReason: "FAMILY_MEMBER", note: null, ...over };
    return withTx(prisma, { userId: CLERK }, (tx) => tx.$executeRaw`
      INSERT INTO patient_duplicate_decision (patient_id, candidate_id, band, score, scorer_version, reasons, clerk_reason, note)
      VALUES (${patientId}::uuid, ${candidateId}::uuid, ${d.band}::patient_duplicate_band, ${d.score}::smallint,
              ${d.scorerVersion}::smallint, ${d.reasons}::text[], ${d.clerkReason}::patient_not_duplicate_reason, ${d.note})`);
  };
  let a;
  let b;
  beforeAll(async () => {
    a = await insertPatient();
    b = await insertPatient();
  });

  it.each([
    ["a patient judged against itself", { self: true }],
    ["a score over 100", { score: 101 }],
    ["a negative score", { score: -1 }],
    ["scorer version 0", { scorerVersion: 0 }],
    ["no reasons (NULL)", { reasons: null }],
    ["an empty reason list", { reasons: "{}" }],
    ["a phone number as a reason", { reasons: "{same_name,9876543210}" }],
    ["a name as a reason", { reasons: '{"Ramesh Kumar"}' }],
    ["a capitalised reason", { reasons: "{SAME_NAME}" }],
    ["a reason with a space", { reasons: '{"same name"}' }],
    ["a NULL reason", { reasons: "{same_name,NULL}" }],
    ["a two-dimensional reason list", { reasons: "{{same_name},{same_sex}}" }],
    ["17 reasons", { reasons: `{${Array(17).fill("same_name").join(",")}}` }],
    ["OTHER without a note", { clerkReason: "OTHER" }],
    ["an empty note", { note: "" }],
    ["a note with a leading space", { note: " Different father" }],
    ["a note with a direction override", { note: `Different ${RLO}rehtaf` }],
  ])("refuses %s (23514)", async (_label, { self, ...over }) => {
    expect(await failure(decide(a.id, self ? a.id : b.id, over))).toBe("23514");
  });

  it("accepts scorer reason codes, and OTHER with a note; one decision per pair (23505)", async () => {
    const [x, y, z] = [await insertPatient(), await insertPatient(), await insertPatient()];
    expect(await failure(decide(x.id, y.id, { reasons: "{same_name,birth_close,same_sex,same_mobile,different_relative}" }))).toBeNull();
    expect(await failure(decide(x.id, z.id, { band: "POSSIBLE", score: 45, clerkReason: "OTHER", note: "Checked the father's name on the card" }))).toBeNull();
    expect(await failure(decide(x.id, y.id))).toBe("23505");
  });
});

describe("patient_revision", () => {
  const revise = (patientId, over = {}) => {
    const r = { fromVersion: 0, changedFields: "{full_name}", previous: '{"full_name": "Old Spelling"}', reason: "SPELLING_CORRECTION", note: null, ...over };
    return withTx(prisma, { userId: CLERK }, (tx) => tx.$executeRaw`
      INSERT INTO patient_revision (patient_id, from_version, changed_fields, previous, reason, note)
      VALUES (${patientId}::uuid, ${r.fromVersion}::int, ${r.changedFields}::text[], ${r.previous}::jsonb,
              ${r.reason}::patient_change_reason, ${r.note})`);
  };
  let p;
  beforeAll(async () => {
    p = await insertPatient();
  });

  it.each([
    ["no changed fields (NULL)", { changedFields: null }],
    ["an empty changed-field list", { changedFields: "{}" }],
    ["a camelCase field name", { changedFields: "{fullName}" }],
    ["a value in place of a field name", { changedFields: "{full_name,9876543210}" }],
    ["a NULL field name", { changedFields: "{full_name,NULL}" }],
    ["a two-dimensional field list", { changedFields: "{{full_name},{mobile}}" }],
    ["33 field names", { changedFields: `{${Array(33).fill("full_name").join(",")}}` }],
    ["a negative from-version", { fromVersion: -1 }],
    ["previous values as a list", { previous: "[]" }],
    ["previous values as a bare string", { previous: '"Old Spelling"' }],
    ["previous values as JSON null", { previous: "null" }],
    ["OTHER without a note", { reason: "OTHER" }],
    ["a note with a direction isolate", { note: `See ${LRI}card${PDI}` }],
  ])("refuses %s (23514)", async (_label, over) => {
    expect(await failure(revise(p.id, over))).toBe("23514");
  });

  it("accepts snake_case field names and OTHER with a note; one revision per version (23505)", async () => {
    const q = await insertPatient();
    expect(await failure(revise(q.id, { changedFields: "{full_name,birth_date_estimated}", reason: "OTHER", note: "Patient brought a ration card" }))).toBeNull();
    expect(await failure(revise(q.id, { fromVersion: 1 }))).toBeNull();
    expect(await failure(revise(q.id))).toBe("23505");
  });
});

describe("his_is_clean_text (free text the database accepts)", () => {
  it.each([
    ["plain text", "12 Rajpur Road, Dehradun", true],
    ["Hindi with a zero-width joiner", `${HINDI_KSHA} Nagar`, true],
    ["a zero-width non-joiner", `a${ZWNJ}b`, true],
    ["punctuation", "Flat 4 / B-wing (near the temple)", true],
    ["the empty string", "", false],
    ["a leading space", " x", false],
    ["a trailing space", "x ", false],
    ["a tab", `a${TAB}b`, false],
    ["a line break", `a${NEWLINE}b`, false],
    ["an escape character", `a${ESC}b`, false],
    ["DEL", `a${DEL}b`, false],
    ["a C1 control", `a${NEL}b`, false],
    ["an Arabic letter mark", `a${ALM}b`, false],
    ["a left-to-right mark", `a${LRM}b`, false],
    ["a right-to-left mark", `a${RLM}b`, false],
    ["a line separator", `a${LINE_SEPARATOR}b`, false],
    ["a left-to-right embedding", `a${LRE}b`, false],
    ["a right-to-left override", `a${RLO}b`, false],
    ["a direction isolate", `a${LRI}b`, false],
    ["a pop-isolate", `a${PDI}b`, false],
    ["a zero-width space", `a${ZWSP}b`, false],
    ["a soft hyphen", `a${SOFT_HYPHEN}b`, false],
    ["a byte-order mark", `a${BOM}b`, false],
    ["a word joiner", `a${WORD_JOINER}b`, false],
    ["a tag character", `a${TAG_A}b`, false],
  ])("%s gives %s", async (_label, text, ok) => {
    const [{ clean }] = await prisma.$queryRaw`SELECT his_is_clean_text(${text}) AS clean`;
    expect(clean).toBe(ok);
  });

  // The shared JS rule (HIDDEN, every form and contract) and the database
  // refuse the same characters: every code point HIDDEN refuses is refused
  // here (NUL and lone surrogates cannot be stored at all), and every one the
  // database refuses is refused by HIDDEN, or by the contracts' collapsing of
  // line and paragraph separators into spaces. A newer Unicode in Node with
  // new format characters fails this until the SQL list is extended.
  it("refuses exactly the characters the shared HIDDEN rule refuses, over every code point", async () => {
    const SEPARATORS = [0x2028, 0x2029]; // collapsed to a space by the contracts before HIDDEN or the database sees them
    const storable = [];
    for (let c = 1; c <= 0x10ffff; c += 1) if (c < 0xd800 || c > 0xdfff) storable.push(c);
    const hidden = storable.filter((c) => HIDDEN.test(cp(c)));
    expect(hidden).toContain(0x200b);
    expect(hidden).toContain(0xad);
    expect(hidden).not.toContain(0x200c);
    expect(hidden).not.toContain(0x200d);
    const [{ refused }] = await prisma.$queryRaw`
      SELECT coalesce(array_agg(c ORDER BY c), '{}') AS refused
        FROM generate_series(1, 1114111) AS c
       WHERE (c < 55296 OR c > 57343) AND NOT his_is_clean_text('a' || chr(c) || 'b')`;
    expect(refused).toEqual([...hidden, ...SEPARATORS].sort((x, y) => x - y));
  });

  it("NULL stays NULL, so a CHECK passes an empty optional column", async () => {
    const [{ clean }] = await prisma.$queryRaw`SELECT his_is_clean_text(NULL) AS clean`;
    expect(clean).toBeNull();
  });
});

describe("his_name_key", () => {
  // Spec section 4.1: verified to fold equal, and verified to stay different.
  const SAME = [
    ["Lakshmi Devi", "Laxmi Devi"],
    ["Srinivas", "Sreenivasa"],
    ["Srinivas", "Shreenivasa"],
    ["Gupta", "Guptha"],
    ["Mohammed Rafi", "Muhammad Rafi"],
    ["Md. Irfan", "Mohd Irfan"],
    ["Rajesh Kr. Singh", "Rajesh Kumar Singh"],
    ["Phoolwati", "Fulwati"],
    ["Pooja", "Puja"],
    ["Deepak", "Dipak"],
    ["Vijay", "Vijai"],
    ["Seetha", "Sita"],
    ["Ravi Kumar", "Kumar Ravi"],
    ["Vishwanath", "Viswanath"],
    ["Zakir Hussain", "Jakir Husain"],
    ["Choudhary", "Chaudhari"],
    ["Gaurav Sharma", "Gourav Sarma"],
    ["Shrivastava", "Srivastava"],
    ["Bhatt", "Bhat"],
    ["Kavitha", "Kavita"],
    ["Mr. Ramesh", "Ramesh"],
  ];
  const DIFFERENT = [
    ["Ramesh", "Rajesh"],
    ["Sita", "Gita"],
    ["Anil", "Sunil"],
    ["Chetan", "Ketan"],
  ];
  async function keys(pairs) {
    const { rows } = await owner.query(
      `SELECT array_agg(his_name_key(a) ORDER BY i) AS ka, array_agg(his_name_key(b) ORDER BY i) AS kb
         FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS t(a, b, i)`,
      [pairs.map((p) => p[0]), pairs.map((p) => p[1])],
    );
    return pairs.map(([a, b], i) => ({ a, b, ka: rows[0].ka[i], kb: rows[0].kb[i] }));
  }

  it("folds every spelling pair of section 4.1 to the same, non-empty key", async () => {
    const wrong = (await keys(SAME)).filter((k) => k.ka !== k.kb || k.ka === "");
    expect(wrong).toEqual([]);
  });

  it("keeps every different pair of section 4.1 apart", async () => {
    const wrong = (await keys(DIFFERENT)).filter((k) => k.ka === k.kb);
    expect(wrong).toEqual([]);
  });

  // Pinned outputs: a change to the fold rules must be deliberate (and recompute every stored key).
  it.each([
    ["Lakshmi Devi", "devi laksmi"],
    ["Shreenivasa", "srinivas"],
    ["Rajesh Kr. Singh", "kumar rajes sing"],
    ["Mohammed Rafi", "muhamad rafi"],
    ["Smt. Phoolwati", "fulvati"],
    ["Choudhary", "codari"],
    ["  Anil   KUMAR  ", "anil kumar"],
    ["Mr Dr", ""],
    ["Mr. Dr.", ""],
    ["", ""],
  ])("his_name_key(%j) is %j", async (name, key) => {
    expect(await nameKey(name)).toBe(key);
  });

  it("word order does not matter", async () => {
    expect(await nameKey("Kumar Ravi Sharma")).toBe(await nameKey("Sharma Ravi Kumar"));
  });

  it("drops letters of other scripts, so a look-alike letter never folds onto a Latin name", async () => {
    expect(await nameKey(`Ramesh ${DEVANAGARI_RAM}`)).toBe(await nameKey("Ramesh"));
    expect(await nameKey(DEVANAGARI_RAM)).toBe("");
    expect(await nameKey(`R${CYRILLIC_A}mesh`)).not.toBe(await nameKey("Ramesh"));
  });

  it("is NULL for NULL", async () => {
    expect(await nameKey(null)).toBeNull();
  });
});

describe("functions", () => {
  const PURE = ["his_fold_name_token", "his_is_clean_text", "his_name_key"];

  it("the name and text functions are immutable, strict, parallel safe, pinned to pg_catalog, and callable by the app", async () => {
    const { rows } = await owner.query(
      "SELECT proname, provolatile, proisstrict, proparallel, prosecdef, proconfig FROM pg_proc WHERE proname = ANY($1::text[]) ORDER BY proname",
      [PURE],
    );
    expect(rows).toEqual(
      PURE.map((proname) => ({ proname, provolatile: "i", proisstrict: true, proparallel: "s", prosecdef: false, proconfig: ["search_path=pg_catalog"] })),
    );
    for (const fn of PURE) {
      const { rows: priv } = await owner.query("SELECT has_function_privilege('his_app', $1, 'EXECUTE') AS ok", [`${fn}(text)`]);
      expect(priv[0].ok, fn).toBe(true);
    }
  });

  it("patient_before_write runs as the caller, pinned to pg_catalog, and nobody can call it directly", async () => {
    const { rows } = await owner.query("SELECT prosecdef, proconfig FROM pg_proc WHERE proname = 'patient_before_write'");
    expect(rows).toEqual([{ prosecdef: false, proconfig: ["search_path=pg_catalog"] }]);
    const { rows: pub } = await owner.query(
      "SELECT count(*)::int AS n FROM pg_proc p, aclexplode(p.proacl) a WHERE p.proname = 'patient_before_write' AND a.grantee = 0",
    );
    expect(pub[0].n).toBe(0);
    const { rows: app } = await owner.query("SELECT has_function_privilege('his_app', 'patient_before_write()', 'EXECUTE') AS ok");
    expect(app[0].ok).toBe(false);
  });
});

describe("trigram search", () => {
  it("pg_trgm is installed in public, and the app can use its functions, operators and settings", async () => {
    const { rows } = await owner.query("SELECT extnamespace::regnamespace::text AS schema FROM pg_extension WHERE extname = 'pg_trgm'");
    expect(rows).toEqual([{ schema: "public" }]);
    const [r] = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('pg_trgm.similarity_threshold', '0.3', true), set_config('pg_trgm.word_similarity_threshold', '0.5', true)`;
      return tx.$queryRaw`SELECT similarity('kumar rames', 'kumar rames sing') > 0.3 AS s, 'kumar rames' % 'kumar rames sing' AS op, 'rames' <% 'kumar rames sing' AS word`;
    });
    expect(r).toEqual({ s: true, op: true, word: true });
  });

  it.each([
    ["similarity (%)", "SELECT id FROM patient WHERE name_key % 'kumar rames'"],
    ["word similarity (<%)", "SELECT id FROM patient WHERE 'rames' <% name_key"],
  ])("a %s query on name_key uses patient_name_key_trgm_idx", async (_label, sql) => {
    const plan = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL enable_seqscan = off");
      return tx.$queryRawUnsafe(`EXPLAIN ${sql}`);
    });
    expect(plan.map((row) => row["QUERY PLAN"]).join(" | ")).toContain("Bitmap Index Scan on patient_name_key_trgm_idx");
  });

  it("patient_name_key_trgm_idx is a GIN trigram index on name_key", async () => {
    const { rows } = await owner.query("SELECT pg_get_indexdef('public.patient_name_key_trgm_idx'::regclass) AS def");
    expect(rows[0].def).toBe("CREATE INDEX patient_name_key_trgm_idx ON public.patient USING gin (name_key gin_trgm_ops)");
  });
});

describe("auditing and access logging", () => {
  it("a patient INSERT and a name edit are audited by field name, never by value", async () => {
    const p = await insertPatient({ addressLine: "12 Rajpur Road" });
    const newName = syntheticName();
    await updatePatient(p.id, { fullName: newName, version: { increment: 1 } });
    const { rows } = await owner.query(
      "SELECT action, changed_fields, row_to_json(a)::text AS raw FROM audit_event a WHERE table_name = 'patient' AND row_id = $1 ORDER BY occurred_at, action",
      [p.id],
    );
    expect(rows.map((r) => r.action)).toEqual(["INSERT", "UPDATE"]);
    expect(rows[0].changed_fields).toEqual(expect.arrayContaining(["full_name", "name_key", "uhid", "mobile", "birth_date", "address_line"]));
    expect(rows[1].changed_fields).toEqual(["full_name", "name_key"]);
    for (const r of rows) for (const value of [p.fullName, newName, p.uhid, p.mobile, "Rajpur", p.nameKey]) expect(r.raw).not.toContain(value);
  });

  it("an identifier is audited; decisions and revisions are stamped only", async () => {
    const { rows } = await owner.query(
      "SELECT c.relname, array_agg(t.tgname::text ORDER BY t.tgname) AS triggers FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND c.relname LIKE 'patient%' GROUP BY c.relname ORDER BY c.relname",
    );
    expect(Object.fromEntries(rows.map((r) => [r.relname, r.triggers]))).toEqual({
      patient: ["his_audit", "his_stamp", "patient_before_write", "patient_deceased_guard", "patient_identified_revision", "patient_merge_log_check", "patient_merge_pointer_guard", "patient_unknown_guard"],
      patient_allergy: ["his_audit", "his_stamp", "patient_allergy_guard", "patient_allergy_state_sync", "patient_merge_log_check"],
      patient_allergy_state: ["his_audit", "his_stamp", "patient_allergy_state_consistency", "patient_allergy_state_guard"],
      patient_duplicate_decision: ["his_stamp"],
      patient_identifier: ["his_audit", "his_stamp", "patient_identifier_merge_guard", "patient_merge_log_check"],
      patient_merge: ["his_audit", "his_stamp", "patient_merge_guard"],
      patient_merge_moved_row: ["his_audit", "his_stamp", "patient_merge_moved_row_guard"],
      patient_merge_proposal: ["his_audit", "his_stamp"],
      patient_revision: ["his_stamp"],
      patient_unmerge_proposal: ["his_audit", "his_stamp"],
    });
  });

  it("his_record_access accepts a patient row: one ACCESS row per user per 15 minutes", async () => {
    const p = await insertPatient();
    const reader = randomUUID();
    const access = () =>
      withTx(prisma, { userId: reader }, async (tx) => (await tx.$queryRaw`SELECT his_record_access('patient', ${p.id}) AS written`)[0].written);
    expect(await access()).toBe(true);
    expect(await access()).toBe(false);
    const { rows } = await owner.query("SELECT user_id FROM audit_event WHERE table_name = 'patient' AND row_id = $1 AND action = 'ACCESS'", [p.id]);
    expect(rows).toEqual([{ user_id: reader }]);
  });
});

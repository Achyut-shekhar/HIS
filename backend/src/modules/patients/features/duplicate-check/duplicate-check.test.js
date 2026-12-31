// Candidate retrieval against the real database (§4.2): the name path with its
// birth window, the mobile path at any age, the old-number path, merged and
// excluded records, the cap on POSSIBLE candidates, and 30 planted pairs all found.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_DUPLICATE_DECISIONS } from "@his/shared/contracts/patients";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createPrisma } from "#platform/db/client.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { ownerClient, testDb } from "#test/helpers.js";
import { mergeRecords } from "#test/merge-fixtures.js";
import { createPatientRecord, toDraft } from "../registration/registration.service.js";
import { FOLD_GROUPS, randomToken, syntheticMobile, syntheticPatient } from "../../seed/synthetic.js";
import { BAND, MAX_POSSIBLE_CANDIDATES } from "./duplicate-check.policy.js";
import { byName, IDENTIFIER_PATH_LIMIT, MOBILE_PATH_LIMIT, NAME_PATH_LIMIT, nameKeys, useNameThreshold } from "./duplicate-check.repo.js";
import { findCandidates } from "./duplicate-check.service.js";

let prisma;
let owner;
const today = hospitalDate(new Date());

beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 3 });
  owner = await ownerClient();
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.end();
});

const CLERK = randomUUID();
const plant = (p) => withTx(prisma, { userId: CLERK }, (tx) => createPatientRecord(tx, toDraft(p, today)));
const find = (p, opts = {}) => withTx(prisma, { userId: CLERK }, (tx) => findCandidates(tx, toDraft(p, today), { today, ...opts }));
const ids = (candidates) => candidates.map((c) => c.patient.id);

async function asOwner(sql, params) {
  await owner.query("BEGIN");
  try {
    await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await owner.query(sql, params);
    await owner.query("COMMIT");
  } catch (err) {
    await owner.query("ROLLBACK");
    throw err;
  }
}
const merge = (loserId, survivorId) => mergeRecords(owner, survivorId, loserId);

/** A person with an estimated age and two random words after a given first word. */
function person(first, over = {}) {
  return syntheticPatient({ fullName: `${first} ${randomToken()} ${randomToken()}`, sex: "FEMALE", birth: { kind: "AGE", years: 40 }, ...over });
}

describe("findCandidates", () => {
  it("finds a fold variant inside the birth window by name, but not one born outside it", async () => {
    const a = person("Laxmi");
    const stored = await plant(a);
    const respelled = { ...a, fullName: a.fullName.replace("Laxmi", "Lakshmi"), mobile: syntheticMobile() };
    const found = await find(respelled);
    expect(ids(found)).toEqual([stored.id]);
    expect(found[0]).toMatchObject({ band: BAND.POSSIBLE, score: 70, reasons: ["same_name", "birth_close", "same_sex"] });
    // 40 years old: the window is max(5 y, 15% of 40 y = 6 y) either side; 10 years younger is outside
    expect(await find({ ...respelled, birth: { kind: "AGE", years: 30 } })).toEqual([]);
  });

  it("keeps a same-name person born just outside the window out, even one the scorer would show", async () => {
    const a = person("Savitri", { birth: { kind: "AGE", years: 47 } });
    const stored = await plant(a);
    // The same name and sex, 7 years apart, another phone. That is outside a 40-year-old's window
    // (max(5 y, 6 y)), but short of birth_far, so if the name path ignored the window this
    // would surface as POSSIBLE (40 same_name + 10 same_sex). Proven by the control below.
    const younger = { ...a, mobile: syntheticMobile(), birth: { kind: "AGE", years: 40 } };
    expect(await find(younger)).toEqual([]);
    const control = await find({ ...younger, birth: { kind: "AGE", years: 44 } });
    expect(ids(control)).toEqual([stored.id]);
    expect(control[0].band).toBe(BAND.POSSIBLE);
  });

  it("byName applies the birth window in SQL, bounds included", async () => {
    const fullName = `Kamala ${randomToken()} ${randomToken()}`;
    const lo = "1980-03-10";
    const hi = "1986-07-21";
    const born = { before: addDays(lo, -1), lo, mid: "1983-01-01", hi, after: addDays(hi, 1) };
    const planted = {};
    for (const [label, date] of Object.entries(born)) {
      planted[label] = (await plant(person("x", { fullName, birth: { kind: "DATE", date } }))).id;
    }
    const rows = await withTx(prisma, { userId: CLERK }, async (tx) => {
      await useNameThreshold(tx);
      const { key, relKey } = await nameKeys(tx, fullName, null);
      return byName(tx, { key, relKey, lo, hi, excludeId: null });
    });
    expect(rows.map((r) => r.id).sort()).toEqual([planted.lo, planted.mid, planted.hi].sort());
    expect(rows.map((r) => r.birth_date).sort()).toEqual([lo, "1983-01-01", hi]);
  });

  it("finds a family phone at any age, through the phone", async () => {
    const mobile = syntheticMobile();
    const grandmother = await plant(person(randomToken(), { mobile, birth: { kind: "AGE", years: 80 } }));
    // a different name, 60 years younger, same sex and phone: 20 - 20 + 10 = 10 points, hidden
    expect(await find(person(randomToken(), { mobile, birth: { kind: "AGE", years: 20 } }))).toEqual([]);
    // the same name and phone, far apart in age: father/son shape, POSSIBLE (40 - 20 + 10 + 20 = 50)
    const same = await find(person("x", { fullName: await nameOf(grandmother.id), mobile, birth: { kind: "AGE", years: 20 } }));
    expect(same).toEqual([expect.objectContaining({ band: BAND.POSSIBLE, score: 50, reasons: ["same_name", "birth_far", "same_sex", "same_mobile"] })]);
    expect(ids(same)).toEqual([grandmother.id]);
  });

  it("leaves MERGED records out of the name and phone paths, and honours excludeId", async () => {
    const a = person("Pooja");
    const loser = await plant(a);
    const survivor = await plant(person(randomToken()));
    const draft = { ...a, fullName: a.fullName.replace("Pooja", "Puja") };
    expect(ids(await find(draft))).toEqual([loser.id]);
    expect(await find(draft, { excludeId: loser.id })).toEqual([]);
    await merge(loser.id, survivor.id);
    expect(await find(draft)).toEqual([]);
  });

  it("an active old hospital number gives SAME_IDENTIFIER (100), whoever holds it; a MERGED holder is never offered; a revoked one does not", async () => {
    const mrn = `MRN/${randomToken().toUpperCase()}`;
    const holder = await plant(person(randomToken(), { legacyMrn: mrn }));
    const stranger = person(randomToken(), { legacyMrn: mrn, sex: "MALE", birth: { kind: "DATE", date: "2001-01-01" } });
    const found = await find(stranger);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ band: BAND.SAME_IDENTIFIER, score: 100, patient: { id: holder.id } });
    expect(found[0].reasons[0]).toBe("same_identifier");

    await merge(holder.id, (await plant(person(randomToken()))).id);
    const afterMerge = await find(stranger);
    // A MERGED record is never offered (slice 15; its numbers move to the survivor in a real merge).
    expect(afterMerge).toEqual([]);

    await asOwner("UPDATE patient_identifier SET revoked_at = now(), revoked_reason = 'Typed on the wrong patient' WHERE patient_id = $1", [holder.id]);
    expect(await find(stranger)).toEqual([]);
  });

  it("compares the relatives' names through the same fold", async () => {
    const relative = { relation: "HUSBAND", name: `Vishwanath ${randomToken()}` };
    const a = person("Kavita", { relative });
    const stored = await plant(a);
    const draft = { ...a, fullName: a.fullName.replace("Kavita", "Kavitha"), mobile: syntheticMobile(), relative: { ...relative, name: relative.name.replace("Vishwanath", "Viswanath") } };
    const [c] = await find(draft);
    expect(c).toMatchObject({ band: BAND.LIKELY, score: 85, reasons: ["same_name", "birth_close", "same_sex", "same_relative"], patient: { id: stored.id } });
    const different = { ...draft, relative: { relation: "HUSBAND", name: `${randomToken()} ${randomToken()}` } };
    expect((await find(different))[0]).toMatchObject({ band: BAND.POSSIBLE, score: 55 });
  });

  it("lists every LIKELY candidate (11 here) and at most 10 POSSIBLE ones; LIKELY first, then by score, then by UHID", async () => {
    const mobile = syntheticMobile();
    const t1 = randomToken();
    const t2 = randomToken();
    const base = person("Sita", { fullName: `Sita ${t1} ${t2}`, mobile });
    // 12 POSSIBLE (same name, no phone in common) and 11 LIKELY (same name and phone)
    for (let i = 0; i < 12; i++) await plant({ ...base, mobile: syntheticMobile() });
    const likely = [];
    for (let i = 0; i < 11; i++) likely.push((await plant(base)).id);
    const found = await find(base);
    expect(found).toHaveLength(11 + MAX_POSSIBLE_CANDIDATES);
    expect(found.slice(0, 11).map((c) => c.band)).toEqual(Array(11).fill(BAND.LIKELY));
    expect(ids(found.slice(0, 11)).sort()).toEqual([...likely].sort());
    expect(found.slice(11).map((c) => c.band)).toEqual(Array(MAX_POSSIBLE_CANDIDATES).fill(BAND.POSSIBLE));
    const uhids = found.slice(0, 11).map((c) => c.patient.uhid);
    expect(uhids).toEqual([...uhids].sort());
    for (const c of found) expect(c.patient).not.toHaveProperty("mobile");
  });

  it("a registration can carry a decision about every candidate the check can list", () => {
    expect(MAX_DUPLICATE_DECISIONS).toBeGreaterThanOrEqual(NAME_PATH_LIMIT + MOBILE_PATH_LIMIT + IDENTIFIER_PATH_LIMIT);
  });

  it("finds all of 30 planted pairs (fold variants, Kr. for Kumar, reordered words), each on its own", async () => {
    const pairs = [];
    for (let i = 0; i < 30; i++) {
      const [x, y] = FOLD_GROUPS[i % FOLD_GROUPS.length];
      const t1 = randomToken();
      const t2 = randomToken();
      const [stored, typed] = [
        [`${x} ${t1} ${t2}`, `${y} ${t1} ${t2}`],
        [`${t1} Kumar ${t2}`, `${t1} Kr. ${t2}`],
        [`${x} ${t1} ${t2}`, `${t2} ${y} ${t1}`],
      ][i % 3];
      const years = 20 + (i % 50);
      const a = syntheticPatient({ fullName: stored, sex: i % 2 ? "MALE" : "FEMALE", birth: { kind: "AGE", years } });
      const planted = await plant(a);
      pairs.push({ id: planted.id, typed: { ...a, fullName: typed, mobile: syntheticMobile(), birth: { kind: "AGE", years: years + (i % 3) - 1 } } });
    }
    for (const { id, typed } of pairs) {
      const found = await find(typed);
      expect(ids(found), typed.fullName).toEqual([id]);
    }
  });

  it("an exact date of birth is used as given: a newborn today is in its own window", async () => {
    const a = person("Gaurav", { sex: "MALE", birth: { kind: "DATE", date: today }, relative: { relation: "MOTHER", name: `${randomToken()} Devi` } });
    const stored = await plant(a);
    const found = await find({ ...a, fullName: a.fullName.replace("Gaurav", "Gourav") });
    expect(ids(found)).toEqual([stored.id]);
    expect(found[0]).toMatchObject({ band: BAND.LIKELY, reasons: ["same_name", "same_birth_date", "same_sex", "same_mobile", "same_relative"] });
  });
});

async function nameOf(id) {
  return (await owner.query("SELECT full_name FROM patient WHERE id = $1", [id])).rows[0].full_name;
}

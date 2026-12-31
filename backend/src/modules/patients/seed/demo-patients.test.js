// Demo patients: every one passes the API's contract and rules; the planted
// pairs really are found by the duplicate check with the band they promise;
// families share a phone; the whole set is written under the registration
// lock, as the system user, all or nothing, and only once. Database tests run
// in a transaction that is rolled back, so his_test keeps no demo patients
// (their common names would otherwise become other tests' candidates).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerPatientRequest } from "@his/shared/contracts/patients";
import { ageOn, hospitalDate } from "@his/shared/dates";
import { GUARDIAN_RELATIONS } from "@his/shared/patient-rules";
import { isValidUhid } from "@his/shared/uhid";
import { createPrisma } from "#platform/db/client.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { ownerClient, testDb } from "#test/helpers.js";
import { findCandidates } from "../features/duplicate-check/duplicate-check.service.js";
import { REGISTER_LOCK } from "../features/registration/registration.service.js";
import {
  DEMO_DUPLICATE_PAIRS,
  DEMO_FAMILIES,
  DEMO_PAIR_KINDS,
  DEMO_PATIENT_COUNT,
  DEMO_SEED_TIMEOUT_MS,
  demoDrafts,
  demoPatientsPresent,
  familyChildren,
  insertDemoPatients,
  planDemoPatients,
  seedPlannedPatients,
} from "./demo-patients.js";
import { mulberry32 } from "./synthetic.js";

const TODAY = "2026-12-13";
const byTag = (plan, pred) => plan.patients.filter((p) => pred(p.tag));
const sortedWords = (name) => name.toLowerCase().replace(/\./g, "").split(" ").sort().join(" ");

/** The planted pairs of a plan: [{ pair, pairKind, a, b }] (patients as planned). */
function pairsOf(plan) {
  const out = new Map();
  for (const { tag, patient } of byTag(plan, (t) => t.kind === "pair")) {
    const entry = out.get(tag.pair) ?? { pair: tag.pair, pairKind: tag.pairKind };
    entry[tag.side] = patient;
    out.set(tag.pair, entry);
  }
  return [...out.values()];
}

/** The families of a plan: [{ father, mother, children: [] }]. */
function familiesOf(plan) {
  const out = new Map();
  for (const { tag, patient } of byTag(plan, (t) => t.kind === "family")) {
    const f = out.get(tag.family) ?? { family: tag.family, children: [] };
    if (tag.role === "child") f.children.push(patient);
    else f[tag.role] = patient;
    out.set(tag.family, f);
  }
  return [...out.values()];
}

describe("planDemoPatients", () => {
  const plans = [
    ...Array.from({ length: 25 }, (_, i) => [`seed ${i + 1}`, planDemoPatients({ random: mulberry32(i + 1), today: TODAY })]),
    ["the CSPRNG", planDemoPatients({ today: TODAY })],
  ];

  it.each(plans)("plants 200 patients: 20 near-duplicate pairs, 10 families, the rest unrelated (%s)", (_label, plan) => {
    expect(DEMO_PATIENT_COUNT).toBe(200);
    expect(plan.patients).toHaveLength(200);
    const pairs = pairsOf(plan);
    expect(pairs).toHaveLength(DEMO_DUPLICATE_PAIRS);
    for (const p of pairs) expect(p.a && p.b, `pair ${p.pair}`).toBeTruthy();
    const kinds = Object.groupBy(pairs, (p) => p.pairKind);
    for (const kind of Object.keys(DEMO_PAIR_KINDS)) expect(kinds[kind], kind).toHaveLength(4);
    const families = familiesOf(plan);
    expect(families).toHaveLength(DEMO_FAMILIES);
    for (const f of families) expect(f.children).toHaveLength(familyChildren(f.family));
    expect(byTag(plan, (t) => t.kind === "family")).toHaveLength(29);
    expect(byTag(plan, (t) => t.kind === "single")).toHaveLength(200 - 40 - 29);
  });

  it.each(plans)("every patient passes the registration contract and rules unchanged (%s)", (_label, plan) => {
    const drafts = demoDrafts(plan);
    expect(drafts).toHaveLength(200);
    for (const [i, { patient }] of plan.patients.entries()) {
      const parsed = registerPatientRequest.parse({ patient });
      // Already in the form the API stores: nothing for the contract to normalise.
      expect(parsed.patient).toEqual(patient);
      const age = ageOn(drafts[i].birthDate, TODAY).years;
      if (age < 18) expect(GUARDIAN_RELATIONS).toContain(patient.relative?.relation);
      expect(age).toBeLessThanOrEqual(90);
    }
  });

  it.each(plans)("mobiles are synthetic 9xxxxxxxxx numbers or 'No mobile'; old numbers are unique (%s)", (_label, plan) => {
    for (const { patient } of plan.patients) {
      if (patient.mobile === null) expect(patient.noMobile).toBe(true);
      else expect(patient.mobile).toMatch(/^9\d{9}$/);
    }
    const old = plan.patients.map((p) => p.patient.legacyMrn).filter(Boolean);
    expect(new Set(old).size).toBe(old.length);
    for (const v of old) expect(v).toMatch(/^OLD\/20[12]\d\/\d{5}$/);
  });

  it.each(plans)("each family shares one phone; the mother is W/o and the children S/o or D/o the father (%s)", (_label, plan) => {
    const phones = new Set();
    for (const f of familiesOf(plan)) {
      const members = [f.father, f.mother, ...f.children];
      expect(new Set(members.map((m) => m.mobile)).size).toBe(1);
      phones.add(f.father.mobile);
      expect(f.father.sex).toBe("MALE");
      expect(f.mother).toMatchObject({ sex: "FEMALE", relative: { relation: "HUSBAND", name: f.father.fullName } });
      for (const c of f.children) expect(c.relative).toEqual({ relation: "FATHER", name: f.father.fullName });
    }
    expect(phones.size).toBe(DEMO_FAMILIES);
  });

  it.each(plans)("each pair is one person written two ways, as its kind says (%s)", (_label, plan) => {
    for (const { pairKind, a, b } of pairsOf(plan)) {
      expect(b.sex, pairKind).toBe(a.sex);
      expect(a.birth.kind).toBe("DATE");
      if (pairKind !== "day_month_swapped") expect(b.fullName, pairKind).not.toBe(a.fullName);
      switch (pairKind) {
        case "spelling_same_mobile":
          expect(b).toMatchObject({ mobile: a.mobile, relative: null, birth: { kind: "AGE" } });
          break;
        case "spelling_new_mobile":
          expect(b).toMatchObject({ relative: null, pinCode: null, birth: { kind: "AGE" } });
          expect(b.mobile).not.toBe(a.mobile);
          break;
        case "kumar_kr_same_father":
          expect(a.fullName).toMatch(/ Kumar /);
          expect(b.fullName).toBe(a.fullName.replace(" Kumar ", " Kr. "));
          expect(b.relative).toEqual(a.relative);
          expect(b.birth).toEqual(a.birth);
          expect(b.mobile).not.toBe(a.mobile);
          break;
        case "reordered_same_dob":
          expect(sortedWords(b.fullName)).toBe(sortedWords(a.fullName));
          expect(b.birth).toEqual(a.birth);
          expect(b.mobile).not.toBe(a.mobile);
          break;
        case "day_month_swapped": {
          const [y, m, d] = a.birth.date.split("-");
          expect(m).not.toBe(d);
          expect(b.birth).toEqual({ kind: "DATE", date: `${y}-${d}-${m}` });
          expect(b.fullName).toBe(a.fullName);
          expect(b.mobile).toBe(a.mobile);
          break;
        }
        default:
          throw new Error(`untested pair kind ${pairKind}`);
      }
    }
  });

  it("is repeatable for a seeded source and differs between seeds", () => {
    const a = planDemoPatients({ random: mulberry32(7), today: TODAY });
    expect(planDemoPatients({ random: mulberry32(7), today: TODAY })).toEqual(a);
    expect(planDemoPatients({ random: mulberry32(8), today: TODAY })).not.toEqual(a);
  });

  it("refuses sizes that cannot hold the planted pairs and families, and a malformed day", () => {
    expect(() => planDemoPatients({ count: 68, today: TODAY })).toThrow(RangeError);
    expect(planDemoPatients({ count: 69, today: TODAY }).patients).toHaveLength(69);
    expect(() => planDemoPatients({ count: 200.5, today: TODAY })).toThrow(TypeError);
    expect(() => planDemoPatients({ pairs: -1, today: TODAY })).toThrow(TypeError);
    expect(() => planDemoPatients({ today: "13/12/2026" })).toThrow(TypeError);
  });

  it("demoDrafts refuses a patient that breaks a rule, naming the field and never the value", () => {
    const plan = planDemoPatients({ random: mulberry32(1), today: TODAY });
    const child = { fullName: "Qwertyuiop Asdfghjk", sex: "MALE", birth: { kind: "AGE", years: 9 }, mobile: null, noMobile: true };
    const bad = { today: TODAY, patients: [...plan.patients, { tag: { kind: "single" }, patient: child }] };
    expect(() => demoDrafts(bad)).toThrow(/Demo patient 201 breaks a registration rule \(patient\.relative\)/);
    expect(() => demoDrafts(bad)).not.toThrow(/Qwertyuiop/);
    const typo = { today: TODAY, patients: [{ tag: { kind: "single" }, patient: { ...child, relative: { relation: "FATHER", name: "Zxcvbnm Qwertyu" }, mobile: "5876543210", noMobile: false } }] };
    expect(() => demoDrafts(typo)).toThrow(/Demo patient 1 does not pass the registration contract \(patient\.mobile\)/);
    expect(() => demoDrafts(typo)).not.toThrow(/5876543210/);
  });
});

describe("writing the demo patients", () => {
  let prisma;
  let owner;
  beforeAll(async () => {
    prisma = createPrisma({ url: testDb().appUrl, poolMax: 2 });
    owner = await ownerClient();
  });
  afterAll(async () => {
    await owner.end();
    await prisma.$disconnect();
  });

  class Rollback extends Error {}
  /** Runs fn(tx) as the system user, then rolls everything back. */
  async function rolledBack(fn) {
    let out;
    await expect(
      withTx(
        prisma,
        { userId: SYSTEM_USER_ID },
        async (tx) => {
          out = await fn(tx);
          throw new Rollback();
        },
        { timeoutMs: DEMO_SEED_TIMEOUT_MS },
      ),
    ).rejects.toBeInstanceOf(Rollback);
    return out;
  }

  it("writes every patient with a real UHID as the system user; each planted pair is found with its band", { timeout: 90_000 }, async () => {
    const today = hospitalDate();
    const plan = planDemoPatients({ today });
    const drafts = demoDrafts(plan);
    const uhids = await rolledBack(async (tx) => {
      const rows = await insertDemoPatients(tx, plan);
      expect(rows).toHaveLength(200);
      expect(new Set(rows.map((r) => r.uhid)).size).toBe(200);
      for (const r of rows) expect(isValidUhid(r.uhid), r.uhid).toBe(true);

      const stored = await tx.patient.findMany({
        where: { id: { in: rows.map((r) => r.id) } },
        select: { id: true, createdById: true, status: true, nameKey: true, mobile: true, birthDateEstimated: true },
      });
      expect(stored).toHaveLength(200);
      for (const s of stored) {
        expect(s).toMatchObject({ createdById: SYSTEM_USER_ID, status: "ACTIVE" });
        expect(s.nameKey).not.toBe("");
      }
      const oldNumbers = plan.patients.filter((p) => p.patient.legacyMrn).length;
      expect(await tx.patientIdentifier.count({ where: { patientId: { in: rows.map((r) => r.id) }, kind: "LEGACY_MRN" } })).toBe(oldNumbers);

      // The point of the pairs: registering (or finding) one of them shows the other.
      const idOf = new Map(rows.map((r) => [`${r.tag.kind}:${r.tag.pair}:${r.tag.side}`, r.id]));
      for (let i = 0; i < plan.patients.length; i++) {
        const { tag } = plan.patients[i];
        if (tag.kind !== "pair" || tag.side !== "b") continue;
        const aId = idOf.get(`pair:${tag.pair}:a`);
        const candidates = await findCandidates(tx, drafts[i], { today, excludeId: rows[i].id });
        const match = candidates.find((c) => c.patient.id === aId);
        expect(match?.band, `${tag.pairKind}: ${JSON.stringify(candidates.map((c) => [c.band, c.score, c.reasons]))}`).toBe(DEMO_PAIR_KINDS[tag.pairKind]);
      }

      // A mobile search for a family lists the whole family.
      for (const f of familiesOf(plan)) {
        const n = await tx.patient.count({ where: { mobile: f.father.mobile, id: { in: rows.map((r) => r.id) } } });
        expect(n).toBe(2 + familyChildren(f.family));
      }
      return rows.map((r) => r.uhid);
    });
    // Rolled back: none of them is left.
    const { rows } = await owner.query("SELECT count(*)::int AS n FROM patient WHERE uhid = ANY($1)", [uhids]);
    expect(rows[0].n).toBe(0);
  });

  it("seeds once: under the registration lock, it adds nothing when system-created patients exist", { timeout: 90_000 }, async () => {
    const plan = planDemoPatients({ count: 69, today: hospitalDate() });
    await rolledBack(async (tx) => {
      await insertDemoPatients(tx, plan);
      expect(await demoPatientsPresent(tx)).toBe(true);
      const before = await tx.patient.count();
      expect(await seedPlannedPatients(tx, planDemoPatients({ today: hospitalDate() }))).toEqual({ created: 0, skipped: true });
      expect(await tx.patient.count()).toBe(before);
      // The lock is held until this transaction ends: another session cannot take it.
      const { rows } = await owner.query("SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS got", [REGISTER_LOCK]);
      if (rows[0].got) await owner.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [REGISTER_LOCK]);
      expect(rows[0].got).toBe(false);
    });
  });

  it("checks every patient before writing any", async () => {
    const plan = planDemoPatients({ count: 69, random: mulberry32(3), today: hospitalDate() });
    const child = { fullName: "Qwertyuiop Asdfghjk", sex: "FEMALE", birth: { kind: "AGE", years: 9 }, mobile: null, noMobile: true };
    const bad = { today: plan.today, patients: [...plan.patients, { tag: { kind: "single" }, patient: child }] };
    await rolledBack(async (tx) => {
      const before = await tx.patient.count();
      await expect(insertDemoPatients(tx, bad)).rejects.toThrow(/breaks a registration rule/);
      expect(await tx.patient.count()).toBe(before);
    });
  });
});

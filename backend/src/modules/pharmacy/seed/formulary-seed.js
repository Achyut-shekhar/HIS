// Pharmacy reference data (Phase 1 slice 6, spec section 6): about twelve
// common generics with allergy terms, an item or two each, and a PROVISIONAL
// dose rule set. Idempotent; runs as the system user, like the platform seed.
//
// DEMO VALUES. The drugs are real generics; the doses are commonly cited adult
// values given in the unit each item is dosed in (a tablet or capsule rule is
// the mg rule divided by the seeded strength, with capsules not split), and
// the allergy terms are a convenience list. None of it is the hospital's
// formulary or its clinicians' approved limits: the hospital replaces the rule
// set (a new version) and the formulary before real use. Drugs with no rule
// (metformin, amlodipine, ...) show "No dose rule", which is the point of
// keeping them.
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { OT_UNIT_CODE } from "@his/shared/ot-rules";

/** Each generic with its allergy terms (lower case) and its items. */
export const SEED_DRUGS = Object.freeze(
  [
    {
      name: "Paracetamol",
      terms: ["paracetamol", "acetaminophen"],
      items: [
        { code: "PARA-500", form: "TABLET", strength: "500 mg", doseUnit: "TABLET", route: "ORAL", brand: "Calpol 500" },
        { code: "PARA-SYR", form: "SYRUP", strength: "125 mg/5 mL", doseUnit: "ML", route: "ORAL", brand: null },
        // Slice 20 (M3.3): the intravenous form the wards use.
        { code: "PARA-IV-1G", form: "INJECTION", strength: "1 g/100 mL", doseUnit: "MG", route: "IV", brand: null },
      ],
    },
    {
      name: "Ibuprofen",
      terms: ["ibuprofen", "nsaid", "nsaids", "anti-inflammatory"],
      items: [{ code: "IBU-400", form: "TABLET", strength: "400 mg", doseUnit: "TABLET", route: "ORAL", brand: null }],
    },
    {
      name: "Diclofenac",
      terms: ["diclofenac", "nsaid", "nsaids", "anti-inflammatory"],
      items: [{ code: "DICLO-50", form: "TABLET", strength: "50 mg", doseUnit: "TABLET", route: "ORAL", schedule: "H", brand: null }],
    },
    {
      name: "Amoxicillin",
      terms: ["amoxicillin", "penicillin", "beta-lactam", "beta lactam"],
      items: [
        { code: "AMOX-500", form: "CAPSULE", strength: "500 mg", doseUnit: "CAPSULE", route: "ORAL", schedule: "H", brand: null },
        { code: "AMOX-SUS", form: "SUSPENSION", strength: "250 mg/5 mL", doseUnit: "ML", route: "ORAL", schedule: "H", brand: null },
      ],
    },
    {
      name: "Azithromycin",
      terms: ["azithromycin", "macrolide"],
      items: [{ code: "AZI-500", form: "TABLET", strength: "500 mg", doseUnit: "TABLET", route: "ORAL", schedule: "H", brand: null }],
    },
    {
      name: "Cefixime",
      terms: ["cefixime", "cephalosporin", "beta-lactam", "beta lactam"],
      items: [{ code: "CEFI-200", form: "TABLET", strength: "200 mg", doseUnit: "TABLET", route: "ORAL", schedule: "H1", brand: null }],
    },
    {
      name: "Cetirizine",
      terms: ["cetirizine", "antihistamine"],
      items: [{ code: "CET-10", form: "TABLET", strength: "10 mg", doseUnit: "TABLET", route: "ORAL", brand: null }],
    },
    {
      name: "Metformin",
      terms: ["metformin", "biguanide"],
      items: [{ code: "MET-500", form: "TABLET", strength: "500 mg", doseUnit: "TABLET", route: "ORAL", schedule: "H", brand: null }],
    },
    {
      name: "Amlodipine",
      terms: ["amlodipine", "calcium channel blocker"],
      items: [{ code: "AMLO-5", form: "TABLET", strength: "5 mg", doseUnit: "TABLET", route: "ORAL", schedule: "H", brand: null }],
    },
    {
      name: "Pantoprazole",
      terms: ["pantoprazole", "proton pump inhibitor"],
      items: [{ code: "PANTO-40", form: "TABLET", strength: "40 mg", doseUnit: "TABLET", route: "ORAL", schedule: "H", brand: null }],
    },
    {
      name: "Salbutamol",
      terms: ["salbutamol", "albuterol"],
      items: [{ code: "SALB-INH", form: "INHALER", strength: "100 mcg/puff", doseUnit: "PUFF", route: "INHALED", schedule: "H", brand: null }],
    },
    // Slice 20 (M3.3): the inpatient drugs. No dose rules are seeded for them (the rule set is versioned and frozen): their dose check
    // says "No dose rule" until the pharmacy committee approves a new set. highAlert generics need a second pharmacist (MD6).
    {
      name: "Ceftriaxone",
      terms: ["ceftriaxone", "cephalosporin", "cephalosporins"],
      items: [{ code: "CEFTRI-1G", form: "INJECTION", strength: "1 g vial", doseUnit: "MG", route: "IV", schedule: "H", brand: null }],
    },
    {
      name: "Ondansetron",
      terms: ["ondansetron"],
      items: [{ code: "ONDAN-4INJ", form: "INJECTION", strength: "4 mg/2 mL", doseUnit: "MG", route: "IV", schedule: "H", brand: null }],
    },
    {
      name: "Insulin regular (human)",
      terms: ["insulin"],
      highAlert: true,
      items: [{ code: "INSULIN-R", form: "INJECTION", strength: "100 IU/mL 10 mL vial", doseUnit: "UNIT", route: "SC", schedule: "H", brand: null }],
    },
    {
      name: "Heparin",
      terms: ["heparin"],
      highAlert: true,
      items: [{ code: "HEPARIN-5K", form: "INJECTION", strength: "5000 IU/mL 5 mL vial", doseUnit: "UNIT", route: "SC", schedule: "H", brand: null }],
    },
    {
      name: "Potassium chloride",
      terms: ["potassium chloride"],
      highAlert: true,
      items: [{ code: "KCL-15", form: "INJECTION", strength: "15% w/v 10 mL ampoule", doseUnit: "ML", route: "IV", schedule: "H", brand: null }],
    },
    {
      name: "Morphine",
      terms: ["morphine", "opioid", "opioids", "opiate"],
      highAlert: true,
      items: [{ code: "MORPH-10", form: "INJECTION", strength: "10 mg/mL 1 mL ampoule", doseUnit: "MG", route: "IV", schedule: "NDPS", brand: null }],
    },
    {
      name: "Oral rehydration salts",
      terms: ["oral rehydration salts"],
      items: [{ code: "ORS-SACH", form: "OTHER", strength: "1 sachet in 1 litre", doseUnit: "UNIT", route: "ORAL", brand: null }],
    },
  ].map((d) => Object.freeze(d)),
);

/** Version 1: PROVISIONAL, adults only. Limits per generic, route and unit. */
export const SEED_DOSE_RULE_SET_V1 = Object.freeze({
  version: 1,
  effectiveFrom: "2026-01-01",
  note: "Provisional values for adults (18 years and over), awaiting the hospital's clinical approval: paracetamol, ibuprofen, amoxicillin, azithromycin only; every other drug has no rule",
  rules: Object.freeze(
    [
      // The mg rules (single dose range, daily maximum) ...
      { generic: "Paracetamol", route: "ORAL", doseUnit: "MG", minSingle: "500", maxSingle: "1000", maxDaily: "4000" },
      { generic: "Ibuprofen", route: "ORAL", doseUnit: "MG", minSingle: "200", maxSingle: "800", maxDaily: "3200" },
      { generic: "Amoxicillin", route: "ORAL", doseUnit: "MG", minSingle: "250", maxSingle: "1000", maxDaily: "3000" },
      { generic: "Azithromycin", route: "ORAL", doseUnit: "MG", minSingle: "250", maxSingle: "500", maxDaily: "500" },
      // ... and the same in the unit of the seeded tablet or capsule.
      { generic: "Paracetamol", route: "ORAL", doseUnit: "TABLET", minSingle: "1", maxSingle: "2", maxDaily: "8" },
      { generic: "Ibuprofen", route: "ORAL", doseUnit: "TABLET", minSingle: "0.5", maxSingle: "2", maxDaily: "8" },
      { generic: "Amoxicillin", route: "ORAL", doseUnit: "CAPSULE", minSingle: "1", maxSingle: "2", maxDaily: "6" },
      { generic: "Azithromycin", route: "ORAL", doseUnit: "TABLET", minSingle: "0.5", maxSingle: "1", maxDaily: "1" },
    ].map((r) => Object.freeze(r)),
  ),
});

/** Vendors for the opening stock (invented names, synthetic GSTINs). */
export const SEED_VENDORS = Object.freeze([
  Object.freeze({ name: "Doon Pharma Distributors", gstin: "05AAAAA0000A1Z5" }),
  Object.freeze({ name: "Himalaya Medico Traders", gstin: "05BBBBB1111B1Z6" }),
]);

/** Seeds the formulary and dose rule set v1 where they are not there. Returns { generics, items, ruleSet }. */
export async function seedPharmacy(prisma) {
  return withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    const idOf = new Map();
    let items = 0;
    for (const d of SEED_DRUGS) {
      const g = await tx.drugGeneric.upsert({ where: { name: d.name }, create: { name: d.name, allergyTerms: d.terms, highAlert: d.highAlert === true }, update: {}, select: { id: true } });
      idOf.set(d.name, g.id);
      for (const i of d.items) {
        const before = await tx.drugItem.findUnique({ where: { code: i.code }, select: { id: true, schedule: true } });
        if (before) continue;
        await tx.drugItem.create({
          data: {
            code: i.code,
            genericId: g.id,
            brandName: i.brand ?? null,
            form: i.form,
            strength: i.strength,
            doseUnit: i.doseUnit,
            defaultRoute: i.route,
            schedule: i.schedule ?? "NONE",
          },
        });
        items += 1;
      }
    }
    let ruleSet = false;
    const existing = await tx.doseRuleSet.findUnique({ where: { version: SEED_DOSE_RULE_SET_V1.version }, select: { id: true } });
    if (!existing) {
      const set = await tx.doseRuleSet.create({
        data: {
          version: SEED_DOSE_RULE_SET_V1.version,
          status: "PROVISIONAL",
          effectiveFrom: new Date(`${SEED_DOSE_RULE_SET_V1.effectiveFrom}T00:00:00Z`),
          note: SEED_DOSE_RULE_SET_V1.note,
        },
        select: { id: true },
      });
      await tx.doseRule.createMany({
        data: SEED_DOSE_RULE_SET_V1.rules.map((r) => ({
          ruleSetId: set.id,
          genericId: idOf.get(r.generic),
          route: r.route,
          doseUnit: r.doseUnit,
          minSingle: r.minSingle,
          maxSingle: r.maxSingle,
          maxDaily: r.maxDaily,
        })),
      });
      ruleSet = true;
    }
    // Slice 20: the interaction list, set 1 (five pairs, by generic name; the migration made the set, this adds its pairs once every generic is there).
    await tx.$queryRaw`SELECT drug_interaction_seed_v1() AS written`;
    // Slice 8 reference data: the one store (D1) and the vendors (D3), where they are not there.
    // Slice 29 (E1): each store sits on a unit (the migration made the units PHARMACY and MAIN-STORE and the stores MAIN and TRANSIT; the platform seed makes the OT unit).
    const unitOf = async (code) => (await tx.unit.findUniqueOrThrow({ where: { code }, select: { id: true } })).id;
    await tx.pharmacyStore.upsert({
      where: { code: "OPD_PHARMACY" },
      create: { code: "OPD_PHARMACY", name: "OPD Pharmacy", kind: "PHARMACY", unitId: await unitOf("PHARMACY") },
      update: {},
    });
    // Slice 22 (O2): the OT store, which consumables, implants and OT drugs are received into and used from.
    await tx.pharmacyStore.upsert({ where: { code: "OT" }, create: { code: "OT", name: "OT store", kind: "OT", unitId: await unitOf(OT_UNIT_CODE) }, update: {} });
    for (const v of SEED_VENDORS) await tx.vendor.upsert({ where: { name: v.name }, create: v, update: {} });
    return { generics: idOf.size, items, ruleSet };
  });
}

// Demo lab test definitions for his_dev (spec, Seed): one per seeded LAB service, as a PROVISIONAL set (illustrative
// ranges, not clinical advice; the pathologists approve real ones later, open item 1). Only the demo seed calls this
// (the lab has no screen for editing masters yet), as the system user like the other demo reference data.
// Adult ranges start at 18 years (6575 days: never before the 18th birthday), so a child's value shows "No range". Critical limits and delta rules
// sit on the parameters the spec names. Re-runs add nothing: a service that has a definition is kept.
import { hospitalDate } from "@his/shared/dates";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { defineLabTest } from "../features/masters/masters.service.js";

const ADULT = 6575;
const adult = (low, high, sex = "ANY") => ({ sex, ageMinDays: ADULT, ageMaxDays: null, low, high });
const num = (code, name, unit, decimals, ranges, extra = {}) => ({ code, name, unit, kind: "NUMERIC", decimals, ranges, ...extra });
const text = (code, name) => ({ code, name, unit: null, kind: "TEXT", decimals: 0, ranges: [] });

/** The definitions by service code (frozen data; tests read it). */
export const LAB_DEMO_DEFINITIONS = Object.freeze({
  "LAB-CBC": {
    container: "EDTA",
    needsPathologist: true,
    parameters: [
      num("HB", "Haemoglobin", "g/dL", 1, [adult("13.0", "17.0", "MALE"), adult("12.0", "15.5", "FEMALE"), { sex: "ANY", ageMinDays: 2190, ageMaxDays: ADULT, low: "11.5", high: "15.5" }], {
        critical: { low: "7.0", high: "20.0" },
        delta: { kind: "ABSOLUTE", threshold: "2.0", windowDays: 30 },
      }),
      num("TLC", "Total leucocyte count", "x10^3/uL", 1, [adult("4.0", "11.0")]),
      num("PLT", "Platelet count", "x10^3/uL", 0, [adult("150", "410")], { critical: { low: "20", high: "1000" } }),
    ],
  },
  "LAB-ESR": { container: "EDTA", needsPathologist: false, parameters: [num("ESR", "ESR, first hour", "mm/hr", 0, [adult("0", "15", "MALE"), adult("0", "20", "FEMALE")])] },
  "LAB-FBS": {
    container: "FLUORIDE",
    needsPathologist: false,
    parameters: [num("GLU", "Glucose, fasting", "mg/dL", 0, [adult("70", "99")], { critical: { low: "40", high: "500" }, delta: { kind: "PERCENT", threshold: "20", windowDays: 30 } })],
  },
  "LAB-PPBS": {
    container: "FLUORIDE",
    needsPathologist: false,
    parameters: [num("GLU", "Glucose, after a meal", "mg/dL", 0, [adult("70", "139")], { critical: { low: "40", high: "500" } })],
  },
  "LAB-HBA1C": { container: "EDTA", needsPathologist: false, parameters: [num("HBA1C", "Glycated haemoglobin", "%", 1, [adult("4.0", "5.6")])] },
  "LAB-LFT": {
    container: "PLAIN",
    needsPathologist: true,
    parameters: [
      num("BILT", "Bilirubin, total", "mg/dL", 1, [adult("0.2", "1.2")]),
      num("SGOT", "SGOT (AST)", "U/L", 0, [adult("0", "40")]),
      num("SGPT", "SGPT (ALT)", "U/L", 0, [adult("0", "41")]),
      num("ALP", "Alkaline phosphatase", "U/L", 0, [adult("44", "147")]),
      num("ALB", "Albumin", "g/dL", 1, [adult("3.5", "5.0")]),
    ],
  },
  "LAB-KFT": {
    container: "PLAIN",
    needsPathologist: true,
    parameters: [
      num("UREA", "Urea", "mg/dL", 0, [adult("15", "40")]),
      num("CREAT", "Creatinine", "mg/dL", 2, [adult("0.70", "1.30", "MALE"), adult("0.60", "1.10", "FEMALE")]),
      num("K", "Potassium", "mmol/L", 1, [adult("3.5", "5.1")], { critical: { low: "2.5", high: "6.5" } }),
      num("NA", "Sodium", "mmol/L", 0, [adult("135", "145")]),
    ],
  },
  "LAB-LIPID": {
    container: "PLAIN",
    needsPathologist: false,
    parameters: [
      num("CHOL", "Cholesterol, total", "mg/dL", 0, [adult(null, "200")]),
      num("TG", "Triglycerides", "mg/dL", 0, [adult(null, "150")]),
      num("HDL", "HDL cholesterol", "mg/dL", 0, [adult("40", null)]),
      num("LDL", "LDL cholesterol", "mg/dL", 0, [adult(null, "100")]),
    ],
  },
  "LAB-TSH": { container: "PLAIN", needsPathologist: false, parameters: [num("TSH", "Thyroid stimulating hormone", "mIU/L", 2, [adult("0.40", "4.00")])] },
  "LAB-URINE": {
    container: "URINE",
    needsPathologist: false,
    parameters: [text("COLOUR", "Colour"), text("APPEAR", "Appearance"), num("PH", "pH", null, 1, [adult("4.5", "8.0")]), num("SPGR", "Specific gravity", null, 3, [adult("1.005", "1.030")]), text("PROTEIN", "Protein"), text("GLUCOSE", "Glucose")],
  },
  "LAB-CRP": { container: "PLAIN", needsPathologist: false, parameters: [num("CRP", "C-reactive protein", "mg/L", 1, [adult("0", "5.0")])] },
  "LAB-MALARIA": { container: "EDTA", needsPathologist: false, parameters: [text("MPAG", "Malaria parasite antigen")] },
});

/** Writes the definitions that are missing. Returns { added, kept }. */
export async function seedLabMasters(prisma, { now = () => new Date() } = {}) {
  const effectiveFrom = hospitalDate(now());
  const codes = Object.keys(LAB_DEMO_DEFINITIONS);
  const services = await prisma.billableService.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } });
  if (services.length !== codes.length) throw new Error("seedLabMasters: the demo LAB services must be seeded first");
  const have = new Set((await prisma.$queryRaw`SELECT service_id::text AS id FROM lab_test_definition`).map((r) => r.id));
  let added = 0;
  await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    for (const s of services) {
      if (have.has(s.id)) continue;
      await defineLabTest(tx, { serviceId: s.id, effectiveFrom, ...LAB_DEMO_DEFINITIONS[s.code] });
      added += 1;
    }
  });
  return { added, kept: codes.length - added };
}

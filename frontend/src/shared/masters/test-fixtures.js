// Synthetic masters data for frontend tests: made-up names and numbers. Shapes are EXACTLY what the API
// answers (the header of shared/src/contracts/masters.js), not what a screen would find handy.
import { uuid } from "../../features/opd/test-fixtures.js";

export { uuid };
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const PHARMACIST_MASTERS = Object.freeze(["pharmacy.master.read", "pharmacy.master.propose"]);
export const SUPERINTENDENT_MASTERS = Object.freeze(["pharmacy.master.read", "pharmacy.master.approve", "lab.master.read", "radiology.master.read"]);
export const LAB_MASTERS = Object.freeze(["lab.master.read", "lab.master.propose"]);
export const RADIOLOGY_MASTERS = Object.freeze(["radiology.master.read", "radiology.master.propose"]);

export const PERSON = Object.freeze({ staffId: uuid("b1"), fullName: "Zq Proposer" });

/** One of a list row's waiting requests. */
export const pending = (over = {}) => ({
  requestId: uuid("a9"),
  op: "ITEM_CREATE",
  proposedBy: PERSON,
  proposedAt: "2026-12-17T04:30:00.000Z",
  note: null,
  summary: "Zq cetirizine 10 mg tablet",
  ...over,
});

export const GENERIC_ID = uuid("91");
export const ITEM_ID = uuid("92");
export const VENDOR_ID = uuid("93");

export const generic = (over = {}) => ({ id: GENERIC_ID, name: "Zq paracetamol", allergyTerms: ["paracetamol", "acetaminophen"], active: true, itemCount: 2, activeItemCount: 2, pending: [], ...over });
export const item = (over = {}) => ({
  id: ITEM_ID,
  code: "ZQ-PCM500",
  genericId: GENERIC_ID,
  genericName: "Zq paracetamol",
  brandName: "Zqcalpol",
  form: "TABLET",
  strength: "500 mg",
  doseUnit: "MG",
  defaultRoute: "ORAL",
  schedule: "NONE",
  inFormulary: true,
  active: true,
  pending: [],
  ...over,
});
export const vendor = (over = {}) => ({ id: VENDOR_ID, name: "Zq Medical Distributors", gstin: "05ABCDE1234F1Z5", active: true, pending: [], ...over });

export const rule = (over = {}) => ({ genericId: GENERIC_ID, genericName: "Zq paracetamol", route: "ORAL", doseUnit: "MG", minSingle: "250", maxSingle: "1000", maxDaily: "4000", ...over });
export const doseRuleSet = (over = {}) => ({
  version: 1,
  status: "PROVISIONAL",
  effectiveFrom: "2026-12-01",
  note: null,
  rules: [rule(), rule({ route: "IV", maxSingle: "1000", maxDaily: "4000" }), rule({ genericId: uuid("94"), genericName: "Zq cefixime", minSingle: "100", maxSingle: "400", maxDaily: "800" })],
  pending: [],
  ...over,
});

// ---- Laboratory
export const LAB_SERVICE_ID = uuid("a1");
export const LAB_DEFINITION_ID = uuid("a2");
export const labTest = (over = {}) => ({
  serviceId: LAB_SERVICE_ID,
  code: "ZQ-FBG",
  name: "Zq fasting glucose",
  state: "PROVISIONAL",
  container: "FLUORIDE",
  needsPathologist: false,
  version: 1,
  status: "PROVISIONAL",
  parameterCount: 1,
  pending: [],
  ...over,
});
export const labNotSetUp = (over = {}) => labTest({ serviceId: uuid("a3"), code: "ZQ-VITD", name: "Zq vitamin D", state: "NOT_SET_UP", container: null, needsPathologist: null, version: null, status: null, parameterCount: null, ...over });
export const labDefinition = (over = {}) => ({
  id: LAB_DEFINITION_ID,
  serviceId: LAB_SERVICE_ID,
  container: "FLUORIDE",
  needsPathologist: false,
  parameters: [{ code: "GLU", name: "Glucose", unit: "mg/dL", kind: "NUMERIC", decimals: 0, position: 1 }],
  currentSet: {
    version: 1,
    status: "PROVISIONAL",
    effectiveFrom: "2026-12-01",
    note: null,
    ranges: [{ parameterCode: "GLU", sex: "ANY", ageMinDays: 0, ageMaxDays: null, low: "70", high: "100" }],
    rules: [{ parameterCode: "GLU", criticalLow: "40", criticalHigh: "500", deltaKind: null, deltaThreshold: null, deltaWindowDays: null }],
  },
  versions: [{ version: 1, status: "PROVISIONAL", effectiveFrom: "2026-12-01" }],
  ...over,
});

// ---- Radiology
export const STUDY_SERVICE_ID = uuid("c1");
export const STUDY_DEFINITION_ID = uuid("c2");
export const studySetup = (over = {}) => ({
  serviceId: STUDY_SERVICE_ID,
  code: "ZQ-XCHEST",
  name: "Zq X-ray chest",
  state: "PROVISIONAL",
  modality: "XRAY",
  version: 1,
  status: "PROVISIONAL",
  slotMinutes: 10,
  usesContrast: false,
  pending: [],
  ...over,
});
export const studyNotSetUp = (over = {}) => studySetup({ serviceId: uuid("c3"), code: "ZQ-USABD", name: "Zq ultrasound abdomen", state: "NOT_SET_UP", modality: null, version: null, status: null, slotMinutes: null, usesContrast: null, ...over });
export const studyDefinition = (over = {}) => ({
  id: STUDY_DEFINITION_ID,
  serviceId: STUDY_SERVICE_ID,
  modality: "XRAY",
  currentVersion: {
    version: 1,
    status: "PROVISIONAL",
    effectiveFrom: "2026-12-01",
    slotMinutes: 10,
    usesContrast: false,
    preparation: "Remove metal objects",
    templateTechnique: "PA view of the chest.",
    templateFindings: "Lungs are clear.\nHeart size is normal.",
    templateImpression: "No acute abnormality.",
    note: null,
  },
  versions: [{ version: 1, status: "PROVISIONAL", effectiveFrom: "2026-12-01" }],
  ...over,
});

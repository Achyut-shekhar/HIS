// Fixtures for the upkeep tests: answers in the exact shapes of shared/src/contracts/facilities.js (each is parsed with its schema by the tests, so a fixture
// that drifts from the contract fails). Names carry a Zq marker so a test can prove none reaches an address.
export const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;

export const UNIT = Object.freeze({ id: uuid("f1"), name: "Zq ICU" });
export const assetRef = (over = {}) => ({ id: uuid("a1"), code: "BME-00001", name: "Zq Ventilator", kind: "BIOMEDICAL", category: "VENTILATOR", status: "IN_SERVICE", ...over });
export const assetSummary = (over = {}) => ({
  ...assetRef(),
  make: "Zq Make",
  model: null,
  serialNumber: null,
  unit: UNIT,
  place: "Bed 4",
  criticality: "LIFE_SUPPORT",
  pmDueOn: "2027-01-10",
  calibrationDueOn: null,
  flags: [],
  ...over,
});
export const youCanAsset = (over = {}) => ({ edit: true, retire: true, manageContracts: true, linkMachine: true, recordPm: true, recordCalibration: true, logBreakdown: true, backInService: true, ...over });

export const breakdown = (over = {}) => ({
  id: uuid("b1"),
  asset: { ...assetRef(), unit: UNIT },
  status: "OPEN",
  startedAt: "2026-12-23T04:00:00.000Z",
  expectedBackAt: null,
  repairedAt: null,
  description: "Zq Does not power on",
  actionTaken: null,
  doneByKind: null,
  doneBy: null,
  request: null,
  downtimeMinutes: 125,
  version: 1,
  youCan: { edit: true, backInService: true },
  ...over,
});

export const assetDetail = (over = {}) => ({
  ...assetSummary(),
  version: 1,
  commissionedOn: "2024-01-31",
  pmEveryMonths: 6,
  calibrationEveryMonths: 12,
  lastPmOn: "2026-07-10",
  calibrationValidUntil: "2027-06-30",
  retired: null,
  currentContract: null,
  contracts: [],
  pmHistory: [{ id: uuid("c1"), doneOn: "2026-07-10", doneByKind: "VENDOR", doneBy: "Zq Vendor", notes: "Zq checked all", result: "OK", recordedAt: "2026-07-10T05:00:00.000Z" }],
  calibrations: [{ id: uuid("c2"), doneOn: "2026-06-30", agency: "Zq Agency", certificateNo: "ZQ-77", result: "PASS", validUntil: "2027-06-30", recordedAt: "2026-06-30T05:00:00.000Z" }],
  openBreakdown: null,
  breakdowns: [],
  requests: [],
  requestsLast30Days: 0,
  radiologyMachine: null,
  youCan: youCanAsset(),
  ...over,
});

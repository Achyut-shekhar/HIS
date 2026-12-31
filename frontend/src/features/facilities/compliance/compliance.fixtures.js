// Fixtures for the licence and duty tests: answers in the exact shapes of shared/src/contracts/facilities-compliance.js (each is parsed with its schema by the
// tests, so a fixture that drifts from the contract fails). Names carry a Zq marker so a test can prove none reaches an address.
export const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;

export const UNIT = Object.freeze({ id: uuid("f1"), name: "Zq ICU" });
export const OWNER = Object.freeze({ id: uuid("c1"), fullName: "Zq Owner", employeeNo: "EMP-9001" });
export const OTHER_OWNER = Object.freeze({ id: uuid("c2"), fullName: "Zq Other", employeeNo: "EMP-9002" });
export const ASSET = Object.freeze({ id: uuid("a1"), code: "FAC-00001", name: "Zq Lift", kind: "FACILITY", category: "LIFT", status: "IN_SERVICE" });
export const LOOKUPS = Object.freeze({ owners: [OWNER, OTHER_OWNER], units: [UNIT] });

export const term = (over = {}) => ({
  id: uuid("t1"),
  licenceNumber: "Zq-LIC-1",
  validFrom: "2026-01-01",
  validUntil: "2027-01-31",
  noExpiryReason: null,
  filedAt: "Admin office, cabinet 2",
  recordedAt: "2026-01-02T04:00:00.000Z",
  recordedBy: OWNER,
  current: true,
  ...over,
});

export const licenceSummary = (over = {}) => ({
  id: uuid("l1"),
  kind: "FIRE_SAFETY",
  name: "Zq Fire NOC",
  authority: "Zq Fire Service",
  unit: null,
  asset: null,
  owner: OWNER,
  state: "ACTIVE",
  leadDays: 90,
  currentTerm: term(),
  lastTerm: null,
  standing: "CURRENT",
  flags: ["RENEWAL_DUE"],
  daysToExpiry: 39,
  daysExpired: null,
  hasOpenRenewal: false,
  surrenderedAt: null,
  version: 1,
  ...over,
});

export const YOU_CAN_LICENCE = Object.freeze({ edit: true, changeOwner: true, startRenewal: true, recordTerm: true, abandonRenewal: false, surrender: true });
export const licenceDetail = (over = {}) => ({
  ...licenceSummary(),
  terms: [term()],
  renewals: [],
  alerts: [],
  surrenderReason: null,
  surrenderedBy: null,
  youCan: { ...YOU_CAN_LICENCE },
  ...over,
});

export const dutySummary = (over = {}) => ({
  id: uuid("d1"),
  name: "Zq Fire drill",
  kind: "DRILL",
  unit: null,
  asset: null,
  owner: OWNER,
  leadDays: 30,
  frequencyMonths: 6,
  mode: "FROM_DONE",
  firstDueOn: "2026-06-30",
  dueOn: "2026-12-20",
  complete: false,
  active: true,
  flags: ["OVERDUE"],
  daysOverdue: 3,
  lastDoneOn: "2026-06-20",
  version: 1,
  ...over,
});
export const dutyDetail = (over = {}) => ({
  ...dutySummary(),
  history: [
    { id: uuid("h1"), doneOn: "2026-06-20", reference: "Zq-CERT-7", note: null, filedAt: "Admin office", recordedAt: "2026-06-20T05:00:00.000Z", recordedBy: OWNER, dueOnBefore: "2026-06-30", dueOnAfter: "2026-12-20" },
  ],
  alerts: [],
  deactivatedReason: null,
  youCan: { edit: true, changeOwner: true, recordDone: true, deactivate: true },
  ...over,
});

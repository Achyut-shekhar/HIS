// Fixtures for the cleaning tests: answers in the exact shapes of shared/src/contracts/facilities-compliance.js (each is parsed with its schema by the tests, so a
// fixture that drifts from the contract fails). Names carry a Zq marker so a test can prove none reaches an address.
export const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;

export const UNIT = Object.freeze({ id: uuid("f1"), name: "Zq ICU" });
export const UNIT_2 = Object.freeze({ id: uuid("f2"), name: "Zq Medical ward" });
export const areaRef = (over = {}) => ({ id: uuid("a1"), name: "Zq Patient bays", riskLevel: "HIGH", unit: UNIT, ...over });
export const staff = (tail = "s1", fullName = "Zq Rana") => ({ id: uuid(tail), fullName, employeeNo: "EMP-9001" });

export const round = (over = {}) => ({
  id: uuid("r1"),
  kind: "ROUTINE",
  state: "DUE",
  area: areaRef(),
  roundOn: "2026-12-23",
  dueAt: "2026-12-23T04:30:00.000Z",
  windowMinutes: 60,
  opensAt: "2026-12-23T04:00:00.000Z",
  windowEndsAt: "2026-12-23T05:30:00.000Z",
  late: false,
  slotId: uuid("sl1"),
  doneAt: null,
  doneBy: null,
  doneNote: null,
  inspectedAt: null,
  inspectedBy: null,
  inspectionReason: null,
  cancelledAt: null,
  cancelledBy: null,
  cancelReason: null,
  requestedBy: null,
  requestedAt: null,
  urgency: null,
  requestReason: null,
  redoOfId: null,
  redoRoundId: null,
  youCan: { done: false, inspect: false, cancel: false },
  ...over,
});

export const slot = (over = {}) => ({ id: uuid("sl1"), areaId: uuid("a1"), timeOfDay: "06:00", kind: "ROUTINE", weekdayMask: 127, windowMinutes: 60, active: true, version: 1, ...over });
export const areaDetail = (over = {}) => ({ id: uuid("a1"), unit: UNIT, name: "Zq Patient bays", riskLevel: "HIGH", active: true, version: 1, slots: [slot()], activeSlotCount: 1, ...over });

export const counts = (over = {}) => ({ due: 0, onTime: 0, late: 0, missed: 0, open: 0, cancelled: 0, inspected: 0, inspectionsFailed: 0, ...over });

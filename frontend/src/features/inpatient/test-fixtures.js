// Synthetic inpatient data for frontend tests: made-up names, shaped as the API answers (the header comment of
// shared/src/contracts/inpatient.js). Request bodies the screens send are checked against the shared schemas by the
// tests (`accepted`), so a screen that sends what the server refuses fails here.
import { PATIENT_ID, UHID, uuid } from "../opd/test-fixtures.js";

export { PATIENT_ID, UHID, uuid };
export const ADMISSION_ID = uuid("c1");
export const UNIT_ID = uuid("51");
export const UNIT2_ID = uuid("52");
export const BED_ID = uuid("b1");
export const CONSULTANT = Object.freeze({ staffId: uuid("a1"), fullName: "Dr Zqone Kxw" });
export const PAT = Object.freeze({ id: PATIENT_ID, uhid: UHID, fullName: "Qwertyu Asdfghj", sex: "FEMALE", ageText: "40 y", ageYears: 40, isUnknown: false });
export const bedRef = (over = {}) => ({ id: BED_ID, code: "MW-01", unitId: UNIT_ID, unitName: "Medical ward", bedClass: "GENERAL", className: "General", ...over });

export function admission(over = {}) {
  return {
    id: ADMISSION_ID,
    admissionNo: "IP-2627-000001",
    version: 3,
    status: "STARTED",
    patient: PAT,
    encounterId: uuid("e1"),
    admissionRequestId: uuid("a9"),
    department: { id: uuid("d1"), name: "Medicine" },
    consultant: CONSULTANT,
    payer: { kind: "CASH" },
    isEmergency: false,
    requestedWardType: "GENERAL",
    urgency: "ROUTINE",
    startedAt: "2026-12-18T04:00:00.000Z",
    allottedAt: null,
    wardArrivedAt: null,
    cancelledAt: null,
    cancelReason: null,
    dayOfStay: null,
    bed: null,
    isMlc: false,
    hasAllergy: false,
    deposit: { status: "SHORT", minimumPaise: 500000, depositedPaise: 200000, shortByPaise: 300000, waiver: null },
    estimate: null,
    consent: null,
    consents: [],
    reservation: null,
    wristband: { printedCount: 0, lastPrintedAt: null },
    transfer: null,
    canAllot: false,
    blockers: ["CONSENT_REQUIRED", "DEPOSIT_SHORT"],
    youCan: { manage: true, receive: false, requestTransfer: false },
    ...over,
  };
}

export const consent = (over = {}) => ({
  id: uuid("c9"),
  kind: "GENERAL",
  formNo: "F-1001",
  signer: { kind: "PATIENT", name: null, relationship: null, phone: null },
  language: "ENGLISH",
  signedAt: "2026-12-18T04:30:00.000Z",
  recordedAt: "2026-12-18T04:35:00.000Z",
  recordedBy: { staffId: uuid("a5"), fullName: "Manoj Desk" },
  voided: null,
  ...over,
});

export const estimate = () => ({
  id: uuid("e5"),
  versionNo: 1,
  bedClass: "GENERAL",
  className: "General",
  expectedDays: 3,
  priceListId: uuid("f1"),
  priceListName: "Cash",
  lines: [
    { serviceId: uuid("a7"), serviceCode: "ACC-GEN", serviceName: "General ward bed", kind: "ROOM", quantity: 3, unitPricePaise: 150000, lineTotalPaise: 450000, priced: true },
    { serviceId: uuid("a8"), serviceCode: "ACC-X", serviceName: "Dressing set", kind: "EXTRA", quantity: 1, unitPricePaise: null, lineTotalPaise: null, priced: false },
  ],
  totalPaise: 450000,
  createdAt: "2026-12-18T04:10:00.000Z",
  createdBy: { staffId: uuid("a5"), fullName: "Manoj Desk" },
});

export function tile(over = {}) {
  return {
    id: BED_ID,
    code: "MW-01",
    bedClass: "GENERAL",
    className: "General",
    state: "VACANT_CLEAN",
    stateSince: "2026-12-18T03:00:00.000Z",
    version: 2,
    available: true,
    reservation: null,
    occupant: null,
    blockedReason: null,
    allottable: null,
    ...over,
  };
}

export const board = (beds, over = {}) => ({
  body: {
    now: "2026-12-18T05:00:00.000Z",
    refreshSeconds: 20,
    wards: [
      {
        unitId: UNIT_ID,
        name: "Medical ward",
        summary: { total: beds.length, occupied: beds.filter((b) => b.state === "OCCUPIED").length, available: beds.filter((b) => b.state === "VACANT_CLEAN").length, toClean: 0, cleaning: 0, blocked: 0, reserved: 0 },
        beds,
      },
    ],
    ...over,
  },
});

export const transferRow = (over = {}) => ({
  id: uuid("d7"),
  admissionId: ADMISSION_ID,
  admissionNo: "IP-2627-000001",
  status: "REQUESTED",
  version: 1,
  patient: PAT,
  fromBed: bedRef({ id: uuid("b2"), code: "MW-02" }),
  requestedWardType: "PRIVATE",
  requestedUnit: null,
  reason: "Needs isolation",
  urgency: "URGENT",
  requestedBy: CONSULTANT,
  requestedAt: "2026-12-18T04:00:00.000Z",
  waitingMinutes: 45,
  heldBed: null,
  bedHeldAt: null,
  doneAt: null,
  cancelReason: null,
  ...over,
});

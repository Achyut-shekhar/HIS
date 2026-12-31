// Synthetic data and a strict fake API for the asset tests (slice 32, assets builder). Every answer is parsed with the shared answer schema
// (shared/src/contracts/facilities.js), so a fixture the contract would not send fails the test; every route the fake answers must be one of the header's
// exact paths, and a call to anything else fails the test.
import { expect } from "vitest";
import { assetAnswer, assetsAnswer, contractAnswer, lookupsAnswer, machineOptionsAnswer, vendorPickerAnswer } from "@his/shared/contracts/facilities";
import { mockApi } from "../../../test/render.jsx";

export const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;
export const ICU = { id: uuid("a01"), name: "Zq ICU" };
export const WARD = { id: uuid("a02"), name: "Zq Ward B" };
export const staffRef = (n, fullName) => ({ id: uuid(`5a${n}`), fullName, employeeNo: `EMP-${9000 + n}` });

export const contractOf = (over = {}) => ({
  id: uuid("c01"),
  kind: "AMC",
  vendor: { id: null, name: "Zq Care Services" },
  contractNumber: "AMC-77",
  startsOn: "2026-01-01",
  endsOn: "2026-12-31",
  notes: null,
  current: true,
  version: 1,
  ...over,
});
export const summaryOf = (over = {}) => ({
  id: uuid("b01"),
  code: "BME-90001",
  kind: "BIOMEDICAL",
  name: "Zq Ventilator",
  category: "VENTILATOR",
  make: "Zq Make",
  model: "V5",
  serialNumber: "SN-1",
  unit: ICU,
  place: "Bay 2",
  criticality: "LIFE_SUPPORT",
  status: "IN_SERVICE",
  pmDueOn: "2027-01-10",
  calibrationDueOn: null,
  flags: [],
  ...over,
});
export const requestOf = (over = {}) => ({
  id: uuid("e01"),
  number: "MR-2627-000001",
  state: "ASSIGNED",
  priority: "HIGH",
  suggestedPriority: "NORMAL",
  category: "BIOMEDICAL",
  unit: ICU,
  place: "Bay 2",
  description: "Zq alarm keeps sounding",
  asset: null,
  raisedAt: "2026-12-20T04:30:00.000Z",
  raisedBy: staffRef(1, "Zq Anita Rawat"),
  assignee: null,
  assignedAt: null,
  doneAt: null,
  closedAt: null,
  overdue: [],
  escalated: [],
  repeatFault: false,
  waitingForParts: false,
  reopenCount: 0,
  closedWithoutSignOff: false,
  hasPhoto: false,
  ...over,
});
export const detailOf = (over = {}) => ({
  ...summaryOf(),
  version: 3,
  commissionedOn: "2025-06-01",
  pmEveryMonths: 6,
  calibrationEveryMonths: 12,
  lastPmOn: "2026-07-10",
  calibrationValidUntil: null,
  retired: null,
  currentContract: contractOf(),
  contracts: [contractOf()],
  pmHistory: [],
  calibrations: [],
  openBreakdown: null,
  breakdowns: [],
  requests: [],
  requestsLast30Days: 0,
  radiologyMachine: null,
  youCan: { edit: true, retire: true, manageContracts: true, linkMachine: true, recordPm: false, recordCalibration: false, logBreakdown: false, backInService: false },
  ...over,
});

const ok = (schema, body, status = 200) => ({ status, body: schema.parse(body) });
export const answers = {
  assets: (assets, nextCursor = null) => ok(assetsAnswer, { assets, nextCursor }),
  asset: (asset, status = 200) => ok(assetAnswer, { asset }, status),
  contract: (contract, status = 200) => ok(contractAnswer, { contract }, status),
  lookups: () => ok(lookupsAnswer, { units: [ICU, WARD].map((u) => ({ ...u, code: "U", kind: "WARD" })), technicians: [] }),
  machines: (machines) => ok(machineOptionsAnswer, { machines }),
  vendors: (vendors) => ok(vendorPickerAnswer, { vendors }),
};

const ID = "[0-9a-f-]{36}";
const KNOWN = [
  /^GET \/auth\/me$/,
  /^GET \/facilities\/lookups$/,
  /^POST \/facilities\/lookups\/vendors$/,
  /^POST \/facilities\/assets$/,
  /^POST \/facilities\/assets\/search$/,
  new RegExp(`^GET /facilities/assets/${ID}$`),
  new RegExp(`^PATCH /facilities/assets/${ID}$`),
  new RegExp(`^POST /facilities/assets/${ID}/retire$`),
  new RegExp(`^GET /facilities/assets/${ID}/machine-options$`),
  new RegExp(`^PUT /facilities/assets/${ID}/radiology-machine$`),
  new RegExp(`^POST /facilities/assets/${ID}/contracts$`),
  new RegExp(`^PATCH /facilities/contracts/${ID}$`),
];
// The menu polls the two count endpoints on every screen once a facilities place shows.
KNOWN.push(/^GET \/facilities\/(upkeep|requests)\/counts$/);
const isKnownRoute = (key) => KNOWN.some((re) => re.test(key));

export function strictApi(routes) {
  for (const key of Object.keys(routes)) expect(isKnownRoute(key), `${key} is not a route of the contract header`).toBe(true);
  const api = mockApi(routes);
  return {
    ...api,
    check: () => {
      for (const c of api.calls) if (c.path !== "/auth/csrf") expect(isKnownRoute(`${c.method} ${c.path}`), `unexpected call ${c.method} ${c.path}`).toBe(true);
    },
  };
}

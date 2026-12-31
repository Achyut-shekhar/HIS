// Synthetic patients for frontend tests: made-up letter strings and numbers,
// never real people. Shapes are the API's PatientSummary and PatientDetail.
import { makeUhid } from "@his/shared/uhid";

let n = 0;
const nextInt = (max) => {
  n = (n * 1103515245 + 12345 + 7) % 2147483648;
  return n % max;
};

/** A fixed-format v4 UUID ending in `tail` (hex). */
export const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;

export function summary(overrides = {}) {
  return {
    id: uuid(1),
    uhid: makeUhid(nextInt),
    status: "ACTIVE",
    mergedInto: null,
    fullName: "Qwertyu Asdfghj",
    sex: "FEMALE",
    birthDate: "1986-12-14",
    birthDateEstimated: true,
    relative: { relation: "HUSBAND", name: "Zxcvbnm Poiuytr" },
    mobileLast4: "4321",
    cityOrVillage: "Mnbvcx",
    pinCode: "248001",
    ...overrides,
  };
}

export function detail(overrides = {}) {
  const base = summary(overrides);
  return {
    ...base,
    mobile: base.mobileLast4 ? `912345${base.mobileLast4}` : null,
    relativePhone: null,
    email: null,
    addressLine: "12 Lkjhgf Marg",
    identifiers: [],
    version: 0,
    registeredAt: "2026-12-13T05:00:00.000Z",
    registeredBy: { displayName: "Test Clerk" },
    ...overrides,
  };
}

export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

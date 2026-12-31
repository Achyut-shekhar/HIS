// Synthetic billing data for frontend tests: made-up services, lists and
// amounts. Shapes are the API's (spec section 4, Shapes).
import { me } from "../../test/render.jsx";

/** A fixed-format v4 UUID ending in `tail` (hex digits). */
export const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const READ = "billing.tariff.read";
export const TARIFF_PROPOSE = "billing.tariff.propose";
export const TARIFF_APPROVE = "billing.tariff.approve";
export const CATALOGUE_PROPOSE = "billing.catalogue.propose";
export const CATALOGUE_APPROVE = "billing.catalogue.approve";
export const EXECUTIVE = Object.freeze([READ, TARIFF_PROPOSE, CATALOGUE_PROPOSE]);
export const HEAD = Object.freeze([READ, TARIFF_APPROVE, CATALOGUE_APPROVE]);
export const CASHIER = Object.freeze(["patients.patient.read", READ]);

/** GET /auth/me for `grants`: [code, "all" | [unit ids]]. */
export function meWith(grants, opts) {
  const reply = me([], opts);
  reply.body.permissions = grants.map(([code, units]) => ({ code, units }));
  return reply;
}

export const CASH = Object.freeze({ id: uuid("c1"), code: "CASH", name: "Cash", payerType: "CASH", fallbackToCash: false, active: true });
export const CORP = Object.freeze({ id: uuid("c2"), code: "ZQ-CORP", name: "Zqcorp panel", payerType: "CORPORATE", fallbackToCash: false, active: true });
export const TPA = Object.freeze({ id: uuid("c3"), code: "ZQ-TPA", name: "Zqtpa panel", payerType: "TPA", fallbackToCash: true, active: true });
export const PRICE_LISTS = Object.freeze([CASH, CORP, TPA]);

export function service(overrides = {}) {
  return {
    id: uuid("5e1"),
    code: "ZQ-LAB",
    name: "Zqlab blood count",
    category: "INVESTIGATION",
    department: null,
    doctorPricing: false,
    active: true,
    ...overrides,
  };
}

export const LAB = Object.freeze(service());
export const CONS = Object.freeze(service({ id: uuid("5e2"), code: "ZQ-CONS", name: "Zqcons consultation", category: "CONSULTATION", doctorPricing: true }));
export const XRAY = Object.freeze(service({ id: uuid("5e3"), code: "ZQ-XRAY", name: "Zqxray chest", department: { id: uuid("d1"), code: "RADIOLOGY", name: "Radiology" } }));

export const DEPARTMENTS = Object.freeze([
  { id: uuid("d1"), code: "RADIOLOGY", name: "Radiology" },
  { id: uuid("d2"), code: "LABORATORY", name: "Laboratory" },
]);

/** GET /billing/services?q= reply: the services, each with a cash price today. */
export function servicesPage(services, { nextCursor = null, cash = {} } = {}) {
  return { status: 200, body: { data: services.map((s) => ({ ...s, cashTodayPaise: cash[s.code] ?? null })), nextCursor } };
}

/** An ApprovalSummary. */
export function approvalSummary(overrides = {}) {
  return {
    id: uuid("a1"),
    kind: "billing.tariff_change",
    title: "Tariff change",
    summary: "From 2026-12-15: 1 line (1 set) on CASH; form",
    status: "PENDING",
    requestedAt: "2026-12-14T04:30:00.000Z",
    requestedBy: { id: uuid("e1"), displayName: "Zqexec Billing" },
    decidedAt: null,
    decidedBy: null,
    decisionNote: null,
    mine: false,
    canDecide: true,
    blockedBy: null,
    ...overrides,
  };
}

/** A LinePreview. */
export function linePreview(overrides = {}) {
  return {
    line: 1,
    row: null,
    priceList: { id: CASH.id, code: "CASH", name: "Cash" },
    service: { id: LAB.id, code: LAB.code, name: LAB.name },
    doctor: null,
    action: "SET",
    amountPaise: 125050,
    oldAmountPaise: 100000,
    flags: [],
    ...overrides,
  };
}

export const HASH = "ab".repeat(32);

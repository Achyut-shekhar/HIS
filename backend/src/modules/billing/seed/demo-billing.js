// Demo billing data for his_dev: the catalogue (30 synthetic services and 2
// panels), opening prices, two requests left waiting, and the OPD's free
// follow-up and unpriced consultation, so the catalogue, price, inbox,
// approval and OPD screens have something to show. Only the demo
// seed (src/demo-seed.js) calls this, after assertDemoDatabase, seedPlatform
// and the demo logins (seedDemoStaff).
//
// Everything goes through the real maker-checker path, never a direct
// insert (the triggers refuse one anyway: HIS05, HIS06):
// - each change is parsed with the API's contract, then written by the maker
//   service's inner function (createCatalogueChange, createTariffChange), in
//   the seed's own withTx as amit.thapa, holding the billing.tariff
//   lock, as the API does once the Idempotency-Key is claimed;
// - it is approved through the engine's decide() as sunita.pant, with
//   the payload hash stored when it was requested, on a private approvals
//   instance holding both billing kinds;
// - each time an actor is about to act, the seed confirms what the routes
//   and the engine would: a working login, linked to its demo staff record,
//   holding the permissions hospital-wide (live grants, read as
//   authentication reads them). The approver's mayApprove comes from those
//   grants (actorFromAuth), and the engine and the CHECK
//   approval_request_maker_checker refuse the maker as approver whatever
//   this file does.
// Prices start today: the database refuses a past date.
//
// Eight stages, one change each, recognised by its maker and its fixed note:
//   1. catalogue       30 services and 2 panels          approved
//   2. prices          71 opening prices from today      approved
//   3. pendingPrices   5 cash prices from today + 30     left PENDING
//   4. pendingService  one new service                   left PENDING
//   5. opdServices     2 OPD consultations               approved
//   6. opdPrices       the free follow-up's 3 prices (0) approved
//   7. orderServices   2 tests for OPD orders            approved
//   8. orderPrices     the free dressing's 3 prices (0)  approved
// Stages 5 and 6 came with the OPD visit (slice 3) and 7 and 8 with OPD orders
// (slice 5); being last, a re-run on an older his_dev adds just them.
// Re-runs add nothing: a stage whose change exists is never proposed again
// (checked under the billing.tariff lock, so two seeds cannot both propose
// it). A stage to be approved that an interrupted run left PENDING is
// approved on the next run; one that someone rejected or withdrew in the app
// stops the seed with a message, because the later stages need it.
// A tariff stage left PENDING past its effective date can never be approved
// (effective_date_passed), so a re-run renews it: withdrawn as
// amit.thapa (only the requester withdraws) with RENEWAL_NOTE, then
// proposed again with the same note, from today (opening prices, then
// approved) or today + 30 (the waiting revision, so the demo inbox keeps a
// request that can be approved). A request the seed withdrew this way no
// longer stands for its stage; one withdrawn in the app still does.
import { catalogueChangeRequest, tariffChangeRequest } from "@his/shared/contracts/billing";
import { addDays, addMonths, hospitalDate } from "@his/shared/dates";
import { actorFromAuth, createApprovals } from "#platform/approvals/index.js";
import { userAccessProblem } from "#platform/auth/auth.policy.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fromDbDate } from "#platform/db/dates.js";
import { lockByName } from "#platform/db/locks.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import { DEMO_STAFF } from "#platform/seed/demo-staff.js";
import { BILLING_LIMITS } from "../billing.limits.js";
import { catalogueChangeKind } from "../features/catalogue-changes/catalogue-change.kind.js";
import { CATALOGUE_CHANGE_KIND, createCatalogueChange } from "../features/catalogue-changes/catalogue-changes.service.js";
import { tariffChangeKind } from "../features/tariff-changes/tariff-change.kind.js";
import { BILLING_LOCK, BILLING_LOCK_TIMEOUT, createTariffChange, TARIFF_CHANGE_KIND } from "../features/tariff-changes/tariff-changes.service.js";
import {
  DEMO_CORPORATE,
  DEMO_INSURER,
  DEMO_TPA,
  DEMO_BILLING_DEPARTMENTS,
  DEMO_DISCONTINUED,
  DEMO_DOCTOR_PRICE,
  DEMO_EXTRA_PANELS,
  DEMO_EXTRA_PRICES,
  DEMO_ORTHO_SERVICES,
  DEMO_ORTHOPAEDICS,
  DEMO_REJECTED_REVISION,
  DEMO_SCHEDULED_REVISION,
  DEMO_OPD_PRICES,
  DEMO_OPD_SERVICES,
  DEMO_ORDER_PRICES,
  DEMO_ORDER_SERVICES,
  DEMO_PANELS,
  DEMO_PENDING_SERVICE,
  DEMO_PRICE_REVISION,
  DEMO_REVISION_AFTER_DAYS,
  DEMO_SERVICES,
  demoPaise,
} from "./synthetic-services.js";

const demoLogin = (username) => {
  const s = DEMO_STAFF.find((x) => x.username === username);
  if (!s) throw new Error(`demo-staff.js has no demo login ${username}`); // a bug: the two lists are written together
  return Object.freeze({ username: s.username, employeeNo: s.employeeNo });
};
/** The maker of every demo change, and the second person who approves them. */
export const DEMO_BILLING_MAKER = demoLogin("amit.thapa");
export const DEMO_BILLING_APPROVER = demoLogin("sunita.pant");

/** What the routes require of a maker (both kinds), and what the engine requires of an approver: all hospital-wide. */
export const MAKER_PERMISSIONS = Object.freeze(["billing.tariff.read", "billing.tariff.propose", "billing.catalogue.propose"]);
export const APPROVER_PERMISSIONS = Object.freeze([tariffChangeKind.approvePermission, catalogueChangeKind.approvePermission]);

const KIND = Object.freeze({ catalogue: CATALOGUE_CHANGE_KIND, tariff: TARIFF_CHANGE_KIND });

// ---- The eight requests, as a form would send them (parsed with the API's contracts before use).

/** 2 panels, then the 30 services. */
export function demoCatalogueBody() {
  return {
    note: DEMO_BILLING_STAGES[0].note,
    lines: [
      ...DEMO_PANELS.map((p) => ({ op: "PRICE_LIST_CREATE", code: p.code, name: p.name, payerType: p.payerType, fallbackToCash: p.fallbackToCash })),
      ...DEMO_SERVICES.map((s) => ({
        op: "SERVICE_CREATE",
        code: s.code,
        name: s.name,
        category: s.category,
        departmentCode: s.departmentCode,
        doctorPricing: s.doctorPricing,
      })),
    ],
  };
}

/** Every cash price, then each panel's, then the demo doctor's own price; all from `today`. */
export function demoOpeningPricesBody(today) {
  const set = (priceListCode, serviceCode, amountPaise, doctorEmployeeNo = null) => ({ priceListCode, serviceCode, doctorEmployeeNo, action: "SET", amountPaise });
  const lines = [];
  for (const list of ["CASH", ...DEMO_PANELS.map((p) => p.code)]) {
    for (const s of DEMO_SERVICES) if (s.prices[list] !== null) lines.push(set(list, s.code, s.prices[list]));
  }
  lines.push(set("CASH", DEMO_DOCTOR_PRICE.serviceCode, DEMO_DOCTOR_PRICE.amountPaise, DEMO_DOCTOR_PRICE.doctorEmployeeNo));
  return { effectiveFrom: today, reason: "NEW_SERVICE", note: DEMO_BILLING_STAGES[1].note, lines };
}

/** The revision left waiting: 5 cash prices from today + 30. */
export function demoRevisionBody(today) {
  return {
    effectiveFrom: addDays(today, DEMO_REVISION_AFTER_DAYS),
    reason: "REVISION",
    note: DEMO_BILLING_STAGES[2].note,
    lines: DEMO_PRICE_REVISION.map((r) => ({ priceListCode: "CASH", serviceCode: r.serviceCode, doctorEmployeeNo: null, action: "SET", amountPaise: r.amountPaise })),
  };
}

/** The catalogue change left waiting: one new service. */
export function demoPendingServiceBody() {
  return { note: DEMO_BILLING_STAGES[3].note, lines: [{ op: "SERVICE_CREATE", ...DEMO_PENDING_SERVICE }] };
}

/** The two OPD consultations (see synthetic-services.js). */
export function demoOpdServicesBody() {
  return { note: DEMO_BILLING_STAGES[4].note, lines: DEMO_OPD_SERVICES.map((s) => ({ op: "SERVICE_CREATE", ...s })) };
}

/** The free follow-up at 0 on cash and both panels, from `today`. */
export function demoOpdPricesBody(today) {
  return {
    effectiveFrom: today,
    reason: "NEW_SERVICE",
    note: DEMO_BILLING_STAGES[5].note,
    lines: DEMO_OPD_PRICES.map((p) => ({ priceListCode: p.priceListCode, serviceCode: p.serviceCode, doctorEmployeeNo: null, action: "SET", amountPaise: p.amountPaise })),
  };
}

/** The two tests for OPD orders (see synthetic-services.js). */
export function demoOrderServicesBody() {
  return { note: DEMO_BILLING_STAGES[6].note, lines: DEMO_ORDER_SERVICES.map((s) => ({ op: "SERVICE_CREATE", ...s })) };
}

/** The free dressing at 0 on cash and both panels, from `today`. */
export function demoOrderPricesBody(today) {
  return {
    effectiveFrom: today,
    reason: "NEW_SERVICE",
    note: DEMO_BILLING_STAGES[7].note,
    lines: DEMO_ORDER_PRICES.map((p) => ({ priceListCode: p.priceListCode, serviceCode: p.serviceCode, doctorEmployeeNo: null, action: "SET", amountPaise: p.amountPaise })),
  };
}

/** Parses `body` with the API's contract, or throws naming the fields only (never the values). */
function parsed(contract, body, what) {
  const out = contract.safeParse(body);
  if (!out.success) {
    const fields = [...new Set(out.error.issues.map((x) => x.path.join(".")))].join(", ");
    throw new Error(`The demo ${what} does not pass the API's contract (${fields})`);
  }
  return out.data;
}

/**
 * The stages, in order. `note` marks the stage's change (with its maker);
 * `approve` says whether the seed approves it; `propose(tx, ctx)` writes it.
 */
export const DEMO_BILLING_STAGES = Object.freeze([
  Object.freeze({
    key: "catalogue",
    what: "catalogue",
    kind: KIND.catalogue,
    note: "Opening catalogue: 30 services and 2 panels",
    approve: true,
    propose: (tx, { approvals, today }) => {
      const body = parsed(catalogueChangeRequest, demoCatalogueBody(), "catalogue");
      return createCatalogueChange(tx, { approvals, note: body.note, inputs: body.lines, today });
    },
  }),
  Object.freeze({
    key: "prices",
    what: "opening prices",
    kind: KIND.tariff,
    note: "Opening prices",
    approve: true,
    propose: (tx, { approvals, today, now }) => {
      const body = parsed(tariffChangeRequest, demoOpeningPricesBody(today), "opening prices");
      return createTariffChange(tx, { approvals, effectiveFrom: body.effectiveFrom, reason: body.reason, note: body.note, inputs: body.lines, today, now });
    },
  }),
  Object.freeze({
    key: "pendingPrices",
    what: "price revision",
    kind: KIND.tariff,
    note: "Revised lab prices",
    approve: false,
    propose: (tx, { approvals, today, now }) => {
      const body = parsed(tariffChangeRequest, demoRevisionBody(today), "price revision");
      return createTariffChange(tx, { approvals, effectiveFrom: body.effectiveFrom, reason: body.reason, note: body.note, inputs: body.lines, today, now });
    },
  }),
  Object.freeze({
    key: "pendingService",
    what: "new service",
    kind: KIND.catalogue,
    note: "New test: Vitamin D (25-hydroxy)",
    approve: false,
    propose: (tx, { approvals, today }) => {
      const body = parsed(catalogueChangeRequest, demoPendingServiceBody(), "new service");
      return createCatalogueChange(tx, { approvals, note: body.note, inputs: body.lines, today });
    },
  }),
  Object.freeze({
    key: "opdServices",
    what: "OPD consultations",
    kind: KIND.catalogue,
    note: "OPD: free follow-up visit, and a new consultation to be priced",
    approve: true,
    propose: (tx, { approvals, today }) => {
      const body = parsed(catalogueChangeRequest, demoOpdServicesBody(), "OPD consultations");
      return createCatalogueChange(tx, { approvals, note: body.note, inputs: body.lines, today });
    },
  }),
  Object.freeze({
    key: "opdPrices",
    what: "free follow-up prices",
    kind: KIND.tariff,
    note: "OPD: free follow-up at ₹0 on every price list",
    approve: true,
    propose: (tx, { approvals, today, now }) => {
      const body = parsed(tariffChangeRequest, demoOpdPricesBody(today), "free follow-up prices");
      return createTariffChange(tx, { approvals, effectiveFrom: body.effectiveFrom, reason: body.reason, note: body.note, inputs: body.lines, today, now });
    },
  }),
  Object.freeze({
    key: "orderServices",
    what: "tests for OPD orders",
    kind: KIND.catalogue,
    note: "OPD orders: free minor dressing, and a special stain to be priced",
    approve: true,
    propose: (tx, { approvals, today }) => {
      const body = parsed(catalogueChangeRequest, demoOrderServicesBody(), "tests for OPD orders");
      return createCatalogueChange(tx, { approvals, note: body.note, inputs: body.lines, today });
    },
  }),
  Object.freeze({
    key: "orderPrices",
    what: "free dressing prices",
    kind: KIND.tariff,
    note: "OPD orders: free minor dressing at ₹0 on every price list",
    approve: true,
    propose: (tx, { approvals, today, now }) => {
      const body = parsed(tariffChangeRequest, demoOrderPricesBody(today), "free dressing prices");
      return createTariffChange(tx, { approvals, effectiveFrom: body.effectiveFrom, reason: body.reason, note: body.note, inputs: body.lines, today, now });
    },
  }),
]);

// ---- Actors

/** The id of the demo login `who`, which must be linked to its demo staff record (seedDemoStaff makes both). */
async function demoUserId(db, who) {
  const user = await db.user.findUnique({ where: { username: who.username }, select: { id: true, staff: { select: { employeeNo: true } } } });
  if (!user || user.staff?.employeeNo !== who.employeeNo) {
    throw new Error(`The demo login ${who.username} of ${who.employeeNo} is missing: the demo logins are seeded first`);
  }
  return user.id;
}

/**
 * The engine's actor for the demo login `who` (id `userId`), once it is
 * confirmed to be a working login that holds every code in `codes`
 * hospital-wide at `at`. Throws naming the login and the codes it lacks.
 */
async function confirmedActor(db, who, userId, codes, at) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { kind: true, status: true, accessEndsAt: true, staffId: true, staff: { select: { status: true } } },
  });
  // The hash is tested for presence only, never read.
  const hasPassword = (await db.user.count({ where: { id: userId, passwordHash: { not: null } } })) === 1;
  if (userAccessProblem({ ...user, passwordHash: hasPassword ? "set" : null }, at) !== null) {
    throw new Error(`The demo login ${who.username} cannot log in, so the seed does not act as it`);
  }
  // The grants that count, as authentication counts them (a clinical role only with a current registration).
  const permissions = buildPermissions(await loadGrantsInEffect(db, { userId, staffId: user.staffId }, at));
  const missing = codes.filter((code) => permissions.get(code)?.all !== true);
  if (missing.length > 0) throw new Error(`The demo login ${who.username} does not hold ${missing.join(", ")} hospital-wide`);
  return actorFromAuth({ userId, sessionId: null, permissions });
}

// ---- Stages

/** A refusal from the billing code as a seed message: the problem code and line codes, never a value. Other errors pass unchanged. */
function refused(what, err) {
  if (!(err instanceof HttpProblem)) return err;
  const lines = err.extra?.errors ?? err.extra?.lines ?? [];
  const detail = lines.map((l) => `line ${l.line} ${l.code}`).join(", ");
  return new Error(`The demo ${what} was refused: ${err.code}${detail ? ` (${detail})` : ""}`, { cause: err });
}

/** The note amit.thapa withdraws a stage left waiting past its date with; such a request no longer stands for its stage. */
export const RENEWAL_NOTE = "Start date passed; proposed again with a new date";

/**
 * The approval request of the stage's change made by `makerId` (the first,
 * skipping those the seed withdrew to renew them), or null: { id, status,
 * payloadHash, effectiveFrom } (YYYY-MM-DD for a tariff change, null for a
 * catalogue change). Not "the latest": changes made in one transaction share
 * a created_at.
 */
async function findStageRequest(tx, stage, makerId) {
  const where = { createdById: makerId, note: stage.note };
  const orderBy = [{ createdAt: "asc" }, { id: "asc" }];
  const changes =
    stage.kind === KIND.tariff
      ? await tx.tariffChange.findMany({ where, select: { id: true, effectiveFrom: true }, orderBy })
      : await tx.catalogueChange.findMany({ where, select: { id: true }, orderBy });
  if (changes.length === 0) return null;
  const requests = await tx.approvalRequest.findMany({
    where: { kind: stage.kind, subjectId: { in: changes.map((c) => c.id) } },
    select: { id: true, subjectId: true, status: true, payloadHash: true, decisionNote: true },
  });
  const bySubject = new Map(requests.map((r) => [r.subjectId, r]));
  for (const change of changes) {
    const r = bySubject.get(change.id);
    if (!r) throw new Error(`The demo ${stage.what} has no approval request`); // both are written in one transaction: a bug
    if (r.status === "WITHDRAWN" && r.decisionNote === RENEWAL_NOTE) continue; // renewed by a run
    return { id: r.id, status: r.status, payloadHash: r.payloadHash, effectiveFrom: change.effectiveFrom ? fromDbDate(change.effectiveFrom) : null };
  }
  return null;
}

/** Whether `request` (findStageRequest) is a tariff change left waiting past its date: it can never be approved. */
const pastItsDate = (request, today) => request.status === "PENDING" && request.effectiveFrom !== null && request.effectiveFrom < today;

/**
 * The stage's request, found or proposed now, in one transaction under the
 * billing.tariff lock (so two seeds never both propose it): { id, status,
 * payloadHash, effectiveFrom, proposed }.
 */
async function findOrPropose(prisma, stage, { approvals, makerId, approverId, today, now }) {
  try {
    return await withTx(
      prisma,
      { userId: makerId },
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('lock_timeout', ${BILLING_LOCK_TIMEOUT}, true)`;
        await lockByName(tx, BILLING_LOCK);
        const found = await findStageRequest(tx, stage, makerId);
        if (found) return { ...found, proposed: false };
        // Both people are confirmed before anything is written, so a refusal leaves no half-done stage.
        await confirmedActor(tx, DEMO_BILLING_MAKER, makerId, MAKER_PERMISSIONS, now);
        if (stage.approve || stage.reject) await confirmedActor(tx, DEMO_BILLING_APPROVER, approverId, APPROVER_PERMISSIONS, now);
        const created = await stage.propose(tx, { approvals, today, now });
        const row = await tx.approvalRequest.findUniqueOrThrow({ where: { id: created.approvalRequestId }, select: { id: true, status: true, payloadHash: true } });
        return { ...row, effectiveFrom: null, proposed: true };
      },
      { timeoutMs: BILLING_LIMITS.bulkTxTimeoutMs },
    );
  } catch (err) {
    throw refused(stage.what, err);
  }
}

/**
 * Runs one stage. Returns { key, outcome, status, result }: outcome
 * "created" (proposed now, and approved now when the stage is approved),
 * "renewed" (an earlier run's change left waiting past its date, withdrawn
 * and proposed again now, and approved now when the stage is approved),
 * "approved" (an earlier run's PENDING change approved now) or "kept"
 * (already there; nothing written); result is what apply returned, or null.
 */
async function runStage(prisma, stage, ctx) {
  const { approvals, makerId, approverId, today, now } = ctx;
  let request = await findOrPropose(prisma, stage, ctx);
  let renewed = false;
  if (pastItsDate(request, today)) {
    // Withdrawn outside the locked transaction: decide opens its own and takes the same lock.
    try {
      const maker = await confirmedActor(prisma, DEMO_BILLING_MAKER, makerId, MAKER_PERMISSIONS, now);
      await approvals.decide({ prisma, actor: maker, id: request.id, action: "withdraw", note: RENEWAL_NOTE, now });
    } catch (err) {
      throw refused(stage.what, err);
    }
    request = await findOrPropose(prisma, stage, ctx);
    renewed = request.proposed; // false only if another seed renewed it first
  }

  if (stage.approve && request.status === "PENDING") {
    let decided;
    try {
      const actor = await confirmedActor(prisma, DEMO_BILLING_APPROVER, approverId, APPROVER_PERMISSIONS, now);
      decided = await approvals.decide({ prisma, actor, id: request.id, action: "approve", expectedPayloadHash: request.payloadHash, now });
    } catch (err) {
      throw refused(stage.what, err);
    }
    return { key: stage.key, outcome: renewed ? "renewed" : request.proposed ? "created" : "approved", status: decided.request.status, result: decided.result };
  }
  if (stage.reject && request.status === "PENDING") {
    // The head rejects it with the reason the executive reads under "My requests".
    try {
      const actor = await confirmedActor(prisma, DEMO_BILLING_APPROVER, approverId, APPROVER_PERMISSIONS, now);
      const decided = await approvals.decide({ prisma, actor, id: request.id, action: "reject", note: stage.reject, now });
      return { key: stage.key, outcome: request.proposed ? "created" : "approved", status: decided.request.status, result: null };
    } catch (err) {
      throw refused(stage.what, err);
    }
  }
  if (stage.reject && request.status !== "REJECTED") {
    throw new Error(`The demo ${stage.what} was ${request.status.toLowerCase()} in the app, so the demo billing data cannot be completed`);
  }
  if (stage.approve && request.status !== "APPROVED") {
    throw new Error(`The demo ${stage.what} was ${request.status.toLowerCase()} in the app, so the demo billing data cannot be completed`);
  }
  return { key: stage.key, outcome: renewed ? "renewed" : request.proposed ? "created" : "kept", status: request.status, result: null };
}

/**
 * Seeds the demo billing data (see the top of this file). `now` is the
 * clock; one reading gives the instant and the hospital date for every
 * stage. Returns { added, stages: { catalogue, prices, pendingPrices,
 * pendingService, opdServices, opdPrices, orderServices, orderPrices } (each "created" | "renewed" |
 * "approved" | "kept"), servicesCreated, panelsCreated, pricesCreated (summed
 * over the approved stages), pendingCreated (requests left waiting that this
 * run proposed, renewed ones included), renewed }.
 */
export async function seedDemoBilling(prisma, { now = () => new Date() } = {}) {
  const at = now();
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) throw new TypeError("seedDemoBilling: now() must return a Date");
  const today = hospitalDate(at);

  // A private engine: the seed is not the API, and the API's registry is frozen.
  const approvals = createApprovals();
  approvals.registerKind(tariffChangeKind);
  approvals.registerKind(catalogueChangeKind);

  // Each actor is confirmed (confirmedActor) only when it has to act: a re-run
  // that finds every stage done needs nothing of either.
  const makerId = await demoUserId(prisma, DEMO_BILLING_MAKER);
  const approverId = await demoUserId(prisma, DEMO_BILLING_APPROVER);

  // Platform data, not billing: departments the services point at.
  await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    for (const d of DEMO_BILLING_DEPARTMENTS) {
      await tx.department.upsert({ where: { code: d.code }, create: d, update: {}, select: { id: true } });
    }
  });

  const results = [];
  for (const stage of DEMO_BILLING_STAGES) {
    results.push(await runStage(prisma, stage, { approvals, makerId, approverId, today, now: at }));
  }
  const sum = (kind, field) => results.reduce((n, r) => n + (DEMO_BILLING_STAGES.find((s) => s.key === r.key).kind === kind ? (r.result?.[field] ?? 0) : 0), 0);
  return Object.freeze({
    added: results.some((r) => r.outcome !== "kept"),
    stages: Object.freeze(Object.fromEntries(results.map((r) => [r.key, r.outcome]))),
    servicesCreated: sum(KIND.catalogue, "servicesCreated"),
    panelsCreated: sum(KIND.catalogue, "panelsCreated"),
    pricesCreated: sum(KIND.tariff, "created"),
    pendingCreated: results.filter((r) => (r.outcome === "created" || r.outcome === "renewed") && r.status === "PENDING").length,
    renewed: results.filter((r) => r.outcome === "renewed").length,
  });
}

// ---- A price added late (slice 10b): a ninth change, run by the demo seed after the OPD seeds, so the visits it made for
// the unpriced evening consultation already hold charge exceptions that can now be priced (Charge exceptions > Price now).
// The special stain stays unpriced: that exception cannot be priced yet.

/** The evening clinic's price, for the demo doctor, from today. */
export const DEMO_LATE_PRICE = Object.freeze({ serviceCode: "CONS-EVENING", doctorEmployeeNo: "EMP-1003", amountPaise: demoPaise("600") });

const LATE_PRICE_STAGE = Object.freeze({
  key: "latePrice",
  what: "late price for the evening consultation",
  kind: KIND.tariff,
  note: "Evening clinic consultation priced for Dr Anil Joshi",
  approve: true,
  propose: (tx, { approvals, today, now }) => {
    const body = parsed(
      tariffChangeRequest,
      {
        effectiveFrom: today,
        reason: "NEW_SERVICE",
        note: LATE_PRICE_STAGE.note,
        lines: [{ priceListCode: "CASH", serviceCode: DEMO_LATE_PRICE.serviceCode, doctorEmployeeNo: DEMO_LATE_PRICE.doctorEmployeeNo, action: "SET", amountPaise: DEMO_LATE_PRICE.amountPaise }],
      },
      "late price",
    );
    return createTariffChange(tx, { approvals, effectiveFrom: body.effectiveFrom, reason: body.reason, note: body.note, inputs: body.lines, today, now });
  },
});

/** Runs the late-price change (proposed and approved once; a re-run keeps it). Returns "created" | "approved" | "kept". */
export async function seedDemoLatePrice(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const approvals = createApprovals();
  approvals.registerKind(tariffChangeKind);
  approvals.registerKind(catalogueChangeKind);
  const makerId = await demoUserId(prisma, DEMO_BILLING_MAKER);
  const approverId = await demoUserId(prisma, DEMO_BILLING_APPROVER);
  const result = await runStage(prisma, LATE_PRICE_STAGE, { approvals, makerId, approverId, today, now: at });
  return result.outcome;
}

// ---- A contrast study for radiology (slice 12): the catalogue entry and the cash price of "CT abdomen with contrast", each one
// change through the same maker-checker path (amit.thapa proposes, sunita.pant approves). Run by the demo seed before the radiology cases.

/** The service the radiology seed defines as a contrast study. */
export const DEMO_CONTRAST_SERVICE = Object.freeze({ code: "RAD-CT-ABD-C", name: "CT abdomen with contrast", category: "INVESTIGATION", departmentCode: "RADIOLOGY", doctorPricing: false });
const CONTRAST_STAGES = Object.freeze([
  Object.freeze({
    key: "contrastService",
    what: "contrast CT service",
    kind: KIND.catalogue,
    note: "Radiology: CT abdomen with contrast",
    approve: true,
    propose: (tx, { approvals, today }) => {
      const body = parsed(catalogueChangeRequest, { note: CONTRAST_STAGES[0].note, lines: [{ op: "SERVICE_CREATE", ...DEMO_CONTRAST_SERVICE }] }, "contrast CT service");
      return createCatalogueChange(tx, { approvals, note: body.note, inputs: body.lines, today });
    },
  }),
  Object.freeze({
    key: "contrastPrice",
    what: "contrast CT price",
    kind: KIND.tariff,
    note: "Radiology: CT abdomen with contrast priced",
    approve: true,
    propose: (tx, { approvals, today, now }) => {
      const lines = [["CASH", "4500"], [DEMO_TPA, "4200"], [DEMO_CORPORATE, "4000"]].map(([priceListCode, rupees]) => ({ priceListCode, serviceCode: DEMO_CONTRAST_SERVICE.code, doctorEmployeeNo: null, action: "SET", amountPaise: demoPaise(rupees) }));
      const body = parsed(tariffChangeRequest, { effectiveFrom: today, reason: "NEW_SERVICE", note: CONTRAST_STAGES[1].note, lines }, "contrast CT price");
      return createTariffChange(tx, { approvals, effectiveFrom: body.effectiveFrom, reason: body.reason, note: body.note, inputs: body.lines, today, now });
    },
  }),
]);

/** Adds the contrast CT service and its prices (a re-run keeps them). Returns the outcome of each stage: "created" | "approved" | "kept". */
export async function seedDemoContrastService(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const approvals = createApprovals();
  approvals.registerKind(tariffChangeKind);
  approvals.registerKind(catalogueChangeKind);
  const makerId = await demoUserId(prisma, DEMO_BILLING_MAKER);
  const approverId = await demoUserId(prisma, DEMO_BILLING_APPROVER);
  const outcomes = [];
  for (const stage of CONTRAST_STAGES) outcomes.push((await runStage(prisma, stage, { approvals, makerId, approverId, today, now: at })).outcome);
  return outcomes;
}

// ---- A new laboratory test that is not set up yet (slice 13): the catalogue entry of "Ferritin", through the same maker-checker
// path. The laboratory's test setup then proposes its definition (lab.test_setup_change), which waits for the pathologist, so the
// order form shows it greyed. (LAB-VITD above stays a waiting catalogue request: its service does not exist yet.)

/** The service the lab's waiting DEFINITION_CREATE is about. */
export const DEMO_SETUP_SERVICE = Object.freeze({ code: "LAB-FERRITIN", name: "Ferritin", category: "INVESTIGATION", departmentCode: "LABORATORY", doctorPricing: false });
const SETUP_SERVICE_STAGE = Object.freeze({
  key: "setupService",
  what: "lab test to set up",
  kind: KIND.catalogue,
  note: "Laboratory: Ferritin",
  approve: true,
  propose: (tx, { approvals, today }) => {
    const body = parsed(catalogueChangeRequest, { note: SETUP_SERVICE_STAGE.note, lines: [{ op: "SERVICE_CREATE", ...DEMO_SETUP_SERVICE }] }, "lab test to set up");
    return createCatalogueChange(tx, { approvals, note: body.note, inputs: body.lines, today });
  },
});

/** Adds the Ferritin service (a re-run keeps it). Returns "created" | "approved" | "kept". */
export async function seedDemoSetupService(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const approvals = createApprovals();
  approvals.registerKind(tariffChangeKind);
  approvals.registerKind(catalogueChangeKind);
  const makerId = await demoUserId(prisma, DEMO_BILLING_MAKER);
  const approverId = await demoUserId(prisma, DEMO_BILLING_APPROVER);
  return (await runStage(prisma, SETUP_SERVICE_STAGE, { approvals, makerId, approverId, today, now: at })).outcome;
}

// ---- The emergency consultation's department (slice 14). A his_dev seeded before slice 14 holds CONS-EMERG under MEDICINE, as
// the opening catalogue named it then, and a re-run keeps a service that exists. The emergency desk prices a case only with the
// CONS-EMERG of the emergency unit's department, so on such a his_dev the seed moves it there: one SERVICE_UPDATE through the
// same maker-checker path, keeping the service's other values as they are. A his_dev seeded since then has it there already and
// gets no change (an update that changes nothing is refused anyway: no_change).

const EMERGENCY_CONSULTATION = DEMO_SERVICES.find((s) => s.code === "CONS-EMERG");

/** CONS-EMERG as it is now: { name, category, doctorPricing, departmentCode }, or null. */
async function emergencyConsultationNow(db) {
  const row = await db.billableService.findUnique({
    where: { code: EMERGENCY_CONSULTATION.code },
    select: { name: true, category: true, doctorPricing: true, department: { select: { code: true } } },
  });
  return row && { name: row.name, category: row.category, doctorPricing: row.doctorPricing, departmentCode: row.department?.code ?? null };
}

const EMERGENCY_MOVE_STAGE = Object.freeze({
  key: "emergencyConsultation",
  what: "emergency consultation move",
  kind: KIND.catalogue,
  note: "Emergency consultation moved to the emergency department",
  approve: true,
  propose: async (tx, { approvals, today }) => {
    const current = await emergencyConsultationNow(tx);
    const line = { op: "SERVICE_UPDATE", code: EMERGENCY_CONSULTATION.code, name: current.name, category: current.category, departmentCode: EMERGENCY_CONSULTATION.departmentCode, doctorPricing: current.doctorPricing };
    const body = parsed(catalogueChangeRequest, { note: EMERGENCY_MOVE_STAGE.note, lines: [line] }, "emergency consultation move");
    return createCatalogueChange(tx, { approvals, note: body.note, inputs: body.lines, today });
  },
});

/**
 * Moves CONS-EMERG to the emergency department when an older run left it in another one. Returns "kept" (already there: nothing
 * written), "created" (moved now) or "approved" (an interrupted run's move approved now).
 */
export async function seedDemoEmergencyConsultation(prisma, { now = () => new Date() } = {}) {
  const before = await emergencyConsultationNow(prisma);
  if (!before) throw new Error("The demo emergency consultation is missing: the demo catalogue comes first");
  if (before.departmentCode === EMERGENCY_CONSULTATION.departmentCode) return "kept";
  const at = now();
  const today = hospitalDate(at);
  const approvals = createApprovals();
  approvals.registerKind(tariffChangeKind);
  approvals.registerKind(catalogueChangeKind);
  const makerId = await demoUserId(prisma, DEMO_BILLING_MAKER);
  const approverId = await demoUserId(prisma, DEMO_BILLING_APPROVER);
  const { outcome } = await runStage(prisma, EMERGENCY_MOVE_STAGE, { approvals, makerId, approverId, today, now: at });
  // The seed's move is found by its note: if someone moved the service away again in the app, the seed does not repeat it.
  if ((await emergencyConsultationNow(prisma)).departmentCode !== EMERGENCY_CONSULTATION.departmentCode) {
    throw new Error("The emergency consultation (CONS-EMERG) was moved out of the emergency department in the app after the seed moved it there: move it back in Billing, then run the seed again");
  }
  return outcome;
}

// ---- The extras (run by the demo seed after the doctors exist): the other two panel types, an Orthopaedics clinic and the
// Billing 1 cases of the workflows document, each one change through the same maker-checker path as the stages above.
//   9. extraCatalogue    2 panels, 2 Orthopaedics consultations, the Widal test      approved
//  10. extraPrices       their prices from today                                      approved
//  11. scheduledRevision 3 cash prices from the first day of next month               approved  (a service's "Scheduled")
//  12. scheduledWidal    the Widal test's cash price from the same day                approved
//  13. cancelledWidal    that price ended before it started (voided)                  approved  (its "History")
//  14. discontinued      the Widal test deactivated                                   approved
//  15. rejectedRevision  general consultation to Rs 900                               REJECTED with a reason

/** The first day of next month: the date a scheduled price starts, always after today. */
export const firstOfNextMonth = (today) => `${addMonths(today, 1).slice(0, 8)}01`;

const tariffLine = (priceListCode, serviceCode, amountPaise) => ({
  priceListCode,
  serviceCode,
  doctorEmployeeNo: null,
  action: amountPaise === null ? "END" : "SET",
  amountPaise,
});
const tariffStage = ({ key, what, note, reason, effectiveFrom, lines, approve = true, reject = null }) =>
  Object.freeze({
    key,
    what,
    kind: KIND.tariff,
    note,
    approve,
    reject,
    propose: (tx, { approvals, today, now }) => {
      const body = parsed(tariffChangeRequest, { effectiveFrom: effectiveFrom(today), reason, note, lines: lines(today) }, what);
      return createTariffChange(tx, { approvals, effectiveFrom: body.effectiveFrom, reason: body.reason, note: body.note, inputs: body.lines, today, now });
    },
  });
const catalogueStage = ({ key, what, note, lines }) =>
  Object.freeze({
    key,
    what,
    kind: KIND.catalogue,
    note,
    approve: true,
    propose: (tx, { approvals, today }) => {
      const body = parsed(catalogueChangeRequest, { note, lines }, what);
      return createCatalogueChange(tx, { approvals, note: body.note, inputs: body.lines, today });
    },
  });
const serviceCreate = ({ code, name, category, departmentCode, doctorPricing }) => ({ op: "SERVICE_CREATE", code, name, category, departmentCode, doctorPricing });

export const DEMO_BILLING_EXTRA_STAGES = Object.freeze([
  catalogueStage({
    key: "extraCatalogue",
    what: "extra catalogue",
    note: "New panels (insurer and state scheme), Orthopaedics clinic and the Widal test",
    lines: [
      ...DEMO_EXTRA_PANELS.map((p) => ({ op: "PRICE_LIST_CREATE", code: p.code, name: p.name, payerType: p.payerType, fallbackToCash: p.fallbackToCash })),
      ...DEMO_ORTHO_SERVICES.map(serviceCreate),
      serviceCreate(DEMO_DISCONTINUED),
    ],
  }),
  tariffStage({
    key: "extraPrices",
    what: "extra prices",
    note: "Prices for the new panels and the Orthopaedics clinic",
    reason: "PANEL_AGREEMENT",
    effectiveFrom: (today) => today,
    lines: () => DEMO_EXTRA_PRICES.map((p) => tariffLine(p.priceListCode, p.serviceCode, p.amountPaise)),
  }),
  tariffStage({
    key: "scheduledRevision",
    what: "scheduled revision",
    note: "Scheduled revision of X-ray, ultrasound and ECG prices",
    reason: "REVISION",
    effectiveFrom: firstOfNextMonth,
    lines: () => DEMO_SCHEDULED_REVISION.map((r) => tariffLine("CASH", r.serviceCode, r.amountPaise)),
  }),
  tariffStage({
    key: "scheduledWidal",
    what: "Widal test price",
    note: "Widal test price, from next month",
    reason: "NEW_SERVICE",
    effectiveFrom: firstOfNextMonth,
    lines: () => [tariffLine("CASH", DEMO_DISCONTINUED.code, DEMO_DISCONTINUED.cashPaise)],
  }),
  tariffStage({
    key: "cancelledWidal",
    what: "cancelled Widal test price",
    note: "Widal test price withdrawn before it started",
    reason: "CORRECTION",
    effectiveFrom: firstOfNextMonth,
    lines: () => [tariffLine("CASH", DEMO_DISCONTINUED.code, null)],
  }),
  catalogueStage({
    key: "discontinued",
    what: "discontinued service",
    note: "Widal test no longer offered",
    lines: [{ op: "SERVICE_DEACTIVATE", code: DEMO_DISCONTINUED.code }],
  }),
  tariffStage({
    key: "rejectedRevision",
    what: "rejected revision",
    note: "General consultation to ₹900",
    reason: "REVISION",
    effectiveFrom: (today) => addDays(today, 15),
    lines: () => [tariffLine("CASH", DEMO_REJECTED_REVISION.serviceCode, DEMO_REJECTED_REVISION.amountPaise)],
    approve: false,
    reject: DEMO_REJECTED_REVISION.reason,
  }),
]);

/**
 * Runs the extras (one change each; a re-run keeps what is there). Returns
 * { added, stages: { key: "created" | "approved" | "kept" } }.
 */
export async function seedDemoBillingExtras(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const approvals = createApprovals();
  approvals.registerKind(tariffChangeKind);
  approvals.registerKind(catalogueChangeKind);
  const makerId = await demoUserId(prisma, DEMO_BILLING_MAKER);
  const approverId = await demoUserId(prisma, DEMO_BILLING_APPROVER);
  // Platform data, not billing: the department the new services point at.
  await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) =>
    tx.department.upsert({ where: { code: DEMO_ORTHOPAEDICS.code }, create: DEMO_ORTHOPAEDICS, update: {}, select: { id: true } }),
  );
  const results = [];
  for (const stage of DEMO_BILLING_EXTRA_STAGES) {
    results.push(await runStage(prisma, stage, { approvals, makerId, approverId, today, now: at }));
  }
  return Object.freeze({
    added: results.some((r) => r.outcome !== "kept"),
    stages: Object.freeze(Object.fromEntries(results.map((r) => [r.key, r.outcome]))),
  });
}

// ---- The room rates of the inpatient wards (slice 16): the high-dependency and intensive-care accommodation services, and the room
// rate of every bed class on the corporate panel and of the two new classes on cash and the TPA, each one change through the same
// maker-checker path (amit.thapa proposes, sunita.pant approves). Run by the inpatient demo seed before the bed classes are made.
// (BED-GENERAL, BED-SEMI and BED-PRIVATE are in the opening catalogue with cash and TPA prices.) Rates here are synthetic.

/** The two accommodation services the inpatient wards add. */
export const DEMO_ROOM_SERVICES = Object.freeze([
  Object.freeze({ code: "BED-HDU", name: "High dependency unit bed", category: "ACCOMMODATION", departmentCode: null, doctorPricing: false }),
  Object.freeze({ code: "BED-ICU", name: "Intensive care unit bed", category: "ACCOMMODATION", departmentCode: null, doctorPricing: false }),
]);
const ROOM_STAGES = Object.freeze([
  Object.freeze({
    key: "roomServices",
    what: "room services",
    kind: KIND.catalogue,
    note: "Inpatient: HDU and ICU bed services",
    approve: true,
    propose: (tx, { approvals, today }) => {
      const body = parsed(catalogueChangeRequest, { note: ROOM_STAGES[0].note, lines: DEMO_ROOM_SERVICES.map((s) => ({ op: "SERVICE_CREATE", ...s })) }, "room services");
      return createCatalogueChange(tx, { approvals, note: body.note, inputs: body.lines, today });
    },
  }),
  Object.freeze({
    key: "roomPrices",
    what: "room prices",
    kind: KIND.tariff,
    note: "Inpatient: room rates of every bed class",
    approve: true,
    propose: (tx, { approvals, today, now }) => {
      const rows = [
        ["BED-HDU", "8000", "7500", "7000"],
        ["BED-ICU", "12000", "11000", "10500"],
        ["BED-GENERAL", null, null, "1350"],
        ["BED-SEMI", null, null, "2700"],
        ["BED-PRIVATE", null, null, "4200"],
      ];
      const lines = [];
      for (const [code, cash, tpa, corp] of rows) {
        for (const [list, rupees] of [["CASH", cash], [DEMO_TPA, tpa], [DEMO_CORPORATE, corp]]) {
          if (rupees !== null) lines.push({ priceListCode: list, serviceCode: code, doctorEmployeeNo: null, action: "SET", amountPaise: demoPaise(rupees) });
        }
      }
      const body = parsed(tariffChangeRequest, { effectiveFrom: today, reason: "NEW_SERVICE", note: ROOM_STAGES[1].note, lines }, "room prices");
      return createTariffChange(tx, { approvals, effectiveFrom: body.effectiveFrom, reason: body.reason, note: body.note, inputs: body.lines, today, now });
    },
  }),
]);

/** Adds the room services and prices (a re-run keeps them). Returns the outcome of each stage: "created" | "approved" | "kept". */
export async function seedDemoRoomServices(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const approvals = createApprovals();
  approvals.registerKind(tariffChangeKind);
  approvals.registerKind(catalogueChangeKind);
  const makerId = await demoUserId(prisma, DEMO_BILLING_MAKER);
  const approverId = await demoUserId(prisma, DEMO_BILLING_APPROVER);
  const outcomes = [];
  for (const stage of ROOM_STAGES) outcomes.push((await runStage(prisma, stage, { approvals, makerId, approverId, today, now: at })).outcome);
  return outcomes;
}

// ---- The operation theatre's services (slice 22, O2.4): the procedures the demo cases book, the anaesthesia by type and the OT time (per started
// 30 minutes), with their prices on the CASH and the TPA lists, each one change through the same maker-checker path (amit.thapa proposes, sunita.pant
// approves). The procedure codes start OT-PROC- (the booking form lists those); the anaesthesia and time codes are the ones the case close charges.
// Rates here are synthetic. Run by the demo seed before the OT cases.

export const DEMO_OT_SERVICES = Object.freeze(
  [
    ["OT-PROC-ORIF-FEMUR", "Open reduction and internal fixation, femur", "85000", "78000"],
    ["OT-PROC-IMPLANT-REMOVAL", "Implant removal", "30000", "28000"],
    ["OT-PROC-DEBRIDEMENT", "Wound debridement", "12000", "11000"],
    ["OT-ANAES-GA", "Anaesthesia, general", "6000", "5500"],
    ["OT-ANAES-SPINAL", "Anaesthesia, spinal or epidural", "4500", "4200"],
    ["OT-ANAES-REGIONAL", "Anaesthesia, regional block", "3500", "3200"],
    ["OT-ANAES-LOCAL", "Anaesthesia, local", "800", "700"],
    ["OT-ANAES-SEDATION", "Anaesthesia, sedation", "2500", "2300"],
    ["OT-TIME-30", "Operation theatre time, per started 30 minutes", "1500", "1400"],
  ].map(([code, name, cash, tpa]) => Object.freeze({ code, name, cash, tpa })),
);
const OT_STAGES = Object.freeze([
  catalogueStage({
    key: "otServices",
    what: "OT services",
    note: "Operation theatre: procedures, anaesthesia and OT time",
    lines: DEMO_OT_SERVICES.map((s) => serviceCreate({ code: s.code, name: s.name, category: "PROCEDURE", departmentCode: null, doctorPricing: false })),
  }),
  tariffStage({
    key: "otPrices",
    what: "OT prices",
    note: "Operation theatre: prices on the cash and the TPA lists",
    reason: "NEW_SERVICE",
    effectiveFrom: (today) => today,
    lines: () => DEMO_OT_SERVICES.flatMap((s) => [tariffLine("CASH", s.code, demoPaise(s.cash)), tariffLine(DEMO_TPA, s.code, demoPaise(s.tpa))]),
  }),
]);

/** Adds the OT services and prices (a re-run keeps them). Returns the outcome of each stage: "created" | "approved" | "kept". */
export async function seedDemoOtServices(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const approvals = createApprovals();
  approvals.registerKind(tariffChangeKind);
  approvals.registerKind(catalogueChangeKind);
  const makerId = await demoUserId(prisma, DEMO_BILLING_MAKER);
  const approverId = await demoUserId(prisma, DEMO_BILLING_APPROVER);
  const outcomes = [];
  for (const stage of OT_STAGES) outcomes.push((await runStage(prisma, stage, { approvals, makerId, approverId, today, now: at })).outcome);
  return outcomes;
}

// ---- The insurer's procedure prices (slice 27): the opening prices left the procedures off the insurer's list, so an inpatient order for a procedure on an insurer admission would
// record a missing price and hold the final bill. One tariff change (amit.thapa proposes, sunita.pant approves) prices five of them at the cash price less 10%, rounded to Rs 10.
const roundTo10 = (rupees) => Math.round(rupees / 10) * 10;
const INSURER_PROCEDURE_STAGE = tariffStage({
  key: "insurerProcedures",
  what: "insurer procedure prices",
  note: "Insurer: prices of the procedures ordered in the ward",
  reason: "NEW_SERVICE",
  effectiveFrom: (today) => today,
  lines: () =>
    DEMO_SERVICES.filter((s) => ["PROC-DRESSING", "PROC-SUTURE", "PROC-NEBULISE", "PROC-IV-CANNULA", "PROC-ECG"].includes(s.code)).map((s) =>
      tariffLine(DEMO_INSURER, s.code, demoPaise(String(roundTo10((s.prices.CASH / 100) * 0.9)))),
    ),
});

/** Adds the insurer's procedure prices (a re-run keeps them). Returns the outcome: "created" | "approved" | "kept". */
export async function seedDemoInsurerProcedurePrices(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const approvals = createApprovals();
  approvals.registerKind(tariffChangeKind);
  approvals.registerKind(catalogueChangeKind);
  const makerId = await demoUserId(prisma, DEMO_BILLING_MAKER);
  const approverId = await demoUserId(prisma, DEMO_BILLING_APPROVER);
  return (await runStage(prisma, INSURER_PROCEDURE_STAGE, { approvals, makerId, approverId, today, now: at })).outcome;
}

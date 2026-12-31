// Demo billing data: every request passes the API's contracts unchanged; the
// catalogue and prices arrive only through maker-checker (proposed by
// amit.thapa, approved by sunita.pant with the signed payload
// hash); both panels, the NO_TARIFF path and the OPD's free and unpriced
// consultations are there to show; a re-run adds
// nothing; an interrupted run is completed, never duplicated; a waiting
// price change whose date has passed is withdrawn and proposed again; and the
// seed refuses to act as a login that could not act in the app.
//
// Database tests run in one transaction that is rolled back. The seed's own
// transactions (withTx, and the engine's decide) run inline in it, through a
// client whose $transaction calls the callback with that same transaction,
// so his_test keeps no demo data and no PENDING request reaches other tests' inboxes.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { catalogueChangeRequest, SERVICE_CATEGORIES, serviceCode, tariffChangeRequest } from "@his/shared/contracts/billing";
import { addDays, hospitalDate } from "@his/shared/dates";
import { MAX_FORM_LINES } from "@his/shared/billing-limits";
import { isPaise } from "@his/shared/money";
import { createApprovals, payloadHashOf } from "#platform/approvals/index.js";
import { createPrisma } from "#platform/db/client.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { seedDemoRegistrations } from "#modules/hr/index.js";
import { grantDemoClinicalRoles, seedDemoStaff } from "#platform/seed/demo-staff.js";
import { createTestContext, testDb } from "#test/helpers.js";
import { openSession, OPEN_SESSION_SCOPE } from "../features/cashier-sessions/cashier-sessions.service.js";
import { catalogueChangeKind } from "../features/catalogue-changes/catalogue-change.kind.js";
import { createCatalogueChange } from "../features/catalogue-changes/catalogue-changes.service.js";
import { resolvePrices } from "../features/pricing/pricing.service.js";
import { tariffChangeKind } from "../features/tariff-changes/tariff-change.kind.js";
import {
  APPROVER_PERMISSIONS,
  DEMO_BILLING_APPROVER,
  DEMO_BILLING_MAKER,
  DEMO_BILLING_STAGES,
  demoCatalogueBody,
  demoOpdPricesBody,
  demoOpdServicesBody,
  demoOpeningPricesBody,
  demoPendingServiceBody,
  demoRevisionBody,
  MAKER_PERMISSIONS,
  RENEWAL_NOTE,
  seedDemoBilling,
  seedDemoEmergencyConsultation,
} from "./demo-billing.js";
import { seedDemoCashierDay } from "./demo-day-close.js";
import {
  DEMO_BILLING_DEPARTMENTS,
  DEMO_CORPORATE,
  DEMO_DOCTOR_PRICE,
  DEMO_FREE_FOLLOW_UP,
  DEMO_OPD_PRICES,
  DEMO_OPD_SERVICES,
  DEMO_PANELS,
  DEMO_PENDING_SERVICE,
  DEMO_PRICE_REVISION,
  DEMO_REVISION_AFTER_DAYS,
  DEMO_SERVICES,
  DEMO_TPA,
  DEMO_UNPRICED_CONSULTATION,
  demoPaise,
} from "./synthetic-services.js";

const TODAY = "2026-12-14";
const DAY = 86_400_000;
const codesOf = (list) => list.map((x) => x.code);
const STAGE = Object.fromEntries(DEMO_BILLING_STAGES.map((s) => [s.key, s]));

describe("the demo catalogue and its requests", () => {
  it("has 30 services: 5 consultations with doctor pricing, 12 laboratory and 5 imaging investigations, 5 procedures, 3 beds", () => {
    expect(DEMO_SERVICES).toHaveLength(30);
    expect(new Set(codesOf(DEMO_SERVICES)).size).toBe(30);
    const count = (pred) => DEMO_SERVICES.filter(pred).length;
    expect(count((s) => s.category === "CONSULTATION")).toBe(5);
    expect(count((s) => s.category === "INVESTIGATION" && s.departmentCode === "LABORATORY")).toBe(12);
    expect(count((s) => s.category === "INVESTIGATION" && s.departmentCode === "RADIOLOGY")).toBe(5);
    expect(count((s) => s.category === "PROCEDURE")).toBe(5);
    expect(count((s) => s.category === "ACCOMMODATION")).toBe(3);
    // Doctor-specific prices only where the service allows them (Open question 12).
    for (const s of DEMO_SERVICES) expect(s.doctorPricing, s.code).toBe(s.category === "CONSULTATION");
    for (const s of DEMO_SERVICES) expect(SERVICE_CATEGORIES).toContain(s.category);
    expect(codesOf(DEMO_BILLING_DEPARTMENTS)).toEqual(["LABORATORY", "RADIOLOGY"]);
    // Codes as the contract stores them: already upper case, so nothing is rewritten.
    for (const s of [...DEMO_SERVICES, DEMO_PENDING_SERVICE]) expect(serviceCode.parse(s.code)).toBe(s.code);
    expect(codesOf(DEMO_SERVICES)).not.toContain(DEMO_PENDING_SERVICE.code);
  });

  it("prices every service on CASH and 20 on each panel; CORP-RAJPUR has no cash fallback, TPA-ALAKNANDA has", () => {
    expect(DEMO_PANELS).toEqual([
      { code: DEMO_CORPORATE, name: "Rajpur Engineering Works (employees)", payerType: "CORPORATE", fallbackToCash: false },
      { code: DEMO_TPA, name: "Alaknanda Health TPA", payerType: "TPA", fallbackToCash: true },
    ]);
    for (const s of DEMO_SERVICES) {
      expect(isPaise(s.prices.CASH), s.code).toBe(true);
      expect(s.prices.CASH, s.code).toBeGreaterThan(0);
      for (const list of [DEMO_CORPORATE, DEMO_TPA]) if (s.prices[list] !== null) expect(isPaise(s.prices[list]), `${s.code} ${list}`).toBe(true);
    }
    expect(DEMO_SERVICES.filter((s) => s.prices[DEMO_CORPORATE] !== null)).toHaveLength(20);
    expect(DEMO_SERVICES.filter((s) => s.prices[DEMO_TPA] !== null)).toHaveLength(20);
    expect(demoPaise("500")).toBe(50_000);
    expect(() => demoPaise(500)).toThrow(TypeError);
  });

  it("every request passes the API's contracts unchanged and fits one form", () => {
    const bodies = [
      [catalogueChangeRequest, demoCatalogueBody(), 32],
      [tariffChangeRequest, demoOpeningPricesBody(TODAY), 30 + 20 + 20 + 1],
      [tariffChangeRequest, demoRevisionBody(TODAY), 5],
      [catalogueChangeRequest, demoPendingServiceBody(), 1],
      [catalogueChangeRequest, demoOpdServicesBody(), 2],
      [tariffChangeRequest, demoOpdPricesBody(TODAY), 3],
    ];
    for (const [contract, body, lines] of bodies) {
      expect(contract.parse(body)).toEqual(body);
      expect(body.lines).toHaveLength(lines);
      expect(body.lines.length).toBeLessThanOrEqual(MAX_FORM_LINES);
    }
  });

  it("the opening prices start today; the doctor's own price is on a consultation; the revision starts 30 days later and changes each price", () => {
    const opening = demoOpeningPricesBody(TODAY);
    expect(opening.effectiveFrom).toBe(TODAY);
    const doctorLines = opening.lines.filter((l) => l.doctorEmployeeNo !== null);
    expect(doctorLines).toEqual([
      { priceListCode: "CASH", serviceCode: DEMO_DOCTOR_PRICE.serviceCode, doctorEmployeeNo: "EMP-1003", action: "SET", amountPaise: DEMO_DOCTOR_PRICE.amountPaise },
    ]);
    expect(DEMO_SERVICES.find((s) => s.code === DEMO_DOCTOR_PRICE.serviceCode).doctorPricing).toBe(true);

    const revision = demoRevisionBody(TODAY);
    expect(DEMO_REVISION_AFTER_DAYS).toBe(30);
    expect(revision.effectiveFrom).toBe(addDays(TODAY, 30));
    for (const r of DEMO_PRICE_REVISION) {
      const s = DEMO_SERVICES.find((x) => x.code === r.serviceCode);
      expect(r.amountPaise, r.serviceCode).not.toBe(s.prices.CASH);
    }
  });

  it("adds two MEDICINE consultations for the OPD: a free follow-up at 0 on every list from today, and one never priced", () => {
    expect(DEMO_OPD_SERVICES).toEqual([
      { code: DEMO_FREE_FOLLOW_UP, name: "Free follow-up", category: "CONSULTATION", departmentCode: "MEDICINE", doctorPricing: false },
      { code: DEMO_UNPRICED_CONSULTATION, name: "Evening clinic consultation", category: "CONSULTATION", departmentCode: "MEDICINE", doctorPricing: true },
    ]);
    const taken = new Set([...codesOf(DEMO_SERVICES), DEMO_PENDING_SERVICE.code]);
    for (const s of DEMO_OPD_SERVICES) {
      expect(taken.has(s.code), s.code).toBe(false);
      expect(serviceCode.parse(s.code)).toBe(s.code);
    }
    const prices = demoOpdPricesBody(TODAY);
    expect(prices.effectiveFrom).toBe(TODAY);
    expect(prices.lines).toEqual(
      ["CASH", DEMO_CORPORATE, DEMO_TPA].map((priceListCode) => ({ priceListCode, serviceCode: DEMO_FREE_FOLLOW_UP, doctorEmployeeNo: null, action: "SET", amountPaise: 0 })),
    );
    expect(DEMO_OPD_PRICES.some((p) => p.serviceCode === DEMO_UNPRICED_CONSULTATION)).toBe(false);
    // The new-visit and follow-up consultations the OPD offers are priced on cash and both panels.
    for (const code of ["CONS-GEN", "CONS-FOLLOWUP"]) {
      const s = DEMO_SERVICES.find((x) => x.code === code);
      expect(s, code).toMatchObject({ category: "CONSULTATION", departmentCode: "MEDICINE" });
      for (const list of ["CASH", DEMO_CORPORATE, DEMO_TPA]) expect(s.prices[list], `${code} ${list}`).toBeGreaterThan(0);
    }
  });

  it("each stage has its own note; the maker and the approver are the two demo billing logins, with disjoint permissions", () => {
    expect(DEMO_BILLING_STAGES.map((s) => [s.key, s.kind, s.approve])).toEqual([
      ["catalogue", "billing.catalogue_change", true],
      ["prices", "billing.tariff_change", true],
      ["pendingPrices", "billing.tariff_change", false],
      ["pendingService", "billing.catalogue_change", false],
      ["opdServices", "billing.catalogue_change", true],
      ["opdPrices", "billing.tariff_change", true],
      ["orderServices", "billing.catalogue_change", true],
      ["orderPrices", "billing.tariff_change", true],
    ]);
    expect(new Set(DEMO_BILLING_STAGES.map((s) => s.note)).size).toBe(8);
    expect(DEMO_BILLING_MAKER).toEqual({ username: "amit.thapa", employeeNo: "EMP-1005" });
    expect(DEMO_BILLING_APPROVER).toEqual({ username: "sunita.pant", employeeNo: "EMP-1006" });
    expect(APPROVER_PERMISSIONS).toEqual(["billing.tariff.approve", "billing.catalogue.approve"]);
    expect(MAKER_PERMISSIONS.filter((p) => APPROVER_PERMISSIONS.includes(p))).toEqual([]);
  });
});

describe("seeding the demo billing data", () => {
  let prisma;
  // As the owner, for the one test that moves a staff record's employee number (the app may not).
  let ownerPrisma;
  // The seed adds services such as BED-GENERAL, and other files on this worker's shared database create them too (their fixtures),
  // so the seed was refused with code_taken depending on which files ran first: it runs on a private copy of the template.
  const PRIVATE_DB = `${process.env.HIS_TEST_DB_NAME || "his_test"}_dbill`;
  const TEMPLATE_DB = `${process.env.HIS_TEST_DB_NAME || "his_test"}_tpl`;
  const urlFor = (base, db) => {
    const u = new URL(base);
    u.pathname = `/${db}`;
    return u.toString();
  };
  let admin;
  beforeAll(async () => {
    const c = await createTestContext();
    await c.close();
    if (!/^his_test[a-z0-9_]*$/.test(PRIVATE_DB)) throw new Error("not a test database name");
    const { appUrl, ownerUrl } = testDb();
    admin = new pg.Client({ connectionString: urlFor(ownerUrl, "postgres") });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${PRIVATE_DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${PRIVATE_DB} TEMPLATE ${TEMPLATE_DB} OWNER his_owner`);
    await admin.query(`REVOKE ALL ON DATABASE ${PRIVATE_DB} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${PRIVATE_DB} TO his_app, his_report, his_maint`);
    await admin.query(`ALTER DATABASE ${PRIVATE_DB} SET TimeZone TO 'UTC'`);
    prisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    ownerPrisma = createPrisma({ url: urlFor(ownerUrl, PRIVATE_DB), poolMax: 1 });
  }, 120_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await ownerPrisma?.$disconnect();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS ${PRIVATE_DB} WITH (FORCE)`);
      await admin.end();
    }
  });

  class Rollback extends Error {}

  /** A client on `tx` whose $transaction runs its callback inline, in `tx` (so withTx and decide nest). */
  function inline(tx) {
    const client = new Proxy(tx, {
      get(target, prop) {
        if (prop === "$transaction") return (fn) => fn(client);
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    return client;
  }

  /** Runs fn(tx, db) with the demo logins in place, then rolls everything back. `db` is inline(tx). `as`: the client (the app's by default). */
  async function rolledBack(fn, { as = prisma } = {}) {
    let out;
    await expect(
      withTx(
        as,
        { userId: SYSTEM_USER_ID },
        async (tx) => {
          const db = inline(tx);
          // As src/demo-seed.js orders them: the doctor's price needs the doctor role, which needs a verified registration.
          await seedDemoStaff(db);
          await seedDemoRegistrations(db);
          await grantDemoClinicalRoles(db);
          out = await fn(tx, db);
          throw new Rollback();
        },
        { timeoutMs: 120_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);
    return out;
  }

  const userId = async (tx, username) => (await tx.user.findUniqueOrThrow({ where: { username }, select: { id: true } })).id;

  /** Rows the seed could add. */
  async function counts(tx) {
    return {
      services: await tx.billableService.count(),
      lists: await tx.priceList.count(),
      tariffs: await tx.tariff.count(),
      tariffChanges: await tx.tariffChange.count(),
      catalogueChanges: await tx.catalogueChange.count(),
      requests: await tx.approvalRequest.count(),
    };
  }

  /** Each stage's change (by its note and maker) with its approval request. */
  async function stageRequests(tx, makerId) {
    const out = {};
    for (const stage of DEMO_BILLING_STAGES) {
      const table = stage.kind === "billing.tariff_change" ? tx.tariffChange : tx.catalogueChange;
      const changes = await table.findMany({ where: { createdById: makerId, note: stage.note }, select: { id: true } });
      const requests = await tx.approvalRequest.findMany({
        where: { kind: stage.kind, subjectId: { in: changes.map((c) => c.id) } },
        select: { id: true, subjectId: true, status: true, payloadHash: true, createdById: true, decidedById: true },
      });
      out[stage.key] = { changes, requests };
    }
    return out;
  }

  /** The demo catalogue proposed as the executive, as the seed's first stage does, but left PENDING: a run that stopped there. */
  async function proposeCatalogueOnly(tx, db, approvals, { today, now }) {
    for (const d of DEMO_BILLING_DEPARTMENTS) {
      await withTx(db, { userId: SYSTEM_USER_ID }, (t) => t.department.upsert({ where: { code: d.code }, create: d, update: {}, select: { id: true } }));
    }
    const exec = await userId(tx, "amit.thapa");
    return withTx(db, { userId: exec }, (t) => STAGE.catalogue.propose(t, { approvals, today, now }));
  }

  const approvalsWithKinds = () => {
    const approvals = createApprovals();
    approvals.registerKind(tariffChangeKind);
    approvals.registerKind(catalogueChangeKind);
    return approvals;
  };

  it("proposes as amit.thapa and approves as sunita.pant, through the engine, leaving two requests waiting", { timeout: 120_000 }, async () => {
    const at = new Date();
    const today = hospitalDate(at);
    await rolledBack(async (tx, db) => {
      const before = await counts(tx);
      const report = await seedDemoBilling(db, { now: () => at });
      expect(report).toEqual({
        added: true,
        stages: { catalogue: "created", prices: "created", pendingPrices: "created", pendingService: "created", opdServices: "created", opdPrices: "created", orderServices: "created", orderPrices: "created" },
        servicesCreated: 34,
        panelsCreated: 2,
        pricesCreated: 77,
        pendingCreated: 2,
        renewed: 0,
      });
      const after = await counts(tx);
      expect(after).toEqual({
        services: before.services + 34,
        lists: before.lists + 2,
        tariffs: before.tariffs + 77,
        tariffChanges: before.tariffChanges + 4,
        catalogueChanges: before.catalogueChanges + 4,
        requests: before.requests + 8,
      });

      // Maker-checker: each change made by the executive; the two approved ones decided by the head.
      const exec = await userId(tx, "amit.thapa");
      const head = await userId(tx, "sunita.pant");
      expect(exec).not.toBe(head);
      const stages = await stageRequests(tx, exec);
      for (const stage of DEMO_BILLING_STAGES) {
        const { changes, requests } = stages[stage.key];
        expect(changes, stage.key).toHaveLength(1);
        expect(requests, stage.key).toHaveLength(1);
        const [r] = requests;
        expect(r.createdById, stage.key).toBe(exec);
        expect(r, stage.key).toMatchObject(stage.approve ? { status: "APPROVED", decidedById: head } : { status: "PENDING", decidedById: null });
        // What was approved is what the request signed.
        const kind = stage.kind === "billing.tariff_change" ? tariffChangeKind : catalogueChangeKind;
        expect(payloadHashOf(kind.kind, r.subjectId, await kind.payload(tx, r.subjectId)), stage.key).toBe(r.payloadHash);
      }

      // Every service and panel is backed by an APPROVED catalogue line, and was written in the head's approving transaction.
      const services = await tx.billableService.findMany({
        where: { code: { in: codesOf(DEMO_SERVICES) } },
        select: { id: true, code: true, name: true, category: true, doctorPricing: true, createdById: true, department: { select: { code: true } } },
      });
      expect(services).toHaveLength(30);
      for (const s of services) {
        const want = DEMO_SERVICES.find((x) => x.code === s.code);
        expect(s, s.code).toMatchObject({ name: want.name, category: want.category, doctorPricing: want.doctorPricing, createdById: head });
        expect(s.department?.code ?? null, s.code).toBe(want.departmentCode);
      }
      const panels = await tx.priceList.findMany({ where: { code: { in: codesOf(DEMO_PANELS) } }, select: { id: true, code: true, payerType: true, fallbackToCash: true } });
      expect(panels.map(({ code, payerType, fallbackToCash }) => ({ code, payerType, fallbackToCash })).sort((a, b) => a.code.localeCompare(b.code))).toEqual(
        DEMO_PANELS.map(({ code, payerType, fallbackToCash }) => ({ code, payerType, fallbackToCash })),
      );
      const catalogueId = stages.catalogue.changes[0].id;
      const backed = await tx.catalogueChangeLine.findMany({ where: { catalogueChangeId: catalogueId }, select: { op: true, code: true } });
      expect(backed.map((l) => `${l.op}:${l.code}`).sort()).toEqual(
        [...DEMO_PANELS.map((p) => `PRICE_LIST_CREATE:${p.code}`), ...DEMO_SERVICES.map((s) => `SERVICE_CREATE:${s.code}`)].sort(),
      );
      // The waiting catalogue change has not created its service.
      expect(await tx.billableService.count({ where: { code: DEMO_PENDING_SERVICE.code } })).toBe(0);

      // Every price is backed by a line of the APPROVED opening change, from today.
      const serviceIds = services.map((s) => s.id);
      const rows = await tx.tariff.findMany({
        where: { serviceId: { in: serviceIds } },
        select: { validFrom: true, validTo: true, changeLine: { select: { tariffChangeId: true } } },
      });
      expect(rows).toHaveLength(71);
      for (const r of rows) {
        expect(r.changeLine.tariffChangeId).toBe(stages.prices.changes[0].id);
        expect(r.validFrom.toISOString().slice(0, 10)).toBe(today);
        expect(r.validTo).toBeNull();
      }
      const revision = await tx.tariffChange.findUniqueOrThrow({ where: { id: stages.pendingPrices.changes[0].id }, select: { effectiveFrom: true, lineCount: true } });
      expect({ effectiveFrom: revision.effectiveFrom.toISOString().slice(0, 10), lineCount: revision.lineCount }).toEqual({ effectiveFrom: addDays(today, 30), lineCount: 5 });

      // What the screens can show: cash for all, the doctor's own price, NO_TARIFF on CORP-RAJPUR, the cash fallback on TPA-ALAKNANDA.
      const idOf = new Map(services.map((s) => [s.code, s.id]));
      const items = DEMO_SERVICES.map((s) => ({ serviceId: idOf.get(s.code) }));
      const cash = await resolvePrices(tx, { priceListId: null, on: today, items });
      expect(cash.map((p) => [p.status, p.basis, p.amountPaise])).toEqual(DEMO_SERVICES.map((s) => ["PRICED", "LIST", s.prices.CASH]));
      const doctor = await tx.staff.findUniqueOrThrow({ where: { employeeNo: DEMO_DOCTOR_PRICE.doctorEmployeeNo }, select: { id: true } });
      const [own] = await resolvePrices(tx, { priceListId: null, on: today, items: [{ serviceId: idOf.get(DEMO_DOCTOR_PRICE.serviceCode), doctorId: doctor.id }] });
      expect(own).toMatchObject({ status: "PRICED", basis: "LIST_DOCTOR", amountPaise: DEMO_DOCTOR_PRICE.amountPaise });
      const panelId = new Map(panels.map((p) => [p.code, p.id]));
      const corporate = await resolvePrices(tx, { priceListId: panelId.get(DEMO_CORPORATE), on: today, items });
      expect(corporate.map((p) => [p.status, p.basis ?? p.reason, p.amountPaise ?? null])).toEqual(
        DEMO_SERVICES.map((s) => (s.prices[DEMO_CORPORATE] === null ? ["NO_TARIFF", "NOT_IN_LIST", null] : ["PRICED", "LIST", s.prices[DEMO_CORPORATE]])),
      );
      expect(corporate.filter((p) => p.status === "NO_TARIFF")).toHaveLength(10);
      const tpa = await resolvePrices(tx, { priceListId: panelId.get(DEMO_TPA), on: today, items });
      expect(tpa.map((p) => [p.status, p.basis, p.amountPaise])).toEqual(
        DEMO_SERVICES.map((s) => (s.prices[DEMO_TPA] === null ? ["PRICED", "CASH", s.prices.CASH] : ["PRICED", "LIST", s.prices[DEMO_TPA]])),
      );

      // The OPD's two: written by the head's approval of their own stage; the free follow-up at 0 on every list, from today, and the other priced nowhere.
      const opd = await tx.billableService.findMany({
        where: { code: { in: codesOf(DEMO_OPD_SERVICES) } },
        select: { id: true, code: true, category: true, doctorPricing: true, createdById: true, department: { select: { code: true } } },
        orderBy: { code: "desc" },
      });
      expect(opd.map((s) => ({ code: s.code, category: s.category, doctorPricing: s.doctorPricing, createdById: s.createdById, department: s.department.code }))).toEqual(
        DEMO_OPD_SERVICES.map((s) => ({ code: s.code, category: s.category, doctorPricing: s.doctorPricing, createdById: head, department: "MEDICINE" })),
      );
      const opdIds = new Map(opd.map((s) => [s.code, s.id]));
      const opdRows = await tx.tariff.findMany({ where: { serviceId: { in: opd.map((s) => s.id) } }, select: { serviceId: true, amountPaise: true, validFrom: true, changeLine: { select: { tariffChangeId: true } } } });
      expect(opdRows).toHaveLength(3);
      for (const r of opdRows) {
        expect(r).toMatchObject({ serviceId: opdIds.get(DEMO_FREE_FOLLOW_UP), amountPaise: 0n, changeLine: { tariffChangeId: stages.opdPrices.changes[0].id } });
        expect(r.validFrom.toISOString().slice(0, 10)).toBe(today);
      }
      const opdItems = [{ serviceId: opdIds.get(DEMO_FREE_FOLLOW_UP) }, { serviceId: opdIds.get(DEMO_UNPRICED_CONSULTATION) }];
      for (const priceListId of [null, panelId.get(DEMO_CORPORATE), panelId.get(DEMO_TPA)]) {
        const [free, unpriced] = await resolvePrices(tx, { priceListId, on: today, items: opdItems });
        expect(free, String(priceListId)).toMatchObject({ status: "PRICED", basis: "LIST", amountPaise: 0 });
        expect(unpriced, String(priceListId)).toMatchObject({ status: "NO_TARIFF" });
      }
    });
  });

  it("a re-run adds nothing and acts as nobody", { timeout: 120_000 }, async () => {
    const at = new Date();
    await rolledBack(async (tx, db) => {
      await seedDemoBilling(db, { now: () => at });
      const before = await counts(tx);
      const audit = await tx.$queryRaw`SELECT count(*)::int AS n FROM approval_request WHERE status = 'APPROVED'`;
      const again = await seedDemoBilling(db, { now: () => at });
      expect(again).toEqual({
        added: false,
        stages: { catalogue: "kept", prices: "kept", pendingPrices: "kept", pendingService: "kept", opdServices: "kept", opdPrices: "kept", orderServices: "kept", orderPrices: "kept" },
        servicesCreated: 0,
        panelsCreated: 0,
        pricesCreated: 0,
        pendingCreated: 0,
        renewed: 0,
      });
      expect(await counts(tx)).toEqual(before);
      expect(await tx.$queryRaw`SELECT count(*)::int AS n FROM approval_request WHERE status = 'APPROVED'`).toEqual(audit);
      // Even with the head's grant gone, a re-run with nothing to approve succeeds: nobody is asked to act.
      const head = await userId(tx, "sunita.pant");
      await tx.$executeRaw`SELECT set_config('app.user_id', ${SYSTEM_USER_ID}, true)`;
      await tx.userRole.updateMany({ where: { userId: head, revokedAt: null }, data: { revokedAt: at } });
      expect((await seedDemoBilling(db, { now: () => at })).added).toBe(false);
    });
  });

  it("completes an interrupted run: a stage left PENDING is approved, never proposed twice", { timeout: 120_000 }, async () => {
    const at = new Date();
    const today = hospitalDate(at);
    await rolledBack(async (tx, db) => {
      // A run that stopped after proposing the catalogue, before approving it.
      const exec = await userId(tx, "amit.thapa");
      await proposeCatalogueOnly(tx, db, approvalsWithKinds(), { today, now: at });
      expect((await stageRequests(tx, exec)).catalogue.requests).toMatchObject([{ status: "PENDING" }]);

      const report = await seedDemoBilling(db, { now: () => at });
      expect(report.stages).toEqual({ catalogue: "approved", prices: "created", pendingPrices: "created", pendingService: "created", opdServices: "created", opdPrices: "created", orderServices: "created", orderPrices: "created" });
      expect(report).toMatchObject({ servicesCreated: 34, panelsCreated: 2, pricesCreated: 77, pendingCreated: 2 });
      const stages = await stageRequests(tx, exec);
      for (const stage of DEMO_BILLING_STAGES) expect(stages[stage.key].requests, stage.key).toHaveLength(1);
      expect(stages.catalogue.requests[0].status).toBe("APPROVED");
    });
  });

  /** Every tariff change of `stage` by `makerId` with its request, oldest first. */
  async function tariffStage(tx, stage, makerId) {
    return tx.$queryRaw`
      SELECT c.id::text AS "changeId", c.effective_from::text AS "effectiveFrom", c.line_count AS "lineCount",
             r.id::text AS "requestId", r.status::text AS status, r.decided_by_id::text AS "decidedById", r.decision_note AS "decisionNote"
        FROM tariff_change c
        JOIN approval_request r ON r.kind = 'billing.tariff_change' AND r.subject_id = c.id
       WHERE c.created_by_id = ${makerId}::uuid AND c.note = ${stage.note}
       ORDER BY r.status = 'WITHDRAWN' DESC, c.id`;
  }

  it("renews the waiting revision once its date has passed: withdrawn as the executive, proposed again from the new today + 30", { timeout: 120_000 }, async () => {
    const at = new Date();
    const later = new Date(at.getTime() + 31 * DAY); // the revision started at + 30: its date has passed
    const laterToday = hospitalDate(later);
    await rolledBack(async (tx, db) => {
      await seedDemoBilling(db, { now: () => at });
      const exec = await userId(tx, "amit.thapa");
      const [first] = await tariffStage(tx, STAGE.pendingPrices, exec);
      expect(first).toMatchObject({ status: "PENDING", effectiveFrom: addDays(hospitalDate(at), 30) });
      const before = await counts(tx);

      const report = await seedDemoBilling(db, { now: () => later });
      expect(report).toEqual({
        added: true,
        stages: { catalogue: "kept", prices: "kept", pendingPrices: "renewed", pendingService: "kept", opdServices: "kept", opdPrices: "kept", orderServices: "kept", orderPrices: "kept" },
        servicesCreated: 0,
        panelsCreated: 0,
        pricesCreated: 0,
        pendingCreated: 1,
        renewed: 1,
      });
      expect(await counts(tx)).toEqual({ ...before, tariffChanges: before.tariffChanges + 1, requests: before.requests + 1 });
      // The old request withdrawn by its maker with the renewal note; the new one waiting, same note, from the later today + 30.
      expect(await tariffStage(tx, STAGE.pendingPrices, exec)).toEqual([
        { ...first, status: "WITHDRAWN", decidedById: exec, decisionNote: RENEWAL_NOTE },
        { changeId: expect.any(String), effectiveFrom: addDays(laterToday, 30), lineCount: 5, requestId: expect.any(String), status: "PENDING", decidedById: null, decisionNote: null },
      ]);
      // Once renewed, a re-run the same day adds nothing.
      const again = await seedDemoBilling(db, { now: () => later });
      expect(again).toMatchObject({ added: false, stages: { catalogue: "kept", prices: "kept", pendingPrices: "kept", pendingService: "kept", opdServices: "kept", opdPrices: "kept", orderServices: "kept", orderPrices: "kept" }, renewed: 0 });
      expect((await tariffStage(tx, STAGE.pendingPrices, exec)).map((r) => r.status)).toEqual(["WITHDRAWN", "PENDING"]);
    });
  });

  it("an interrupted run's opening prices left waiting past their date are withdrawn and proposed again from today, then approved", { timeout: 120_000 }, async () => {
    const at = new Date();
    const today = hospitalDate(at);
    const later = new Date(at.getTime() + 2 * DAY);
    const laterToday = hospitalDate(later);
    await rolledBack(async (tx, db) => {
      // A run that stopped after proposing the opening prices (from today), before approving them.
      const exec = await userId(tx, "amit.thapa");
      const head = await userId(tx, "sunita.pant");
      const approvals = approvalsWithKinds();
      const catalogue = await proposeCatalogueOnly(tx, db, approvals, { today, now: at });
      const { payloadHash } = await tx.approvalRequest.findUniqueOrThrow({ where: { id: catalogue.approvalRequestId }, select: { payloadHash: true } });
      await approvals.decide({ prisma: db, actor: { userId: head, mayApprove: () => true }, id: catalogue.approvalRequestId, action: "approve", expectedPayloadHash: payloadHash, now: at });
      await withTx(db, { userId: exec }, (t) => STAGE.prices.propose(t, { approvals, today, now: at }));
      const [stale] = await tariffStage(tx, STAGE.prices, exec);
      expect(stale).toMatchObject({ status: "PENDING", effectiveFrom: today });

      // Two days on, the opening prices can no longer be approved: the seed renews them instead of stopping.
      const report = await seedDemoBilling(db, { now: () => later });
      expect(report.stages).toEqual({ catalogue: "kept", prices: "renewed", pendingPrices: "created", pendingService: "created", opdServices: "created", opdPrices: "created", orderServices: "created", orderPrices: "created" });
      expect(report).toMatchObject({ added: true, pricesCreated: 77, pendingCreated: 2, renewed: 1 });
      expect(await tariffStage(tx, STAGE.prices, exec)).toEqual([
        { ...stale, status: "WITHDRAWN", decidedById: exec, decisionNote: RENEWAL_NOTE },
        { changeId: expect.any(String), effectiveFrom: laterToday, lineCount: 71, requestId: expect.any(String), status: "APPROVED", decidedById: head, decisionNote: null },
      ]);
      const [revision] = await tariffStage(tx, STAGE.pendingPrices, exec);
      expect(revision).toMatchObject({ status: "PENDING", effectiveFrom: addDays(laterToday, 30) });
      // The prices start on the later today.
      const starts = await tx.$queryRaw`SELECT DISTINCT t.valid_from::text AS "from" FROM tariff t JOIN tariff_change_line l ON l.id = t.change_line_id JOIN tariff_change c ON c.id = l.tariff_change_id WHERE c.created_by_id = ${exec}::uuid AND c.note = ${STAGE.prices.note}`;
      expect(starts).toEqual([{ from: laterToday }]);
    });
  });

  it("takes only amit.thapa's own change for a stage, never another user's change with the same note", { timeout: 120_000 }, async () => {
    const at = new Date();
    const today = hospitalDate(at);
    await rolledBack(async (tx, db) => {
      // Someone else (here the clerk's id, as any other proposer would be) used the catalogue stage's exact note.
      const clerk = await userId(tx, "kavita.rawat");
      const body = catalogueChangeRequest.parse({
        note: STAGE.catalogue.note,
        lines: [{ op: "SERVICE_CREATE", code: "DECOY-1", name: "Not the demo catalogue", category: "OTHER", doctorPricing: false }],
      });
      const decoy = await withTx(db, { userId: clerk }, (t) =>
        createCatalogueChange(t, { approvals: approvalsWithKinds(), note: body.note, inputs: body.lines, today }),
      );

      const report = await seedDemoBilling(db, { now: () => at });
      expect(report.stages.catalogue).toBe("created");
      expect(report).toMatchObject({ servicesCreated: 34, panelsCreated: 2 });
      // The other user's change is left as it was: neither approved by the seed nor counted as the demo catalogue.
      expect(await tx.approvalRequest.findUniqueOrThrow({ where: { id: decoy.approvalRequestId }, select: { status: true } })).toEqual({ status: "PENDING" });
      expect(await tx.billableService.count({ where: { code: "DECOY-1" } })).toBe(0);
    });
  });

  it("stops, writing nothing more, when someone rejected the demo catalogue in the app", { timeout: 120_000 }, async () => {
    const at = new Date();
    const today = hospitalDate(at);
    await rolledBack(async (tx, db) => {
      const head = await userId(tx, "sunita.pant");
      const approvals = approvalsWithKinds();
      const { approvalRequestId } = await proposeCatalogueOnly(tx, db, approvals, { today, now: at });
      await approvals.decide({ prisma: db, actor: { userId: head, mayApprove: () => true }, id: approvalRequestId, action: "reject", note: "Not this one", now: at });
      const before = await counts(tx);
      await expect(seedDemoBilling(db, { now: () => at })).rejects.toThrow(/The demo catalogue was rejected in the app/);
      expect(await counts(tx)).toEqual(before);
    });
  });

  it("moves CONS-EMERG to the emergency department only on an older his_dev, through maker-checker, and once", { timeout: 120_000 }, async () => {
    const at = new Date();
    const today = hospitalDate(at);
    await rolledBack(async (tx, db) => {
      await seedDemoBilling(db, { now: () => at });
      const exec = await userId(tx, "amit.thapa");
      const head = await userId(tx, "sunita.pant");
      const approvals = approvalsWithKinds();
      const departmentOf = async () => (await tx.billableService.findUniqueOrThrow({ where: { code: "CONS-EMERG" }, select: { department: { select: { code: true } } } })).department?.code;
      /** Moves CONS-EMERG to `departmentCode` the way the app does: proposed by the executive, approved by the head. */
      const moveInTheApp = async (departmentCode, note) => {
        const body = catalogueChangeRequest.parse({ note, lines: [{ op: "SERVICE_UPDATE", code: "CONS-EMERG", name: "Emergency consultation", category: "CONSULTATION", departmentCode, doctorPricing: true }] });
        const { approvalRequestId } = await withTx(db, { userId: exec }, (t) => createCatalogueChange(t, { approvals, note: body.note, inputs: body.lines, today }));
        const { payloadHash } = await tx.approvalRequest.findUniqueOrThrow({ where: { id: approvalRequestId }, select: { payloadHash: true } });
        await approvals.decide({ prisma: db, actor: { userId: head, mayApprove: () => true }, id: approvalRequestId, action: "approve", expectedPayloadHash: payloadHash, now: at });
      };

      // Seeded since slice 14: already there, nothing written.
      expect(await departmentOf()).toBe("EMERGENCY");
      let before = await counts(tx);
      expect(await seedDemoEmergencyConsultation(db, { now: () => at })).toBe("kept");
      expect(await counts(tx)).toEqual(before);

      // Seeded before slice 14: under MEDICINE. Moved by one change, proposed by amit.thapa and approved by sunita.pant; its prices stay.
      await moveInTheApp("MEDICINE", "Test: as an older his_dev holds it");
      const prices = await tx.tariff.count({ where: { service: { code: "CONS-EMERG" } } });
      expect(await seedDemoEmergencyConsultation(db, { now: () => at })).toBe("created");
      expect(await departmentOf()).toBe("EMERGENCY");
      const moves = await tx.catalogueChange.findMany({ where: { note: "Emergency consultation moved to the emergency department" }, select: { id: true, createdById: true } });
      expect(moves).toEqual([{ id: expect.any(String), createdById: exec }]);
      expect(await tx.approvalRequest.findMany({ where: { subjectId: moves[0].id }, select: { status: true, createdById: true, decidedById: true } })).toEqual([
        { status: "APPROVED", createdById: exec, decidedById: head },
      ]);
      expect(await tx.tariff.count({ where: { service: { code: "CONS-EMERG" } } })).toBe(prices);

      // A re-run writes nothing.
      before = await counts(tx);
      expect(await seedDemoEmergencyConsultation(db, { now: () => at })).toBe("kept");
      expect(await counts(tx)).toEqual(before);

      // Moved away again in the app: the seed does not repeat its move, and says what to do.
      await moveInTheApp("MEDICINE", "Test: moved away again");
      before = await counts(tx);
      await expect(seedDemoEmergencyConsultation(db, { now: () => at })).rejects.toThrow(/moved out of the emergency department in the app after the seed moved it there/);
      expect(await counts(tx)).toEqual(before);
    });
  });

  it.each([
    ["the head has lost the billing_head grant", "sunita.pant", null, /sunita.pant does not hold billing\.tariff\.approve, billing\.catalogue\.approve hospital-wide/],
    ["the head holds billing_head for one unit only", "sunita.pant", "unit", /sunita.pant does not hold billing\.tariff\.approve, billing\.catalogue\.approve hospital-wide/],
    ["the executive has lost the billing_executive grant", "amit.thapa", null, /amit.thapa does not hold billing\.tariff\.read, billing\.tariff\.propose, billing\.catalogue\.propose hospital-wide/],
  ])("refuses before writing anything when %s", { timeout: 120_000 }, async (_label, username, scope, message) => {
    const at = new Date();
    await rolledBack(async (tx, db) => {
      const id = await userId(tx, username);
      await tx.$executeRaw`SELECT set_config('app.user_id', ${SYSTEM_USER_ID}, true)`;
      await tx.userRole.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: at } });
      if (scope === "unit") {
        const unit = await tx.unit.create({ data: { code: `U${id.slice(0, 8)}`, name: "Demo billing test unit", kind: "OPD" }, select: { id: true } });
        const role = await tx.role.findUniqueOrThrow({ where: { code: "billing_head" }, select: { id: true } });
        await tx.userRole.create({ data: { userId: id, roleId: role.id, unitId: unit.id }, select: { id: true } });
      }
      const before = await counts(tx);
      await expect(seedDemoBilling(db, { now: () => at })).rejects.toThrow(message);
      expect(await counts(tx)).toEqual(before);
    });
  });

  it("closes rohit.bisht's session of an earlier day, the cash counted as expected, and opens today's; nothing when there is none", { timeout: 120_000 }, async () => {
    const at = new Date();
    const today = hospitalDate(at);
    const earlier = addDays(today, -3);
    await rolledBack(async (tx, db) => {
      const cashier = await userId(tx, "rohit.bisht");
      const sessions = () => tx.$queryRaw`
        SELECT business_date::text AS day, status::text AS status, counter_name AS counter, opening_float_paise AS float,
               expected_cash_paise AS expected, counted_cash_paise AS counted, difference_reason AS reason,
               created_by_id::text AS "createdBy", updated_by_id::text AS "updatedBy"
          FROM cashier_session WHERE cashier_user_id = ${cashier}::uuid ORDER BY opened_at, business_date`;

      // A fresh database: no session, nothing to do.
      expect(await seedDemoCashierDay(db, { now: () => at })).toEqual({ closedDate: null });
      expect(await sessions()).toEqual([]);

      // The session a his_dev seeded three days ago still holds (a session of an earlier day takes no money, so its cash is the float).
      const body = { counterName: "Counter 2", openingFloatPaise: 150_000 };
      const ctx = { userId: cashier, sessionId: null, requestId: null };
      await openSession({ prisma: db, ctx, idem: { key: randomUUID(), scope: OPEN_SESSION_SCOPE, requestHash: "0".repeat(64) }, body, today: earlier });

      expect(await seedDemoCashierDay(db, { now: () => at })).toEqual({ closedDate: earlier });
      expect(await sessions()).toEqual([
        { day: earlier, status: "CLOSED", counter: "Counter 2", float: 150_000n, expected: 150_000n, counted: 150_000n, reason: null, createdBy: cashier, updatedBy: cashier },
        { day: today, status: "OPEN", counter: "Counter 2", float: 100_000n, expected: null, counted: null, reason: null, createdBy: cashier, updatedBy: null },
      ]);

      // Again on the same day: today's session is his current one, and is kept.
      expect(await seedDemoCashierDay(db, { now: () => at })).toEqual({ closedDate: null });
      expect(await sessions()).toHaveLength(2);
    });
  });

  it("refuses a login that cannot log in, and a missing demo login", { timeout: 120_000 }, async () => {
    const at = new Date();
    await rolledBack(async (tx, db) => {
      const head = await userId(tx, "sunita.pant");
      await tx.$executeRaw`SELECT set_config('app.user_id', ${SYSTEM_USER_ID}, true)`;
      await tx.user.update({ where: { id: head }, data: { status: "DISABLED" } });
      const before = await counts(tx);
      await expect(seedDemoBilling(db, { now: () => at })).rejects.toThrow(/The demo login sunita.pant cannot log in/);
      // The login no longer belongs to EMP-1006: the staff record moves (the app may change neither a
      // username nor an employee number, so this test runs as the owner).
      await tx.staff.update({ where: { employeeNo: "EMP-1006" }, data: { employeeNo: "EMP-1006R" } });
      await expect(seedDemoBilling(db, { now: () => at })).rejects.toThrow(/The demo login sunita.pant of EMP-1006 is missing/);
      expect(await counts(tx)).toEqual(before);
    }, { as: ownerPrisma });
  });
});

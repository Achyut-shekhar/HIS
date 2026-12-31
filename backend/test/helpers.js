// Test helpers: an app wired to the test database with a controllable clock, a
// cookie-keeping "browser", and staff-login fixtures.
import { AsyncLocalStorage } from "node:async_hooks";
import { createSecretKey, randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { config as loadEnv } from "dotenv";
import pg from "pg";
import pino from "pino";
import request from "supertest";
import { inject } from "vitest";
import { z } from "zod";
import { hospitalDate } from "@his/shared/dates";
import { loadConfig } from "#config";
import { createApp } from "../src/app.js";
import { createApprovals, payloadHashOf } from "#platform/approvals/index.js";
import { createAuth, hashPassword } from "#platform/auth/index.js";
import { base32Decode, newTotpSecret, sealTotpSecret, totpCodeForStep, totpStep, TOTP_WINDOW_STEPS } from "#platform/auth/totp.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { createPrisma } from "#platform/db/client.js";
import { lockByName } from "#platform/db/locks.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { idempotent, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { createModules } from "#modules/index.js";
import { tariffChangeKind } from "#modules/billing/features/tariff-changes/tariff-change.kind.js";

loadEnv({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.env"), quiet: true });

export const ORIGIN = "http://localhost:5173";

/**
 * This test file's database: { appUrl, ownerUrl }. With HIS_TEST_WORKERS > 1
 * each Vitest worker has its own copy (test/global-setup.js), picked by
 * VITEST_POOL_ID, so files never share a database while running at once.
 */
export function testDb() {
  const perWorker = inject("testDbPerWorker");
  if (!perWorker) return inject("testDb");
  const db = perWorker[Number(process.env.VITEST_POOL_ID) - 1];
  if (!db) throw new Error(`No test database for Vitest worker ${process.env.VITEST_POOL_ID} (of ${perWorker.length})`);
  return db;
}

/**
 * The two-step login key tests use: random for each test process, so a test
 * never encrypts with (or depends on) the key in backend/.env.
 */
export const TEST_TOTP_ENC_KEY = randomBytes(32).toString("base64");

export function testConfig(overrides = {}) {
  return loadConfig({
    ...process.env,
    NODE_ENV: "test",
    DATABASE_URL: testDb().appUrl,
    APP_ORIGINS: ORIGIN,
    TOTP_ENC_KEY: TEST_TOTP_ENC_KEY,
    ...overrides,
  });
}

export function createClock(start) {
  let t = new Date(start).getTime();
  return {
    now: () => new Date(t),
    set: (d) => {
      t = new Date(d).getTime();
    },
    advance: (ms) => {
      t += ms;
    },
  };
}

/** Limits of the /probe/limited route: 2 requests per user per minute. */
export const PROBE_LIMIT = Object.freeze({ keyPrefix: "probe_limited", points: 2, durationSec: 60 });
/** The advisory lock /probe/lock-wait takes, waiting at most 200 ms. */
export const PROBE_LOCK = "probe.lock_wait";
/** The idempotency scope of POST /probe/idempotent. */
export const PROBE_IDEMPOTENCY_SCOPE = "probe.department";
/** Header that makes POST /probe/idempotent fail after its write (headers are not part of the fingerprint). */
export const PROBE_FAIL_HEADER = "X-Probe-Fail";

const probeDepartmentBody = z.object({ name: z.string().trim().min(1).max(100) }).strict();

// Test-only routes standing in for platform features no module uses yet:
// protected routes, a per-user limit, a named lock, an idempotent creating
// POST, and routes that fail in each way the error handler must classify.
export const probeModule = {
  path: "/probe",
  router: ({ auth, prisma, now }) => {
    const limiter = auth.userLimiter(PROBE_LIMIT);
    return express
      .Router()
      .get("/", auth.authenticate(), (req, res) => res.json({ ok: true }))
      .get("/clock", (req, res) => res.json({ now: now().toISOString() }))
      .get("/audit", auth.authenticate(), requirePermission("platform.audit.read"), (req, res) => res.json({ ok: true }))
      .get("/hospital-wide", auth.authenticate(), requirePermission("platform.audit.read", { hospitalWide: true }), (req, res) =>
        res.json({ ok: true, all: res.locals.scope.all }),
      )
      .get("/limited", auth.authenticate(), async (req, res) => {
        const r = await limiter.consume(req.auth.userId);
        if (!r.ok) throw problems.rateLimited(r.retryAfterSec);
        res.json({ ok: true });
      })
      // A creating POST in the shape registration uses: the key claimed inside
      // the transaction, the record created inside idempotent(), and a replay
      // answered from the record as it is now.
      .post(
        "/idempotent",
        auth.authenticate(),
        validate({ body: probeDepartmentBody }),
        requireIdempotencyKey(PROBE_IDEMPOTENCY_SCOPE),
        async (req, res) => {
          const fail = req.get(PROBE_FAIL_HEADER) === "1";
          const out = await withTx(prisma, requestContext(req, res), async (tx) => {
            const result = await idempotent(tx, res.locals.idempotency, async () => {
              const code = `I${randomUUID().slice(0, 8)}`;
              const created = await tx.department.create({ data: { code, name: req.body.name }, select: { id: true } });
              if (fail) throw new Error("probe failure after the write");
              return { status: 201, resourceId: created.id };
            });
            const department = await tx.department.findUnique({ where: { id: result.resourceId }, select: { id: true, name: true } });
            return { ...result, department };
          });
          if (!out.department) throw problems.notFound();
          res.setHeader("Location", `/api/v1/probe/idempotent/${out.resourceId}`);
          if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
          res.status(out.status).json({ department: out.department });
        },
      )
      .get("/lock-wait", async (req, res) => {
        await withTx(prisma, { userId: SYSTEM_USER_ID, requestId: res.locals.requestId }, async (tx) => {
          await tx.$executeRaw`SELECT set_config('lock_timeout', '200ms', true)`;
          await lockByName(tx, PROBE_LOCK);
        });
        res.json({ ok: true });
      })
      .get("/boom", () => {
        throw new Error("internal detail that must not leak");
      })
      .get("/duplicate", async (req, res) => {
        const code = `D${randomUUID().slice(0, 8)}`;
        const create = () => withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => tx.department.create({ data: { code, name: "Twice" } }));
        await create();
        await create();
        res.json({ ok: true });
      })
      .get("/rule", async (req, res) => {
        await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) =>
          tx.user.create({ data: { username: "UPPER-CASE", displayName: "breaks a CHECK" } }),
        );
        res.json({ ok: true });
      })
      .get("/bad-uuid", async (req, res) => {
        await prisma.department.findUnique({ where: { id: "not-a-uuid" } });
        res.json({ ok: true });
      });
  },
};

/** The test-only approval kind (slice 2 spec, section 8): retire a department, decided by someone holding platform.users.manage. */
export const PROBE_APPROVAL_KIND = "probe.department_retire";
/** The named lock the probe kind's decisions take. */
export const PROBE_APPROVAL_LOCK = "probe.approvals";

// Carries "this request sent X-Probe-Fail: 1" from the /approvals router into
// the probe kind's apply, which the engine calls without the request.
const probeFailure = new AsyncLocalStorage();

/** The department's state the probe kind's approver signs. */
async function departmentState(tx, id) {
  const [d] = await tx.$queryRaw`SELECT code, name, active FROM department WHERE id = ${id}::uuid`;
  if (!d) throw new Error("probe kind: no such department");
  return { code: d.code, name: d.name, active: d.active };
}

/** What the probe kind's onDecided saw, oldest first: { subjectId, action, actorId }. */
export const probeDecided = [];

/**
 * The probe kind. Its apply retires the department (active = false), then,
 * when the request carried X-Probe-Fail: 1, throws after that write.
 * annotate marks a request whose department is already retired.
 */
export const probeRetireKind = Object.freeze({
  kind: PROBE_APPROVAL_KIND,
  title: "Retire a department",
  approvePermission: "platform.users.manage",
  readPermission: "platform.users.read",
  lockName: PROBE_APPROVAL_LOCK,
  payload: (tx, subjectId) => departmentState(tx, subjectId),
  describe: async (tx, request) => ({ department: await departmentState(tx, request.subjectId) }),
  annotate: async (tx, requests) => {
    const ids = requests.map((r) => r.subjectId);
    const rows = await tx.$queryRaw`SELECT id::text AS id, active FROM department WHERE id = ANY(${ids}::uuid[])`;
    const active = new Map(rows.map((r) => [r.id, r.active]));
    return new Map(requests.map((r) => [r.id, { blockedBy: active.get(r.subjectId) === false ? "already_retired" : null }]));
  },
  onDecided: async (tx, request, { action, actor }) => {
    probeDecided.push({ subjectId: request.subjectId, action, actorId: actor.userId });
  },
  apply: async (tx, request) => {
    const retired = await tx.$executeRaw`UPDATE department SET active = false WHERE id = ${request.subjectId}::uuid AND active`;
    if (retired !== 1) throw problems.conflict("This department is already retired");
    if (probeFailure.getStore() === true) throw new Error("probe failure after the write");
    return { retired };
  },
});

const probeApprovalBody = z
  .object({ departmentId: z.uuid(), summary: z.string().default("Retire a department") })
  .strict();

/**
 * A fresh approvals engine with the probe kind registered, and the modules a
 * test context mounts for it: POST /probe-approvals { departmentId, summary? }
 * (any signed-in user asks for a department to be retired; 201 { id,
 * payloadHash }) and /approvals, which honours X-Probe-Fail: 1. Mount them
 * instead of the default modules: createTestContext({ modules: [probeModule, ...probe.modules] }).
 */
export function createProbeApprovals() {
  const approvals = createApprovals();
  approvals.registerKind(probeRetireKind);
  const maker = {
    path: "/probe-approvals",
    router: ({ auth, prisma }) =>
      express
        .Router()
        .post("/", auth.authenticate(), validate({ body: probeApprovalBody }), async (req, res) => {
          const out = await withTx(prisma, requestContext(req, res), (tx) =>
            approvals.requestApproval(tx, { kind: PROBE_APPROVAL_KIND, subjectId: req.body.departmentId, summary: req.body.summary }),
          );
          res.status(201).json(out);
        }),
  };
  const engine = approvals.module();
  const decisions = {
    path: engine.path,
    router: (deps) =>
      express
        .Router()
        .use((req, res, next) => probeFailure.run(req.get(PROBE_FAIL_HEADER) === "1", next))
        .use(engine.router(deps)),
  };
  return { approvals, modules: [maker, decisions] };
}

/** A department with a random code, for the probe kind to retire. */
export function createDepartment(prisma) {
  const code = `R${randomUUID().slice(0, 8)}`;
  return asSystem(prisma, (tx) => tx.department.create({ data: { code, name: `Retire ${code}` }, select: { id: true, code: true } }));
}

// ---- Billing fixtures (slice 2 spec, section 8). Services, price lists and
// tariff rows exist only behind an approved change line (the triggers of
// migration billing), so every fixture below goes through one: the change, its
// lines and its approval_request are written as the maker (the system user by
// default), then the request is approved as FIXTURE_APPROVER_ID, with every
// trigger on. Never a bare INSERT.

/** The user every fixture change is approved as: never the maker, so approval_request_maker_checker holds. No login. */
export const FIXTURE_APPROVER_ID = "6a1c0b7e-3f52-4d8a-9e41-0c7d2b95f3a6";

const FIXTURE_LINE_COLUMNS = Object.freeze({
  op: "op",
  code: "code",
  serviceId: "service_id",
  priceListId: "price_list_id",
  basisVersion: "basis_version",
  name: "name",
  category: "category",
  departmentId: "department_id",
  doctorPricing: "doctor_pricing",
  payerType: "payer_type",
  fallbackToCash: "fallback_to_cash",
  sourceRow: "source_row",
});

const randomHash = () => (randomUUID() + randomUUID()).replaceAll("-", "").slice(0, 64);

/**
 * Inserts an approval_request for `subjectId` as the current app.user_id, then
 * (unless `status` is PENDING) decides it: APPROVED or REJECTED as
 * FIXTURE_APPROVER_ID, WITHDRAWN as `makerId`. Runs on `owner` inside the
 * caller's transaction.
 */
async function fixtureRequest(owner, { kind, subjectId, summary, status, makerId }) {
  const { rows } = await owner.query(
    "INSERT INTO approval_request (kind, subject_id, summary, payload_hash) VALUES ($1, $2, $3, $4) RETURNING id::text AS id",
    [kind, subjectId, summary, randomHash()],
  );
  const requestId = rows[0].id;
  if (status !== "PENDING") {
    const decider = status === "WITHDRAWN" ? makerId : FIXTURE_APPROVER_ID;
    await owner.query("SELECT set_config('app.user_id', $1, true)", [decider]);
    await owner.query("UPDATE approval_request SET status = $2, decision_note = $3 WHERE id = $1", [
      requestId,
      status,
      status === "REJECTED" ? "Rejected by a test fixture" : null,
    ]);
  }
  return requestId;
}

/** Runs fn inside a transaction on `owner` (or inside the caller's, when `inTransaction`), as `userId`. */
async function ownerTx(owner, userId, inTransaction, fn) {
  if (!inTransaction) await owner.query("BEGIN");
  try {
    await owner.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const out = await fn();
    if (!inTransaction) await owner.query("COMMIT");
    return out;
  } catch (err) {
    if (!inTransaction) await owner.query("ROLLBACK");
    throw err;
  }
}

/**
 * A catalogue change with `lines` (camelCase: { op, code, serviceId,
 * priceListId, basisVersion, name, category, departmentId, doctorPricing,
 * payerType, fallbackToCash, sourceRow }), its billing.catalogue_change
 * request, approved (or left `status`), on the owner client `owner`.
 * `inTransaction`: the caller has begun a transaction on `owner` and ends it
 * (app.user_id is then left set to the decider). Returns { changeId, requestId, lineIds }.
 */
export async function approvedCatalogueFixture(owner, lines, { status = "APPROVED", makerId = SYSTEM_USER_ID, inTransaction = false } = {}) {
  return ownerTx(owner, makerId, inTransaction, async () => {
    const { rows } = await owner.query(
      "INSERT INTO catalogue_change (source, line_count) VALUES ('FORM', $1) RETURNING id::text AS id",
      [lines.length],
    );
    const changeId = rows[0].id;
    const lineIds = [];
    for (const [i, line] of lines.entries()) {
      const unknown = Object.keys(line).filter((k) => !Object.hasOwn(FIXTURE_LINE_COLUMNS, k));
      if (unknown.length > 0) throw new Error(`approvedCatalogueFixture: unknown line fields ${unknown.join(", ")}`);
      const cols = ["catalogue_change_id", "line_no", ...Object.values(FIXTURE_LINE_COLUMNS)];
      const values = [changeId, i + 1, ...Object.keys(FIXTURE_LINE_COLUMNS).map((k) => line[k] ?? null)];
      const r = await owner.query(
        `INSERT INTO catalogue_change_line (${cols.join(", ")}) VALUES (${cols.map((_, j) => `$${j + 1}`).join(", ")}) RETURNING id::text AS id`,
        values,
      );
      lineIds.push(r.rows[0].id);
    }
    const requestId = await fixtureRequest(owner, {
      kind: "billing.catalogue_change",
      subjectId: changeId,
      summary: "Test catalogue change",
      status,
      makerId,
    });
    return { changeId, requestId, lineIds };
  });
}

/**
 * A one-line tariff change for `key` ({ priceListId, serviceId, doctorId? })
 * effective `effectiveFrom` (YYYY-MM-DD; default the database's hospital
 * today), its billing.tariff_change request, approved (or left `status`), on
 * the owner client `owner`. Tariff rows written against `lineId` as his_app
 * then pass tariff_before_write, so only the rule under test can refuse them.
 * Returns { changeId, lineId, requestId, effectiveFrom }.
 */
export async function approvedLineFixture(
  owner,
  {
    key,
    action = "SET",
    amountPaise = action === "SET" ? 50_000 : null,
    effectiveFrom = null,
    basisTariffId = null,
    basisAmountPaise = null,
    reason = "REVISION",
    status = "APPROVED",
    makerId = SYSTEM_USER_ID,
    inTransaction = false,
  },
) {
  return ownerTx(owner, makerId, inTransaction, async () => {
    const { rows } = await owner.query(
      `INSERT INTO tariff_change (effective_from, reason, source, line_count)
       VALUES (coalesce($1::date, hospital_today()), $2, 'FORM', 1)
       RETURNING id::text AS id, effective_from::text AS effective_from`,
      [effectiveFrom, reason],
    );
    const changeId = rows[0].id;
    const line = await owner.query(
      `INSERT INTO tariff_change_line (tariff_change_id, line_no, price_list_id, service_id, doctor_id, action, amount_paise, basis_tariff_id, basis_amount_paise)
       VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8) RETURNING id::text AS id`,
      [changeId, key.priceListId, key.serviceId, key.doctorId ?? null, action, amountPaise, basisTariffId, basisAmountPaise],
    );
    const requestId = await fixtureRequest(owner, { kind: "billing.tariff_change", subjectId: changeId, summary: "Test tariff change", status, makerId });
    return { changeId, lineId: line.rows[0].id, requestId, effectiveFrom: rows[0].effective_from };
  });
}

/**
 * A billable service, created behind an approved SERVICE_CREATE line
 * (approvedCatalogueFixture, on a short-lived owner connection), then inserted
 * by the app role as the system user. Code T-XXXXXXXX unless given.
 * Returns { id, code, name, category, departmentId, doctorPricing }.
 */
export async function createService(prisma, overrides = {}) {
  const code = overrides.code ?? `T-${randomUUID().slice(0, 8).toUpperCase()}`;
  const data = {
    code,
    name: overrides.name ?? `Test service ${code}`,
    category: overrides.category ?? "INVESTIGATION",
    departmentId: overrides.departmentId ?? null,
    doctorPricing: overrides.doctorPricing ?? false,
  };
  const owner = await ownerClient();
  try {
    await approvedCatalogueFixture(owner, [{ op: "SERVICE_CREATE", ...data }]);
  } finally {
    await owner.end();
  }
  return asSystem(prisma, (tx) =>
    tx.billableService.create({ data, select: { id: true, code: true, name: true, category: true, departmentId: true, doctorPricing: true } }),
  );
}

/**
 * A panel price list, created behind an approved PRICE_LIST_CREATE line, then
 * inserted by the app role as the system user. Code TL-XXXXXXX unless given.
 * Returns { id, code, name, payerType, fallbackToCash }.
 */
export async function createPriceList(prisma, overrides = {}) {
  const code = overrides.code ?? `TL-${randomUUID().slice(0, 7).toUpperCase()}`;
  const data = {
    code,
    name: overrides.name ?? `Test panel ${code}`,
    payerType: overrides.payerType ?? "CORPORATE",
    fallbackToCash: overrides.fallbackToCash ?? false,
  };
  const owner = await ownerClient();
  try {
    await approvedCatalogueFixture(owner, [{ op: "PRICE_LIST_CREATE", ...data }]);
  } finally {
    await owner.end();
  }
  return asSystem(prisma, (tx) =>
    tx.priceList.create({ data, select: { id: true, code: true, name: true, payerType: true, fallbackToCash: true } }),
  );
}

/** The CASH price list's id (created by migration billing). */
export async function cashPriceListId(prisma) {
  const { id } = await prisma.priceList.findUniqueOrThrow({ where: { code: "CASH" }, select: { id: true } });
  return id;
}

/**
 * A doctor: a staff member with a working login holding the doctor role
 * (createStaffUser options apply). Returns { userId, staffId, employeeNo, username, password }.
 */
export async function createDoctor(prisma, overrides = {}) {
  const user = await createStaffUser(prisma, { roles: ["doctor"], ...overrides });
  const row = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { staffId: true, staff: { select: { employeeNo: true } } },
  });
  return { userId: user.id, staffId: row.staffId, employeeNo: row.staff.employeeNo, username: user.username, password: user.password };
}

/**
 * A billing executive (proposes prices) and a billing head (approves them),
 * new staff users logged in through the context's app: { executive, head },
 * each { user, browser } as loginAs returns.
 */
export async function billingActors(ctx) {
  const [executive, head] = await Promise.all([loginAs(ctx, { roles: ["billing_executive"] }), loginAs(ctx, { roles: ["billing_head"] })]);
  return { executive, head };
}

// The actors approvedTariffs uses when none are given: one pair per test context.
const fixtureBillingActors = new WeakMap();

/**
 * Prices through the real path: `lines` ([{ priceListCode, serviceCode,
 * doctorEmployeeNo?, action? = "SET", amountPaise? }]) proposed by a billing
 * executive over POST /billing/tariff-changes, then approved by a billing head
 * over /approvals with the payload hash the head was shown. `effectiveFrom`
 * defaults to the app clock's hospital date (the database's real date must
 * allow it). A refused approval is withdrawn before this throws, so no
 * PENDING request outlives it. Returns { approvalRequestId, tariffChangeId, result }.
 */
export async function approvedTariffs(ctx, lines, { effectiveFrom, reason = "REVISION", actors } = {}) {
  let who = actors ?? fixtureBillingActors.get(ctx);
  if (!who) {
    who = await billingActors(ctx);
    fixtureBillingActors.set(ctx, who);
  }
  const body = { effectiveFrom: effectiveFrom ?? hospitalDate(ctx.clock.now()), reason, lines: lines.map((l) => ({ action: "SET", ...l })) };
  const proposed = await who.executive.browser.post("/api/v1/billing/tariff-changes", body, { "Idempotency-Key": randomUUID() });
  if (proposed.status !== 201) throw new Error(`approvedTariffs: the proposal answered ${proposed.status} ${JSON.stringify(proposed.body)}`);
  const id = proposed.body.approvalRequest.id;
  const detail = await who.head.browser.get(`/api/v1/approvals/${id}`);
  const approved =
    detail.status === 200 ? await who.head.browser.post(`/api/v1/approvals/${id}/approve`, { expectedPayloadHash: detail.body.request.payloadHash }) : detail;
  if (approved.status !== 200) {
    await who.executive.browser.post(`/api/v1/approvals/${id}/withdraw`, {});
    throw new Error(`approvedTariffs: the approval answered ${approved.status} ${JSON.stringify(approved.body)}`);
  }
  return { approvalRequestId: id, tariffChangeId: proposed.body.tariffChangeId, result: approved.body.result };
}

/**
 * Catalogue changes through the real path: `lines` (catalogueLineInput
 * objects: { op, code, ... }) proposed by a billing executive over POST
 * /billing/catalogue-changes, then approved by a billing head over /approvals
 * with the payload hash the head was shown. A refused approval is withdrawn
 * before this throws, so no PENDING request outlives it.
 * Returns { approvalRequestId, catalogueChangeId, result }.
 */
export async function approvedCatalogue(ctx, lines, { note = null, actors } = {}) {
  let who = actors ?? fixtureBillingActors.get(ctx);
  if (!who) {
    who = await billingActors(ctx);
    fixtureBillingActors.set(ctx, who);
  }
  const proposed = await who.executive.browser.post("/api/v1/billing/catalogue-changes", { note, lines }, { "Idempotency-Key": randomUUID() });
  if (proposed.status !== 201) throw new Error(`approvedCatalogue: the proposal answered ${proposed.status} ${JSON.stringify(proposed.body)}`);
  const id = proposed.body.approvalRequest.id;
  const detail = await who.head.browser.get(`/api/v1/approvals/${id}`);
  const approved =
    detail.status === 200 ? await who.head.browser.post(`/api/v1/approvals/${id}/approve`, { expectedPayloadHash: detail.body.request.payloadHash }) : detail;
  if (approved.status !== 200) {
    await who.executive.browser.post(`/api/v1/approvals/${id}/withdraw`, {});
    throw new Error(`approvedCatalogue: the approval answered ${approved.status} ${JSON.stringify(approved.body)}`);
  }
  return { approvalRequestId: id, catalogueChangeId: proposed.body.catalogueChangeId, result: approved.body.result };
}

/**
 * A tariff change written as the owner, as `makerId`, that the API itself
 * would never accept (two lines for one key, or a second PENDING change for a
 * key), with a PENDING request a billing head can approve through the real
 * routes: the change and its lines are committed first, then the request is
 * inserted with the payload hash the billing.tariff_change kind computes.
 * `lines`: [{ priceListId, serviceId, doctorId?, action? = "SET", amountPaise?,
 * basisTariffId?, basisAmountPaise? }]. The caller withdraws the request
 * (as `makerId`) if it is still PENDING at the end of its test.
 * Returns { changeId, requestId, payloadHash }.
 */
export async function storedTariffChange(prisma, owner, { makerId, effectiveFrom, reason = "REVISION", lines }) {
  const changeId = await ownerTx(owner, makerId, false, async () => {
    const { rows } = await owner.query(
      "INSERT INTO tariff_change (effective_from, reason, source, line_count) VALUES ($1, $2, 'FORM', $3) RETURNING id::text AS id",
      [effectiveFrom, reason, lines.length],
    );
    for (const [i, l] of lines.entries()) {
      const action = l.action ?? "SET";
      await owner.query(
        `INSERT INTO tariff_change_line (tariff_change_id, line_no, price_list_id, service_id, doctor_id, action, amount_paise, basis_tariff_id, basis_amount_paise)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [rows[0].id, i + 1, l.priceListId, l.serviceId, l.doctorId ?? null, action, action === "SET" ? (l.amountPaise ?? 50_000) : null, l.basisTariffId ?? null, l.basisAmountPaise ?? null],
      );
    }
    return rows[0].id;
  });
  const payloadHash = payloadHashOf(tariffChangeKind.kind, changeId, await tariffChangeKind.payload(prisma, changeId));
  const requestId = await ownerTx(owner, makerId, false, async () => {
    const { rows } = await owner.query(
      "INSERT INTO approval_request (kind, subject_id, summary, payload_hash) VALUES ($1, $2, $3, $4) RETURNING id::text AS id",
      [tariffChangeKind.kind, changeId, "Test tariff change", payloadHash],
    );
    return rows[0].id;
  });
  return { changeId, requestId, payloadHash };
}

/**
 * The hospital modules a test app mounts by default: the same list the server
 * mounts (src/modules/index.js), built fresh for each context.
 */
export function defaultModules() {
  return createModules();
}

/**
 * An app on the test database. `clock` drives the app's and auth's now();
 * `modules` replaces [...defaultModules(), probeModule] (for a module built
 * with test limits, say); `logger` lets a test capture log lines.
 */
export async function createTestContext({ clock = createClock(Date.now()), config: overrides, modules, logger = pino({ level: "silent" }) } = {}) {
  const config = testConfig(overrides);
  const prisma = createPrisma({ url: config.DATABASE_URL, poolMax: 5 });
  const auth = createAuth({ config, prisma, logger, now: clock.now });
  const app = createApp({ config, prisma, logger, auth, now: clock.now, modules: modules ?? [...defaultModules(), probeModule] });
  APP_CLOCKS.set(app, clock); // two-step login codes are made for the app's time
  return {
    config,
    prisma,
    auth,
    app,
    clock,
    async close() {
      await auth.close();
      await prisma.$disconnect();
    },
  };
}

/** Forgets every rate-limit counter (logins and lookups), so limit tests do not depend on test order. */
export async function resetRateLimits(prisma) {
  await prisma.$executeRaw`DELETE FROM rate_limit`;
}

/** The older name of resetRateLimits. */
export const resetLoginLimits = resetRateLimits;

/** Runs a write as the system user (fixtures, and changes an admin would make). */
export function asSystem(prisma, fn) {
  return withTx(prisma, { userId: SYSTEM_USER_ID }, fn);
}

export async function ownerClient() {
  const client = new pg.Client({ connectionString: testDb().ownerUrl });
  await client.connect();
  return client;
}

/**
 * Runs one statement as the owner, the system user acting, and commits: for
 * fixtures the app role may not write (a login's kind, username or staff
 * link, say). Resolves to { rows, rowCount }.
 */
export async function ownerExec(sql, params = []) {
  const owner = await ownerClient();
  try {
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    const { rows, rowCount } = await owner.query(sql, params);
    await owner.query("COMMIT");
    return { rows, rowCount };
  } catch (err) {
    await owner.query("ROLLBACK");
    throw err;
  } finally {
    await owner.end();
  }
}

/**
 * Sets the expiry of grants (user_role ids) for a test, as the owner. The
 * database refuses an expiry at or before the grant's created_at, which is
 * database time, and tests run on clocks that may be behind it; so a grant
 * whose created_at is not before `expiresAt` is backdated to a day before.
 * his_stamp keeps created_at fixed, so it is off for this statement only,
 * inside this transaction (no other session sees it off). null clears it.
 */
export async function setGrantExpiry(grantIds, expiresAt) {
  const ids = [].concat(grantIds);
  const owner = await ownerClient();
  try {
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await owner.query("ALTER TABLE user_role DISABLE TRIGGER his_stamp");
    const { rowCount } = await owner.query(
      "UPDATE user_role SET expires_at = $2, created_at = LEAST(created_at, $2::timestamptz - interval '1 day') WHERE id = ANY($1::uuid[])",
      [ids, expiresAt],
    );
    await owner.query("ALTER TABLE user_role ENABLE TRIGGER his_stamp");
    if (rowCount !== ids.length) throw new Error(`setGrantExpiry: ${rowCount} of ${ids.length} grants found`);
    await owner.query("COMMIT");
  } catch (err) {
    await owner.query("ROLLBACK");
    throw err;
  } finally {
    await owner.end();
  }
}

/** The grant ids (user_role) a user holds that are not revoked. */
export async function liveGrantIds(prisma, userId) {
  const rows = await prisma.userRole.findMany({ where: { userId, revokedAt: null }, select: { id: true } });
  return rows.map((r) => r.id);
}

const hashCache = new Map();

// ---- Professional registrations. A clinical role (role.required_profession)
// is granted only to a staff member with a current verified registration
// (user_role_registration_guard, HIS10), so fixtures make one first, through
// the same rules as the app: entered as the acting user (the system user),
// its hr.professional_registration request approved and the registration
// verified as FIXTURE_REGISTRAR_ID, never the maker, with every trigger on.

/** The login every fixture registration is verified as: a SERVICE login, made once per database (no password, no staff record). */
export const FIXTURE_REGISTRAR_ID = "0f8e7d6c-5b4a-4c3d-9e2f-1a0b9c8d7e6f";
let registrarMade = null;

/** Makes the fixture registrar's login if this database has none (its kind needs the owner). */
export function ensureFixtureRegistrar() {
  registrarMade ??= ownerExec(
    `INSERT INTO app_user (id, username, display_name, kind, status, must_change_password)
     VALUES ($1, 'fixture_registrar', 'Fixture registrar', 'SERVICE', 'ACTIVE', false)
     ON CONFLICT (id) DO NOTHING`,
    [FIXTURE_REGISTRAR_ID],
  );
  return registrarMade;
}

/**
 * Inside the Prisma transaction `tx` (acting as someone, usually the system
 * user): a verified registration of `profession` for staff member `staffId`
 * (validUntil YYYY-MM-DD or null), its request approved by the fixture
 * registrar; the acting user is restored after. ensureFixtureRegistrar()
 * must have run. Resolves to { registrationId, requestId }.
 */
export async function verifiedRegistrationInTx(tx, { staffId, profession, validUntil = null, registeredOn = null, registrationNo = `FX-${randomUUID().slice(0, 8).toUpperCase()}`, council = "Fixture Council" }) {
  const [{ acting }] = await tx.$queryRaw`SELECT current_setting('app.user_id', true) AS acting`;
  const [reg] = await tx.$queryRaw`
    INSERT INTO professional_registration (staff_id, profession, council, registration_no, registered_on, valid_until)
    VALUES (${staffId}::uuid, ${profession}::hr_profession, ${council}, ${registrationNo}, ${registeredOn}::date, ${validUntil}::date)
    RETURNING id::text AS id`;
  const [req] = await tx.$queryRaw`
    INSERT INTO approval_request (kind, subject_id, summary, payload_hash)
    VALUES ('hr.professional_registration', ${reg.id}::uuid, 'Fixture registration', ${randomHash()})
    RETURNING id::text AS id`;
  await tx.$executeRaw`SELECT set_config('app.user_id', ${FIXTURE_REGISTRAR_ID}, true)`;
  await tx.$executeRaw`UPDATE approval_request SET status = 'APPROVED' WHERE id = ${req.id}::uuid`;
  await tx.$executeRaw`UPDATE professional_registration SET verified_at = now(), verified_by_id = ${FIXTURE_REGISTRAR_ID}::uuid WHERE id = ${reg.id}::uuid`;
  await tx.$executeRaw`SELECT set_config('app.user_id', ${acting ?? ""}, true)`;
  return { registrationId: reg.id, requestId: req.id };
}

/** A verified registration for staff member `staffId`, committed (verifiedRegistrationInTx's options). */
export async function addVerifiedRegistration(prisma, staffId, profession, opts = {}) {
  await ensureFixtureRegistrar();
  return asSystem(prisma, (tx) => verifiedRegistrationInTx(tx, { staffId, profession, ...opts }));
}

/** A unit (ward, OPD, ...) with a random code, for unit-scoped grants. */
export function createUnit(prisma, { kind = "OPD" } = {}) {
  const code = `U${randomUUID().slice(0, 8)}`;
  return asSystem(prisma, (tx) => tx.unit.create({ data: { code, name: `Test unit ${code}`, kind }, select: { id: true, code: true } }));
}

/**
 * A staff member with a login. Roles are seeded role codes, each granted
 * hospital-wide, or for one unit when `unitId` is given. A clinical role
 * (doctor, pharmacist) comes with a verified registration of its profession,
 * made first (verifiedRegistrationInTx), as the database requires.
 *
 * Two-step login (`mfa`): "auto" (the default) enrols the user, as a user
 * who has set it up, when a role they get requires it (it_admin), so
 * Browser.login completes the second step by itself; true always enrols;
 * false never does (a user the enrol gate stops). An enrolled user comes
 * back with `totpSecret` (the secret's bytes), otherwise null.
 */
export async function createStaffUser(
  prisma,
  {
    password = "correct horse battery",
    userStatus = "ACTIVE",
    staffStatus = "ACTIVE",
    accessEndsAt = null,
    mustChangePassword = false,
    roles = ["it_admin"],
    unitId = null,
    mfa = "auto",
    departmentId = null, // the staff record's department (OPD doctors work in one)
    fullName = null,
  } = {},
) {
  if (mfa !== "auto" && mfa !== true && mfa !== false) throw new TypeError('createStaffUser: mfa is "auto", true or false');
  const username = `u_${randomUUID().slice(0, 8)}`;
  if (!hashCache.has(password)) hashCache.set(password, await hashPassword(password));
  await ensureFixtureRegistrar();
  const user = await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    const designation = await tx.designation.findUniqueOrThrow({ where: { code: "IT_ADMIN" }, select: { id: true } });
    const staff = await tx.staff.create({
      data: {
        employeeNo: `E-${randomUUID().slice(0, 8)}`,
        fullName: fullName ?? `Test ${username}`,
        designationId: designation.id,
        departmentId,
        status: staffStatus,
        joinedOn: new Date(Date.UTC(2026, 0, 1)),
      },
      select: { id: true },
    });
    const u = await tx.user.create({
      data: { username, displayName: `Test ${username}`, status: userStatus, passwordHash: hashCache.get(password), mustChangePassword, accessEndsAt, staffId: staff.id },
      select: { id: true },
    });
    let needsTwoStep = false;
    const registered = new Set();
    for (const code of roles) {
      const role = await tx.role.findUniqueOrThrow({ where: { code }, select: { id: true, requiresTwoFactor: true, requiredProfession: true } });
      if (role.requiredProfession !== null && !registered.has(role.requiredProfession)) {
        await verifiedRegistrationInTx(tx, { staffId: staff.id, profession: role.requiredProfession });
        registered.add(role.requiredProfession);
      }
      await tx.userRole.create({ data: { userId: u.id, roleId: role.id, unitId }, select: { id: true } });
      needsTwoStep ||= role.requiresTwoFactor;
    }
    const totpSecret = mfa === true || (mfa === "auto" && needsTwoStep) ? await enrolInTx(tx, u.id, username) : null;
    return { ...u, totpSecret };
  });
  return { id: user.id, username, password, totpSecret: user.totpSecret };
}

// ---- Two-step login fixtures. An enrolled test user's secret is kept here,
// by username, with the last time step this process used, so a login or a
// re-authentication never reuses a step (the API refuses a replayed code).

const TWO_STEP_USERS = new Map(); // username -> { secret, lastStep }
const APP_CLOCKS = new WeakMap(); // app -> the clock createTestContext gave it

// The database lets only the user set up their own two-step login
// (user_mfa_guard), so the row is written acting as the user, and the
// transaction then acts as before.
async function enrolInTx(tx, userId, username) {
  const secret = newTotpSecret();
  const key = createSecretKey(Buffer.from(TEST_TOTP_ENC_KEY, "base64"));
  const [{ acting }] = await tx.$queryRaw`SELECT current_setting('app.user_id', true) AS acting`;
  await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true)`;
  await tx.userMfa.create({ data: { userId, secretEnc: sealTotpSecret(key, userId, secret), enabledAt: new Date(), lastStep: null }, select: { userId: true } });
  await tx.$executeRaw`SELECT set_config('app.user_id', ${acting ?? ""}, true)`;
  TWO_STEP_USERS.set(username, { secret, lastStep: -1 });
  return secret;
}

/**
 * Enrols an existing login (made without it, or through the API) in two-step
 * login directly in the database, as if it had been set up: { id, username }.
 * Resolves to the secret's bytes. Browser.login then completes its second step.
 */
export function enrolTwoStep(prisma, { id, username }) {
  return asSystem(prisma, (tx) => enrolInTx(tx, id, username));
}

/**
 * A valid, unused code for an enrolled test user at the clock's time (the
 * app's clock for a context's app): the earliest step of the accepted window
 * (one step either side) that is later than the last one used, so at most
 * three per user per 30 seconds of frozen test time. Throws when none is left.
 */
export function nextTotpCode(username, clock = { now: () => new Date() }) {
  const entry = TWO_STEP_USERS.get(username);
  if (!entry) throw new Error(`nextTotpCode: ${username} was not enrolled by a test fixture`);
  const current = totpStep(clock.now());
  for (let step = current - TOTP_WINDOW_STEPS; step <= current + TOTP_WINDOW_STEPS; step++) {
    if (step > entry.lastStep) {
      entry.lastStep = step;
      return totpCodeForStep(entry.secret, step);
    }
  }
  throw new Error(`nextTotpCode: every code in the window was used for ${username}; advance the test clock 30 s`);
}

/**
 * Sets up two-step login through the API for `username`, logged in on
 * `browser` (a context's app): POST /auth/mfa/enrol/start, then /confirm
 * with a code for the app's time. Resolves to { secret (bytes),
 * recoveryCodes, start, confirm } (the last two: the responses). The
 * username's codes are then tracked like a fixture's (nextTotpCode,
 * Browser.login).
 */
export async function enrolThroughApi(browser, username) {
  const start = await browser.post("/api/v1/auth/mfa/enrol/start", {});
  if (start.status !== 200) throw new Error(`enrolThroughApi: start answered ${start.status} ${start.body?.code ?? ""}`);
  const secret = base32Decode(start.body.secret);
  TWO_STEP_USERS.set(username, { secret, lastStep: -1 });
  const confirm = await browser.post("/api/v1/auth/mfa/enrol/confirm", { code: nextTotpCode(username, clockOfApp(browser.app)) });
  if (confirm.status !== 200) throw new Error(`enrolThroughApi: confirm answered ${confirm.status} ${confirm.body?.code ?? ""}`);
  return { secret, recoveryCodes: confirm.body.recoveryCodes, start, confirm };
}

/** Whether a test fixture enrolled this username in two-step login. */
export function isTwoStepFixture(username) {
  return TWO_STEP_USERS.has(username);
}

/** The clock of an app made by createTestContext (the real clock otherwise). */
export function clockOfApp(app) {
  return APP_CLOCKS.get(app) ?? { now: () => new Date() };
}

/**
 * A new staff user with these roles (hospital-wide, or for `unitId`), logged
 * in through the context's app. Throws if the login does not succeed.
 */
export async function loginAs(ctx, { roles, unitId, ...opts } = {}) {
  const user = await createStaffUser(ctx.prisma, { roles, unitId, ...opts });
  const browser = new Browser(ctx.app);
  const res = await browser.login(user.username, user.password);
  if (res.status !== 200) throw new Error(`loginAs: login answered ${res.status} ${res.body?.code ?? ""}`);
  if (res.body?.status === "second_step") throw new Error("loginAs: the login stopped at a second step no fixture can complete");
  return { user, browser };
}

/**
 * Minimal browser: keeps cookies by name and path, honours Max-Age=0 and past
 * Expires, sends the CSRF header and Origin on state-changing requests.
 * (supertest's agent drops Secure cookies over http, so it cannot be used.)
 */
export class Browser {
  constructor(app, cookies = new Map()) {
    this.app = app;
    this.cookies = cookies;
  }

  clone() {
    return new Browser(this.app, new Map([...this.cookies].map(([k, v]) => [k, { ...v }])));
  }

  cookie(name) {
    for (const c of this.cookies.values()) if (c.name === name) return c.value;
    return undefined;
  }

  cookieHeader(urlPath) {
    return [...this.cookies.values()]
      .filter((c) => urlPath === c.path || urlPath.startsWith(c.path.endsWith("/") ? c.path : `${c.path}/`))
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
  }

  store(res) {
    for (const line of [].concat(res.headers["set-cookie"] ?? [])) {
      const [pair, ...attrs] = line.split(";").map((s) => s.trim());
      const i = pair.indexOf("=");
      const name = pair.slice(0, i);
      const value = pair.slice(i + 1);
      const attr = Object.fromEntries(attrs.map((a) => {
        const j = a.indexOf("=");
        return j < 0 ? [a.toLowerCase(), true] : [a.slice(0, j).toLowerCase(), a.slice(j + 1)];
      }));
      const key = `${name}|${attr.path ?? "/"}`;
      const expired = attr["max-age"] === "0" || (attr.expires && new Date(attr.expires).getTime() <= Date.now());
      if (expired) this.cookies.delete(key);
      else this.cookies.set(key, { name, value, path: attr.path ?? "/", raw: line });
    }
  }

  async send(method, urlPath, body, headers = {}) {
    let req = request(this.app)[method](urlPath);
    const cookie = this.cookieHeader(urlPath);
    if (cookie) req = req.set("Cookie", cookie);
    if (method !== "get") {
      req = req.set("Origin", ORIGIN);
      const csrf = this.cookie("__Host-his_csrf");
      if (csrf) req = req.set("X-CSRF-Token", csrf);
    }
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    if (body !== undefined) req = req.send(body);
    const res = await req;
    this.store(res);
    return res;
  }

  get(urlPath, headers) {
    return this.send("get", urlPath, undefined, headers);
  }

  post(urlPath, body, headers) {
    return this.send("post", urlPath, body, headers);
  }

  patch(urlPath, body, headers) {
    return this.send("patch", urlPath, body, headers);
  }

  put(urlPath, body, headers) {
    return this.send("put", urlPath, body, headers);
  }

  /**
   * Logs in. When the API asks for the second step and a test fixture
   * enrolled this username, it is completed with the next unused code (unless
   * { secondStep: false }), and that answer is returned instead.
   */
  async login(username, password, { secondStep = true } = {}) {
    await this.get("/api/v1/auth/csrf");
    const res = await this.post("/api/v1/auth/login", { username, password });
    if (!secondStep || res.status !== 200 || res.body?.status !== "second_step" || !isTwoStepFixture(username)) return res;
    return this.post("/api/v1/auth/login/verify", { code: nextTotpCode(username, clockOfApp(this.app)) });
  }

  refresh() {
    return this.post("/api/v1/auth/refresh");
  }

  me() {
    return this.get("/api/v1/auth/me");
  }
}

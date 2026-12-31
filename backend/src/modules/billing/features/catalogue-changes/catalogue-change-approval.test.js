// Approving a catalogue change (spec section 3.8): what apply writes for each
// op (versions start at 0 or move by one, with audit rows), a falling-back
// panel used by resolvePrices once it has prices, and every refusal: a price
// approved since a deactivation was proposed, a target changed or deactivated
// since, a code taken since, the maker approving their own change, a payload
// that is not the one on the approver's screen, and approvers without the
// catalogue permission hospital-wide. A refusal writes nothing and leaves the
// request PENDING.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createBillingModule, resolvePrices } from "#modules/billing/index.js";
import { createApprovals } from "#platform/approvals/index.js";
import {
  approvedCatalogue,
  approvedCatalogueFixture,
  approvedTariffs,
  asSystem,
  billingActors,
  cashPriceListId,
  createPriceList,
  createService,
  createTestContext,
  createUnit,
  loginAs,
  ownerClient,
} from "#test/helpers.js";

const BILLING = "/api/v1/billing";
const APPROVALS = "/api/v1/approvals";

let ctx;
let owner;
let actors;
let today;
let cashId;
const toWithdraw = [];

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  actors = await billingActors(ctx);
  today = hospitalDate(ctx.clock.now());
  cashId = await cashPriceListId(ctx.prisma);
});

afterEach(async () => {
  // No PENDING request outlives its test.
  while (toWithdraw.length > 0) {
    const { id, who } = toWithdraw.pop();
    const res = await who.browser.post(`${APPROVALS}/${id}/withdraw`, {});
    if (res.status !== 200 && res.body.code !== "approval_already_decided") throw new Error(`withdraw answered ${res.status}`);
  }
});

afterAll(async () => {
  await owner.end();
  await ctx.close();
});

const hex = () => randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
const serviceCode = () => `T-${hex()}`;
const panelCode = () => `TL-${hex().slice(0, 7)}`;
const createLine = (code, over = {}) => ({ op: "SERVICE_CREATE", code, name: `New service ${code}`, category: "INVESTIGATION", departmentCode: null, doctorPricing: false, ...over });
const updateLine = (s, over = {}) => ({ op: "SERVICE_UPDATE", code: s.code, name: s.name, category: s.category, departmentCode: null, doctorPricing: s.doctorPricing, ...over });
const deactivateLine = (code) => ({ op: "SERVICE_DEACTIVATE", code });
const panelLine = (code, over = {}) => ({ op: "PRICE_LIST_CREATE", code, name: `New panel ${code}`, payerType: "CORPORATE", fallbackToCash: false, ...over });
const panelDeactivateLine = (code) => ({ op: "PRICE_LIST_DEACTIVATE", code });
const set = (priceListCode, svcCode, amountPaise) => ({ priceListCode, serviceCode: svcCode, action: "SET", amountPaise });
const rows = async (sql, params) => (await owner.query(sql, params)).rows;

/** Proposes `lines` as the executive: { id, catalogueChangeId }. Withdrawn after the test unless decided. */
async function propose(lines, { who = actors.executive, note = null } = {}) {
  const res = await who.browser.post(`${BILLING}/catalogue-changes`, { note, lines }, { "Idempotency-Key": randomUUID() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  toWithdraw.push({ id: res.body.approvalRequest.id, who });
  return { id: res.body.approvalRequest.id, catalogueChangeId: res.body.catalogueChangeId };
}
const detail = async (id, who = actors.head) => {
  const res = await who.browser.get(`${APPROVALS}/${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.request;
};
/** Approves with the payload hash `who` was shown (or `hash`). */
const approve = async (id, { who = actors.head, hash } = {}) =>
  who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: hash ?? (await detail(id, who)).payloadHash });
const status = async (id) => (await rows("SELECT status::text AS s FROM approval_request WHERE id = $1", [id]))[0].s;
const serviceRow = async (code) =>
  (
    await rows(
      `SELECT id::text AS id, name, category::text AS category, department_id::text AS department_id, doctor_pricing, active, version, created_by_id::text AS by
         FROM billable_service WHERE code = $1`,
      [code],
    )
  )[0] ?? null;
const panelRow = async (code) =>
  (await rows("SELECT id::text AS id, name, payer_type::text AS payer_type, fallback_to_cash, active, version, created_by_id::text AS by FROM price_list WHERE code = $1", [code]))[0] ?? null;
const audit = (table, rowId) => rows("SELECT action, user_id::text AS user_id, changed_fields FROM audit_event WHERE table_name = $1 AND row_id = $2 ORDER BY occurred_at, id", [table, rowId]);

/** A department with an upper-case code. */
function department() {
  const code = `TD${hex()}`;
  return asSystem(ctx.prisma, (tx) => tx.department.create({ data: { code, name: `Test department ${code}` }, select: { id: true, code: true, name: true } }));
}

function expectProblem(res, statusCode, code) {
  expect(res.headers["content-type"], JSON.stringify(res.body)).toMatch(/^application\/problem\+json/);
  expect(res.status, JSON.stringify(res.body)).toBe(statusCode);
  expect(res.body).toMatchObject({ status: statusCode, code });
}

describe("the kind", () => {
  it("createBillingModule registers billing.tariff_change, billing.catalogue_change (one billing.tariff lock), then billing.discount, billing.refund and billing.discharge_credit (a lock each)", () => {
    const approvals = createApprovals();
    createBillingModule({ approvals });
    expect(approvals.kinds().map((k) => [k.kind, k.title, k.approvePermission, k.readPermission, k.lockName, k.txTimeoutMs, k.annotate === null])).toEqual([
      ["billing.tariff_change", "Tariff change", "billing.tariff.approve", "billing.tariff.read", "billing.tariff", 15_000, false],
      ["billing.catalogue_change", "Catalogue change", "billing.catalogue.approve", "billing.tariff.read", "billing.tariff", 15_000, true],
      ["billing.discount", "Discount", "billing.discount.approve", "billing.discount.read", "billing.discount", 5_000, false],
      ["billing.refund", "Refund", "billing.refund.approve", "billing.refund.read", "billing.refund", 5_000, false],
      ["billing.discharge_credit", "Discharge credit", "billing.discharge_credit.approve", "billing.ip_bill.read", "billing.discharge_credit", 5_000, false], // slice 24
      ["billing.payer_change", "Change of payer", "billing.payer.change.approve", "billing.payer.read", "billing.payer_change", 5_000, false], // slice 27
      ["billing.package_change", "Package change", "billing.package.change.approve", "billing.package.read", "billing.package_change", 5_000, false],
      ["billing.package_attach", "Package on an admission", "billing.package.attach.approve", "billing.package.read", "billing.package_attach", 5_000, false],
      ["billing.claim_close", "Claim write-off", "billing.claim.close.approve", "billing.insurance.read", "billing.claim_close", 5_000, false],
      ["billing.ip_concession", "Inpatient concession", "billing.concession.approve", "billing.concession.read", "billing.ip_concession", 5_000, false], // slice 28
      ["billing.approval_limit_change", "Approval limit change", "billing.approval_limit.change.approve", "billing.approval_limit.read", "billing.approval_limit", 5_000, false],
    ]);
  });
});

describe("what apply writes", () => {
  it("each op writes exactly what its line says: new rows at version 0 and active, changes moving the version by one; audit_event records each", async () => {
    const [dept, dept2] = [await department(), await department()];
    const [updated, gone] = [await createService(ctx.prisma), await createService(ctx.prisma)];
    const oldPanel = await createPriceList(ctx.prisma);
    const [newService, newPanel] = [serviceCode(), panelCode()];
    const { id } = await propose([
      createLine(newService, { name: "Thyroid profile", departmentCode: dept.code, doctorPricing: true, category: "INVESTIGATION" }),
      updateLine(updated, { name: "Renamed service", category: "PROCEDURE", departmentCode: dept2.code, doctorPricing: true }),
      deactivateLine(gone.code),
      panelLine(newPanel, { name: "Falling back panel", payerType: "TPA", fallbackToCash: true }),
      panelDeactivateLine(oldPanel.code),
    ]);

    const res = await approve(id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({
      request: expect.objectContaining({ id, kind: "billing.catalogue_change", status: "APPROVED", decidedBy: expect.objectContaining({ id: actors.head.user.id }) }),
      result: { servicesCreated: 1, servicesUpdated: 1, servicesDeactivated: 1, panelsCreated: 1, panelsDeactivated: 1 },
    });
    const head = actors.head.user.id;
    const created = await serviceRow(newService);
    expect(created).toEqual({ id: expect.any(String), name: "Thyroid profile", category: "INVESTIGATION", department_id: dept.id, doctor_pricing: true, active: true, version: 0, by: head });
    expect(await serviceRow(updated.code)).toEqual({ id: updated.id, name: "Renamed service", category: "PROCEDURE", department_id: dept2.id, doctor_pricing: true, active: true, version: 1, by: expect.any(String) });
    expect(await serviceRow(gone.code)).toMatchObject({ name: gone.name, category: gone.category, department_id: null, active: false, version: 1 });
    const panel = await panelRow(newPanel);
    expect(panel).toEqual({ id: expect.any(String), name: "Falling back panel", payer_type: "TPA", fallback_to_cash: true, active: true, version: 0, by: head });
    expect(await panelRow(oldPanel.code)).toMatchObject({ name: oldPanel.name, active: false, version: 1 });

    expect(await audit("billable_service", created.id)).toEqual([expect.objectContaining({ action: "INSERT", user_id: head })]);
    expect(await audit("price_list", panel.id)).toEqual([expect.objectContaining({ action: "INSERT", user_id: head })]);
    const [, update] = await audit("billable_service", updated.id);
    expect(update).toMatchObject({ action: "UPDATE", user_id: head });
    expect(update.changed_fields).toEqual(["category", "department_id", "doctor_pricing", "name"]); // field names, never values
    const [, deactivation] = await audit("billable_service", gone.id);
    expect(deactivation).toMatchObject({ action: "UPDATE", user_id: head });
    expect(deactivation.changed_fields).toEqual(["active"]);
    const [, panelEnd] = await audit("price_list", oldPanel.id);
    expect(panelEnd).toMatchObject({ action: "UPDATE", user_id: head, changed_fields: ["active"] });

    // The decided request shows no staleLines; its previews keep the ops and codes.
    const shown = await detail(id);
    expect(shown.detail).toMatchObject({ note: null, source: "FORM", fileName: null, fileSha256: null, lineCount: 5, staleLines: [] });
    expect(shown.detail.lines.map((l) => [l.line, l.op, l.code])).toEqual([
      [1, "SERVICE_CREATE", newService],
      [2, "SERVICE_UPDATE", updated.code],
      [3, "SERVICE_DEACTIVATE", gone.code],
      [4, "PRICE_LIST_CREATE", newPanel],
      [5, "PRICE_LIST_DEACTIVATE", oldPanel.code],
    ]);
  });

  it("a panel created with fallback_to_cash is used by resolvePrices as a falling-back list once it has prices", async () => {
    const code = panelCode();
    await approvedCatalogue(ctx, [panelLine(code, { payerType: "TPA", fallbackToCash: true })], { actors });
    const panel = await panelRow(code);
    const [own, cashOnly] = [await createService(ctx.prisma), await createService(ctx.prisma)];
    await approvedTariffs(ctx, [set("CASH", own.code, 10_000), set("CASH", cashOnly.code, 20_000), set(code, own.code, 9_000)], { actors });
    const out = await resolvePrices(ctx.prisma, { priceListId: panel.id, on: today, items: [{ serviceId: own.id }, { serviceId: cashOnly.id }] });
    expect(out).toEqual([
      expect.objectContaining({ serviceId: own.id, status: "PRICED", amountPaise: 9_000, priceListId: panel.id, basis: "LIST" }),
      expect.objectContaining({ serviceId: cashOnly.id, status: "PRICED", amountPaise: 20_000, priceListId: cashId, basis: "CASH" }),
    ]);
  });

  it("a deactivation whose only price was cancelled before it started is approved: the database agrees", async () => {
    const s = await createService(ctx.prisma);
    const d = addDays(today, 3);
    await approvedTariffs(ctx, [set("CASH", s.code, 10_000)], { effectiveFrom: d, actors });
    await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: s.code, action: "END" }], { effectiveFrom: d, actors });
    const { result } = await approvedCatalogue(ctx, [deactivateLine(s.code)], { actors });
    expect(result).toMatchObject({ servicesDeactivated: 1 });
    expect(await serviceRow(s.code)).toMatchObject({ active: false, version: 1 });
  });
});

describe("refusals at approval (nothing written, the request stays PENDING)", () => {
  it("a price approved between the proposal and the approval of a deactivation: 409 catalogue_change_stale (prices_in_force); staleLines lists it", async () => {
    const [other, s] = [await createService(ctx.prisma), await createService(ctx.prisma)];
    const panel = await createPriceList(ctx.prisma);
    const { id } = await propose([deactivateLine(other.code), deactivateLine(s.code), panelDeactivateLine(panel.code)]);
    expect((await detail(id)).detail.staleLines).toEqual([]);
    // Neither kind blocks the other's proposal: the price is approved first.
    await approvedTariffs(ctx, [set("CASH", s.code, 10_000), set(panel.code, other.code, 5_000)], { effectiveFrom: addDays(today, 1), actors });

    const shown = await detail(id);
    const stale = [
      { line: 1, code: "prices_in_force" },
      { line: 2, code: "prices_in_force" },
      { line: 3, code: "prices_in_force" },
    ];
    expect(shown.detail.staleLines).toEqual(stale);
    const res = await approve(id, { hash: shown.payloadHash });
    // Nothing written first (the database's own refusal, HIS06, would leave the same), then the app's answer.
    expect(await status(id)).toBe("PENDING");
    for (const code of [other.code, s.code]) expect(await serviceRow(code)).toMatchObject({ active: true, version: 0 });
    expect(await panelRow(panel.code)).toMatchObject({ active: true, version: 0 });
    expectProblem(res, 409, "catalogue_change_stale");
    expect(res.body.lines).toEqual(stale);
  });

  it("a service changed by another approved request in between (an owner fixture on the same basis): 409 catalogue_change_stale (changed_since_proposed)", async () => {
    const [s, untouched] = [await createService(ctx.prisma), await createService(ctx.prisma)];
    const { id } = await propose([updateLine(untouched, { name: "Renamed too" }), updateLine(s, { name: "Renamed by the API" })]);
    await approvedCatalogueFixture(owner, [{ op: "SERVICE_UPDATE", code: s.code, serviceId: s.id, basisVersion: 0, name: "Renamed elsewhere", category: s.category, doctorPricing: false }]);
    await asSystem(ctx.prisma, (tx) => tx.$executeRaw`UPDATE billable_service SET name = 'Renamed elsewhere', version = version + 1 WHERE id = ${s.id}::uuid`);

    const shown = await detail(id);
    expect(shown.detail.staleLines).toEqual([{ line: 2, code: "changed_since_proposed" }]);
    // The preview's before is the row as it is now.
    expect(shown.detail.lines[1]).toMatchObject({ before: { name: "Renamed elsewhere" }, after: { name: "Renamed by the API" }, changed: ["name"] });
    const res = await approve(id, { hash: shown.payloadHash });
    expectProblem(res, 409, "catalogue_change_stale");
    expect(res.body.lines).toEqual([{ line: 2, code: "changed_since_proposed" }]);
    expect(await status(id)).toBe("PENDING");
    expect(await serviceRow(s.code)).toMatchObject({ name: "Renamed elsewhere", version: 1 });
    expect(await serviceRow(untouched.code)).toMatchObject({ name: untouched.name, version: 0 }); // all or nothing
  });

  it("a target deactivated since, or a code taken since by a writer outside the API: 409 with service_inactive and code_taken", async () => {
    const s = await createService(ctx.prisma);
    const code = serviceCode();
    const { id } = await propose([updateLine(s, { name: "Renamed" }), createLine(code)]);
    await approvedCatalogueFixture(owner, [{ op: "SERVICE_DEACTIVATE", code: s.code, serviceId: s.id, basisVersion: 0 }]);
    await asSystem(ctx.prisma, (tx) => tx.$executeRaw`UPDATE billable_service SET active = false, version = version + 1 WHERE id = ${s.id}::uuid`);
    await createService(ctx.prisma, { code });

    const res = await approve(id);
    expectProblem(res, 409, "catalogue_change_stale");
    expect(res.body.lines).toEqual([
      { line: 1, code: "service_inactive" },
      { line: 2, code: "code_taken" },
    ]);
    expect(await status(id)).toBe("PENDING");
  });

  it("a department deactivated since: 409 catalogue_change_stale (unknown_department)", async () => {
    const dept = await department();
    const code = serviceCode();
    const { id } = await propose([createLine(code, { departmentCode: dept.code })]);
    await asSystem(ctx.prisma, (tx) => tx.department.update({ where: { id: dept.id }, data: { active: false } }));
    const res = await approve(id);
    expectProblem(res, 409, "catalogue_change_stale");
    expect(res.body.lines).toEqual([{ line: 1, code: "unknown_department" }]);
    expect(await serviceRow(code)).toBeNull();
  });

  it("the maker cannot approve their own catalogue change, even holding the approve permission: 403 approval_own_request; another head can", async () => {
    const both = await loginAs(ctx, { roles: ["billing_executive", "billing_head"] });
    const code = serviceCode();
    const { id } = await propose([createLine(code)], { who: both });
    expect((await both.browser.get(`${APPROVALS}/inbox`)).body.data.map((r) => r.id)).not.toContain(id);
    const own = await approve(id, { who: both });
    expectProblem(own, 403, "approval_own_request");
    expect(await status(id)).toBe("PENDING");
    expect(await serviceRow(code)).toBeNull();
    expect((await approve(id)).status).toBe(200);
    expect(await serviceRow(code)).toMatchObject({ active: true, version: 0 });
  });

  it("an expectedPayloadHash that is not the stored one: 409 approval_payload_changed", async () => {
    const code = serviceCode();
    const { id } = await propose([createLine(code)]);
    expectProblem(await approve(id, { hash: "0".repeat(64) }), 409, "approval_payload_changed");
    expect(await status(id)).toBe("PENDING");
    expect(await serviceRow(code)).toBeNull();
  });

  it("rejecting needs a note, writes nothing, and frees the targets", async () => {
    const code = serviceCode();
    const { id } = await propose([createLine(code)]);
    expectProblem(await actors.head.browser.post(`${APPROVALS}/${id}/reject`, {}), 422, "validation_failed");
    expect((await actors.head.browser.post(`${APPROVALS}/${id}/reject`, { note: "Use the existing service" })).status).toBe(200);
    expect(await status(id)).toBe("REJECTED");
    expect(await serviceRow(code)).toBeNull();
    const again = await actors.executive.browser.post(`${BILLING}/catalogue-changes/check`, { lines: [createLine(code)] });
    expect(again.body).toMatchObject({ ok: true, errors: [] });
  });
});

describe("who may approve and see", () => {
  it("a billing executive and a holder of billing.tariff.approve only: 403, and the request is absent from the latter's inbox; a unit-scoped head: 403 with the hospital-wide title", async () => {
    const code = serviceCode();
    const { id } = await propose([createLine(code)]);
    const hash = (await detail(id)).payloadHash;
    const role = `t_tariff_approve_${randomUUID().slice(0, 8)}`;
    await asSystem(ctx.prisma, async (tx) => {
      const r = await tx.role.create({ data: { code: role, name: "Test: tariff approve only", isSystem: false }, select: { id: true } });
      for (const permission of ["billing.tariff.approve", "billing.tariff.read"]) await tx.rolePermission.create({ data: { roleId: r.id, permission }, select: { roleId: true } });
    });
    const tariffApprover = await loginAs(ctx, { roles: [role] });
    const exec2 = await loginAs(ctx, { roles: ["billing_executive"] });
    const unitHead = await loginAs(ctx, { roles: ["billing_head"], unitId: (await createUnit(ctx.prisma)).id });

    expectProblem(await approve(id, { who: exec2, hash }), 403, "forbidden");
    expectProblem(await approve(id, { who: tariffApprover, hash }), 403, "forbidden");
    const scoped = await approve(id, { who: unitHead, hash });
    expectProblem(scoped, 403, "forbidden");
    expect(scoped.body.title).toBe("You hold this permission only for some units; this needs it hospital-wide");
    expect((await tariffApprover.browser.get(`${APPROVALS}/inbox`)).body.data.map((r) => r.id)).not.toContain(id);
    expect((await unitHead.browser.get(`${APPROVALS}/inbox`)).body).toEqual({ data: [], total: 0 });
    expect((await actors.head.browser.get(`${APPROVALS}/inbox`)).body.data.find((r) => r.id === id)).toMatchObject({ kind: "billing.catalogue_change", blockedBy: null });
    expect(await status(id)).toBe("PENDING");
  });

  it("a cashier reads the detail (billing.tariff.read); front office cannot", async () => {
    const s = await createService(ctx.prisma);
    const code = serviceCode();
    const { id } = await propose([createLine(code), deactivateLine(s.code)], { note: "Two lines" });
    const cashier = await loginAs(ctx, { roles: ["cashier"] });
    const frontOffice = await loginAs(ctx, { roles: ["front_office"] });
    const read = await cashier.browser.get(`${APPROVALS}/${id}`);
    expect(read.status).toBe(200);
    expect(read.body.request).toMatchObject({ kind: "billing.catalogue_change", title: "Catalogue change", summary: "Catalogue: 2 services (1 new, 1 deactivated); form", blockedBy: null });
    expect(read.body.request.detail).toEqual({
      note: "Two lines",
      source: "FORM",
      fileName: null,
      fileSha256: null,
      lineCount: 2,
      lines: [
        {
          line: 1,
          row: null,
          op: "SERVICE_CREATE",
          code,
          before: null,
          after: { name: `New service ${code}`, category: "INVESTIGATION", department: null, doctorPricing: false, active: true },
          changed: ["name", "category", "department", "doctorPricing", "active"],
          flags: [],
        },
        {
          line: 2,
          row: null,
          op: "SERVICE_DEACTIVATE",
          code: s.code,
          before: { name: s.name, category: s.category, department: null, doctorPricing: false, active: true },
          after: { name: s.name, category: s.category, department: null, doctorPricing: false, active: false },
          changed: ["active"],
          flags: [],
        },
      ],
      staleLines: [],
    });
    expect((await frontOffice.browser.get(`${APPROVALS}/${id}`)).status).toBe(403);
  });
});

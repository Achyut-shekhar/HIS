// Catalogue changes, maker side, through HTTP (spec sections 3.8 and 4.6):
// the happy path for each op and a batch of all five, replays, the check,
// every line code of section 3.8 steps 1 to 7, the contract, and who may
// propose. Every existing service, panel and price comes from an approved
// change; every PENDING request a test makes is withdrawn after it.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { withTx } from "#platform/db/tx.js";
import { canonicalJson } from "#platform/idempotency/index.js";
import {
  approvedCatalogue,
  approvedCatalogueFixture,
  approvedTariffs,
  asSystem,
  billingActors,
  Browser,
  createClock,
  createDoctor,
  createPriceList,
  createService,
  createTestContext,
  createUnit,
  loginAs,
  ownerClient,
} from "#test/helpers.js";
import { checkCatalogueLines } from "./catalogue-changes.service.js";

const URL = "/api/v1/billing/catalogue-changes";
const APPROVALS = "/api/v1/approvals";
const DAY = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNITS_ONLY = "You hold this permission only for some units; this needs it hospital-wide";

let ctx;
let owner;
let actors;
let today;
const toWithdraw = [];

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  actors = await billingActors(ctx);
  today = hospitalDate(ctx.clock.now());
});

afterEach(async () => {
  // No PENDING request outlives its test (another test's inbox must not see it).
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
const body = (lines, over = {}) => ({ note: null, lines, ...over });
const check = (lines, who = actors.executive) => who.browser.post(`${URL}/check`, body(lines));
async function submit(b, { key = randomUUID(), who = actors.executive } = {}) {
  const res = await who.browser.post(URL, b, { "Idempotency-Key": key });
  if (res.status === 201) toWithdraw.push({ id: res.body.approvalRequest.id, who });
  return res;
}
const rows = async (sql, params) => (await owner.query(sql, params)).rows;
const count = async (table) => (await rows(`SELECT count(*)::int AS n FROM ${table}`))[0].n;
/** Row counts of the tables a proposal writes, one query at a time (one owner connection). */
async function counts() {
  const out = [];
  for (const table of ["catalogue_change", "catalogue_change_line", "approval_request", "idempotency_key", "billable_service", "price_list"]) out.push(await count(table));
  return out;
}

// ---- Lines as the form sends them
const createLine = (code, over = {}) => ({ op: "SERVICE_CREATE", code, name: `New service ${code}`, category: "INVESTIGATION", departmentCode: null, doctorPricing: false, ...over });
/** A SERVICE_UPDATE that keeps service `s` (from createService) as it is, with `over`. */
const updateLine = (s, over = {}) => ({ op: "SERVICE_UPDATE", code: s.code, name: s.name, category: s.category, departmentCode: s.departmentCode ?? null, doctorPricing: s.doctorPricing, ...over });
const deactivateLine = (code) => ({ op: "SERVICE_DEACTIVATE", code });
const panelLine = (code, over = {}) => ({ op: "PRICE_LIST_CREATE", code, name: `New panel ${code}`, payerType: "CORPORATE", fallbackToCash: false, ...over });
const panelDeactivateLine = (code) => ({ op: "PRICE_LIST_DEACTIVATE", code });
const set = (priceListCode, svcCode, amountPaise, doctorEmployeeNo = null) => ({ priceListCode, serviceCode: svcCode, doctorEmployeeNo, action: "SET", amountPaise });
const end = (priceListCode, svcCode) => ({ priceListCode, serviceCode: svcCode, action: "END" });

/** A department with an upper-case code (the contract upper-cases codes), active unless `active` is false. */
async function department({ active = true } = {}) {
  const code = `TD${hex()}`;
  return asSystem(ctx.prisma, (tx) => tx.department.create({ data: { code, name: `Test department ${code}`, active }, select: { id: true, code: true, name: true } }));
}

/** Deactivates service `s` behind an approved fixture line, as the apply handler would. */
async function deactivateService(s) {
  await approvedCatalogueFixture(owner, [{ op: "SERVICE_DEACTIVATE", code: s.code, serviceId: s.id, basisVersion: 0 }]);
  await asSystem(ctx.prisma, (tx) => tx.$executeRaw`UPDATE billable_service SET active = false, version = version + 1 WHERE id = ${s.id}::uuid`);
}
async function deactivatePanel(p) {
  await approvedCatalogueFixture(owner, [{ op: "PRICE_LIST_DEACTIVATE", code: p.code, priceListId: p.id, basisVersion: 0 }]);
  await asSystem(ctx.prisma, (tx) => tx.$executeRaw`UPDATE price_list SET active = false, version = version + 1 WHERE id = ${p.id}::uuid`);
}

function expectProblem(res, status, code) {
  expect(res.headers["content-type"], JSON.stringify(res.body)).toMatch(/^application\/problem\+json/);
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body).toMatchObject({ status, code });
}

/** The errors of a check whose lines all fail. */
async function errorsOf(lines) {
  const res = await check(lines);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(res.body.ok).toBe(false);
  return res.body.errors;
}

const hashOf = (subjectId, payload) =>
  createHash("sha256").update(canonicalJson({ kind: "billing.catalogue_change", subjectId, payload }), "utf8").digest("hex");

describe("POST /billing/catalogue-changes: the happy path", () => {
  it("SERVICE_CREATE: 201 with Location; one change, its line, one PENDING request whose summary holds no name or note; nothing created yet", async () => {
    const dept = await department();
    const code = serviceCode();
    const note = "Board minute about the new test";
    const res = await submit(body([createLine(code.toLowerCase(), { departmentCode: dept.code.toLowerCase(), doctorPricing: true, name: "  Lipid   profile " })], { note }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { approvalRequest, catalogueChangeId } = res.body;
    expect(res.headers.location).toBe(`${APPROVALS}/${approvalRequest.id}`);
    expect(res.headers["idempotent-replayed"]).toBeUndefined();
    expect(catalogueChangeId).toMatch(UUID);
    expect(approvalRequest).toEqual({
      id: expect.stringMatching(UUID),
      kind: "billing.catalogue_change",
      title: "Catalogue change",
      summary: "Catalogue: 1 service (new); form",
      status: "PENDING",
      requestedAt: expect.any(String),
      requestedBy: { id: actors.executive.user.id, displayName: `Test ${actors.executive.user.username}` },
      decidedAt: null,
      decidedBy: null,
      decisionNote: null,
      mine: true,
      canDecide: false,
      blockedBy: null,
    });
    expect(await rows("SELECT note, source::text AS source, file_name, file_sha256, line_count, created_by_id::text AS by FROM catalogue_change WHERE id = $1", [catalogueChangeId])).toEqual([
      { note, source: "FORM", file_name: null, file_sha256: null, line_count: 1, by: actors.executive.user.id },
    ]);
    const lines = await rows(
      `SELECT line_no, source_row, op::text AS op, code, service_id, price_list_id, basis_version, name, category::text AS category,
              department_id::text AS department_id, doctor_pricing, payer_type, fallback_to_cash
         FROM catalogue_change_line WHERE catalogue_change_id = $1 ORDER BY line_no`,
      [catalogueChangeId],
    );
    expect(lines).toEqual([
      {
        line_no: 1,
        source_row: null,
        op: "SERVICE_CREATE",
        code,
        service_id: null,
        price_list_id: null,
        basis_version: null,
        name: "Lipid profile",
        category: "INVESTIGATION",
        department_id: dept.id,
        doctor_pricing: true,
        payer_type: null,
        fallback_to_cash: null,
      },
    ]);
    const [request] = await rows("SELECT kind, subject_id::text AS subject, status::text AS status, summary, payload_hash, created_by_id::text AS by FROM approval_request WHERE id = $1", [
      approvalRequest.id,
    ]);
    expect(request).toMatchObject({ kind: "billing.catalogue_change", subject: catalogueChangeId, status: "PENDING", by: actors.executive.user.id });
    for (const word of ["Lipid", "Board", code]) expect(request.summary).not.toContain(word);
    // The approver signs this payload: plain JSON, lines by line_no.
    const payload = {
      note,
      source: "FORM",
      fileSha256: null,
      lines: [
        {
          lineNo: 1,
          op: "SERVICE_CREATE",
          code,
          serviceId: null,
          priceListId: null,
          basisVersion: null,
          name: "Lipid profile",
          category: "INVESTIGATION",
          departmentId: dept.id,
          doctorPricing: true,
          payerType: null,
          fallbackToCash: null,
        },
      ],
    };
    expect(request.payload_hash).toBe(hashOf(catalogueChangeId, payload));
    expect(await rows("SELECT id FROM billable_service WHERE code = $1", [code])).toEqual([]);
  });

  it("each other op alone: an update, a deactivation, a new panel, a panel deactivation; UPDATE and DEACTIVATE store the target and its version", async () => {
    const s = await createService(ctx.prisma);
    const gone = await createService(ctx.prisma);
    const p = await createPriceList(ctx.prisma);
    const code = panelCode();
    for (const [line, summary, stored] of [
      [updateLine(s, { name: "Renamed service", category: "PROCEDURE" }), "Catalogue: 1 service (changed); form", { op: "SERVICE_UPDATE", service_id: s.id, price_list_id: null, basis_version: 0, name: "Renamed service" }],
      [deactivateLine(gone.code), "Catalogue: 1 service (deactivated); form", { op: "SERVICE_DEACTIVATE", service_id: gone.id, price_list_id: null, basis_version: 0, name: null }],
      [panelLine(code, { payerType: "INSURER", fallbackToCash: true }), "Catalogue: 1 panel (new); form", { op: "PRICE_LIST_CREATE", service_id: null, price_list_id: null, basis_version: null, name: `New panel ${code}` }],
      [panelDeactivateLine(p.code), "Catalogue: 1 panel (deactivated); form", { op: "PRICE_LIST_DEACTIVATE", service_id: null, price_list_id: p.id, basis_version: 0, name: null }],
    ]) {
      const res = await submit(body([line]));
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.approvalRequest.summary).toBe(summary);
      const stored1 = await rows(
        "SELECT op::text AS op, service_id::text AS service_id, price_list_id::text AS price_list_id, basis_version, name FROM catalogue_change_line WHERE catalogue_change_id = $1",
        [res.body.catalogueChangeId],
      );
      expect(stored1).toEqual([stored]);
    }
  });

  it("a batch of all five: one change, five lines in order, one PENDING request", async () => {
    const [s, gone] = [await createService(ctx.prisma), await createService(ctx.prisma)];
    const p = await createPriceList(ctx.prisma);
    const [newService, newPanel] = [serviceCode(), panelCode()];
    const before = await count("approval_request");
    const res = await submit(body([createLine(newService), updateLine(s, { doctorPricing: true }), deactivateLine(gone.code), panelLine(newPanel), panelDeactivateLine(p.code)]));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.approvalRequest.summary).toBe("Catalogue: 3 services (1 new, 1 changed, 1 deactivated), 2 panels (1 new, 1 deactivated); form");
    expect(await count("approval_request")).toBe(before + 1);
    const lines = await rows("SELECT line_no, op::text AS op, code FROM catalogue_change_line WHERE catalogue_change_id = $1 ORDER BY line_no", [res.body.catalogueChangeId]);
    expect(lines).toEqual([
      { line_no: 1, op: "SERVICE_CREATE", code: newService },
      { line_no: 2, op: "SERVICE_UPDATE", code: s.code },
      { line_no: 3, op: "SERVICE_DEACTIVATE", code: gone.code },
      { line_no: 4, op: "PRICE_LIST_CREATE", code: newPanel },
      { line_no: 5, op: "PRICE_LIST_DEACTIVATE", code: p.code },
    ]);
  });

  it("a replay answers the same request with Idempotent-Replayed; the same key with another body is 422 idempotency_key_reused", async () => {
    const code = serviceCode();
    const key = randomUUID();
    const b = body([createLine(code)]);
    const first = await submit(b, { key });
    expect(first.status).toBe(201);
    const again = await actors.executive.browser.post(URL, b, { "Idempotency-Key": key });
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.headers.location).toBe(first.headers.location);
    expect(again.body).toEqual(first.body);
    expect(await rows("SELECT count(*)::int AS n FROM catalogue_change_line WHERE code = $1", [code])).toEqual([{ n: 1 }]);

    const other = await actors.executive.browser.post(URL, { ...b, note: "Something else" }, { "Idempotency-Key": key });
    expectProblem(other, 422, "idempotency_key_reused");
    expect(other.body.resourceId).toBe(first.body.approvalRequest.id);
  });

  it("400 idempotency_key_required without a key; nothing is written", async () => {
    const code = serviceCode();
    expectProblem(await actors.executive.browser.post(URL, body([createLine(code)])), 400, "idempotency_key_required");
    expect(await rows("SELECT id FROM catalogue_change_line WHERE code = $1", [code])).toEqual([]);
  });

  it("any line error is 422 catalogue_lines_invalid with every error, and nothing is written", async () => {
    const code = serviceCode();
    const before = await counts();
    const res = await submit(body([createLine(code), deactivateLine(serviceCode()), panelDeactivateLine("CASH")]));
    expectProblem(res, 422, "catalogue_lines_invalid");
    expect(res.body.errors).toEqual([
      { line: 2, row: null, field: "code", code: "unknown_service", message: "No service has this code" },
      { line: 3, row: null, field: "code", code: "cash_list", message: "The cash price list is never deactivated" },
    ]);
    expect(await counts()).toEqual(before);
  });
});

describe("POST /billing/catalogue-changes/check", () => {
  it("previews each line (before, after, the changed fields and flags) and lists the errors; writes nothing", async () => {
    const [labs, rad] = [await department(), await department()];
    const s = await createService(ctx.prisma, { departmentId: labs.id, doctorPricing: true });
    s.departmentCode = labs.code;
    const p = await createPriceList(ctx.prisma, { payerType: "TPA" });
    const [newService, newPanel] = [serviceCode(), panelCode()];
    const before = await counts();

    const res = await check([
      createLine(newService, { departmentCode: rad.code, doctorPricing: true }),
      updateLine(s, { departmentCode: rad.code, doctorPricing: false }),
      panelLine(newPanel, { payerType: "GOVT_SCHEME", fallbackToCash: true }),
      panelDeactivateLine(p.code),
      deactivateLine("NO-SUCH-SERVICE"),
    ]);
    expect(res.status).toBe(200);
    const labsRef = { id: labs.id, code: labs.code, name: labs.name };
    const radRef = { id: rad.id, code: rad.code, name: rad.name };
    expect(res.body).toEqual({
      ok: false,
      lines: [
        {
          line: 1,
          row: null,
          op: "SERVICE_CREATE",
          code: newService,
          before: null,
          after: { name: `New service ${newService}`, category: "INVESTIGATION", department: radRef, doctorPricing: true, active: true },
          changed: ["name", "category", "department", "doctorPricing", "active"],
          flags: ["doctor_pricing_on"],
        },
        {
          line: 2,
          row: null,
          op: "SERVICE_UPDATE",
          code: s.code,
          before: { name: s.name, category: "INVESTIGATION", department: labsRef, doctorPricing: true, active: true },
          after: { name: s.name, category: "INVESTIGATION", department: radRef, doctorPricing: false, active: true },
          changed: ["department", "doctorPricing"],
          flags: ["doctor_pricing_off"],
        },
        {
          line: 3,
          row: null,
          op: "PRICE_LIST_CREATE",
          code: newPanel,
          before: null,
          after: { name: `New panel ${newPanel}`, payerType: "GOVT_SCHEME", fallbackToCash: true, active: true },
          changed: ["name", "payerType", "fallbackToCash", "active"],
          flags: ["fallback_to_cash"],
        },
        {
          line: 4,
          row: null,
          op: "PRICE_LIST_DEACTIVATE",
          code: p.code,
          before: { name: p.name, payerType: "TPA", fallbackToCash: false, active: true },
          after: { name: p.name, payerType: "TPA", fallbackToCash: false, active: false },
          changed: ["active"],
          flags: [],
        },
      ],
      errors: [{ line: 5, row: null, field: "code", code: "unknown_service", message: "No service has this code" }],
      counts: { lines: 5, errors: 1 },
    });
    expect(await counts()).toEqual(before);
  });
});

describe("the contract", () => {
  it("is strict per op, refuses CASH as a payer type or code, and takes 1 to 100 lines", async () => {
    const code = serviceCode();
    for (const lines of [
      [{ ...deactivateLine(code), name: "A name" }],
      [{ ...panelLine(panelCode()), category: "OTHER" }],
      [panelLine(panelCode(), { payerType: "CASH" })],
      [panelLine("CASH")],
      [{ op: "SERVICE_DELETE", code }],
      [createLine(code, { name: "=HYPERLINK(1)" })],
      [createLine(code, { name: "x".repeat(121) })],
      [panelLine(panelCode(), { name: "x".repeat(101) })],
      [{ ...createLine(code), serviceId: randomUUID() }],
      [],
      Array.from({ length: 101 }, () => createLine(serviceCode())),
    ]) {
      expectProblem(await actors.executive.browser.post(`${URL}/check`, body(lines)), 422, "validation_failed");
    }
    expectProblem(await actors.executive.browser.post(`${URL}/check`, { lines: [createLine(code)], extra: true }), 422, "validation_failed");
  });

  it("refuses an invisible format character in a name or the note (a zero-width space, a soft hyphen): 422, and nothing is written", async () => {
    const ZWSP = String.fromCharCode(0x200b);
    const SOFT_HYPHEN = String.fromCharCode(0xad);
    const before = await counts();
    for (const b of [
      body([createLine(serviceCode(), { name: `Xray${ZWSP}chest` })]),
      body([createLine(serviceCode(), { name: `${ZWSP}Xray chest` })]),
      body([panelLine(panelCode(), { name: `Demo${SOFT_HYPHEN}panel` })]),
      body([createLine(serviceCode())], { note: `Opening${ZWSP} catalogue` }),
    ]) {
      const res = await submit(b);
      expectProblem(res, 422, "validation_failed");
      expect(JSON.stringify(res.body)).toContain("Remove hidden characters");
      expect(JSON.stringify(res.body)).not.toMatch(/Xray|Demo.panel|Opening/); // the value is never repeated
    }
    expect(await counts()).toEqual(before);
  });
});

describe("line codes (spec section 3.8, steps 1 to 7)", () => {
  it("code_taken: a service's code, a deactivated service's code, a panel's code and a deactivated panel's code", async () => {
    const [live, gone] = [await createService(ctx.prisma), await createService(ctx.prisma)];
    await deactivateService(gone);
    const [panel, oldPanel] = [await createPriceList(ctx.prisma), await createPriceList(ctx.prisma)];
    await deactivatePanel(oldPanel);
    const errors = await errorsOf([createLine(live.code), createLine(gone.code), panelLine(panel.code), panelLine(oldPanel.code)]);
    expect(errors).toEqual([
      { line: 1, row: null, field: "code", code: "code_taken", message: "A service already has this code (codes are never reused)" },
      { line: 2, row: null, field: "code", code: "code_taken", message: "A service already has this code (codes are never reused)" },
      { line: 3, row: null, field: "code", code: "code_taken", message: "A price list already has this code (codes are never reused)" },
      { line: 4, row: null, field: "code", code: "code_taken", message: "A price list already has this code (codes are never reused)" },
    ]);
  });

  it("unknown_service and unknown_price_list", async () => {
    const errors = await errorsOf([updateLine({ code: serviceCode(), name: "Some name", category: "OTHER", doctorPricing: false }), deactivateLine(serviceCode()), panelDeactivateLine(panelCode())]);
    expect(errors.map((e) => [e.line, e.code, e.message])).toEqual([
      [1, "unknown_service", "No service has this code"],
      [2, "unknown_service", "No service has this code"],
      [3, "unknown_price_list", "No price list has this code"],
    ]);
  });

  it("service_inactive and price_list_inactive for a target already deactivated", async () => {
    const s = await createService(ctx.prisma);
    await deactivateService(s);
    const p = await createPriceList(ctx.prisma);
    await deactivatePanel(p);
    const errors = await errorsOf([updateLine(s, { name: "Renamed" }), deactivateLine(s.code), panelDeactivateLine(p.code)]);
    expect(errors).toEqual([
      { line: 1, row: null, field: "code", code: "service_inactive", message: "This service is already deactivated" },
      { line: 2, row: null, field: "code", code: "service_inactive", message: "This service is already deactivated" },
      { line: 3, row: null, field: "code", code: "price_list_inactive", message: "This price list is already deactivated" },
    ]);
  });

  it("cash_list: the CASH list is never deactivated", async () => {
    expect(await errorsOf([panelDeactivateLine("cash")])).toEqual([{ line: 1, row: null, field: "code", code: "cash_list", message: "The cash price list is never deactivated" }]);
  });

  it("unknown_department: a code no department has, or a deactivated department", async () => {
    const retired = await department({ active: false });
    const s = await createService(ctx.prisma);
    const errors = await errorsOf([createLine(serviceCode(), { departmentCode: `TD${hex()}` }), updateLine(s, { departmentCode: retired.code })]);
    expect(errors).toEqual([
      { line: 1, row: null, field: "departmentCode", code: "unknown_department", message: "No active department has this code" },
      { line: 2, row: null, field: "departmentCode", code: "unknown_department", message: "No active department has this code" },
    ]);
  });

  it("doctor_prices_exist: doctor pricing turned off while a doctor-specific price is in force; with only generic prices it may be", async () => {
    const doctor = await createDoctor(ctx.prisma);
    const s = await createService(ctx.prisma, { doctorPricing: true });
    const generic = await createService(ctx.prisma, { doctorPricing: true });
    await approvedTariffs(ctx, [set("CASH", s.code, 30_000), set("CASH", s.code, 40_000, doctor.employeeNo), set("CASH", generic.code, 30_000)], { effectiveFrom: addDays(today, 2) });
    expect(await errorsOf([updateLine(s, { doctorPricing: false })])).toEqual([
      {
        line: 1,
        row: null,
        field: "doctorPricing",
        code: "doctor_prices_exist",
        message: "End this service's doctor-specific prices first (a tariff change with END lines), then turn doctor pricing off",
      },
    ]);
    const res = await check([updateLine(generic, { doctorPricing: false })]);
    expect(res.body).toMatchObject({ ok: true, errors: [], lines: [{ changed: ["doctorPricing"], flags: ["doctor_pricing_off"] }] });
  });

  it("no_change in form mode; in import mode the row is skipped as unchanged", async () => {
    const dept = await department();
    const s = await createService(ctx.prisma, { departmentId: dept.id });
    s.departmentCode = dept.code;
    expect(await errorsOf([updateLine(s)])).toEqual([
      { line: 1, row: null, field: "op", code: "no_change", message: "This line changes nothing: every value is already the service's" },
    ]);
    const input = { ...updateLine(s), row: 9 };
    const out = await withTx(ctx.prisma, { userId: actors.executive.user.id }, (tx) => checkCatalogueLines(tx, { inputs: [input], today, mode: "import" }));
    expect(out).toEqual({ lines: [], errors: [], skipped: [{ row: 9, reason: "unchanged" }] });
  });

  it("prices_in_force with the count: a current price, a future one, a price in any list; a panel with prices", async () => {
    const panel = await createPriceList(ctx.prisma);
    const [current, future, twoLists] = [await createService(ctx.prisma), await createService(ctx.prisma), await createService(ctx.prisma)];
    await approvedTariffs(ctx, [set("CASH", current.code, 10_000), set("CASH", twoLists.code, 10_000), set(panel.code, twoLists.code, 9_000)]);
    await approvedTariffs(ctx, [set(panel.code, future.code, 10_000)], { effectiveFrom: addDays(today, 30) });
    const message = "End its prices first (a tariff change with END lines), then deactivate";
    expect(await errorsOf([deactivateLine(current.code), deactivateLine(future.code), deactivateLine(twoLists.code), panelDeactivateLine(panel.code)])).toEqual([
      { line: 1, row: null, field: "op", code: "prices_in_force", message, count: 1 },
      { line: 2, row: null, field: "op", code: "prices_in_force", message, count: 1 },
      { line: 3, row: null, field: "op", code: "prices_in_force", message, count: 2 },
      { line: 4, row: null, field: "op", code: "prices_in_force", message, count: 2 },
    ]);
  });

  it("a deactivation is allowed once the only price ended today (seen from the day it ends), or was cancelled before it started", async () => {
    const s = await createService(ctx.prisma);
    const ends = addDays(today, 2);
    await approvedTariffs(ctx, [set("CASH", s.code, 10_000)]);
    await approvedTariffs(ctx, [end("CASH", s.code)], { effectiveFrom: ends });
    // Today the price is still in force.
    expect((await errorsOf([deactivateLine(s.code)])).map((e) => e.code)).toEqual(["prices_in_force"]);
    // On the day it ends (the app clock moved; the database's stays real, so only the check is asked).
    const later = await createTestContext({ clock: createClock(Date.now() + 2 * DAY) });
    try {
      const exec = await loginAs(later, { roles: ["billing_executive"] });
      const res = await exec.browser.post(`${URL}/check`, body([deactivateLine(s.code)]));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({ ok: true, errors: [], lines: [{ op: "SERVICE_DEACTIVATE", code: s.code, changed: ["active"] }] });
      expect(hospitalDate(later.clock.now())).toBe(ends);
    } finally {
      await later.close();
    }
    // A price scheduled and then cancelled on its own date (a void row) blocks nothing, today.
    const v = await createService(ctx.prisma);
    const d = addDays(today, 3);
    await approvedTariffs(ctx, [set("CASH", v.code, 10_000)], { effectiveFrom: d });
    expect((await errorsOf([deactivateLine(v.code)])).map((e) => e.code)).toEqual(["prices_in_force"]);
    await approvedTariffs(ctx, [end("CASH", v.code)], { effectiveFrom: d });
    expect((await check([deactivateLine(v.code)])).body).toMatchObject({ ok: true, errors: [] });
  });

  it("duplicate_line on every occurrence of a target; a service and a list with the same code are different targets", async () => {
    const s = await createService(ctx.prisma);
    const shared = `TX-${hex()}`;
    const res = await check([updateLine(s, { name: "Renamed" }), createLine(shared), deactivateLine(s.code.toLowerCase()), panelLine(shared)]);
    expect(res.body.errors).toEqual([
      { line: 1, row: null, field: "code", code: "duplicate_line", message: "This service appears more than once in this change" },
      { line: 3, row: null, field: "code", code: "duplicate_line", message: "This service appears more than once in this change" },
    ]);
    expect(res.body.lines.map((l) => l.line)).toEqual([2, 4]);
    const p = await createPriceList(ctx.prisma);
    expect((await check([panelDeactivateLine(p.code), panelDeactivateLine(p.code)])).body.errors.map((e) => [e.line, e.code, e.message])).toEqual([
      [1, "duplicate_line", "This price list appears more than once in this change"],
      [2, "duplicate_line", "This price list appears more than once in this change"],
    ]);
  });

  it("change_pending, with the request, while another catalogue change for the target waits; other targets are free; a decided one blocks nothing", async () => {
    const s = await createService(ctx.prisma);
    const [newService, newPanel] = [serviceCode(), panelCode()];
    const first = await submit(body([createLine(newService), updateLine(s, { name: "Renamed once" }), panelLine(newPanel)]));
    expect(first.status).toBe(201);
    const id = first.body.approvalRequest.id;
    const free = serviceCode();
    const res = await check([createLine(newService, { name: "Another try" }), deactivateLine(s.code), panelLine(newPanel), createLine(free)]);
    expect(res.body.errors).toEqual([
      { line: 1, row: null, field: "code", code: "change_pending", message: "Another catalogue change to this service is waiting for approval", approvalRequestId: id },
      { line: 2, row: null, field: "code", code: "change_pending", message: "Another catalogue change to this service is waiting for approval", approvalRequestId: id },
      { line: 3, row: null, field: "code", code: "change_pending", message: "Another catalogue change to this price list is waiting for approval", approvalRequestId: id },
    ]);
    expect(res.body.lines.map((l) => l.line)).toEqual([4]);
    // Withdrawn: the targets are free again.
    expect((await actors.executive.browser.post(`${APPROVALS}/${id}/withdraw`, {})).status).toBe(200);
    expect((await check([createLine(newService), deactivateLine(s.code), panelLine(newPanel)])).body).toMatchObject({ ok: true, errors: [] });
  });

  it("the first failure is the line's only error (step order)", async () => {
    const s = await createService(ctx.prisma);
    await deactivateService(s);
    // Inactive (step 2) wins over a missing department (3) and duplicates (6).
    const errors = await errorsOf([deactivateLine(s.code), updateLine(s, { departmentCode: `TD${hex()}` })]);
    expect(errors.map((e) => [e.line, e.code])).toEqual([
      [1, "service_inactive"],
      [2, "service_inactive"],
    ]);
    // A taken code (1) wins over a missing department (3) and a duplicate (6).
    const live = await createService(ctx.prisma);
    expect((await errorsOf([createLine(live.code, { departmentCode: `TD${hex()}` }), createLine(live.code)])).map((e) => [e.line, e.code])).toEqual([
      [1, "code_taken"],
      [2, "code_taken"],
    ]);
  });
});

describe("services a pending catalogue change creates", () => {
  it("a tariff line naming one reports service_pending with the request; once approved, the service takes prices through the tariff flow", async () => {
    const code = serviceCode();
    const proposed = await submit(body([createLine(code)]));
    const id = proposed.body.approvalRequest.id;
    const tariffCheck = (who) => who.browser.post("/api/v1/billing/tariff-changes/check", { effectiveFrom: today, reason: "NEW_SERVICE", lines: [set("CASH", code, 5_000)] });
    expect((await tariffCheck(actors.executive)).body.errors).toEqual([expect.objectContaining({ line: 1, code: "service_pending", approvalRequestId: id })]);

    const shown = await actors.head.browser.get(`${APPROVALS}/${id}`);
    expect((await actors.head.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: shown.body.request.payloadHash })).status).toBe(200);
    expect((await tariffCheck(actors.executive)).body).toMatchObject({ ok: true, errors: [] });
    const { result } = await approvedTariffs(ctx, [set("CASH", code, 5_000)], { reason: "NEW_SERVICE", actors });
    expect(result).toEqual({ created: 1, ended: 0, cancelled: 0 });
  });
});

describe("approvedCatalogue (the test fixture) goes through the real routes", () => {
  it("proposes and approves, returning the counts", async () => {
    const out = await approvedCatalogue(ctx, [createLine(serviceCode())], { actors });
    expect(out.result).toEqual({ servicesCreated: 1, servicesUpdated: 0, servicesDeactivated: 0, panelsCreated: 0, panelsDeactivated: 0 });
    await expect(approvedCatalogue(ctx, [panelDeactivateLine("CASH")], { actors })).rejects.toThrow(/proposal answered 422/);
  });
});

/** A user holding `hospitalRoles` hospital-wide and `unitRoles` for `unitId` only, logged in again so the grants are read. */
async function userWith(hospitalRoles, unitRoles, unitId) {
  const who = await loginAs(ctx, { roles: hospitalRoles });
  await asSystem(ctx.prisma, async (tx) => {
    for (const code of unitRoles) {
      const role = await tx.role.findUniqueOrThrow({ where: { code }, select: { id: true } });
      await tx.userRole.create({ data: { userId: who.user.id, roleId: role.id, unitId }, select: { id: true } });
    }
  });
  const browser = new Browser(ctx.app);
  const res = await browser.login(who.user.username, who.user.password);
  if (res.status !== 200) throw new Error(`login answered ${res.status}`);
  return { user: who.user, browser };
}

describe("who may propose catalogue changes", () => {
  it("cashiers, IT, front office and billing heads: 403; a unit-scoped billing executive: 403 with the hospital-wide title", async () => {
    const unit = await createUnit(ctx.prisma);
    const code = serviceCode();
    const b = body([createLine(code)]);
    for (const opts of [{ roles: ["cashier"] }, { roles: ["it_admin"] }, { roles: ["front_office"] }, { roles: ["billing_head"] }, { roles: ["billing_executive"], unitId: unit.id }]) {
      const who = await loginAs(ctx, opts);
      for (const res of [await who.browser.post(`${URL}/check`, b), await submit(b, { who })]) {
        expectProblem(res, 403, "forbidden");
        if (opts.unitId) expect(res.body.title).toBe(UNITS_ONLY);
      }
    }
    // Catalogue propose for one unit only, with read hospital-wide: still 403, by the propose guard.
    const mixed = await userWith(["cashier"], ["billing_executive"], unit.id);
    for (const res of [await mixed.browser.post(`${URL}/check`, b), await submit(b, { who: mixed })]) {
      expectProblem(res, 403, "forbidden");
      expect(res.body.title).toBe(UNITS_ONLY);
    }
    const anonymous = new Browser(ctx.app);
    await anonymous.get("/api/v1/auth/csrf");
    expect((await anonymous.post(`${URL}/check`, b)).status).toBe(401);
    expect(await rows("SELECT id FROM catalogue_change_line WHERE code = $1", [code])).toEqual([]);
  });

  it("a custom role holding only billing.tariff.propose and billing.tariff.read proposes prices but not catalogue changes", async () => {
    const role = `t_tariff_only_${randomUUID().slice(0, 8)}`;
    await asSystem(ctx.prisma, async (tx) => {
      const r = await tx.role.create({ data: { code: role, name: "Test: tariffs only", isSystem: false }, select: { id: true } });
      for (const permission of ["billing.tariff.propose", "billing.tariff.read"]) await tx.rolePermission.create({ data: { roleId: r.id, permission }, select: { roleId: true } });
    });
    const who = await loginAs(ctx, { roles: [role] });
    const s = await createService(ctx.prisma);
    const b = body([createLine(serviceCode())]);
    for (const res of [await who.browser.post(`${URL}/check`, b), await submit(b, { who })]) expectProblem(res, 403, "forbidden");
    const tariffs = await who.browser.post("/api/v1/billing/tariff-changes/check", { effectiveFrom: today, reason: "REVISION", lines: [set("CASH", s.code, 1)] });
    expect(tariffs.status).toBe(200);
  });

  it("a billing executive may propose; the catalogue propose code alone, without billing.tariff.read, may not", async () => {
    const role = `t_catalogue_only_${randomUUID().slice(0, 8)}`;
    await asSystem(ctx.prisma, async (tx) => {
      const r = await tx.role.create({ data: { code: role, name: "Test: catalogue propose only", isSystem: false }, select: { id: true } });
      await tx.rolePermission.create({ data: { roleId: r.id, permission: "billing.catalogue.propose" }, select: { roleId: true } });
    });
    const who = await loginAs(ctx, { roles: [role] });
    expectProblem(await who.browser.post(`${URL}/check`, body([createLine(serviceCode())])), 403, "forbidden");
    expect((await check([createLine(serviceCode())])).status).toBe(200);
  });
});

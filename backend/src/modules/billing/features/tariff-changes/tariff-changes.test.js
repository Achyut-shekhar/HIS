// Tariff changes, maker side, through HTTP (spec sections 3.3 and 4.3): the
// happy path and replays, the check, the date rule, every line code, doctor
// eligibility, and who may propose. Every existing price comes from a change
// proposed and approved through the real routes (approvedTariffs). Every
// PENDING request a test makes is withdrawn after it.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { withTx } from "#platform/db/tx.js";
import { canonicalJson } from "#platform/idempotency/index.js";
import { ownerExec,
  approvedCatalogueFixture,
  approvedTariffs,
  asSystem,
  Browser,
  billingActors,
  cashPriceListId,
  createClock,
  createDoctor,
  createPriceList,
  createService,
  createTestContext,
  createUnit,
  liveGrantIds,
  loginAs,
  ownerClient,
  setGrantExpiry,
} from "#test/helpers.js";
import { checkTariffLines } from "./tariff-changes.service.js";

const URL = "/api/v1/billing/tariff-changes";
const APPROVALS = "/api/v1/approvals";
const DAY = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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
  // No PENDING request outlives its test (another test's inbox must not see it).
  while (toWithdraw.length > 0) {
    const { id, who } = toWithdraw.pop();
    await who.browser.post(`${APPROVALS}/${id}/withdraw`, {});
  }
});

afterAll(async () => {
  await owner.end();
  await ctx.close();
});

const body = (lines, over = {}) => ({ effectiveFrom: today, reason: "REVISION", lines, ...over });
const check = (lines, over, who = actors.executive) => who.browser.post(`${URL}/check`, body(lines, over));
async function submit(b, { key = randomUUID(), who = actors.executive } = {}) {
  const res = await who.browser.post(URL, b, { "Idempotency-Key": key });
  if (res.status === 201) toWithdraw.push({ id: res.body.approvalRequest.id, who });
  return res;
}
const set = (priceListCode, serviceCode, amountPaise, doctorEmployeeNo = null) => ({ priceListCode, serviceCode, doctorEmployeeNo, action: "SET", amountPaise });
const end = (priceListCode, serviceCode, doctorEmployeeNo = null) => ({ priceListCode, serviceCode, doctorEmployeeNo, action: "END" });
const rows = async (sql, params) => (await owner.query(sql, params)).rows;
const count = async (table) => (await rows(`SELECT count(*)::int AS n FROM ${table}`))[0].n;
/** Row counts of the tables a proposal writes, one query at a time (one owner connection). */
async function counts() {
  const out = [];
  for (const table of ["tariff_change", "tariff_change_line", "approval_request", "idempotency_key"]) out.push(await count(table));
  return out;
}

function expectProblem(res, status, code) {
  expect(res.headers["content-type"], JSON.stringify(res.body)).toMatch(/^application\/problem\+json/);
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body).toMatchObject({ status, code });
}

/** The one LineError of a check whose only line fails. */
async function onlyError(lines, over) {
  const res = await check(lines, over);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(res.body.ok).toBe(false);
  return res.body.errors;
}

const deactivateService = async (s) => {
  await approvedCatalogueFixture(owner, [{ op: "SERVICE_DEACTIVATE", code: s.code, serviceId: s.id, basisVersion: 0 }]);
  await asSystem(ctx.prisma, (tx) => tx.$executeRaw`UPDATE billable_service SET active = false, version = version + 1 WHERE id = ${s.id}::uuid`);
};
const deactivatePanel = async (p) => {
  await approvedCatalogueFixture(owner, [{ op: "PRICE_LIST_DEACTIVATE", code: p.code, priceListId: p.id, basisVersion: 0 }]);
  await asSystem(ctx.prisma, (tx) => tx.$executeRaw`UPDATE price_list SET active = false, version = version + 1 WHERE id = ${p.id}::uuid`);
};

describe("POST /billing/tariff-changes: the happy path", () => {
  it("201 with Location: one change, its lines with their basis, one PENDING request whose summary holds no note", async () => {
    const panel = await createPriceList(ctx.prisma);
    const [fresh, revised, ended] = await Promise.all([createService(ctx.prisma), createService(ctx.prisma), createService(ctx.prisma)]);
    await approvedTariffs(ctx, [set("CASH", revised.code, 50_000), set(panel.code, ended.code, 20_000)]);
    const [revisedRow] = await rows("SELECT id::text AS id FROM tariff WHERE service_id = $1", [revised.id]);
    const [endedRow] = await rows("SELECT id::text AS id FROM tariff WHERE service_id = $1", [ended.id]);
    const d = addDays(today, 7);
    const note = "Board minute about the revision";

    const res = await submit(body([set("CASH", fresh.code, 12_500), set("cash", revised.code.toLowerCase(), 100_000), end(panel.code, ended.code)], { effectiveFrom: d, note }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { approvalRequest, tariffChangeId } = res.body;
    expect(res.headers.location).toBe(`${APPROVALS}/${approvalRequest.id}`);
    expect(res.headers["idempotent-replayed"]).toBeUndefined();
    expect(tariffChangeId).toMatch(UUID);
    const summary = `From ${d}: 3 lines (2 set, 1 end) on CASH, ${panel.code}; form`;
    expect(approvalRequest).toEqual({
      id: expect.stringMatching(UUID),
      kind: "billing.tariff_change",
      title: "Tariff change",
      summary,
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

    expect(await rows("SELECT effective_from::text AS d, reason::text AS reason, note, source::text AS source, line_count, created_by_id::text AS by FROM tariff_change WHERE id = $1", [tariffChangeId])).toEqual([
      { d, reason: "REVISION", note, source: "FORM", line_count: 3, by: actors.executive.user.id },
    ]);
    const lines = await rows(
      `SELECT line_no, source_row, price_list_id::text AS list, service_id::text AS service, doctor_id, action::text AS action,
              amount_paise::text AS amount, basis_tariff_id::text AS basis, basis_amount_paise::text AS basis_amount
         FROM tariff_change_line WHERE tariff_change_id = $1 ORDER BY line_no`,
      [tariffChangeId],
    );
    expect(lines).toEqual([
      { line_no: 1, source_row: null, list: cashId, service: fresh.id, doctor_id: null, action: "SET", amount: "12500", basis: null, basis_amount: null },
      { line_no: 2, source_row: null, list: cashId, service: revised.id, doctor_id: null, action: "SET", amount: "100000", basis: revisedRow.id, basis_amount: "50000" },
      { line_no: 3, source_row: null, list: panel.id, service: ended.id, doctor_id: null, action: "END", amount: null, basis: endedRow.id, basis_amount: "20000" },
    ]);
    const [request] = await rows("SELECT kind, subject_id::text AS subject, status::text AS status, summary, payload_hash, created_by_id::text AS by FROM approval_request WHERE id = $1", [
      approvalRequest.id,
    ]);
    expect(request).toMatchObject({ kind: "billing.tariff_change", subject: tariffChangeId, status: "PENDING", summary, by: actors.executive.user.id });
    expect(request.summary).not.toContain("Board");
    // The approver signs this payload: plain JSON, money as numbers, lines by line_no.
    const payload = {
      effectiveFrom: d,
      reason: "REVISION",
      note,
      source: "FORM",
      fileSha256: null,
      lines: [
        { lineNo: 1, priceListId: cashId, serviceId: fresh.id, doctorId: null, action: "SET", amountPaise: 12_500, basisTariffId: null, basisAmountPaise: null },
        { lineNo: 2, priceListId: cashId, serviceId: revised.id, doctorId: null, action: "SET", amountPaise: 100_000, basisTariffId: revisedRow.id, basisAmountPaise: 50_000 },
        { lineNo: 3, priceListId: panel.id, serviceId: ended.id, doctorId: null, action: "END", amountPaise: null, basisTariffId: endedRow.id, basisAmountPaise: 20_000 },
      ],
    };
    const hash = createHash("sha256").update(canonicalJson({ kind: "billing.tariff_change", subjectId: tariffChangeId, payload }), "utf8").digest("hex");
    expect(request.payload_hash).toBe(hash);
    // Nothing is priced until it is approved.
    expect(await rows("SELECT id FROM tariff WHERE service_id = $1", [fresh.id])).toEqual([]);
  });

  it("a replay answers the same request with Idempotent-Replayed; the same key with another body is 422 idempotency_key_reused", async () => {
    const s = await createService(ctx.prisma);
    const key = randomUUID();
    const b = body([set("CASH", s.code, 10_000)], { effectiveFrom: addDays(today, 3) });
    const first = await submit(b, { key });
    expect(first.status).toBe(201);
    const again = await actors.executive.browser.post(URL, b, { "Idempotency-Key": key });
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.headers.location).toBe(first.headers.location);
    expect(again.body).toEqual(first.body);
    expect(await rows("SELECT count(*)::int AS n FROM tariff_change_line WHERE service_id = $1", [s.id])).toEqual([{ n: 1 }]);

    const other = await actors.executive.browser.post(URL, { ...b, note: "Something else" }, { "Idempotency-Key": key });
    expectProblem(other, 422, "idempotency_key_reused");
    expect(other.body.resourceId).toBe(first.body.approvalRequest.id);
  });

  it("400 idempotency_key_required without a key; nothing is written", async () => {
    const s = await createService(ctx.prisma);
    const res = await actors.executive.browser.post(URL, body([set("CASH", s.code, 10_000)]));
    expectProblem(res, 400, "idempotency_key_required");
    expect(await rows("SELECT id FROM tariff_change_line WHERE service_id = $1", [s.id])).toEqual([]);
  });

  it("any line error is 422 tariff_lines_invalid with every error, and nothing is written", async () => {
    const s = await createService(ctx.prisma);
    const before = await count("tariff_change");
    const res = await submit(body([set("CASH", s.code, 10_000), set("NOPE-LIST", s.code, 10_000)]));
    expectProblem(res, 422, "tariff_lines_invalid");
    expect(res.body.errors).toEqual([{ line: 2, row: null, field: "priceListCode", code: "unknown_price_list", message: "No price list has this code" }]);
    expect(await count("tariff_change")).toBe(before);
  });
});

describe("POST /billing/tariff-changes/check", () => {
  it("previews each line (old and new price, flags) and lists the errors; writes nothing", async () => {
    const s = await createService(ctx.prisma);
    const s2 = await createService(ctx.prisma);
    await approvedTariffs(ctx, [set("CASH", s.code, 10_000)]);
    const before = await counts();
    const d = addDays(today, 2);

    const res = await check([set("CASH", s.code, 25_000), set("CASH", s2.code, 0), set("CASH", "NO-SUCH-CODE", 1)], { effectiveFrom: d });
    expect(res.status).toBe(200);
    const [cash] = await rows("SELECT code, name FROM price_list WHERE id = $1", [cashId]);
    expect(res.body).toEqual({
      ok: false,
      effectiveFrom: d,
      today,
      lines: [
        {
          line: 1,
          row: null,
          priceList: { id: cashId, code: "CASH", name: cash.name },
          service: { id: s.id, code: s.code, name: s.name },
          doctor: null,
          action: "SET",
          amountPaise: 25_000,
          oldAmountPaise: 10_000,
          flags: ["large_increase"],
        },
        {
          line: 2,
          row: null,
          priceList: { id: cashId, code: "CASH", name: cash.name },
          service: { id: s2.id, code: s2.code, name: s2.name },
          doctor: null,
          action: "SET",
          amountPaise: 0,
          oldAmountPaise: null,
          flags: ["new_price", "zero_price"],
        },
      ],
      errors: [{ line: 3, row: null, field: "serviceCode", code: "unknown_service", message: "No service has this code" }],
      counts: { lines: 3, errors: 1 },
    });
    expect(await counts()).toEqual(before);
  });
});

describe("the date rule", () => {
  it("refuses a start before today or more than 366 days ahead: 422 on effectiveFrom, before any check or key", async () => {
    const s = await createService(ctx.prisma);
    for (const [d, message] of [
      [addDays(today, -1), "The change must start today or later"],
      [addDays(today, 367), "The change must start within a year"],
    ]) {
      for (const res of [await check([set("CASH", s.code, 1)], { effectiveFrom: d }), await submit(body([set("CASH", s.code, 1)], { effectiveFrom: d }))]) {
        expectProblem(res, 422, "validation_failed");
        expect(res.body.errors).toEqual([{ field: "effectiveFrom", message }]);
      }
    }
  });

  it("accepts today and today + 366 (the database's window agrees)", async () => {
    for (const d of [today, addDays(today, 366)]) {
      const s = await createService(ctx.prisma);
      const res = await submit(body([set("CASH", s.code, 1)], { effectiveFrom: d }));
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
  });

  it("validates the body: a strict contract (no priceListId, no rupees), 1 to 100 lines, OTHER needs a note", async () => {
    const s = await createService(ctx.prisma);
    for (const b of [
      body([{ ...set("CASH", s.code, 1), priceListId: cashId }]),
      body([{ priceListCode: "CASH", serviceCode: s.code, action: "SET", amountRupees: "10" }]),
      body([set("CASH", s.code, 1.5)]),
      body([end("CASH", s.code), { ...end("CASH", s.code), amountPaise: 5 }]),
      body([]),
      body(Array.from({ length: 101 }, () => set("CASH", s.code, 1))),
      body([set("CASH", s.code, 1)], { reason: "OTHER" }),
    ]) {
      expectProblem(await check(b.lines, b), 422, "validation_failed");
    }
  });
});

describe("line codes (spec section 3.3, steps 1 to 7)", () => {
  it("unknown_price_list", async () => {
    const s = await createService(ctx.prisma);
    expect(await onlyError([set("NO-LIST", s.code, 1)])).toEqual([{ line: 1, row: null, field: "priceListCode", code: "unknown_price_list", message: "No price list has this code" }]);
  });

  it("unknown_service", async () => {
    expect(await onlyError([set("CASH", "NO-SERVICE-X", 1)])).toEqual([{ line: 1, row: null, field: "serviceCode", code: "unknown_service", message: "No service has this code" }]);
  });

  it("service_pending, with the request, for a code a PENDING catalogue change creates", async () => {
    const code = `T-${randomUUID().slice(0, 8).toUpperCase()}`;
    const fixture = await approvedCatalogueFixture(owner, [{ op: "SERVICE_CREATE", code, name: "Coming soon", category: "OTHER", doctorPricing: false }], { status: "PENDING" });
    try {
      expect(await onlyError([set("CASH", code, 1)])).toEqual([
        {
          line: 1,
          row: null,
          field: "serviceCode",
          code: "service_pending",
          message: "This service is waiting for the approval of the catalogue change that creates it",
          approvalRequestId: fixture.requestId,
        },
      ]);
    } finally {
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
      await owner.query("UPDATE approval_request SET status = 'WITHDRAWN' WHERE id = $1", [fixture.requestId]);
      await owner.query("COMMIT");
    }
  });

  it("unknown_doctor (an exact employee number)", async () => {
    const doctor = await createDoctor(ctx.prisma);
    const s = await createService(ctx.prisma, { doctorPricing: true });
    expect(await onlyError([set("CASH", s.code, 1, doctor.employeeNo.toLowerCase())])).toEqual([
      { line: 1, row: null, field: "doctorEmployeeNo", code: "unknown_doctor", message: "No staff member has this employee number" },
    ]);
  });

  it("price_list_inactive for a SET; an END on it reaches the planner instead", async () => {
    const panel = await createPriceList(ctx.prisma);
    const s = await createService(ctx.prisma);
    await deactivatePanel(panel);
    expect(await onlyError([set(panel.code, s.code, 1)])).toEqual([
      { line: 1, row: null, field: "priceListCode", code: "price_list_inactive", message: "This price list is deactivated: it takes no new prices" },
    ]);
    expect((await onlyError([end(panel.code, s.code)]))[0].code).toBe("nothing_to_end");
  });

  it("service_inactive for a SET; an END on it reaches the planner instead", async () => {
    const s = await createService(ctx.prisma);
    await deactivateService(s);
    expect(await onlyError([set("CASH", s.code, 1)])).toEqual([
      { line: 1, row: null, field: "serviceCode", code: "service_inactive", message: "This service is deactivated: it takes no new prices" },
    ]);
    expect((await onlyError([end("CASH", s.code)]))[0].code).toBe("nothing_to_end");
  });

  it("doctor_not_eligible, with its reason", async () => {
    const doctor = await createDoctor(ctx.prisma, { staffStatus: "SUSPENDED" });
    const s = await createService(ctx.prisma, { doctorPricing: true });
    expect(await onlyError([set("CASH", s.code, 1, doctor.employeeNo)])).toEqual([
      {
        line: 1,
        row: null,
        field: "doctorEmployeeNo",
        code: "doctor_not_eligible",
        message: "This staff member is suspended or has left, so cannot have their own price",
        reason: "STAFF_NOT_ACTIVE",
      },
    ]);
  });

  it("doctor_price_not_allowed for a service without doctor pricing", async () => {
    const doctor = await createDoctor(ctx.prisma);
    const s = await createService(ctx.prisma, { doctorPricing: false });
    expect(await onlyError([set("CASH", s.code, 1, doctor.employeeNo)])).toEqual([
      { line: 1, row: null, field: "doctorEmployeeNo", code: "doctor_price_not_allowed", message: "This service does not take doctor-specific prices" },
    ]);
  });

  it("duplicate_line on every occurrence of a key; another doctor or list is another key", async () => {
    const doctor = await createDoctor(ctx.prisma);
    const panel = await createPriceList(ctx.prisma);
    const s = await createService(ctx.prisma, { doctorPricing: true });
    const res = await check([set("CASH", s.code, 1), set(panel.code, s.code, 1), set("CASH", s.code, 1, doctor.employeeNo), end("cash", s.code.toLowerCase())]);
    expect(res.body.errors.map((e) => [e.line, e.code])).toEqual([
      [1, "duplicate_line"],
      [4, "duplicate_line"],
    ]);
    expect(res.body.lines.map((l) => l.line)).toEqual([2, 3]);
  });

  it("change_pending, with the request, while another change for the key waits; other keys are free", async () => {
    const s = await createService(ctx.prisma);
    const s2 = await createService(ctx.prisma);
    const first = await submit(body([set("CASH", s.code, 1_000)], { effectiveFrom: addDays(today, 4) }));
    expect(first.status).toBe(201);
    const res = await check([set("CASH", s.code, 2_000), set("CASH", s2.code, 2_000)], { effectiveFrom: addDays(today, 9) });
    expect(res.body.errors).toEqual([
      {
        line: 1,
        row: null,
        field: "serviceCode",
        code: "change_pending",
        message: "Another change to this price is waiting for approval",
        approvalRequestId: first.body.approvalRequest.id,
      },
    ]);
    expect(res.body.lines.map((l) => l.line)).toEqual([2]);
  });

  it("a pending request whose date has passed blocks nothing (it can never be approved)", async () => {
    const s = await createService(ctx.prisma);
    const first = await submit(body([set("CASH", s.code, 1_000)], { effectiveFrom: addDays(today, 1) }));
    expect(first.status).toBe(201);
    // Two days on (the app clock only; the database's stays real, so the new date is still allowed).
    const later = await createTestContext({ clock: createClock(Date.now() + 2 * DAY) });
    try {
      const exec = await loginAs(later, { roles: ["billing_executive"] });
      const res = await exec.browser.post(`${URL}/check`, body([set("CASH", s.code, 2_000)], { effectiveFrom: addDays(today, 2) }));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({ ok: true, errors: [] });
    } finally {
      await later.close();
    }
  });

  it("no_change in form mode; in import mode the row is skipped as unchanged", async () => {
    const s = await createService(ctx.prisma);
    await approvedTariffs(ctx, [set("CASH", s.code, 10_000)]);
    const d = addDays(today, 3);
    expect(await onlyError([set("CASH", s.code, 10_000)], { effectiveFrom: d })).toEqual([
      { line: 1, row: null, field: "amountPaise", code: "no_change", message: "The price is already this amount on that date" },
    ]);
    const input = { priceListCode: "CASH", serviceCode: s.code, doctorEmployeeNo: null, action: "SET", amountPaise: 10_000, row: 7 };
    const out = await withTx(ctx.prisma, { userId: actors.executive.user.id }, (tx) =>
      checkTariffLines(tx, { effectiveFrom: d, inputs: [input], today, now: new Date(), mode: "import" }),
    );
    expect(out).toEqual({ lines: [], errors: [], skipped: [{ row: 7, reason: "unchanged" }] });
  });

  it("price_in_force_today: a price that started today is not changed the same day", async () => {
    const s = await createService(ctx.prisma);
    await approvedTariffs(ctx, [set("CASH", s.code, 10_000)]);
    for (const line of [set("CASH", s.code, 12_000), end("CASH", s.code)]) {
      expect(await onlyError([line])).toEqual([{ line: 1, row: null, field: "action", code: "price_in_force_today", message: "This price started today; change it from tomorrow" }]);
    }
  });

  it("later_change_exists, naming the date, before a scheduled price or a scheduled end", async () => {
    const s = await createService(ctx.prisma);
    const e = await createService(ctx.prisma);
    await approvedTariffs(ctx, [set("CASH", s.code, 10_000)], { effectiveFrom: addDays(today, 5) });
    await approvedTariffs(ctx, [set("CASH", e.code, 10_000)]);
    await approvedTariffs(ctx, [end("CASH", e.code)], { effectiveFrom: addDays(today, 5) });
    for (const line of [set("CASH", s.code, 1), end("CASH", s.code), set("CASH", e.code, 1), end("CASH", e.code)]) {
      expect(await onlyError([line], { effectiveFrom: addDays(today, 2) })).toEqual([
        { line: 1, row: null, field: "action", code: "later_change_exists", message: `A later change to this price is already approved, from ${addDays(today, 5)}` },
      ]);
    }
    // From the end date on, the ended key takes a new price.
    expect((await check([set("CASH", e.code, 1)], { effectiveFrom: addDays(today, 5) })).body.ok).toBe(true);
  });

  it("nothing_to_end", async () => {
    const s = await createService(ctx.prisma);
    expect(await onlyError([end("CASH", s.code)])).toEqual([{ line: 1, row: null, field: "action", code: "nothing_to_end", message: "There is no price to end on that date" }]);
  });

  it("the first failure is the line's only error (step order)", async () => {
    const doctor = await createDoctor(ctx.prisma, { staffStatus: "EXITED" });
    const s = await createService(ctx.prisma, { doctorPricing: false });
    await deactivateService(s);
    // Inactive (step 2) wins over the doctor (3) and doctor pricing (4).
    expect((await onlyError([set("CASH", s.code, 1, doctor.employeeNo)])).map((e) => e.code)).toEqual(["service_inactive"]);
    const s2 = await createService(ctx.prisma, { doctorPricing: false });
    expect((await onlyError([set("CASH", s2.code, 1, doctor.employeeNo)])).map((e) => e.code)).toEqual(["doctor_not_eligible"]);
  });
});

describe("doctor eligibility at proposal (spec section 3.3)", () => {
  const revoke = (userId, data) => asSystem(ctx.prisma, (tx) => tx.userRole.updateMany({ where: { userId }, data }));
  const refused = [
    ["staff SUSPENDED", "STAFF_NOT_ACTIVE", () => createDoctor(ctx.prisma, { staffStatus: "SUSPENDED" })],
    ["staff EXITED", "STAFF_NOT_ACTIVE", () => createDoctor(ctx.prisma, { staffStatus: "EXITED" })],
    [
      "staff with no login",
      "NO_ACTIVE_LOGIN",
      () =>
        asSystem(ctx.prisma, async (tx) => {
          const designation = await tx.designation.findUniqueOrThrow({ where: { code: "IT_ADMIN" }, select: { id: true } });
          return tx.staff.create({
            data: { employeeNo: `E-${randomUUID().slice(0, 8)}`, fullName: "Test no login", designationId: designation.id, joinedOn: new Date(Date.UTC(2026, 0, 1)) },
            select: { employeeNo: true },
          });
        }),
    ],
    ["a LOCKED login", "NO_ACTIVE_LOGIN", () => createDoctor(ctx.prisma, { userStatus: "LOCKED" })],
    ["a DISABLED login", "NO_ACTIVE_LOGIN", () => createDoctor(ctx.prisma, { userStatus: "DISABLED" })],
    [
      "no password",
      "NO_ACTIVE_LOGIN",
      async () => {
        const d = await createDoctor(ctx.prisma);
        await asSystem(ctx.prisma, (tx) => tx.user.update({ where: { id: d.userId }, data: { passwordHash: null } }));
        return d;
      },
    ],
    ["access ended", "NO_ACTIVE_LOGIN", () => createDoctor(ctx.prisma, { accessEndsAt: new Date(Date.now() - 60_000) })],
    ["a login without the doctor role", "NOT_A_DOCTOR", () => createDoctor(ctx.prisma, { roles: ["cashier"] })],
    [
      "the doctor role revoked",
      "NOT_A_DOCTOR",
      async () => {
        const d = await createDoctor(ctx.prisma);
        await revoke(d.userId, { revokedAt: new Date() });
        return d;
      },
    ],
    [
      "the doctor role expired",
      "NOT_A_DOCTOR",
      async () => {
        const d = await createDoctor(ctx.prisma);
        await setGrantExpiry(await liveGrantIds(ctx.prisma, d.userId), new Date(Date.now() - 60_000)); // the owner: the app never edits an expiry
        return d;
      },
    ],
    [
      "the doctor role without a current medical registration (renamed since it was entered)",
      "NO_CURRENT_REGISTRATION",
      async () => {
        const d = await createDoctor(ctx.prisma);
        await asSystem(ctx.prisma, (tx) => tx.$executeRaw`UPDATE staff SET full_name = full_name || ' Kumar' WHERE id = ${d.staffId}::uuid`);
        return d;
      },
    ],
  ];

  it.each(refused)("%s: a SET line is refused with doctor_not_eligible and %s", async (_, reason, make) => {
    const doctor = await make();
    const s = await createService(ctx.prisma, { doctorPricing: true });
    const errors = await onlyError([set("CASH", s.code, 1, doctor.employeeNo)]);
    expect(errors).toEqual([expect.objectContaining({ line: 1, code: "doctor_not_eligible", reason, message: expect.stringMatching(/cannot have their own price$/) })]);
  });

  it.each([
    ["staff on NOTICE with a working login", () => createDoctor(ctx.prisma, { staffStatus: "NOTICE" })],
    ["a doctor role granted for one unit only", async () => createDoctor(ctx.prisma, { unitId: (await createUnit(ctx.prisma)).id })],
    ["access ending in the future", () => createDoctor(ctx.prisma, { accessEndsAt: new Date(Date.now() + DAY) })],
  ])("%s: accepted", async (_, make) => {
    const doctor = await make();
    const s = await createService(ctx.prisma, { doctorPricing: true });
    const res = await check([set("CASH", s.code, 1, doctor.employeeNo)]);
    expect(res.body, JSON.stringify(res.body)).toMatchObject({ ok: true, errors: [] });
  });

  it("an END line for an EXITED doctor's price is accepted, and approved", async () => {
    const doctor = await createDoctor(ctx.prisma);
    const s = await createService(ctx.prisma, { doctorPricing: true });
    await approvedTariffs(ctx, [set("CASH", s.code, 30_000, doctor.employeeNo)]);
    await ownerExec("UPDATE staff SET status = 'EXITED' WHERE id = $1", [doctor.staffId]); // the owner: only the nightly job sets EXITED for the app
    const d = addDays(today, 1);
    expect((await check([end("CASH", s.code, doctor.employeeNo)], { effectiveFrom: d })).body.ok).toBe(true);
    const { result } = await approvedTariffs(ctx, [end("CASH", s.code, doctor.employeeNo)], { effectiveFrom: d });
    expect(result).toEqual({ created: 0, ended: 1, cancelled: 0 });
    expect(await rows("SELECT valid_to::text AS d FROM tariff WHERE service_id = $1", [s.id])).toEqual([{ d }]);
  });
});

/** A user holding `hospitalRoles` hospital-wide and `unitRoles` for `unitId` only, logged in. */
async function createStaffUserWith(hospitalRoles, unitRoles, unitId) {
  const who = await loginAs(ctx, { roles: hospitalRoles });
  await asSystem(ctx.prisma, async (tx) => {
    for (const code of unitRoles) {
      const role = await tx.role.findUniqueOrThrow({ where: { code }, select: { id: true } });
      await tx.userRole.create({ data: { userId: who.user.id, roleId: role.id, unitId }, select: { id: true } });
    }
  });
  // Permissions are cached with the session: log in again so the new grant is read.
  const browser = new Browser(ctx.app);
  const res = await browser.login(who.user.username, who.user.password);
  if (res.status !== 200) throw new Error(`login answered ${res.status}`);
  return { user: who.user, browser };
}

describe("who may propose", () => {
  it("cashiers, IT, front office and billing heads: 403 on check and submit; a unit-scoped billing executive: 403 with the hospital-wide title", async () => {
    const s = await createService(ctx.prisma);
    const unit = await createUnit(ctx.prisma);
    const b = body([set("CASH", s.code, 1)]);
    for (const opts of [{ roles: ["cashier"] }, { roles: ["it_admin"] }, { roles: ["front_office"] }, { roles: ["billing_head"] }, { roles: ["billing_executive"], unitId: unit.id }]) {
      const who = await loginAs(ctx, opts);
      for (const res of [await who.browser.post(`${URL}/check`, b), await submit(b, { who })]) {
        expectProblem(res, 403, "forbidden");
        if (opts.unitId) expect(res.body.title).toBe("You hold this permission only for some units; this needs it hospital-wide");
      }
    }
    // Propose held for one unit only, read hospital-wide (a cashier's): still 403, by the propose guard itself.
    const mixed = await createStaffUserWith(["cashier"], ["billing_executive"], unit.id);
    for (const res of [await mixed.browser.post(`${URL}/check`, b), await submit(b, { who: mixed })]) {
      expectProblem(res, 403, "forbidden");
      expect(res.body.title).toBe("You hold this permission only for some units; this needs it hospital-wide");
    }
    const anonymous = new Browser(ctx.app);
    await anonymous.get("/api/v1/auth/csrf");
    expect((await anonymous.post(`${URL}/check`, b)).status).toBe(401);
    expect(await rows("SELECT id FROM tariff_change_line WHERE service_id = $1", [s.id])).toEqual([]);
  });
});

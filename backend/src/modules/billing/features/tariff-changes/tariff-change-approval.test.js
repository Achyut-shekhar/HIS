// Approving a tariff change (spec section 3.4): what apply writes for each kind
// of line, the result counts, and every refusal: a passed date, a doctor no
// longer eligible (checked again at approval), a stale line, an overlap the
// exclusion constraint catches, the maker approving their own change, and a
// payload that is not the one on the approver's screen. A refusal writes
// nothing and leaves the request PENDING. The database clock is real, so dates
// that must be "past" are reached with an app whose clock is ahead.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { pgCode, SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { classifyError, errorForLog, HttpProblem } from "#platform/http/problem.js";
import { ownerExec,
  approvedCatalogueFixture,
  approvedLineFixture,
  approvedTariffs,
  asSystem,
  billingActors,
  cashPriceListId,
  createClock,
  createDoctor,
  createPriceList,
  createService,
  createTestContext,
  createUnit,
  loginAs,
  ownerClient,
  storedTariffChange,
} from "#test/helpers.js";
import { createLogger } from "../../../../logger.js";
import { tariffWriteError } from "./tariff-change.kind.js";

const BILLING = "/api/v1/billing";
const APPROVALS = "/api/v1/approvals";
const DAY = 86_400_000;

let ctx;
let owner;
let actors;
let today;
let cashId;
let logLines;
const toWithdraw = [];

beforeAll(async () => {
  logLines = [];
  const destination = { write: (line) => logLines.push(line) };
  ctx = await createTestContext({ logger: createLogger({ LOG_LEVEL: "trace" }, destination) });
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

const set = (priceListCode, serviceCode, amountPaise, doctorEmployeeNo = null) => ({ priceListCode, serviceCode, doctorEmployeeNo, action: "SET", amountPaise });
const end = (priceListCode, serviceCode, doctorEmployeeNo = null) => ({ priceListCode, serviceCode, doctorEmployeeNo, action: "END" });
const rows = async (sql, params) => (await owner.query(sql, params)).rows;

/** Proposes `lines` from `effectiveFrom` as the executive: { id, tariffChangeId }. Withdrawn after the test unless decided. */
async function propose(lines, { effectiveFrom = addDays(today, 3), who = actors.executive } = {}) {
  const res = await who.browser.post(`${BILLING}/tariff-changes`, { effectiveFrom, reason: "REVISION", lines }, { "Idempotency-Key": randomUUID() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  toWithdraw.push({ id: res.body.approvalRequest.id, who });
  return { id: res.body.approvalRequest.id, tariffChangeId: res.body.tariffChangeId };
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
/** Every row of a service, oldest first, with the change that wrote it. */
const rowsOf = (serviceId) =>
  rows(
    `SELECT t.id::text AS id, t.price_list_id::text AS list, t.doctor_id::text AS doctor, t.amount_paise::text AS amount,
            t.valid_from::text AS "from", t.valid_to::text AS "to", l.tariff_change_id::text AS change
       FROM tariff t JOIN tariff_change_line l ON l.id = t.change_line_id
      WHERE t.service_id = $1 ORDER BY t.valid_from, t.created_at`,
    [serviceId],
  );

function expectProblem(res, statusCode, code) {
  expect(res.headers["content-type"], JSON.stringify(res.body)).toMatch(/^application\/problem\+json/);
  expect(res.status, JSON.stringify(res.body)).toBe(statusCode);
  expect(res.body).toMatchObject({ status: statusCode, code });
}

describe("what apply writes", () => {
  it("SET over an open row: the old row ends at D and a new one starts at D, each backed by a line", async () => {
    const s = await createService(ctx.prisma);
    const base = await approvedTariffs(ctx, [set("CASH", s.code, 50_000)]);
    const d = addDays(today, 3);
    const { id, tariffChangeId } = await propose([set("CASH", s.code, 60_000)], { effectiveFrom: d });
    const [old] = await rowsOf(s.id);

    const res = await approve(id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({
      request: expect.objectContaining({ id, status: "APPROVED", decidedBy: expect.objectContaining({ id: actors.head.user.id }), canDecide: false }),
      result: { created: 1, ended: 1, cancelled: 0 },
    });
    expect(await rowsOf(s.id)).toEqual([
      { id: old.id, list: cashId, doctor: null, amount: "50000", from: today, to: d, change: base.tariffChangeId },
      { id: expect.any(String), list: cashId, doctor: null, amount: "60000", from: d, to: null, change: tariffChangeId },
    ]);
    // The end is backed by the new change's line, whose basis is the old row.
    expect(await rows("SELECT basis_tariff_id::text AS basis FROM tariff_change_line WHERE tariff_change_id = $1", [tariffChangeId])).toEqual([{ basis: old.id }]);
  });

  it("END: the row ends at D", async () => {
    const s = await createService(ctx.prisma);
    await approvedTariffs(ctx, [set("CASH", s.code, 50_000)]);
    const d = addDays(today, 2);
    const { result } = await approvedTariffs(ctx, [end("CASH", s.code)], { effectiveFrom: d });
    expect(result).toEqual({ created: 0, ended: 1, cancelled: 0 });
    expect((await rowsOf(s.id)).map((r) => [r.amount, r.from, r.to])).toEqual([["50000", today, d]]);
  });

  it("SET on a scheduled price's own date: the scheduled row is cancelled (valid_to = valid_from) and the new one inserted, flagged replaces_scheduled", async () => {
    const s = await createService(ctx.prisma);
    const d = addDays(today, 5);
    await approvedTariffs(ctx, [set("CASH", s.code, 70_000)], { effectiveFrom: d });
    const { id } = await propose([set("CASH", s.code, 75_000)], { effectiveFrom: d });
    const shown = await detail(id);
    expect(shown.detail.lines).toEqual([expect.objectContaining({ action: "SET", amountPaise: 75_000, oldAmountPaise: 70_000, flags: ["replaces_scheduled"] })]);

    const res = await approve(id);
    expect(res.body.result).toEqual({ created: 1, ended: 0, cancelled: 1 });
    expect((await rowsOf(s.id)).map((r) => [r.amount, r.from, r.to])).toEqual([
      ["70000", d, d],
      ["75000", d, null],
    ]);
  });

  it("a doctor-specific line writes the doctor's own row and leaves the generic price alone", async () => {
    const doctor = await createDoctor(ctx.prisma);
    const s = await createService(ctx.prisma, { doctorPricing: true });
    await approvedTariffs(ctx, [set("CASH", s.code, 50_000)]);
    const { result } = await approvedTariffs(ctx, [set("CASH", s.code, 80_000, doctor.employeeNo)], { effectiveFrom: addDays(today, 1) });
    expect(result).toEqual({ created: 1, ended: 0, cancelled: 0 });
    expect((await rowsOf(s.id)).map((r) => [r.doctor, r.amount, r.to])).toEqual([
      [null, "50000", null],
      [doctor.staffId, "80000", null],
    ]);
  });

  it("a batch across lists: the result counts match what was written", async () => {
    const panel = await createPriceList(ctx.prisma);
    const [fresh, revised, ended, scheduled] = await Promise.all([1, 2, 3, 4].map(() => createService(ctx.prisma)));
    const d = addDays(today, 6);
    await approvedTariffs(ctx, [set("CASH", revised.code, 10_000), set(panel.code, ended.code, 10_000)]);
    await approvedTariffs(ctx, [set("CASH", scheduled.code, 10_000)], { effectiveFrom: d });
    const { result } = await approvedTariffs(
      ctx,
      [set(panel.code, fresh.code, 5_000), set("CASH", revised.code, 12_000), end(panel.code, ended.code), set("CASH", scheduled.code, 11_000)],
      { effectiveFrom: d },
    );
    expect(result).toEqual({ created: 3, ended: 2, cancelled: 1 });
  });
});

describe("refusals at approval (nothing written, the request stays PENDING)", () => {
  it("the date has passed: 409 effective_date_passed; the inbox and detail say so; rejecting works", async () => {
    const s = await createService(ctx.prisma);
    const d = addDays(today, 1);
    const { id } = await propose([set("CASH", s.code, 10_000)], { effectiveFrom: d });
    const later = await createTestContext({ clock: createClock(Date.now() + 2 * DAY) });
    try {
      const head = await loginAs(later, { roles: ["billing_head"] });
      const inbox = await head.browser.get(`${APPROVALS}/inbox`);
      expect(inbox.body.data.find((r) => r.id === id)).toMatchObject({ blockedBy: "effective_date_passed" });
      const shown = (await head.browser.get(`${APPROVALS}/${id}`)).body.request;
      expect(shown).toMatchObject({ blockedBy: "effective_date_passed", detail: { blockedBy: "effective_date_passed", staleLines: [] } });

      const res = await head.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: shown.payloadHash });
      expectProblem(res, 409, "effective_date_passed");
      expect(res.body).toMatchObject({ effectiveFrom: d, today: addDays(today, 2) });
      expect(await status(id)).toBe("PENDING");
      expect(await rowsOf(s.id)).toEqual([]);

      const rejected = await head.browser.post(`${APPROVALS}/${id}/reject`, { note: "The date passed; propose it again" });
      expect(rejected.status).toBe(200);
      expect(await status(id)).toBe("REJECTED");
    } finally {
      await later.close();
    }
    // Today's inbox does not mark a request whose date is still ahead.
    const fresh = await propose([set("CASH", (await createService(ctx.prisma)).code, 1)], { effectiveFrom: d });
    expect((await actors.head.browser.get(`${APPROVALS}/inbox`)).body.data.find((r) => r.id === fresh.id)).toMatchObject({ blockedBy: null });
  });

  it.each([
    ["the doctor role revoked", "NOT_A_DOCTOR", (d) => asSystem(ctx.prisma, (tx) => tx.userRole.updateMany({ where: { userId: d.userId }, data: { revokedAt: new Date() } }))],
    ["the doctor EXITED", "STAFF_NOT_ACTIVE", (d) => ownerExec("UPDATE staff SET status = 'EXITED' WHERE id = $1", [d.staffId])],
    ["the doctor's login disabled", "NO_ACTIVE_LOGIN", (d) => asSystem(ctx.prisma, (tx) => tx.user.update({ where: { id: d.userId }, data: { status: "DISABLED" } }))],
    [
      "the doctor's medical registration revoked",
      "NO_CURRENT_REGISTRATION",
      (d) =>
        asSystem(
          ctx.prisma,
          (tx) =>
            tx.$executeRaw`UPDATE professional_registration SET revoked_at = now(), revoked_by_id = ${SYSTEM_USER_ID}::uuid, revoke_reason = 'SUSPENDED_BY_COUNCIL' WHERE staff_id = ${d.staffId}::uuid`,
        ),
    ],
  ])("%s between proposal and approval: 409 doctor_not_eligible with the line, employee number and %s; staleLines lists it", async (_, reason, change) => {
    const doctor = await createDoctor(ctx.prisma);
    const s = await createService(ctx.prisma, { doctorPricing: true });
    const { id } = await propose([set("CASH", s.code, 10_000), set("CASH", s.code, 20_000, doctor.employeeNo)]);
    expect((await detail(id)).detail.staleLines).toEqual([]);
    await change(doctor);

    const shown = await detail(id);
    expect(shown.detail.staleLines).toEqual([{ line: 2, code: "doctor_not_eligible" }]);
    const res = await approve(id, { hash: shown.payloadHash });
    expectProblem(res, 409, "doctor_not_eligible");
    expect(res.body.lines).toEqual([{ line: 2, employeeNo: doctor.employeeNo, reason }]);
    expect(await status(id)).toBe("PENDING");
    expect(await rowsOf(s.id)).toEqual([]);
  });

  it("a SET line whose service was deactivated since: 409 tariff_change_stale (service_inactive)", async () => {
    const s = await createService(ctx.prisma);
    const other = await createService(ctx.prisma);
    const { id } = await propose([set("CASH", other.code, 1_000), set("CASH", s.code, 10_000)]);
    await approvedCatalogueFixture(owner, [{ op: "SERVICE_DEACTIVATE", code: s.code, serviceId: s.id, basisVersion: 0 }]);
    await asSystem(ctx.prisma, (tx) => tx.$executeRaw`UPDATE billable_service SET active = false, version = version + 1 WHERE id = ${s.id}::uuid`);

    expect((await detail(id)).detail.staleLines).toEqual([{ line: 2, code: "service_inactive" }]);
    const res = await approve(id);
    expectProblem(res, 409, "tariff_change_stale");
    expect(res.body.lines).toEqual([{ line: 2, code: "service_inactive" }]);
    expect(await status(id)).toBe("PENDING");
    expect(await rowsOf(other.id)).toEqual([]); // all or nothing
  });

  it("a SET line whose price list was deactivated since: 409 tariff_change_stale (price_list_inactive)", async () => {
    const panel = await createPriceList(ctx.prisma);
    const s = await createService(ctx.prisma);
    const { id } = await propose([set(panel.code, s.code, 10_000)]);
    await approvedCatalogueFixture(owner, [{ op: "PRICE_LIST_DEACTIVATE", code: panel.code, priceListId: panel.id, basisVersion: 0 }]);
    await asSystem(ctx.prisma, (tx) => tx.$executeRaw`UPDATE price_list SET active = false, version = version + 1 WHERE id = ${panel.id}::uuid`);
    const res = await approve(id);
    expectProblem(res, 409, "tariff_change_stale");
    expect(res.body.lines).toEqual([{ line: 1, code: "price_list_inactive" }]);
  });

  it("the maker cannot approve their own change, even holding the approve permission: 403 approval_own_request; another head can", async () => {
    const both = await loginAs(ctx, { roles: ["billing_executive", "billing_head"] });
    const s = await createService(ctx.prisma);
    const { id } = await propose([set("CASH", s.code, 10_000)], { who: both });
    expect((await both.browser.get(`${APPROVALS}/inbox`)).body.data.map((r) => r.id)).not.toContain(id);
    const own = await approve(id, { who: both });
    expectProblem(own, 403, "approval_own_request");
    expect(await status(id)).toBe("PENDING");
    expect(await rowsOf(s.id)).toEqual([]);
    expect((await approve(id)).status).toBe(200);
  });

  it("an expectedPayloadHash that is not the stored one: 409 approval_payload_changed", async () => {
    const s = await createService(ctx.prisma);
    const { id } = await propose([set("CASH", s.code, 10_000)]);
    const res = await approve(id, { hash: "0".repeat(64) });
    expectProblem(res, 409, "approval_payload_changed");
    expect(await status(id)).toBe("PENDING");
    expect(await rowsOf(s.id)).toEqual([]);
  });

  it("two rows for one key and day (a stored change the API would refuse): 409 tariff_overlap; neither the answer nor the logs carry the driver's detail", async () => {
    const s = await createService(ctx.prisma);
    const d = addDays(today, 2);
    const fixture = await storedTariffChange(ctx.prisma, owner, {
      makerId: actors.executive.user.id,
      effectiveFrom: d,
      lines: [
        { priceListId: cashId, serviceId: s.id, amountPaise: 10_000 },
        { priceListId: cashId, serviceId: s.id, amountPaise: 20_000 },
      ],
    });
    toWithdraw.push({ id: fixture.requestId, who: actors.executive });
    const logsBefore = logLines.length;

    const res = await approve(fixture.requestId, { hash: fixture.payloadHash });
    expectProblem(res, 409, "tariff_overlap");
    expect(Object.keys(res.body).sort()).toEqual(["code", "requestId", "status", "title", "type"]);
    expect(await status(fixture.requestId)).toBe("PENDING");
    expect(await rowsOf(s.id)).toEqual([]);
    const written = logLines.slice(logsBefore).join("\n") + JSON.stringify(res.body);
    for (const value of [s.id, cashId, d, "conflicting key", "tariff_no_overlap"]) expect(written).not.toContain(value);
  });
});

describe("tariffWriteError (the apply handler's catch)", () => {
  it("turns a 23P01 into 409 tariff_overlap carrying nothing of the error; returns anything else unchanged", () => {
    const overlap = Object.assign(new Error("conflicting key value violates exclusion constraint (secret)"), { code: "23P01", detail: "Key (x)=(secret)" });
    const mapped = tariffWriteError(overlap);
    expect(mapped).toBeInstanceOf(HttpProblem);
    expect(mapped).toMatchObject({ status: 409, code: PROBLEM.TARIFF_OVERLAP, extra: {} });
    expect(mapped.cause).toBeUndefined();
    expect(JSON.stringify({ ...mapped, message: mapped.message })).not.toContain("secret");
    const unique = Object.assign(new Error("duplicate"), { code: "23505" });
    expect(tariffWriteError(unique)).toBe(unique);
    const plain = new Error("anything");
    expect(tariffWriteError(plain)).toBe(plain);
  });

  it("on real Prisma errors: a 23P01 maps, from a model write and from raw SQL; an HIS05 passes through as a 500 logged as its SQLSTATE only", async () => {
    const s = await createService(ctx.prisma);
    await approvedTariffs(ctx, [set("CASH", s.code, 10_000)]);
    // A second approved line for the same key and day (an owner fixture), so only the exclusion constraint refuses the row.
    const line = await approvedLineFixture(owner, { key: { priceListId: cashId, serviceId: s.id }, amountPaise: 10_000, effectiveFrom: today });
    const failure = (write) => withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, write).then(() => null, (e) => e);
    for (const err of [
      await failure((tx) => tx.tariff.create({ data: { priceListId: cashId, serviceId: s.id, amountPaise: 10_000n, validFrom: new Date(`${today}T00:00:00Z`), changeLineId: line.lineId } })),
      await failure((tx) => tx.$executeRaw`INSERT INTO tariff (price_list_id, service_id, amount_paise, valid_from, change_line_id)
                                          VALUES (${cashId}::uuid, ${s.id}::uuid, 10000, ${today}::date, ${line.lineId}::uuid)`),
    ]) {
      expect(pgCode(err)).toBe("23P01");
      const mapped = tariffWriteError(err);
      expect(mapped).toBeInstanceOf(HttpProblem);
      expect(mapped).toMatchObject({ status: 409, code: PROBLEM.TARIFF_OVERLAP, extra: {} });
      expect(mapped.cause).toBeUndefined();
      expect(classifyError(mapped)).toMatchObject({ status: 409, level: null }); // not logged at all
      expect(mapped.title).not.toContain(s.id);
    }

    const unbacked = await failure((tx) =>
      tx.tariff.create({ data: { priceListId: cashId, serviceId: s.id, amountPaise: 1n, validFrom: new Date(`${addDays(today, 9)}T00:00:00Z`), changeLineId: randomUUID() } }),
    );
    expect(pgCode(unbacked)).toBe("HIS05");
    expect(tariffWriteError(unbacked)).toBe(unbacked);
    expect(classifyError(unbacked)).toMatchObject({ status: 500, code: "internal", level: "error" });
    expect(errorForLog(unbacked)).toMatchObject({ sqlState: "HIS05" });
    const logged = JSON.stringify(errorForLog(unbacked));
    expect(logged).not.toContain("approved change line");
    expect(logged).not.toContain(s.id);
  });
});

describe("who may approve and see", () => {
  it("a billing executive: 403 forbidden; a unit-scoped head: 403 with the hospital-wide title and an empty inbox; a cashier reads the detail but has an empty inbox; front office cannot read it", async () => {
    const s = await createService(ctx.prisma);
    const { id } = await propose([set("CASH", s.code, 10_000)]);
    const hash = (await detail(id)).payloadHash;
    const unit = await createUnit(ctx.prisma);
    const unitHead = await loginAs(ctx, { roles: ["billing_head"], unitId: unit.id });
    const cashier = await loginAs(ctx, { roles: ["cashier"] });
    const frontOffice = await loginAs(ctx, { roles: ["front_office"] });
    const exec2 = await loginAs(ctx, { roles: ["billing_executive"] });

    expectProblem(await approve(id, { who: exec2, hash }), 403, "forbidden");
    const scoped = await approve(id, { who: unitHead, hash });
    expectProblem(scoped, 403, "forbidden");
    expect(scoped.body.title).toBe("You hold this permission only for some units; this needs it hospital-wide");
    for (const who of [unitHead, cashier]) expect((await who.browser.get(`${APPROVALS}/inbox`)).body).toEqual({ data: [], total: 0 });
    expect((await actors.head.browser.get(`${APPROVALS}/inbox`)).body.data.map((r) => r.id)).toContain(id);

    const read = await cashier.browser.get(`${APPROVALS}/${id}`);
    expect(read.status).toBe(200);
    expect(read.body.request.detail).toEqual({
      effectiveFrom: addDays(today, 3),
      reason: "REVISION",
      note: null,
      source: "FORM",
      fileName: null,
      fileSha256: null,
      lineCount: 1,
      blockedBy: null,
      lines: [expect.objectContaining({ line: 1, action: "SET", amountPaise: 10_000, oldAmountPaise: null, flags: ["new_price"] })],
      staleLines: [],
    });
    expect((await frontOffice.browser.get(`${APPROVALS}/${id}`)).status).toBe(403);
    expect(await status(id)).toBe("PENDING");
  });

  it("a decided request shows no staleLines (they describe what approval would refuse now)", async () => {
    const s = await createService(ctx.prisma);
    const { approvalRequestId } = await approvedTariffs(ctx, [set("CASH", s.code, 10_000)], { effectiveFrom: addDays(today, 1) });
    expect((await detail(approvalRequestId)).detail).toMatchObject({ staleLines: [], lines: [expect.objectContaining({ flags: ["new_price"] })] });
  });
});

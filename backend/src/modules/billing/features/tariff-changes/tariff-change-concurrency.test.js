// Tariff and catalogue changes under concurrency (spec section 8), each race
// looped 10 times: two approvers, approve against withdraw, two proposals for
// one key, one Idempotency-Key sent five times, two PENDING changes for one
// key; a deactivation and a price approved at once, two approvers on one
// catalogue change, two proposals creating one code; and the billing.tariff
// lock held elsewhere (deterministic: 503 try_again for both kinds, which
// proves they share the one lock).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { approvedTariffs, billingActors, cashPriceListId, createService, createTestContext, loginAs, ownerClient, storedTariffChange } from "#test/helpers.js";

const BILLING = "/api/v1/billing";
const APPROVALS = "/api/v1/approvals";
const ROUNDS = 10;

let ctx;
let owner;
let actors;
let head2;
let today;
let cashId;
const toWithdraw = [];

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  actors = await billingActors(ctx);
  head2 = await loginAs(ctx, { roles: ["billing_head"] });
  today = hospitalDate(ctx.clock.now());
  cashId = await cashPriceListId(ctx.prisma);
});

afterEach(async () => {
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

const body = (serviceCode, amountPaise = 10_000, effectiveFrom = addDays(today, 3)) => ({
  effectiveFrom,
  reason: "REVISION",
  lines: [{ priceListCode: "CASH", serviceCode, action: "SET", amountPaise }],
});
const post = (b, key = randomUUID(), who = actors.executive) => who.browser.post(`${BILLING}/tariff-changes`, b, { "Idempotency-Key": key });
async function propose(serviceCode, amountPaise) {
  const res = await post(body(serviceCode, amountPaise));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  toWithdraw.push({ id: res.body.approvalRequest.id, who: actors.executive });
  return res.body.approvalRequest.id;
}
const hashOf = async (id) => (await actors.head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
const approve = (id, hash, who = actors.head) => who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: hash });
const rowCount = async (serviceId) => (await owner.query("SELECT count(*)::int AS n FROM tariff WHERE service_id = $1", [serviceId])).rows[0].n;
const status = async (id) => (await owner.query("SELECT status::text AS s FROM approval_request WHERE id = $1", [id])).rows[0].s;

describe("races", () => {
  it("two approvers on one request at once: exactly one 200 and one 409, and the rows are written once", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const s = await createService(ctx.prisma);
      const id = await propose(s.code);
      const hash = await hashOf(id);
      const answers = await Promise.all([approve(id, hash, actors.head), approve(id, hash, head2)]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(answers.find((r) => r.status === 409).body.code).toBe("approval_already_decided");
      expect(await rowCount(s.id)).toBe(1);
    }
  });

  it("approve and withdraw at once: exactly one wins, and rows exist only if approve won", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const s = await createService(ctx.prisma);
      const id = await propose(s.code);
      const hash = await hashOf(id);
      const [approved, withdrawn] = await Promise.all([approve(id, hash), actors.executive.browser.post(`${APPROVALS}/${id}/withdraw`, {})]);
      expect([approved.status, withdrawn.status].sort()).toEqual([200, 409]);
      if (approved.status === 200) {
        expect(await status(id)).toBe("APPROVED");
        expect(await rowCount(s.id)).toBe(1);
      } else {
        expect(approved.body.code).toBe("approval_already_decided");
        expect(await status(id)).toBe("WITHDRAWN");
        expect(await rowCount(s.id)).toBe(0);
      }
    }
  });

  it("two proposals for the same key with different keys: one 201 and one 422 change_pending (the pending rule holds under the lock)", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const s = await createService(ctx.prisma);
      const answers = await Promise.all([post(body(s.code, 10_000)), post(body(s.code, 20_000))]);
      for (const r of answers) if (r.status === 201) toWithdraw.push({ id: r.body.approvalRequest.id, who: actors.executive });
      expect(answers.map((r) => r.status).sort()).toEqual([201, 422]);
      const refused = answers.find((r) => r.status === 422).body;
      expect(refused.code).toBe("tariff_lines_invalid");
      expect(refused.errors).toEqual([expect.objectContaining({ line: 1, code: "change_pending", approvalRequestId: answers.find((r) => r.status === 201).body.approvalRequest.id })]);
    }
  });

  it("five parallel submits with one Idempotency-Key: one change, every answer the same request", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const s = await createService(ctx.prisma);
      const key = randomUUID();
      const b = body(s.code);
      const answers = await Promise.all(Array.from({ length: 5 }, () => post(b, key)));
      expect(answers.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
      const ids = new Set(answers.map((r) => r.body.approvalRequest.id));
      expect(ids.size).toBe(1);
      toWithdraw.push({ id: [...ids][0], who: actors.executive });
      expect(answers.filter((r) => r.headers["idempotent-replayed"] === "true")).toHaveLength(4);
      const { rows } = await owner.query("SELECT count(DISTINCT tariff_change_id)::int AS n FROM tariff_change_line WHERE service_id = $1", [s.id]);
      expect(rows[0].n).toBe(1);
    }
  });

  it("two PENDING changes for one key (the second an owner fixture on the same basis): the first approves, the second is 409 tariff_change_stale", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const s = await createService(ctx.prisma);
      await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: s.code, amountPaise: 10_000 }], { actors });
      const { rows } = await owner.query("SELECT id::text AS id FROM tariff WHERE service_id = $1", [s.id]);
      const first = await propose(s.code, 15_000);
      const second = await storedTariffChange(ctx.prisma, owner, {
        makerId: actors.executive.user.id,
        effectiveFrom: addDays(today, 3),
        lines: [{ priceListId: cashId, serviceId: s.id, amountPaise: 17_000, basisTariffId: rows[0].id, basisAmountPaise: 10_000 }],
      });
      toWithdraw.push({ id: second.requestId, who: actors.executive });

      expect((await approve(first, await hashOf(first))).status).toBe(200);
      const res = await approve(second.requestId, second.payloadHash);
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body).toMatchObject({ code: "tariff_change_stale", lines: [{ line: 1, code: "changed_since_proposed" }] });
      expect(await status(second.requestId)).toBe("PENDING");
      expect(await rowCount(s.id)).toBe(2); // the base row (now ended) and the first change's row
    }
  });
});

describe("the billing.tariff lock", () => {
  it("held elsewhere: a proposal and an approval each wait at most lock_timeout, then 503 try_again; nothing is written", async () => {
    const s = await createService(ctx.prisma);
    const pending = await propose(s.code);
    const hash = await hashOf(pending);
    const s2 = await createService(ctx.prisma);
    await owner.query("SELECT pg_advisory_lock(hashtextextended('billing.tariff', 0))");
    try {
      const proposed = await post(body(s2.code));
      expect(proposed.status).toBe(503);
      expect(proposed.body.code).toBe("try_again");
      const approved = await approve(pending, hash);
      expect(approved.status).toBe(503);
      expect(approved.body.code).toBe("try_again");
    } finally {
      await owner.query("SELECT pg_advisory_unlock(hashtextextended('billing.tariff', 0))");
    }
    expect(await status(pending)).toBe("PENDING");
    expect(await rowCount(s.id)).toBe(0);
    const { rows } = await owner.query("SELECT count(*)::int AS n FROM tariff_change_line WHERE service_id = $1", [s2.id]);
    expect(rows[0].n).toBe(0);
    expect((await approve(pending, hash)).status).toBe(200);
  });
});

// ---- Catalogue changes: the same lock as tariff changes (spec section 3.8).

const hex = () => randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
const postCatalogue = (lines, key = randomUUID(), who = actors.executive) => who.browser.post(`${BILLING}/catalogue-changes`, { note: null, lines }, { "Idempotency-Key": key });
async function proposeCatalogue(lines) {
  const res = await postCatalogue(lines);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  toWithdraw.push({ id: res.body.approvalRequest.id, who: actors.executive });
  return res.body.approvalRequest.id;
}
const createLine = (code) => ({ op: "SERVICE_CREATE", code, name: `Raced service ${code}`, category: "OTHER", departmentCode: null, doctorPricing: false });
/** Whether the service is inactive while it has a current or future (non-void) price: what the shared lock must never allow. */
async function inactiveWithPrices(serviceId) {
  const { rows } = await owner.query(
    `SELECT NOT s.active AND EXISTS (SELECT 1 FROM tariff t WHERE t.service_id = s.id AND t.valid_to IS DISTINCT FROM t.valid_from
                                      AND (t.valid_to IS NULL OR t.valid_to > hospital_today())) AS broken
       FROM billable_service s WHERE s.id = $1`,
    [serviceId],
  );
  return rows[0].broken;
}

describe("catalogue races", () => {
  it("a deactivation and a price for the same service approved at once: exactly one succeeds, and the service is never inactive with a current or future price", async () => {
    const winners = new Set();
    for (let i = 0; i < ROUNDS; i++) {
      const s = await createService(ctx.prisma);
      const deactivation = await proposeCatalogue([{ op: "SERVICE_DEACTIVATE", code: s.code }]);
      const price = await propose(s.code); // neither kind blocks the other's proposal
      const [h1, h2] = [await hashOf(deactivation), await hashOf(price)];
      const answers = await Promise.all([approve(deactivation, h1, actors.head), approve(price, h2, head2)]);
      expect(answers.map((r) => r.status).sort(), JSON.stringify(answers.map((r) => r.body))).toEqual([200, 409]);
      const refused = answers.find((r) => r.status === 409).body;
      if (refused.code === "catalogue_change_stale") {
        expect(refused.lines).toEqual([{ line: 1, code: "prices_in_force" }]);
        winners.add("price");
        expect(await rowCount(s.id)).toBe(1);
      } else {
        expect(refused).toMatchObject({ code: "tariff_change_stale", lines: [{ line: 1, code: "service_inactive" }] });
        winners.add("deactivation");
        expect(await rowCount(s.id)).toBe(0);
      }
      expect(await inactiveWithPrices(s.id)).toBe(false);
    }
    expect(winners.size).toBeGreaterThan(0);
  });

  it("two approvers on one catalogue change at once: exactly one 200 and one 409, and the service is created once", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const code = `T-${hex()}`;
      const id = await proposeCatalogue([createLine(code)]);
      const hash = await hashOf(id);
      const answers = await Promise.all([approve(id, hash, actors.head), approve(id, hash, head2)]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(answers.find((r) => r.status === 409).body.code).toBe("approval_already_decided");
      const { rows } = await owner.query("SELECT count(*)::int AS n FROM billable_service WHERE code = $1", [code]);
      expect(rows[0].n).toBe(1);
    }
  });

  it("two proposals creating the same code with different keys: one 201 and one 422 change_pending (the pending rule holds under the lock)", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const code = `T-${hex()}`;
      const answers = await Promise.all([postCatalogue([createLine(code)]), postCatalogue([createLine(code)])]);
      for (const r of answers) if (r.status === 201) toWithdraw.push({ id: r.body.approvalRequest.id, who: actors.executive });
      expect(answers.map((r) => r.status).sort()).toEqual([201, 422]);
      const refused = answers.find((r) => r.status === 422).body;
      expect(refused.code).toBe("catalogue_lines_invalid");
      expect(refused.errors).toEqual([expect.objectContaining({ line: 1, code: "change_pending", approvalRequestId: answers.find((r) => r.status === 201).body.approvalRequest.id })]);
    }
  });

  it("with billing.tariff held elsewhere, a catalogue proposal and a catalogue approval each answer 503 try_again: the kinds share the one lock", async () => {
    const pendingCode = `T-${hex()}`;
    const pending = await proposeCatalogue([createLine(pendingCode)]);
    const hash = await hashOf(pending);
    const blockedCode = `T-${hex()}`;
    await owner.query("SELECT pg_advisory_lock(hashtextextended('billing.tariff', 0))");
    try {
      const proposed = await postCatalogue([createLine(blockedCode)]);
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(503);
      expect(proposed.body.code).toBe("try_again");
      const approved = await approve(pending, hash);
      expect(approved.status, JSON.stringify(approved.body)).toBe(503);
      expect(approved.body.code).toBe("try_again");
    } finally {
      await owner.query("SELECT pg_advisory_unlock(hashtextextended('billing.tariff', 0))");
    }
    expect(await status(pending)).toBe("PENDING");
    const { rows } = await owner.query("SELECT count(*)::int AS n FROM catalogue_change_line WHERE code = $1", [blockedCode]);
    expect(rows[0].n).toBe(0);
    expect((await approve(pending, hash)).status).toBe(200);
  });
});

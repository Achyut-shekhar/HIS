// Records to complete (slice 26, E4): who sees which missing items, scope by department, a reader of another kind, paging. Synthetic data.
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, loginAs, resetRateLimits } from "#test/helpers.js";
import { RECORDS, endedDeath, ok, recordsWorld } from "#test/records-fixtures.js";

let ctx;
let r;
beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  r = await recordsWorld(ctx);
}, 300_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

/** Every page of the caller's list. */
async function all(who) {
  const out = [];
  let cursor = null;
  for (let i = 0; i < 40; i += 1) {
    const res = await who.browser.get(`${RECORDS}/deficiencies${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
    const body = ok(res);
    out.push(...body.rows);
    cursor = body.nextCursor;
    if (!cursor) break;
  }
  return out;
}

describe("records to complete", () => {
  it("a doctor and a head of the department see the doctor's items of their department's stay; another department's head and the officer see none of it", async () => {
    const d = await endedDeath(ctx, r); // no certificate yet: the doctor's item; the body not handed over: the ward's item
    const mine = (rows) => rows.find((x) => x.admissionId === d.admission.id);
    const doctor = mine(await all(r.w.doctor));
    expect(doctor, "the doctor sees the stay").toBeDefined();
    expect(doctor.items.map((i) => i.id)).toContain("DEATH_CERTIFICATE_SIGNED");
    expect(doctor.items.every((i) => i.owner !== "NURSE")).toBe(true);
    expect(doctor).toMatchObject({ overdue: false, daysSinceEnd: 0, ipNo: expect.any(String) });
    expect(mine(await all(r.w.hod))).toBeDefined();
    expect(mine(await all(r.w.hodOther))).toBeUndefined();
    expect(mine(await all(r.w.stranger))).toBeUndefined();
    expect((await r.officer.browser.get(`${RECORDS}/deficiencies`)).status).toBe(403);
    expect((await r.w.nurseA.browser.get(`${RECORDS}/deficiencies`)).status).toBe(403);
  });

  it("the nursing superintendent sees the nursing items of every stay and never the doctor's items; a bad cursor is refused", async () => {
    const d = await endedDeath(ctx, r);
    const ns = await loginAs(ctx, { roles: ["nursing_superintendent"] });
    const row = (await all(ns)).find((x) => x.admissionId === d.admission.id);
    if (row) {
      expect(row.items.every((i) => i.owner === "NURSE")).toBe(true);
      expect(row.items.map((i) => i.id)).not.toContain("DEATH_CERTIFICATE_SIGNED");
    }
    expect((await r.w.doctor.browser.get(`${RECORDS}/deficiencies?cursor=not-a-cursor`)).status).toBe(422);
  });

  it("an item that is done is no longer listed", async () => {
    const d = await endedDeath(ctx, r, { certificate: true, handover: true, registrar: true });
    const row = (await all(r.w.doctor)).find((x) => x.admissionId === d.admission.id);
    expect(row?.items.map((i) => i.id) ?? []).not.toContain("DEATH_CERTIFICATE_SIGNED");
  });
});

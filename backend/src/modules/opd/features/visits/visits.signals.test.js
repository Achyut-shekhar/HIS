// The red flag opd.visits_left_open and the measure opd.visits (slice 36). Real visits are made through the API; their service date (and status) is then moved as the
// owner, because the database dates a visit with its own clock. Synthetic data only.
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { RED_FLAG_LINKS, itemsProblem } from "@his/shared/red-flag-rules";
import { createTestContext } from "#test/helpers.js";
import { createPatient, opdWorld, postVisit, visitBody } from "#test/opd-fixtures.js";
import { ownerSql } from "#test/rf3-fixtures.js";
import { opdVisitsMeasure, visitsLeftOpenSignal } from "./visits.signals.js";

let ctx;
let w;
let today;
const signal = visitsLeftOpenSignal();
const measure = opdVisitsMeasure();
const evaluate = (threshold) => signal.evaluate(ctx.prisma, { today, now: new Date(), threshold });
const mine = (out) => out.items.filter((i) => i.ref === w.department.name);
const patients = [];

/** A visit of the world's department, dated `date`, in `status` ("WAITING" after the fee is posted for a cash visit is REGISTERED: the fee is unpaid). */
async function visitOn(date, status = null) {
  const patient = await createPatient(ctx.prisma);
  patients.push(patient);
  const res = await postVisit(w.frontOffice.browser, patient.id, visitBody(w));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = res.body.visit.id;
  await ownerSql(["encounter"], "UPDATE encounter SET service_date = $2::date WHERE id = $1::uuid", [id, date]);
  if (status === "CANCELLED") await ownerSql(["encounter"], "UPDATE encounter SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = 'Test' WHERE id = $1::uuid", [id]);
  if (status === "COMPLETED") await ownerSql(["encounter"], "UPDATE encounter SET status = 'COMPLETED', token_no = 1, token_issued_at = now(), called_at = now(), completed_at = now() WHERE id = $1::uuid", [id]);
  if (status === "IN_CONSULTATION") await ownerSql(["encounter"], "UPDATE encounter SET status = 'IN_CONSULTATION', called_at = now(), token_no = 1, token_issued_at = now() WHERE id = $1::uuid", [id]);
  return id;
}

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }) });
  w = await opdWorld(ctx);
  today = hospitalDate(new Date());
});
afterAll(() => ctx.close());

describe("opd.visits_left_open", () => {
  it("counts a visit still open from the threshold days before today, not a day sooner; one item per department", async () => {
    await visitOn(addDays(today, -3)); // REGISTERED
    await visitOn(addDays(today, -2), "IN_CONSULTATION");
    await visitOn(today);
    for (const [threshold, count] of [[1, 2], [2, 2], [3, 1], [4, 0]]) {
      const out = await evaluate(threshold);
      const items = mine(out);
      expect(items.length, `threshold ${threshold}`).toBe(count === 0 ? 0 : 1);
      if (count > 0) {
        expect(items[0].label).toBe(`${count} OPD ${count === 1 ? "visit" : "visits"} still open, the oldest from ${addDays(today, -3)}`);
        expect(items[0]).toMatchObject({ since: addDays(today, -3), linkKey: "visits_left_open", linkId: null, ownerStaffId: null });
      }
    }
    expect((await evaluate(1)).count).toBeGreaterThanOrEqual(2);
  });

  it("leaves out visits that are completed or cancelled, and today's, and the visit date edge is the threshold", async () => {
    const before = mine(await evaluate(1))[0]?.label;
    await visitOn(addDays(today, -5), "COMPLETED");
    await visitOn(addDays(today, -5), "CANCELLED");
    expect(mine(await evaluate(1))[0]?.label).toBe(before); // unchanged by them
    await visitOn(addDays(today, -1)); // exactly one day before: counted at threshold 1
    expect(mine(await evaluate(1))[0].label).not.toBe(before);
    const at2 = mine(await evaluate(2))[0].label;
    expect(at2).not.toBe(mine(await evaluate(1))[0].label); // the visit of yesterday is not yet counted at threshold 2
  });

  it("items pass itemsProblem, come oldest first, link to a staff screen, and carry no patient data", async () => {
    const out = await evaluate(1);
    expect(itemsProblem(out.items)).toBeNull();
    const dates = out.items.map((i) => i.since);
    expect([...dates].sort()).toEqual(dates);
    expect(RED_FLAG_LINKS[out.items[0].linkKey]).toBeDefined();
    const text = JSON.stringify(out);
    for (const p of patients) {
      expect(text).not.toContain(p.fullName);
      expect(text).not.toContain(p.uhid);
    }
  });
});

describe("opd.visits", () => {
  it("counts the OPD visits of the date and leaves out the cancelled, and the neighbouring dates", async () => {
    const date = addDays(today, -400);
    expect(await measure.count(ctx.prisma, { date })).toBe(0);
    await visitOn(date);
    await visitOn(date, "COMPLETED");
    const gone = await visitOn(date, "CANCELLED");
    await visitOn(addDays(date, 1));
    await visitOn(addDays(date, -1));
    expect(await measure.count(ctx.prisma, { date })).toBe(2);
    expect(await measure.count(ctx.prisma, { date: addDays(date, 1) })).toBe(1);
    // counting again gives the same number; a later cancellation of a visit of the date is the restatement
    expect(await measure.count(ctx.prisma, { date })).toBe(2);
    const live = await visitOn(date);
    expect(await measure.count(ctx.prisma, { date })).toBe(3);
    await ownerSql(["encounter"], "UPDATE encounter SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = 'Test' WHERE id = $1::uuid", [live]);
    expect(await measure.count(ctx.prisma, { date })).toBe(2);
    expect(gone).toBeTruthy();
  });
});

// The monthly measures qa.reviews_due and qa.reviews_on_time (slice 37): DEATH and LAMA reviews whose due date is in the month, and of those the ones closed on or before it (the hospital date of
// closing, both sides of midnight IST). A referral review is left out. Four real cases are made through the services; their due date, kind and closing are then planted as the owner. Synthetic data.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, ownerExec } from "#test/helpers.js";
import { endedDeath, endedLama, recordsWorld } from "#test/records-fixtures.js";
import { ownerSql, stamp } from "#test/rf3-fixtures.js";
import { createQualityModule } from "../../index.js";

const M = { from: "2019-05-01", to: "2019-05-31" };
const DEFS = Object.fromEntries(createQualityModule().monthly.map((d) => [d.code, d]));
let ctx;
let ids; // the four review ids
let staff;
const due = () => DEFS["qa.reviews_due"].hospital(ctx.prisma, M);
const onTime = () => DEFS["qa.reviews_on_time"].hospital(ctx.prisma, M);

/** Sets a review's kind, due date and state: `closedAt` null leaves it OPEN, else CLOSED at that instant. */
async function plant(id, { kind = "DEATH", dueDate, closedAt = null, status = null }) {
  const closed = closedAt !== null;
  await ownerSql(
    ["case_review"],
    `UPDATE case_review SET kind = $2, due_date = $3::date,
        status = $4, closed_at = $5::timestamptz, closed_by_staff_id = $6::uuid, closed_late = $7, meeting_date = $8::date,
        findings = $9, voided_at = $10::timestamptz,
        death_classification = $11, lama_main_reason = $12, lama_preventable = $13, referral_appropriate = $14, referral_gap = $15, brought_dead = NULL
      WHERE id = $1::uuid`,
    [
      id, kind, dueDate, status ?? (closed ? "CLOSED" : "OPEN"), closed ? closedAt : null, closed ? staff : null, closed ? false : null, closed ? dueDate : null,
      closed ? "Findings of the meeting, written long enough to pass the check." : null, status === "VOID" ? stamp(dueDate, "10:00:00") : null,
      closed && kind === "DEATH" ? "EXPECTED" : null, closed && kind === "LAMA" ? "FINANCIAL" : null, closed && kind === "LAMA" ? false : null, closed && kind === "REFERRAL" ? true : null, closed && kind === "REFERRAL" ? "NONE" : null,
    ],
  );
}

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 3600, SESSION_IDLE_SEC: 3600 } });
  const r = await recordsWorld(ctx);
  const cases = [await endedDeath(ctx, r), await endedDeath(ctx, r), await endedLama(ctx, r), await endedLama(ctx, r)];
  const out = [];
  for (const c of cases) out.push((await ownerExec("SELECT id::text AS id FROM case_review WHERE end_record_id = $1::uuid", [c.endRecord.id])).rows[0].id);
  ids = out;
  staff = (await ownerExec("SELECT id::text AS id FROM staff LIMIT 1")).rows[0].id;
}, 600_000);
afterAll(() => ctx?.close());

describe("qa.reviews_due and qa.reviews_on_time", () => {
  it("are registered with the catalogue's codes and have no byDoctor", () => {
    for (const code of ["qa.reviews_due", "qa.reviews_on_time"]) {
      expect(DEFS[code]).toBeDefined();
      expect(DEFS[code].byDoctor).toBeUndefined();
    }
  });

  it("counts due in the month; on time is closed by the end of the due day: 23:59:59 IST on it is in, 00:00:00 IST the next day is late", async () => {
    await plant(ids[0], { kind: "DEATH", dueDate: "2019-05-31", closedAt: stamp("2019-05-31", "23:59:59") }); // due on the last day, on time
    await plant(ids[1], { kind: "LAMA", dueDate: "2019-05-01", closedAt: stamp("2019-05-02", "00:00:00") }); // due on the first day, a second late
    await plant(ids[2], { kind: "DEATH", dueDate: "2019-04-30", closedAt: stamp("2019-04-30", "10:00:00") }); // due the day before the month
    await plant(ids[3], { kind: "LAMA", dueDate: "2019-06-01" }); // due the day after the month, still open
    expect(await due()).toBe(2);
    expect(await onTime()).toBe(1);
  });

  it("counts a review still open as due and not on time; leaves out a referral review and a void one", async () => {
    await plant(ids[0], { kind: "LAMA", dueDate: "2019-05-10" }); // open
    await plant(ids[1], { kind: "DEATH", dueDate: "2019-05-11", closedAt: stamp("2019-05-11", "09:00:00") }); // on time
    await plant(ids[2], { kind: "REFERRAL", dueDate: "2019-05-12", closedAt: stamp("2019-05-12", "09:00:00") }); // not a death or LAMA review
    await plant(ids[3], { kind: "DEATH", dueDate: "2019-05-13", status: "VOID" });
    expect(await due()).toBe(2);
    expect(await onTime()).toBe(1);
  });

  it("returns 0 and 0 for a month with no reviews", async () => {
    const empty = { from: "2019-01-01", to: "2019-01-31" };
    expect(await DEFS["qa.reviews_due"].hospital(ctx.prisma, empty)).toBe(0);
    expect(await DEFS["qa.reviews_on_time"].hospital(ctx.prisma, empty)).toBe(0);
  });
});

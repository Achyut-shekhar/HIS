// The measure ot.surgeries (slice 36): OT cases CLOSED on the hospital date, by the hospital date of closed_at (both sides of midnight IST); a case in progress is not
// counted. One case is made through the API and closed; its closing time is then moved as the owner, since the database stamps its own clock. Synthetic data only.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createTestContext, ownerExec } from "#test/helpers.js";
import { confirmedBooking, otWorld } from "#test/ot-fixtures.js";
import { checkIn, close, ok, priceOt, readyToClose, sync } from "#test/ot-case-fixtures.js";
import { ownerSql, stamp } from "#test/rf3-fixtures.js";
import { wardPatient } from "#test/ward-care-fixtures.js";
import { otSurgeriesMeasure } from "./ot-case.measures.js";

let ctx;
let w;
const measure = otSurgeriesMeasure();
const count = (date) => measure.count(ctx.prisma, { date });

async function newCase() {
  sync(ctx);
  const a = (await wardPatient(ctx, w)).admission;
  const r = await ownerExec("INSERT INTO ot_theatre (code, name, unit_id) VALUES ($1, $2, $3::uuid) RETURNING id::text AS id", [`N${randomUUID().slice(0, 8).toUpperCase()}`, "Near theatre", w.otUnit.id]);
  const b = await confirmedBooking(w, a, { theatreId: r.rows[0].id, startAt: new Date(Date.now() + 5 * 60_000).toISOString() });
  return ok(await checkIn(w.otNurse, b.id, a.patient.uhid), 201);
}

beforeAll(async () => {
  const month = 30 * 24 * 3600;
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: month, SESSION_IDLE_SEC: month, SESSION_MAX_SEC: month } });
  w = await otWorld(ctx, { name: "measure" });
  sync(ctx);
  await priceOt(ctx, w.o.panel, [w.procedure.code]);
}, 300_000);
afterAll(() => ctx.close());

describe("ot.surgeries", () => {
  it("counts a closed case on the date it closed, not a case still in progress, and the midnight edge is 00:00:00 IST", async () => {
    const date = addDays(hospitalDate(new Date()), -900);
    const open = await newCase();
    const c = await newCase();
    const ready = await readyToClose(ctx, w, c);
    await ok(await close(w.otNurse, ready));
    const todayCount = await count(hospitalDate(new Date()));
    expect(todayCount).toBeGreaterThanOrEqual(1);
    const move = (iso) => ownerSql(["ot_case"], "UPDATE ot_case SET closed_at = $2::timestamptz WHERE id = $1::uuid", [c.id, iso]);
    await move(stamp(date, "23:59:59"));
    expect(await count(date)).toBe(1);
    expect(await count(addDays(date, 1))).toBe(0);
    await move(stamp(addDays(date, 1), "00:00:00"));
    expect(await count(date)).toBe(0);
    expect(await count(addDays(date, 1))).toBe(1);
    expect(await count(addDays(date, 1))).toBe(1); // counted again, the same
    expect(open.id).toBeTruthy();
    expect((await ownerSql([], "SELECT status FROM ot_case WHERE id = $1::uuid", [open.id])).rows[0].status).toBe("IN_PROGRESS");
  });
});

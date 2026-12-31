// The monthly measures qa.complaints_due, qa.complaints_replied_on_time and qa.complaints_linked (slice 37): complaints whose reply is due in the month, replied by the end of the due day (hospital
// date, both sides of midnight IST), withdrawn ones left out; complaints received in the month tied to a visit or a stay, byDoctor by the visit's doctor or the stay's consultant.
// Complaints are planted as the owner on visits and a stay made through the real services. Synthetic data.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "#test/helpers.js";
import { plantComplaint, qualityMonthWorld, removeRows } from "#test/mis-quality-fixtures.js";
import { stamp } from "#test/rf3-fixtures.js";
import { createQualityModule } from "../../index.js";

const M = { from: "2019-09-01", to: "2019-09-30" };
const DEFS = Object.fromEntries(createQualityModule().monthly.map((d) => [d.code, d]));
let ctx;
let w;
let planted = [];
const hospital = (code, month = M) => DEFS[code].hospital(ctx.prisma, month);
async function setup(rows) {
  await removeRows("qa_complaint", planted);
  planted = [];
  for (const r of rows) planted.push(await plantComplaint(w, r));
}

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 3600, SESSION_IDLE_SEC: 3600 } });
  w = await qualityMonthWorld(ctx);
  expect(w.doctorA).not.toBe(w.consultant);
}, 600_000);
afterAll(async () => {
  await removeRows("qa_complaint", planted);
  await ctx?.close();
});

describe("complaint monthly measures", () => {
  it("are registered with the catalogue's codes; only complaints_linked has a byDoctor", () => {
    expect(DEFS["qa.complaints_due"].byDoctor).toBeUndefined();
    expect(DEFS["qa.complaints_replied_on_time"].byDoctor).toBeUndefined();
    expect(typeof DEFS["qa.complaints_linked"].byDoctor).toBe("function");
  });

  it("counts due by the reply date and replied on time by the hospital date of the reply (23:59:59 IST on the due day in, 00:00:00 IST the next day late); withdrawn left out", async () => {
    await setup([
      { receivedOn: "2019-09-01", dueOn: "2019-09-30", status: "REPLIED", repliedAt: stamp("2019-09-30", "23:59:59") }, // on time, due on the last day
      { receivedOn: "2019-08-25", dueOn: "2019-09-01", status: "REPLIED", repliedAt: stamp("2019-09-02", "00:00:00") }, // a second late, due on the first day
      { receivedOn: "2019-09-05", dueOn: "2019-09-12" }, // open, due
      { receivedOn: "2019-09-05", dueOn: "2019-09-12", status: "WITHDRAWN", repliedAt: stamp("2019-09-06", "10:00:00") }, // withdrawn: left out
      { receivedOn: "2019-08-20", dueOn: "2019-08-31", status: "REPLIED", repliedAt: stamp("2019-08-31", "10:00:00") }, // due the day before the month
      { receivedOn: "2019-09-20", dueOn: "2019-10-01", status: "REPLIED", repliedAt: stamp("2019-09-21", "10:00:00") }, // due the day after
    ]);
    expect(await hospital("qa.complaints_due")).toBe(3);
    expect(await hospital("qa.complaints_replied_on_time")).toBe(1);
  });

  it("counts the complaints received in the month and tied to a visit or a stay, byDoctor by the visit's doctor or the stay's consultant; withdrawn and unlinked left out", async () => {
    await setup([
      { receivedOn: "2019-09-01", dueOn: "2019-09-10", encounterId: w.visitA },
      { receivedOn: "2019-09-30", dueOn: "2019-10-10", admissionId: w.stay },
      { receivedOn: "2019-09-15", dueOn: "2019-09-25" }, // no link
      { receivedOn: "2019-08-31", dueOn: "2019-09-05", encounterId: w.visitA }, // the day before
      { receivedOn: "2019-10-01", dueOn: "2019-10-05", admissionId: w.stay }, // the day after
      { receivedOn: "2019-09-10", dueOn: "2019-09-20", status: "WITHDRAWN", repliedAt: stamp("2019-09-11", "10:00:00"), encounterId: w.visitA }, // withdrawn
    ]);
    expect(await hospital("qa.complaints_linked")).toBe(2);
    expect(await DEFS["qa.complaints_linked"].byDoctor(ctx.prisma, M)).toEqual(new Map([[w.doctorA, 1], [w.consultant, 1]]));
  });

  it("omits a doctor with no linked complaint in the month, and returns 0 and an empty map for an empty month", async () => {
    await setup([{ receivedOn: "2019-09-02", dueOn: "2019-09-10", admissionId: w.stay }]);
    const m = await DEFS["qa.complaints_linked"].byDoctor(ctx.prisma, M);
    expect([...m.keys()]).toEqual([w.consultant]);
    const empty = { from: "2019-01-01", to: "2019-01-31" };
    for (const code of ["qa.complaints_due", "qa.complaints_replied_on_time", "qa.complaints_linked"]) expect(await hospital(code, empty)).toBe(0);
    expect((await DEFS["qa.complaints_linked"].byDoctor(ctx.prisma, empty)).size).toBe(0);
  });
});

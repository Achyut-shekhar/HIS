// The monthly measures qa.feedback_answers and qa.feedback_score_sum (slice 37): responses received in the month (the receipt date, both edges), the sum of the overall score, byDoctor by the
// response's doctor with zeros left out. Responses are planted as the owner on visits and a stay made through the real services. Synthetic data.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "#test/helpers.js";
import { plantResponse, qualityMonthWorld, removeRows } from "#test/mis-quality-fixtures.js";
import { createQualityModule } from "../../index.js";

const M = { from: "2019-07-01", to: "2019-07-31" };
const DEFS = Object.fromEntries(createQualityModule().monthly.map((d) => [d.code, d]));
let ctx;
let w;
let planted = [];
const hospital = (code, month = M) => DEFS[code].hospital(ctx.prisma, month);
const byDoctor = (code) => DEFS[code].byDoctor(ctx.prisma, M);
async function setup(rows) {
  await removeRows("qa_feedback_response", planted);
  planted = [];
  for (const r of rows) planted.push(await plantResponse(w, r));
}

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 3600, SESSION_IDLE_SEC: 3600 } });
  w = await qualityMonthWorld(ctx);
  expect(w.doctorA).not.toBe(w.consultant);
}, 600_000);
afterAll(async () => {
  await removeRows("qa_feedback_response", planted);
  await ctx?.close();
});

describe("qa.feedback_answers and qa.feedback_score_sum", () => {
  it("are registered with the catalogue's codes, with a byDoctor", () => {
    for (const code of ["qa.feedback_answers", "qa.feedback_score_sum"]) expect(typeof DEFS[code]?.byDoctor, code).toBe("function");
  });

  it("counts and sums the responses received in the month (first and last day in, the day before and after out); byDoctor splits by doctor", async () => {
    await setup([
      { encounterId: w.visitA, on: "2019-07-01", doctor: w.doctorA, overall: 5 },
      { encounterId: w.visitB, on: "2019-07-31", doctor: w.doctorA, overall: 3 },
      { admissionId: w.stay, on: "2019-06-30", doctor: w.consultant, overall: 4 }, // the day before
    ]);
    expect(await hospital("qa.feedback_answers")).toBe(2);
    expect(await hospital("qa.feedback_score_sum")).toBe(8);
    expect(await byDoctor("qa.feedback_answers")).toEqual(new Map([[w.doctorA, 2]]));
    expect(await byDoctor("qa.feedback_score_sum")).toEqual(new Map([[w.doctorA, 8]]));
    await setup([
      { encounterId: w.visitA, on: "2019-08-01", doctor: w.doctorA, overall: 5 }, // the day after
      { encounterId: w.visitB, on: "2019-07-10", doctor: w.consultant, overall: 4 },
      { admissionId: w.stay, on: "2019-07-31", doctor: w.consultant, overall: 2 },
    ]);
    expect(await hospital("qa.feedback_answers")).toBe(2);
    expect(await hospital("qa.feedback_score_sum")).toBe(6);
    const answers = await byDoctor("qa.feedback_answers");
    expect(answers).toEqual(new Map([[w.consultant, 2]]));
    expect(answers.has(w.doctorA)).toBe(false); // a doctor with no response in the month is omitted, not 0
    expect([...answers.values()].every((n) => n > 0)).toBe(true);
    expect(await byDoctor("qa.feedback_score_sum")).toEqual(new Map([[w.consultant, 6]]));
  });

  it("counts a response without a doctor in the hospital figure only; an empty month is 0", async () => {
    await setup([{ encounterId: w.visitA, on: "2019-07-15", doctor: null, overall: 4 }]);
    expect(await hospital("qa.feedback_answers")).toBe(1);
    expect(await hospital("qa.feedback_score_sum")).toBe(4);
    expect((await byDoctor("qa.feedback_answers")).size).toBe(0);
    expect(await hospital("qa.feedback_answers", { from: "2019-01-01", to: "2019-01-31" })).toBe(0);
    expect(await hospital("qa.feedback_score_sum", { from: "2019-01-01", to: "2019-01-31" })).toBe(0);
  });
});

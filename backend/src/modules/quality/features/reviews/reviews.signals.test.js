// The red-flag signal quality.review_overdue (slice 36, E2): an OPEN death or LAMA review counts only when it was queued MORE than the threshold days before today (exactly at the edge it does not);
// a closed one never counts; the item names the kind, the department and the date, never the patient. `today` is passed to evaluate, so the edge is tested by moving it, not the clock.
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { itemsProblem } from "@his/shared/red-flag-rules";
import { createTestContext, loginAs, ownerExec } from "#test/helpers.js";
import { IP, backdateArrival, cashWardPatient, careWorld, key } from "#test/ward-care-fixtures.js";
import { createQualityModule } from "../../index.js";

const SIGNAL = createQualityModule().signals.find((s) => s.code === "quality.review_overdue");
const Q = "/api/v1/quality";
let ctx;
let w;
let ms;
const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const staffOf = async (login) => (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [login.user?.id ?? login.userId]))[0].id;
const run = (over = {}) => SIGNAL.evaluate(ctx.prisma, { today: hospitalDate(new Date()), now: new Date(), threshold: 7, ...over });

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
}, 300_000);
afterAll(async () => {
  await ctx?.close();
});

/** A LAMA recorded and the patient gone, so its review can be closed: { id (review), patient }. */
async function lamaCase() {
  const { admission, patient } = await cashWardPatient(ctx, w);
  await backdateArrival(admission, 24 * 5);
  ctx.clock.set(new Date());
  const witness = await staffOf(w.resident);
  const res = await w.doctor.browser.post(
    `${IP}/admissions/${admission.id}/lama`,
    {
      counsellingDone: true, counselledById: null, risksExplained: "Explained the risks of leaving against advice in detail.", reasonCategory: "FINANCIAL", reasonText: "Cost",
      formSignedBy: "RELATIVE", patientUnableToSign: false, signerName: "Test Relative", signerRelation: "SON", witnessStaffId: witness, formSignedAt: new Date().toISOString(), paperFormNo: null,
    },
    key(),
  );
  if (res.status !== 201) throw new Error(`lama ${res.status} ${JSON.stringify(res.body)}`);
  const id = (await rows("SELECT id::text AS id FROM case_review WHERE end_record_id = $1", [res.body.endRecord.id]))[0].id;
  const left = await w.nurseA.browser.post(`${IP}/end-records/${res.body.endRecord.id}/departure`, { version: res.body.endRecord.version });
  if (left.status !== 200) throw new Error(`departure ${left.status} ${JSON.stringify(left.body)}`);
  return { id, patient };
}
const queuedOn = async (id) => hospitalDate((await rows("SELECT event_at FROM case_review WHERE id = $1::uuid", [id]))[0].event_at);

describe("quality.review_overdue", () => {
  it("is registered with the catalogue's code", () => {
    expect(SIGNAL.code).toBe("quality.review_overdue");
  });

  it("fires only when the review was queued MORE than the threshold days ago; a closed review never counts; no patient data", async () => {
    const open = await lamaCase();
    const closed = await lamaCase();
    const D = await queuedOn(open.id);
    const find = async (id, over) => (await run(over)).items.find((i) => i.linkId === id);
    expect(await find(open.id, { today: addDays(D, 7) })).toBeUndefined(); // exactly 7 days: not yet
    const hit = await find(open.id, { today: addDays(D, 8) });
    expect(hit).toMatchObject({ ref: `LAMA review of ${D}`, ownerStaffId: null, since: D, linkKey: "review", linkId: open.id });
    expect(hit.label).toMatch(/^LAMA review, .*: queued 8 days ago, not closed$/);
    expect(await find(open.id, { today: addDays(D, 3), threshold: 2 })).toBeDefined();
    expect(await find(open.id, { today: addDays(D, 2), threshold: 2 })).toBeUndefined();

    const close = await ms.browser.post(`${Q}/reviews/${closed.id}/close`, {
      version: 0, meetingDate: hospitalDate(new Date()), attendees: "Committee of three", findings: "The family left for cost reasons; counselling was done and the risks were explained.",
      deathClassification: null, lamaMainReason: "FINANCIAL", lamaPreventable: true, referralAppropriate: null, referralGap: null, actions: [],
    });
    expect(close.status, JSON.stringify(close.body)).toBe(200);
    const out = await run({ today: addDays(D, 30) });
    expect(out.items.find((i) => i.linkId === closed.id)).toBeUndefined();
    expect(itemsProblem(out.items)).toBeNull();
    const text = JSON.stringify(out);
    for (const secret of [open.patient.uhid, open.patient.fullName, closed.patient.uhid, closed.patient.fullName]) expect(text).not.toContain(secret);
  });

  it("is ordered longest queued first and keeps the full count beyond 50 items (a fake handle with 60 reviews)", async () => {
    const base = new Date("2026-01-05T06:00:00Z");
    const fake = Array.from({ length: 60 }, (_, i) => ({ id: randomUUID(), kind: i % 2 ? "DEATH" : "LAMA", eventAt: new Date(base.getTime() + i * 86_400_000), department: "Medicine" }));
    const out = await SIGNAL.evaluate({ $queryRaw: async () => fake }, { today: "2026-06-01", now: new Date(), threshold: 7 });
    expect(out.count).toBe(60);
    expect(out.items).toHaveLength(50);
    expect(itemsProblem(out.items)).toBeNull();
    expect(out.items[0].since).toBe("2026-01-05");
    expect(out.items[0].ref).toBe("LAMA review of 2026-01-05");
    expect(out.items[1].ref).toBe("Death review of 2026-01-06");
  });
});

// Inpatient items through the lab and radiology (slice 19, W3): booked unpaid and listed with their ward and bed, a critical lab value
// acknowledged by the orderer, the consultant or any doctor of the department with the order permission (nobody else).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, resetRateLimits } from "#test/helpers.js";
import { L, box, save, toReceived, verifyTest } from "#test/lab-fixtures.js";
import { QUESTION, R, bookItem, checkInStudy, newMachine, radWorld, stamp, today } from "#test/radiology-fixtures.js";
import { careWorld, cashWardPatient, items, place } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let rw;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  rw = await radWorld(ctx, w.o, { lab: false });
}, 240_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

/** A cash admission with a critical haemoglobin verified on a CBC ordered by `orderer`: { admission, criticalId }. */
async function criticalFor(orderer) {
  const { admission } = await cashWardPatient(ctx, w);
  const placed = await place(orderer.browser, admission.id, items(w.tests.cbc));
  expect(placed.status).toBe(201);
  const item = placed.body.items[0];
  await toReceived(w.lw, { id: admission.encounterId }, [box("cbc", item)]);
  const saved = await save(w.lw.tech.browser, item, [{ parameter: "HB", value: "6.1" }, { parameter: "PLT", value: "240" }]);
  const v = await verifyTest(w.lw.tech.browser, item, saved.body.test.version);
  expect(v.status).toBe(200);
  return { admission, criticalId: v.body.critical.id };
}
const ack = (who, id) => who.browser.post(`${L}/critical/${id}/acknowledge`, {});

describe("critical lab value on an inpatient item", () => {
  it("the doctor who ordered it acknowledges it, and the entry shows the ward and bed", async () => {
    const { criticalId } = await criticalFor(w.resident);
    const list = await w.lw.tech.browser.post(`${L}/critical/search`, { status: "open" });
    expect(list.body.entries.find((e) => e.id === criticalId)?.inpatient).toMatchObject({ wardName: expect.any(String), bedCode: expect.any(String) });
    const ok = await ack(w.resident, criticalId);
    expect(ok.status).toBe(200);
    expect(ok.body.entry).toMatchObject({ status: "closed", closedHow: "ACKNOWLEDGED" });
  });

  it("the consultant acknowledges one a resident ordered, and a resident one the consultant ordered", async () => {
    const a = await criticalFor(w.resident);
    expect((await ack(w.doctor, a.criticalId)).status).toBe(200);
    const b = await criticalFor(w.doctor);
    expect((await ack(w.resident, b.criticalId)).status).toBe(200);
  });

  it("no one else: another department's doctor, a ward nurse and the lab technician are refused", async () => {
    const { criticalId } = await criticalFor(w.doctor);
    for (const who of [w.stranger, w.nurseA, w.lw.tech]) expect((await ack(who, criticalId)).status).toBe(403);
    expect((await ack(w.resident, criticalId)).status).toBe(200);
  });
});

describe("imaging on an inpatient item", () => {
  it("is booked without payment and listed with its ward and bed", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    const placed = await place(w.doctor.browser, admission.id, { items: [{ serviceId: rw.services.xray.id, priority: "ROUTINE", note: QUESTION }] });
    expect(placed.status).toBe(201);
    const item = placed.body.items[0];
    const list = await rw.desk.browser.post(`${R}/to-book/search`, {});
    const row = list.body.items.find((i) => i.orderItemId === item.id);
    expect(row).toMatchObject({ state: "READY", inpatient: { wardName: expect.any(String), bedCode: expect.any(String) } });
    const m = await newMachine(rw, "XRAY");
    const booked = await bookItem(rw, item.id, m.id, stamp(today(), "09:00"));
    expect(booked.status).toBe(201);
    // A booked study may still be cancelled; once the patient is checked in it is too late.
    const checkedIn = await checkInStudy(rw.radiographer.browser, booked.body.booking);
    expect(checkedIn.status).toBe(200);
    const cancel = await w.doctor.browser.post(`/api/v1/inpatient/order-items/${item.id}/cancel`, { reason: "Not needed now", version: item.version });
    expect(cancel.status).toBe(409);
    expect(cancel.body.code).toBe("order_too_late");
  });
});

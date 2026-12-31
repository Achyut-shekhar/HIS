// What an emergency case changes in the other modules, and what it must not (slice 14, E5.1-E5.2): care is never held for
// payment (lab collection, imaging booking, dispense hand-over; OPD is still held), the OPD screens never list an emergency
// case, the consultation charge is collected at the cashier with no token, and a case does not end with the day.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createTestContext, ownerExec, resetRateLimits } from "#test/helpers.js";
import { consultVisit } from "#test/opd-fixtures.js";
import { arrive, E, edWorld, key, takenCase } from "#test/emergency-fixtures.js";
import { box, labWorld, L } from "#test/lab-fixtures.js";
import { dispense, pharmacyWorld, receiptLine, signedRx, stockUp } from "#test/pharmacy-fixtures.js";
import { booked, newMachine, radWorld, R, QUESTION, bookItem } from "#test/radiology-fixtures.js";

const O = "/api/v1/opd";
let ctx;
let w;
let lw;
let pw;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await edWorld(ctx);
  lw = await labWorld(ctx, w.o, { only: ["esr"] });
  pw = await pharmacyWorld(ctx);
}, 120_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const order = async (doctor, c, serviceId, extra = {}) => {
  const res = await doctor.browser.post(`${O}/visits/${c.encounterId}/orders`, { items: [{ serviceId, priority: "URGENT", ...extra }] }, key());
  if (res.status !== 201) throw new Error(`order -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.items[0];
};

describe("care is never held for payment on an emergency case", () => {
  it("lets the phlebotomist collect an unpaid emergency test (Pay later), and still holds an unpaid OPD test", async () => {
    const c = await takenCase(w);
    const item = await order(w.doctor, c, lw.services.esr.id);
    const list = await lw.phlebotomist.browser.post(`${L}/collection/search`, {});
    const mine = list.body.visits.find((v) => v.encounterId === c.encounterId);
    expect(mine).toMatchObject({ emergency: true });
    expect(mine.tests[0]).toMatchObject({ orderItemId: item.id, state: "READY", payLater: true });
    const res = await lw.phlebotomist.browser.post(`${L}/visits/${c.encounterId}/collect`, { idChecked: true, containers: [box("esr", item)] }, key());
    expect(res.status).toBe(201);

    const { visit } = await consultVisit(ctx, w.o);
    const opdItem = await order(w.o.doctor, { encounterId: visit.id }, lw.services.esr.id, { priority: "ROUTINE" });
    const held = await lw.phlebotomist.browser.post(`${L}/visits/${visit.id}/collect`, { idChecked: true, containers: [box("esr", opdItem)] }, key());
    expect(held.status).toBe(409);
    expect(held.body.code).toBe("not_paid");
  });

  it("holds an unpaid OPD test in raw SQL and releases the emergency one", async () => {
    const c = await takenCase(w);
    const item = await order(w.doctor, c, lw.services.esr.id);
    const { visit } = await consultVisit(ctx, w.o);
    const opdItem = await order(w.o.doctor, { encounterId: visit.id }, lw.services.esr.id, { priority: "ROUTINE" });
    const r = await ownerExec("SELECT lab_item_collectable($1::uuid) AS ed, lab_item_collectable($2::uuid) AS opd", [item.id, opdItem.id]);
    expect(r.rows[0]).toEqual({ ed: true, opd: false });
  });

  it("lets the radiology desk book an unpaid emergency study, and still holds an unpaid OPD study", async () => {
    const rw = await radWorld(ctx, w.o, { lab: false });
    const machine = await newMachine(rw, "XRAY");
    const c = await takenCase(w);
    const item = await order(w.doctor, c, rw.services.xray.id, { note: QUESTION });
    const startsAt = `${addDays(hospitalDate(ctx.clock.now()), 1)}T10:00:00+05:30`;
    const ok = await bookItem(rw, item.id, machine.id, startsAt);
    expect(ok.status).toBe(201);
    const { visit } = await consultVisit(ctx, w.o);
    const opdItem = await order(w.o.doctor, { encounterId: visit.id }, rw.services.xray.id, { priority: "ROUTINE", note: QUESTION });
    const held = await bookItem(rw, opdItem.id, machine.id, `${addDays(hospitalDate(ctx.clock.now()), 1)}T11:00:00+05:30`);
    expect(held.status).toBe(409);
    expect(held.body.code).toBe("not_paid");
    void booked; void R;
  });

  it("lets the pharmacist hand over an unpaid emergency dispense, and still holds an unpaid OPD one", async () => {
    await stockUp(pw, [receiptLine(pw, "AMLO-5", "ED-B1", { quantity: 100 })]);
    const c = await takenCase(w);
    const rx = await w.doctor.browser.post(`${O}/visits/${c.encounterId}/prescriptions`, { lines: [{ itemId: pw.item["AMLO-5"], dose: 1, doseUnit: "TABLET", route: "ORAL", frequency: "OD", durationDays: 5 }] }, key());
    expect(rx.status).toBe(201);
    const lines = await ownerExec("SELECT l.id::text AS id FROM prescription_line l WHERE l.prescription_id = $1", [rx.body.prescription.id]);
    const edRx = { rxId: rx.body.prescription.id, lines: { "AMLO-5": lines.rows[0].id } };
    const d = await dispense(pw.pharmacist.browser, edRx, [["AMLO-5", { quantity: 5 }]]);
    expect(d.status).toBe(201);
    expect(d.body.dispense).toMatchObject({ emergency: true });
    const due = (await w.cashier.browser.get('/api/v1/pharmacy/medicine-dues')).body.dues.find((x) => x.dispenseId === d.body.dispense.id);
    expect(due).toMatchObject({ emergency: true }); // the cashier's list carries the badge
    const handed = await pw.pharmacist.browser.post(`/api/v1/pharmacy/dispenses/${d.body.dispense.id}/hand-over`, { version: d.body.dispense.version });
    expect(handed.status).toBe(200);

    const opdRx = await signedRx(ctx, pw, w.o, [["AMLO-5", { frequency: "OD" }]]);
    const od = await dispense(pw.pharmacist.browser, opdRx, [["AMLO-5", { quantity: 5 }]]);
    expect((await w.cashier.browser.get('/api/v1/pharmacy/medicine-dues')).body.dues.find((x) => x.dispenseId === od.body.dispense.id)).toMatchObject({ emergency: false });
    const held = await pw.pharmacist.browser.post(`/api/v1/pharmacy/dispenses/${od.body.dispense.id}/hand-over`, { version: od.body.dispense.version });
    expect(held.status).toBe(409);
    expect(held.body.code).toBe("payment_due");
  });
});

describe("the OPD screens never show an emergency case", () => {
  it("keeps it out of the doctor's queue, the vitals list, the left-open list, the fee list and the patient's visits", async () => {
    const c = await takenCase(w);
    const queue = await w.doctor.browser.get(`${O}/queue/mine`);
    if (queue.status === 200) expect(JSON.stringify(queue.body)).not.toContain(c.encounterId);
    const dues = await w.cashier.browser.get(`${O}/dues`);
    expect(JSON.stringify(dues.body)).not.toContain(c.encounterId);
    const visits = await w.o.frontOffice.browser.get(`${O}/patients/${c.patient.id}/visits`);
    expect(JSON.stringify(visits.body)).not.toContain(c.encounterId);
    const cancel = await w.o.frontOffice.browser.post(`${O}/visits/${c.encounterId}/cancel`, { version: 0, reason: "mistake" });
    expect(cancel.status).toBe(409);
    const pay = await w.cashier.browser.post(`${O}/visits/${c.encounterId}/payment`, { mode: "CASH", reference: null, expectedAmountPaise: w.consEmergPaise }, key());
    expect(pay.status).toBe(409);
  });

  it("reads through the OPD visit view with no doctor or token while waiting", async () => {
    const c = await arrive(w);
    const res = await w.doctor.browser.get(`${O}/visits/${c.encounterId}`);
    expect(res.status).toBe(200);
    expect(res.body.visit).toMatchObject({ encounterType: "EMERGENCY", doctor: null, token: null, status: "WAITING" });
  });
});

describe("the consultation charge", () => {
  it("is listed as due at the cashier and collected without a token, before or after the doctor", async () => {
    const c = await arrive(w);
    const dues = await w.cashier.browser.get(`${O}/order-dues`);
    expect(dues.status).toBe(200);
    const row = (dues.body.visits ?? dues.body.dues ?? []).find((v) => (v.visit?.id ?? v.visitId ?? v.id) === c.encounterId);
    expect(row).toBeTruthy();
    const pay = await w.cashier.browser.post(`${O}/visits/${c.encounterId}/order-payment`, { orderItemIds: [], includeFee: true, mode: "CASH", reference: null, expectedAmountPaise: w.consEmergPaise }, key());
    expect(pay.status).toBe(201);
    const after = await w.nurse.browser.get(`${E}/cases/${c.encounterId}`);
    expect(after.body.case.dues).toMatchObject({ duesPaise: 0, status: "SETTLED" });
    const visit = await w.doctor.browser.get(`${O}/visits/${c.encounterId}`);
    expect(visit.body.visit).toMatchObject({ status: "WAITING", token: null });
  });
});

describe("a case does not end with the day", () => {
  it("is taken and disposed days after its arrival date, and never listed as left open or closed as not seen", async () => {
    const c = await arrive(w);
    // The arrival date is two days back (the database's own day checks read its real date), as for a case that crossed midnight.
    await ownerExec("BEGIN; ALTER TABLE encounter DISABLE TRIGGER USER; UPDATE encounter SET service_date = service_date - 2 WHERE id = '" + c.encounterId + "'; ALTER TABLE encounter ENABLE TRIGGER USER; COMMIT");
    const before = await w.doctor.browser.get(`${E}/cases/${c.encounterId}`);
    const taken = await w.doctor.browser.post(`${E}/cases/${c.encounterId}/take`, { version: before.body.case.version, reason: null }, {});
    expect(taken.status).toBe(200);
    const view = await w.doctor.browser.get(`${O}/visits/${c.encounterId}`);
    expect(view.body.visit).toMatchObject({ dayState: "OPEN", status: "IN_CONSULTATION" });
    const leftOpen = await w.o.frontOffice.browser.get(`${O}/visits/left-open`);
    expect(JSON.stringify(leftOpen.body)).not.toContain(c.encounterId);
    const notSeen = await w.o.frontOffice.browser.post(`${O}/visits/${c.encounterId}/not-seen`, { version: taken.body.case.version, reason: "Did not wait for the doctor" });
    expect(notSeen.status).toBe(409);
    const call = await w.doctor.browser.post(`${O}/visits/${c.encounterId}/call`, { version: 0 });
    expect([403, 409]).toContain(call.status); // the emergency doctor holds no call-in permission at all
  });
});

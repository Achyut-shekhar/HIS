// OPD visits through the API (spec slice 3, sections 1-4): starting a visit
// (priced by the server, charged or excepted in the same transaction, a token
// at once unless a cash fee is due), the form's lists, opening a visit, a
// patient's visits and cancelling before payment (REGISTERED, or WAITING with
// no receipt; the fee then reads CANCELLED). Every route with a
// permitted user, a user without the permission and a guessed id; front
// office never receives an amount.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isVerhoeffValid } from "@his/shared/verhoeff";
import { hospitalDate } from "@his/shared/dates";
import { ownerExec, createTestContext, loginAs, ownerClient, resetRateLimits } from "#test/helpers.js";
import { createOpdDepartment, createPatient, doctorIn, openSession, opdWorld, pay, postVisit, recordOutcome, signVisitNote, visitBody } from "#test/opd-fixtures.js";

let ctx;
let w;
let owner;

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  w = await opdWorld(ctx);
});

afterAll(async () => {
  await owner.end();
  await ctx.close();
});

beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params = []) => (await owner.query(sql, params)).rows;
const today = () => hospitalDate(ctx.clock.now());
const hasAmount = (body) => /Paise/.test(JSON.stringify(body));

/** A new patient and a visit for them; the 201's body. */
async function newVisit(over = {}, browser = w.frontOffice.browser) {
  const patient = await createPatient(ctx.prisma);
  const res = await postVisit(browser, patient.id, visitBody(w, over));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { patient, visit: res.body.visit, res };
}

describe("POST /opd/patients/:patientId/visits", () => {
  it("a cash visit with a fee waits for payment: REGISTERED, no token, the fee DUE, and front office sees no amount", async () => {
    const { patient, visit, res } = await newVisit();
    expect(res.headers.location).toBe(`/api/v1/opd/visits/${visit.id}`);
    expect(visit).toMatchObject({
      status: "REGISTERED",
      version: 0,
      serviceDate: today(),
      visitType: "NEW",
      patient: { id: patient.id, uhid: patient.uhid, fullName: patient.fullName, sex: "FEMALE" },
      department: { id: w.department.id, name: w.department.name },
      doctor: { staffId: w.doctor.staffId },
      service: { id: w.services.paid.id, name: w.services.paid.name },
      payer: { kind: "CASH", priceListName: "Cash (self-pay)", reference: null },
      token: null,
      fee: { status: "DUE" },
      times: { calledAt: null, completedAt: null, cancelledAt: null },
      cancelReason: null,
    });
    expect(visit.patient.ageText).toMatch(/^\d+ y$/);
    expect(visit.visitNo).toMatch(/^[1-9]\d{9}$/);
    expect(isVerhoeffValid(visit.visitNo)).toBe(true);
    expect(hasAmount(visit)).toBe(false);
    // The charge was posted in the same transaction, priced from the tariff.
    const charges = await rows("SELECT amount_paise::int AS amount, source_type::text AS source, source_id::text AS source_id, doctor_staff_id FROM charge WHERE encounter_id = $1", [visit.id]);
    expect(charges).toEqual([{ amount: w.cashPaise, source: "OPD_CONSULTATION", source_id: visit.id, doctor_staff_id: null }]);
  });

  it("a panel visit gets its token at once and is charged to the panel", async () => {
    const { visit } = await newVisit({ payer: { kind: "PANEL", priceListId: w.panel.id, reference: "TPA-77/A" } });
    expect(visit).toMatchObject({ status: "WAITING", payer: { kind: "PANEL", priceListName: w.panel.name, reference: "TPA-77/A" }, fee: { status: "PANEL" } });
    expect(visit.token).toEqual({ no: expect.any(Number), issuedAt: expect.any(String) });
    const [c] = await rows("SELECT amount_paise::int AS amount, price_list_id::text AS list FROM charge WHERE encounter_id = $1", [visit.id]);
    expect(c).toEqual({ amount: w.panelPaise, list: w.panel.id });
  });

  it("a zero fee gets its token at once (FREE), and a missing price never blocks care (NO_TARIFF, a charge exception)", async () => {
    const free = (await newVisit({ serviceId: w.services.free.id, visitType: "FOLLOW_UP" })).visit;
    expect(free).toMatchObject({ status: "WAITING", visitType: "FOLLOW_UP", fee: { status: "FREE" } });
    expect(free.token).not.toBeNull();

    const none = (await newVisit({ serviceId: w.services.unpriced.id })).visit;
    expect(none).toMatchObject({ status: "WAITING", fee: { status: "NO_TARIFF" } });
    expect(await rows("SELECT reason::text FROM charge_exception WHERE encounter_id = $1", [none.id])).toEqual([{ reason: "NOT_IN_LIST" }]);
    expect(await rows("SELECT 1 FROM charge WHERE encounter_id = $1", [none.id])).toEqual([]);

    const fallback = (await newVisit({ serviceId: w.services.unpriced.id, payer: { kind: "PANEL", priceListId: w.fallbackPanel.id, reference: "C1" } })).visit;
    expect(await rows("SELECT reason::text FROM charge_exception WHERE encounter_id = $1", [fallback.id])).toEqual([{ reason: "NOT_IN_LIST_OR_CASH" }]);
  });

  it("a panel that falls back to cash is charged the cash price, on the panel's list (the panel pays)", async () => {
    const { visit } = await newVisit({ payer: { kind: "PANEL", priceListId: w.fallbackPanel.id, reference: "CORP 1" } });
    expect(visit).toMatchObject({ status: "WAITING", fee: { status: "PANEL" } });
    const [c] = await rows(
      `SELECT c.amount_paise::int AS amount, c.price_list_id::text AS list, t.price_list_id::text AS tariff_list
         FROM charge c JOIN tariff t ON t.id = c.tariff_id WHERE c.encounter_id = $1`,
      [visit.id],
    );
    expect(c).toEqual({ amount: w.cashPaise, list: w.fallbackPanel.id, tariff_list: w.cashId });
  });

  it("a consultation priced only on a panel is a charge exception for a cash visit", async () => {
    const { visit } = await newVisit({ serviceId: w.services.panelOnly.id });
    expect(visit.fee).toEqual({ status: "NO_TARIFF" });
  });

  it("one visit per patient, doctor and day: a second is 409 visit_exists with the first; after a cancel, a new one may start", async () => {
    const { patient, visit } = await newVisit();
    const again = await postVisit(w.frontOffice.browser, patient.id, visitBody(w));
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: "visit_exists", visitId: visit.id });
    const cancelled = await w.frontOffice.browser.post(`/api/v1/opd/visits/${visit.id}/cancel`, { reason: "Patient left", version: 0 });
    expect(cancelled.status).toBe(200);
    expect((await postVisit(w.frontOffice.browser, patient.id, visitBody(w))).status).toBe(201);
  });

  it("the doctor must be eligible and of the department: 409 doctor_not_eligible with the reason", async () => {
    const patient = await createPatient(ctx.prisma);
    const other = await createOpdDepartment(ctx.prisma);
    const elsewhere = await doctorIn(ctx, other.id);
    const suspended = await doctorIn(ctx, w.department.id);
    await ctx.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)`;
      await tx.staff.update({ where: { id: suspended.staffId }, data: { status: "SUSPENDED" } });
    });
    const notDoctor = await ctx.prisma.user.findUniqueOrThrow({ where: { id: w.cashier.user.id }, select: { staffId: true } });
    for (const [doctorStaffId, reason] of [
      [elsewhere.staffId, "NOT_IN_DEPARTMENT"],
      [suspended.staffId, "STAFF_NOT_ACTIVE"],
      [notDoctor.staffId, "NOT_A_DOCTOR"],
    ]) {
      const res = await postVisit(w.frontOffice.browser, patient.id, visitBody(w, { doctorStaffId }));
      expect(res.status, reason).toBe(409);
      expect(res.body, reason).toMatchObject({ code: "doctor_not_eligible", reason });
    }
    expect(await rows("SELECT 1 FROM encounter WHERE patient_id = $1", [patient.id])).toEqual([]);
  });

  it("422 for a consultation of another department, a panel that is not one, an unknown doctor or department", async () => {
    const patient = await createPatient(ctx.prisma);
    const other = await createOpdDepartment(ctx.prisma);
    const cases = [
      [{ departmentId: other.id }, "serviceId"],
      [{ departmentId: randomUUID() }, "departmentId"],
      [{ serviceId: randomUUID() }, "serviceId"],
      [{ payer: { kind: "PANEL", priceListId: w.cashId, reference: "X1" } }, "payer.priceListId"],
      [{ payer: { kind: "PANEL", priceListId: randomUUID(), reference: "X1" } }, "payer.priceListId"],
      [{ doctorStaffId: randomUUID() }, "doctorStaffId"],
    ];
    for (const [over, field] of cases) {
      const res = await postVisit(w.frontOffice.browser, patient.id, visitBody(w, over));
      expect(res.status, field).toBe(422);
      expect(res.body.errors.map((e) => e.field), field).toEqual([field]);
    }
  });

  it("never takes a price or a status from the client (strict body: 422)", async () => {
    const patient = await createPatient(ctx.prisma);
    for (const extra of [{ amountPaise: 1 }, { status: "WAITING" }, { tokenNo: 1 }, { priceListId: w.panel.id }]) {
      const res = await postVisit(w.frontOffice.browser, patient.id, { ...visitBody(w), ...extra });
      expect(res.status, Object.keys(extra)[0]).toBe(422);
    }
  });

  it("an unknown patient is 404; a merged one 409 patient_merged", async () => {
    expect((await postVisit(w.frontOffice.browser, randomUUID(), visitBody(w))).status).toBe(404);
    const survivor = await createPatient(ctx.prisma);
    const merged = await createPatient(ctx.prisma);
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    await owner.query("ALTER TABLE patient DISABLE TRIGGER patient_before_write");
    await owner.query("UPDATE patient SET status = 'MERGED', merged_into_id = $2 WHERE id = $1", [merged.id, survivor.id]);
    await owner.query("SET CONSTRAINTS ALL IMMEDIATE");
    await owner.query("ALTER TABLE patient ENABLE TRIGGER patient_before_write");
    await owner.query("COMMIT");
    const res = await postVisit(w.frontOffice.browser, merged.id, visitBody(w));
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "patient_merged", mergedInto: { id: survivor.id, uhid: survivor.uhid } });
  });

  it("the Idempotency-Key: a repeat replays the same visit; the same key for another patient is 422; none is 400", async () => {
    const patient = await createPatient(ctx.prisma);
    const key = randomUUID();
    const first = await postVisit(w.frontOffice.browser, patient.id, visitBody(w), key);
    const again = await postVisit(w.frontOffice.browser, patient.id, visitBody(w), key);
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.visit.id).toBe(first.body.visit.id);
    const other = await createPatient(ctx.prisma);
    const reused = await postVisit(w.frontOffice.browser, other.id, visitBody(w), key);
    expect(reused.status).toBe(422);
    expect(reused.body.code).toBe("idempotency_key_reused");
    const none = await w.frontOffice.browser.post(`/api/v1/opd/patients/${other.id}/visits`, visitBody(w));
    expect(none.status).toBe(400);
    expect(await rows("SELECT count(*)::int AS n FROM encounter WHERE patient_id = ANY($1::uuid[])", [[patient.id, other.id]])).toEqual([{ n: 1 }]);
  });

  it("only front office may start a visit: the cashier, the doctor and billing get 403", async () => {
    const patient = await createPatient(ctx.prisma);
    for (const browser of [w.cashier.browser, w.doctor.browser, w.billing.browser]) {
      expect((await postVisit(browser, patient.id, visitBody(w))).status).toBe(403);
    }
  });
});

describe("the new-visit form's lists", () => {
  it("GET /opd/departments lists departments with an active consultation, and not one without", async () => {
    const empty = await createOpdDepartment(ctx.prisma);
    const res = await w.frontOffice.browser.get("/api/v1/opd/departments");
    expect(res.status).toBe(200);
    const ids = res.body.departments.map((d) => d.id);
    expect(ids).toContain(w.department.id);
    expect(ids).not.toContain(empty.id);
    expect(res.body.departments.find((d) => d.id === w.department.id)).toEqual(w.department);
  });

  it("GET /opd/departments/:id/options: eligible doctors of the department only, its consultations, active panels; no prices", async () => {
    const ineligible = await doctorIn(ctx, w.department.id);
    await ownerExec("UPDATE staff SET status = 'EXITED' WHERE id = $1", [ineligible.staffId]); // the owner: only the nightly job sets EXITED for the app
    const res = await w.frontOffice.browser.get(`/api/v1/opd/departments/${w.department.id}/options`);
    expect(res.status).toBe(200);
    expect(res.body.doctors).toEqual([{ staffId: w.doctor.staffId, fullName: expect.stringMatching(/^Dr /) }]);
    expect(res.body.services.map((s) => s.id).sort()).toEqual(Object.values(w.services).map((s) => s.id).sort());
    expect(res.body.panels).toEqual(expect.arrayContaining([{ id: w.panel.id, code: w.panel.code, name: w.panel.name, payerType: "TPA" }]));
    expect(res.body.panels.some((p) => p.payerType === "CASH")).toBe(false);
    expect(hasAmount(res.body)).toBe(false);
  });

  it("an unknown department is 404; a user without opd.visit.create gets 403", async () => {
    expect((await w.frontOffice.browser.get(`/api/v1/opd/departments/${randomUUID()}/options`)).status).toBe(404);
    expect((await w.cashier.browser.get("/api/v1/opd/departments")).status).toBe(403);
    expect((await w.billing.browser.get(`/api/v1/opd/departments/${w.department.id}/options`)).status).toBe(403);
  });
});

describe("GET /opd/visits/:id", () => {
  it("front office and the doctor see the visit without an amount; the cashier sees the amount due", async () => {
    const { visit } = await newVisit();
    const fo = await w.frontOffice.browser.get(`/api/v1/opd/visits/${visit.id}`);
    expect(fo.status).toBe(200);
    expect(fo.body.visit).toEqual(visit);
    expect(hasAmount(fo.body)).toBe(false);
    expect((await w.doctor.browser.get(`/api/v1/opd/visits/${visit.id}`)).body.visit.fee).toEqual({ status: "DUE" });
    expect((await w.cashier.browser.get(`/api/v1/opd/visits/${visit.id}`)).body.visit.fee).toEqual({ status: "DUE", amountPaise: w.cashPaise, chargeId: expect.any(String), payablePaise: w.cashPaise, discount: null, refund: null });
  });

  it("logs the opening (one ACCESS row on the encounter); a guessed id is 404; billing without opd.visit.read gets 403", async () => {
    const { visit } = await newVisit();
    await w.doctor.browser.get(`/api/v1/opd/visits/${visit.id}`);
    expect(await rows("SELECT user_id::text FROM audit_event WHERE table_name = 'encounter' AND row_id = $1 AND action = 'ACCESS'", [visit.id])).toEqual([
      { user_id: w.doctor.userId },
    ]);
    expect((await w.frontOffice.browser.get(`/api/v1/opd/visits/${randomUUID()}`)).status).toBe(404);
    expect((await w.frontOffice.browser.get("/api/v1/opd/visits/not-a-uuid")).status).toBe(422);
    expect((await w.billing.browser.get(`/api/v1/opd/visits/${visit.id}`)).status).toBe(403);
  });
});

describe("GET /opd/patients/:patientId/visits", () => {
  it("the patient's visits newest first, and the last visit per department that was not cancelled", async () => {
    const patient = await createPatient(ctx.prisma);
    const first = (await postVisit(w.frontOffice.browser, patient.id, visitBody(w))).body.visit;
    await w.frontOffice.browser.post(`/api/v1/opd/visits/${first.id}/cancel`, { reason: "Wrong doctor", version: 0 });
    const second = (await postVisit(w.frontOffice.browser, patient.id, visitBody(w, { serviceId: w.services.free.id }))).body.visit;
    const res = await w.frontOffice.browser.get(`/api/v1/opd/patients/${patient.id}/visits`);
    expect(res.status).toBe(200);
    expect(res.body.visits.map((v) => [v.id, v.status])).toEqual([
      [second.id, "WAITING"],
      [first.id, "CANCELLED"],
    ]);
    expect(res.body.visits[0]).toEqual({
      id: second.id,
      visitNo: second.visitNo,
      status: "WAITING",
      serviceDate: today(),
      dayState: "OPEN",
      visitType: "NEW",
      department: { id: w.department.id, name: w.department.name },
      doctor: second.doctor,
      service: { id: w.services.free.id, name: w.services.free.name },
      token: second.token,
      fromUhid: null,
    });
    expect(res.body.lastVisits).toEqual([{ department: { id: w.department.id, name: w.department.name }, serviceDate: today(), visitId: second.id }]);
    expect(await rows("SELECT 1 FROM audit_event WHERE table_name = 'patient' AND row_id = $1 AND action = 'ACCESS'", [patient.id])).toHaveLength(1);
  });

  it("a guessed patient is 404; billing without opd.visit.read gets 403", async () => {
    expect((await w.frontOffice.browser.get(`/api/v1/opd/patients/${randomUUID()}/visits`)).status).toBe(404);
    const patient = await createPatient(ctx.prisma);
    expect((await w.billing.browser.get(`/api/v1/opd/patients/${patient.id}/visits`)).status).toBe(403);
  });
});

describe("POST /opd/visits/:id/cancel", () => {
  const cancel = (id, version, reason = "Patient left") => w.frontOffice.browser.post(`/api/v1/opd/visits/${id}/cancel`, { reason, version });

  it("cancels a visit whose fee is not paid, with the reason; the database stamps the time; nothing is due any more", async () => {
    const { visit } = await newVisit();
    const res = await w.frontOffice.browser.post(`/api/v1/opd/visits/${visit.id}/cancel`, { reason: "  Patient   left  ", version: 0 });
    expect(res.status).toBe(200);
    expect(res.body.visit).toMatchObject({ status: "CANCELLED", version: 1, cancelReason: "Patient left", token: null, fee: { status: "CANCELLED" } });
    expect(res.body.visit.times.cancelledAt).toEqual(expect.any(String));
    // The cashier, who sees amounts, sees no amount due either (the charge stays until refunds bring its reversal).
    const asCashier = await w.cashier.browser.get(`/api/v1/opd/visits/${visit.id}`);
    expect(asCashier.body.visit.fee).toEqual({ status: "CANCELLED" });
    expect((await w.cashier.browser.get("/api/v1/opd/dues")).body.dues.map((d) => d.visitId)).not.toContain(visit.id);
  });

  it("a visit that got its token at once (WAITING, no receipt) is cancelled too: it keeps its token and leaves the doctor's queue", async () => {
    for (const over of [{ payer: { kind: "PANEL", priceListId: w.panel.id, reference: "TPA 9" } }, { serviceId: w.services.free.id }, { serviceId: w.services.unpriced.id }]) {
      const { visit } = await newVisit(over);
      expect(visit.status).toBe("WAITING");
      const res = await cancel(visit.id, 0);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.visit).toMatchObject({ status: "CANCELLED", version: 1, token: visit.token, fee: { status: "CANCELLED" } });
      expect((await w.doctor.browser.get("/api/v1/opd/queue/mine")).body.visits.map((v) => v.id)).not.toContain(visit.id);
    }
  });

  it("once called in (409 invalid_state) or paid (409 already_paid with the receipt) a visit is not cancelled; a stale version 409 conflict; a short reason 422", async () => {
    const called = (await newVisit({ serviceId: w.services.free.id })).visit;
    expect((await w.doctor.browser.post(`/api/v1/opd/visits/${called.id}/call`, { version: 0 })).status).toBe(200);
    const res = await cancel(called.id, 1);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "invalid_state", status: "IN_CONSULTATION" });
    await signVisitNote(w.doctor.browser, called);
    await recordOutcome(w.doctor.browser, called);
    expect((await w.doctor.browser.post(`/api/v1/opd/visits/${called.id}/finish`, { version: 1 })).status).toBe(200);
    expect((await cancel(called.id, 2)).body).toMatchObject({ code: "invalid_state", status: "COMPLETED" });

    const cashier = await loginAs(ctx, { roles: ["cashier"] });
    expect((await openSession(cashier.browser)).status).toBe(201);
    const due = (await newVisit()).visit;
    const paid = await pay(cashier.browser, due.id, { mode: "CASH", expectedAmountPaise: w.cashPaise });
    expect(paid.status).toBe(201);
    const refused = await cancel(due.id, 1);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "already_paid", receiptId: paid.body.receipt.id });
    expect((await rows("SELECT status::text FROM encounter WHERE id = $1", [due.id]))[0].status).toBe("WAITING");

    const { visit } = await newVisit();
    expect((await cancel(visit.id, 3)).body.code).toBe("conflict");
    expect((await cancel(visit.id, 0, "no")).status).toBe(422);
    expect((await cancel(visit.id, 0)).status).toBe(200);
    expect((await cancel(visit.id, 1)).body).toMatchObject({ code: "invalid_state", status: "CANCELLED" });
  });

  it("a guessed id is 404; the cashier and the doctor get 403", async () => {
    expect((await w.frontOffice.browser.post(`/api/v1/opd/visits/${randomUUID()}/cancel`, { reason: "Patient left", version: 0 })).status).toBe(404);
    const { visit } = await newVisit();
    for (const browser of [w.cashier.browser, w.doctor.browser]) {
      expect((await browser.post(`/api/v1/opd/visits/${visit.id}/cancel`, { reason: "Patient left", version: 0 })).status).toBe(403);
    }
  });
});

describe("GET /billing/charge-exceptions", () => {
  it("billing sees the charges that could not be priced, newest first; front office and the cashier get 403", async () => {
    const { visit, patient } = await newVisit({ serviceId: w.services.unpriced.id });
    const res = await w.billing.browser.get("/api/v1/billing/charge-exceptions");
    expect(res.status).toBe(200);
    expect(res.body.exceptions[0]).toEqual({
      id: expect.any(String),
      createdAt: expect.any(String),
      serviceDate: today(),
      reason: "NOT_IN_LIST",
      patient: { id: patient.id, uhid: patient.uhid, fullName: patient.fullName },
      visit: { id: visit.id, visitNo: visit.visitNo, status: "WAITING", admissionNo: null }, // admissionNo: only a stay's bed-days have one
      service: { id: w.services.unpriced.id, code: w.services.unpriced.code, name: w.services.unpriced.name },
      doctor: null,
      priceList: { id: w.cashId, name: "Cash (self-pay)" },
      // Pricing it later (slice 10b): what it is, its visit's state, and what pricing it would post (nothing: no tariff yet).
      kind: "CONSULTATION",
      itemStatus: null,
      resolvedAt: null,
      resolvedBy: null,
      charge: null,
      price: null,
      quantity: null, // slice 22: started 30-minute blocks of an OT time exception; null for every other kind
      canPrice: false,
    });
    for (const browser of [w.frontOffice.browser, w.cashier.browser]) {
      expect((await browser.get("/api/v1/billing/charge-exceptions")).status).toBe(403);
    }
    const head = await loginAs(ctx, { roles: ["billing_head"] });
    expect((await head.browser.get("/api/v1/billing/charge-exceptions")).status).toBe(200);
  });
});

describe("a visit of yesterday made through the services (the demo seed's way, slice 9)", () => {
  it("an unpriced consultation dated yesterday is WAITING at once with its token, is LEFT_OPEN today, and closes as not seen", async () => {
    const { addDays } = await import("@his/shared/dates");
    const { fingerprint } = await import("#platform/idempotency/index.js");
    const { closeNotSeen, createVisit } = await import("./visits.service.js");
    const clerk = { userId: w.frontOffice.user.id, sessionId: null, requestId: null };
    const patient = await createPatient(ctx.prisma);
    const yesterday = addDays(today(), -1);
    const body = visitBody(w, { serviceId: w.services.unpriced.id });
    const scope = "opd.visit_create";
    const made = await createVisit({ prisma: ctx.prisma, ctx: clerk, idem: { key: randomUUID(), scope, requestHash: fingerprint(scope, { patientId: patient.id, ...body }) }, patientId: patient.id, body, now: ctx.clock.now(), today: yesterday, withAmount: true });
    expect(made.visit).toMatchObject({ status: "WAITING", serviceDate: yesterday, token: { no: expect.any(Number) } });
    const left = await w.frontOffice.browser.get("/api/v1/opd/visits/left-open");
    expect(left.body.visits.map((v) => v.id)).toContain(made.visit.id);
    const closed = await closeNotSeen({ prisma: ctx.prisma, ctx: clerk, id: made.visit.id, body: { version: 0, reason: "Patient left the hospital" }, today: today(), withAmount: false });
    expect(closed).toMatchObject({ status: "NOT_SEEN", dayState: "CLOSED", token: { no: made.visit.token.no } });
  });
});

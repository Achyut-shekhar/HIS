// Professional registrations under /hr/staff/:id/registrations and their
// verification through /approvals (docs/decisions/0005-professional-
// registration.md): HR enters one (once per
// Idempotency-Key, one waiting per staff member and profession), a second
// person verifies it (hr.registration.verify, a recent re-authentication, not
// the requester, not the registered person), HR revokes a verified one (a
// recent re-authentication, at once: NOTIFY; a council reason revokes every
// verified one of that profession). Nobody adds to or revokes on their own
// staff record; exited staff get nothing new. A registration counts only
// under the staff name it was entered with. The database's own
// rules are in test/registration-db.test.js; the grant side and the
// permission loader in platform/admin/clinical-grants.test.js.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRegistrationRequest } from "@his/shared/contracts/hr";
import { addDays, hospitalDate } from "@his/shared/dates";
import { withTx } from "#platform/db/tx.js";
import { createStaffRecord, listenAuth, reauth, tag } from "#test/admin-fixtures.js";
import { addVerifiedRegistration, createClock, createTestContext, loginAs, ownerExec } from "#test/helpers.js";
import { registrationKind } from "./registration.kind.js";
import { enterRegistration, revokeRegistration } from "./registrations.service.js";

const STAFF_URL = "/api/v1/hr/staff";
const APPROVALS_URL = "/api/v1/approvals";
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const key = () => ({ "Idempotency-Key": randomUUID() });

let ctx;
let hrExec; // hr.staff.manage, hr.staff.read: enters
let hrManager; // and hr.registration.verify: verifies
let itAdmin; // hr.staff.read only (D1)
let cashier; // no hr permission

beforeAll(async () => {
  ctx = await createTestContext();
  [hrExec, hrManager, itAdmin, cashier] = await Promise.all([
    loginAs(ctx, { roles: ["hr_executive"] }),
    loginAs(ctx, { roles: ["hr_manager"] }),
    loginAs(ctx, { roles: ["it_admin"] }),
    loginAs(ctx, { roles: ["cashier"] }),
  ]);
});
afterAll(async () => {
  await later?.close();
  await ctx.close();
});

// The same API a day later: its own clock and its own logins (moving the
// shared clock a day would end every session of this file).
let later;
async function dayLater() {
  later ??= await createTestContext({ clock: createClock(ctx.clock.now().getTime() + DAY) });
  return later;
}

const today = () => hospitalDate(ctx.clock.now());
const url = (staffId) => `${STAFF_URL}/${staffId}/registrations`;
const number = () => `mh ${tag()} ${Math.floor(Math.random() * 1e6)}`.toLowerCase();
const body = (overrides = {}) => ({
  profession: "MEDICAL",
  council: "Maharashtra Medical Council",
  registrationNo: number(),
  registeredOn: addDays(today(), -400),
  validUntil: addDays(today(), 1000),
  ...overrides,
});
const enter = (who, staffId, b = body(), headers = key()) => who.browser.post(url(staffId), b, headers);
/** The staff id of a login made by loginAs. */
const staffOf = async (who) => (await ctx.prisma.user.findUniqueOrThrow({ where: { id: who.user.id }, select: { staffId: true } })).staffId;

/** GET the request, then approve it with the hash shown. */
async function approve(who, approvalId) {
  const detail = await who.browser.get(`${APPROVALS_URL}/${approvalId}`);
  expect(detail.status, JSON.stringify(detail.body)).toBe(200);
  return who.browser.post(`${APPROVALS_URL}/${approvalId}/approve`, { expectedPayloadHash: detail.body.request.payloadHash });
}
/** A staff member's registration, entered by the HR executive and verified by the HR manager: the Registration. */
async function verifiedFor(staffId, b = body()) {
  const res = await enter(hrExec, staffId, b);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const ok = await approve(hrManager, res.body.approval.id);
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  return (await hrManager.browser.get(`${url(staffId)}/${res.body.registration.id}`)).body.registration;
}

describe("POST /hr/staff/:id/registrations", () => {
  it("HR enters one: 201 { registration, approval }, waiting for verification, with its Location; the number has no spaces and is upper case", async () => {
    const staff = await createStaffRecord(ctx.prisma, { designation: "MEDICAL_OFFICER" });
    const b = body({ registrationNo: "mh 2019 / 12.345-a" });
    const res = await enter(hrExec, staff.id, b);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { registration, approval } = res.body;
    expect(res.headers.location).toBe(`/api/v1/hr/staff/${staff.id}/registrations/${registration.id}`);
    expect(approval).toEqual({ id: expect.any(String), status: "PENDING" });
    expect(registration).toEqual({
      id: expect.any(String),
      staffId: staff.id,
      profession: "MEDICAL",
      council: "Maharashtra Medical Council",
      registrationNo: "MH2019/12.345-A",
      registeredOn: b.registeredOn,
      validUntil: b.validUntil,
      registeredName: staff.fullName,
      status: "PENDING",
      current: false,
      expiringSoon: false,
      enteredAt: expect.any(String),
      enteredBy: { id: hrExec.user.id, displayName: `Test ${hrExec.user.username}` },
      verifiedAt: null,
      verifiedBy: null,
      revokedAt: null,
      revokedBy: null,
      revokeReason: null,
      revokeNote: null,
      approvalId: approval.id,
    });
    // The request's summary names the profession and the employee number, never the registration number.
    const mine = await hrExec.browser.get(`${APPROVALS_URL}/mine`);
    const summary = mine.body.data.find((r) => r.id === approval.id);
    expect(summary).toMatchObject({ kind: "hr.professional_registration", title: "Professional registration", status: "PENDING", mine: true, canDecide: false });
    expect(summary.summary).toBe(`Medical (doctor) registration for ${staff.employeeNo}`);
    expect(summary.summary).not.toContain(registration.registrationNo);

    const list = await itAdmin.browser.get(url(staff.id)); // hr.staff.read (IT holds it)
    expect(list.status).toBe(200);
    expect(list.body).toEqual({ data: [registration] });
    const one = await hrExec.browser.get(`${url(staff.id)}/${registration.id}`);
    expect(one.body).toEqual({ registration });
  });

  it("once per Idempotency-Key: a repeat answers the same; the key on another staff member is 422; no key is 400", async () => {
    const [a, b] = [await createStaffRecord(ctx.prisma), await createStaffRecord(ctx.prisma)];
    const k = key();
    const sent = body();
    const first = await enter(hrExec, a.id, sent, k);
    expect(first.status).toBe(201);
    const again = await enter(hrExec, a.id, sent, k);
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body).toEqual(first.body);
    const elsewhere = await enter(hrExec, b.id, sent, k);
    expect(elsewhere.status).toBe(422);
    const none = await hrExec.browser.post(url(b.id), body());
    expect(none.status).toBe(400);
    expect(none.body.code).toBe("idempotency_key_required");
    expect(await ctx.prisma.professionalRegistration.count({ where: { staffId: { in: [a.id, b.id] } } })).toBe(1);
  });

  it("one waiting per staff member and profession (409 conflict { approvalId }); another profession, or a renewal once verified, may be entered", async () => {
    const staff = await createStaffRecord(ctx.prisma);
    const first = await enter(hrExec, staff.id);
    const dup = await enter(hrManager, staff.id);
    expect(dup.status).toBe(409);
    expect(dup.body).toMatchObject({ code: "conflict", approvalId: first.body.approval.id });
    expect((await enter(hrExec, staff.id, body({ profession: "NURSING" }))).status).toBe(201);
    expect((await approve(hrManager, first.body.approval.id)).status).toBe(200);
    const renewal = await enter(hrExec, staff.id, body({ validUntil: addDays(today(), 2000) }));
    expect(renewal.status).toBe(201);
    const list = (await hrExec.browser.get(url(staff.id))).body.data;
    expect(list.map((r) => [r.profession, r.status])).toEqual([
      ["MEDICAL", "PENDING"],
      ["NURSING", "PENDING"],
      ["MEDICAL", "VERIFIED"],
    ]); // newest entry first
  });

  it("nobody adds one to their own staff record: 403 self_change_forbidden, before the key", async () => {
    const res = await hrExec.browser.post(url(await staffOf(hrExec)), body()); // no Idempotency-Key
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("self_change_forbidden");
    expect(await ctx.prisma.professionalRegistration.count({ where: { staffId: await staffOf(hrExec) } })).toBe(0);
  });

  it("422 for a registration date in the future or a last valid day already past, before the key; 422 for a malformed body", async () => {
    const staff = await createStaffRecord(ctx.prisma);
    const future = await hrExec.browser.post(url(staff.id), body({ registeredOn: addDays(today(), 1), validUntil: addDays(today(), 10) }));
    expect(future.status).toBe(422);
    expect(future.body.errors.map((e) => e.field)).toEqual(["registeredOn"]);
    const past = await hrExec.browser.post(url(staff.id), body({ registeredOn: null, validUntil: addDays(today(), -1) }));
    expect(past.status).toBe(422);
    expect(past.body.errors.map((e) => e.field)).toEqual(["validUntil"]);
    // On its last valid day, still accepted.
    expect((await enter(hrExec, staff.id, body({ registeredOn: null, validUntil: today() }))).status).toBe(201);
    for (const bad of [{ ...body(), profession: "DENTAL" }, { ...body(), council: "Ab" }, { ...body(), registrationNo: "/12" }, { ...body(), extra: 1 }]) {
      expect((await enter(hrExec, staff.id, bad)).status, JSON.stringify(bad)).toBe(422);
    }
  });

  it("404 for an unknown staff member; 409 conflict for one who has left (R12)", async () => {
    expect((await enter(hrExec, randomUUID())).status).toBe(404);
    const gone = await createStaffRecord(ctx.prisma, { status: "EXITED" });
    const res = await enter(hrExec, gone.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("conflict");
    expect((await hrExec.browser.get(url(randomUUID()))).status).toBe(404);
  });

  it("needs hr.staff.manage hospital-wide (IT reads but never enters, D1); reading needs hr.staff.read", async () => {
    const staff = await createStaffRecord(ctx.prisma);
    expect((await enter(itAdmin, staff.id)).status).toBe(403);
    expect((await cashier.browser.get(url(staff.id))).status).toBe(403);
    expect((await enter(cashier, staff.id)).status).toBe(403);
  });
});

describe("verifying: POST /approvals/:id/approve (hr.professional_registration)", () => {
  it("the HR manager verifies it: VERIFIED and current, by whom; the requester cannot approve their own request", async () => {
    const staff = await createStaffRecord(ctx.prisma);
    const res = await enter(hrExec, staff.id);
    const own = await approve(hrExec, res.body.approval.id);
    expect(own.status).toBe(403); // the engine's rule (hr_executive lacks hr.registration.verify too)
    const managerEntered = await enter(hrManager, staff.id, body({ profession: "PHARMACY" }));
    const ownRequest = await approve(hrManager, managerEntered.body.approval.id);
    expect(ownRequest.status).toBe(403);
    expect(ownRequest.body.code).toBe("approval_own_request");

    const ok = await approve(hrManager, res.body.approval.id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.request.status).toBe("APPROVED");
    expect(ok.body.result).toBeNull();
    const reg = (await hrExec.browser.get(`${url(staff.id)}/${res.body.registration.id}`)).body.registration;
    expect(reg).toMatchObject({ status: "VERIFIED", current: true, expiringSoon: false, verifiedBy: { id: hrManager.user.id, displayName: expect.any(String) } });
    expect(reg.verifiedAt).toEqual(expect.any(String));
  });

  it("verifying sends NOTIFY for the person's login, so a clinical grant counts at once (D5)", async () => {
    const person = await loginAs(ctx, { roles: ["cashier"] });
    const res = await enter(hrExec, await staffOf(person));
    const listener = await listenAuth();
    try {
      expect((await approve(hrManager, res.body.approval.id)).status).toBe(200);
      expect(await listener.waitFor(`u:${person.user.id}`)).toBe(true);
    } finally {
      await listener.close();
    }
  });

  it("shows the verifier the staff member, the registration and the same number on other staff (R7)", async () => {
    const staff = await createStaffRecord(ctx.prisma, { designation: "MEDICAL_OFFICER", department: "HR" });
    const other = await createStaffRecord(ctx.prisma);
    const shared = body();
    await verifiedFor(other.id, { ...shared, council: "Karnataka Medical Council" });
    const res = await enter(hrExec, staff.id, shared);
    const detail = await hrManager.browser.get(`${APPROVALS_URL}/${res.body.approval.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.request).toMatchObject({ kind: "hr.professional_registration", canDecide: true, blockedBy: null });
    expect(detail.body.request.detail).toEqual({
      staff: {
        id: staff.id,
        employeeNo: staff.employeeNo,
        fullName: staff.fullName,
        designation: { code: "MEDICAL_OFFICER", name: "Medical Officer" },
        department: { code: "HR", name: "Human Resources" },
        status: "ACTIVE",
      },
      registration: {
        registeredName: staff.fullName,
        profession: "MEDICAL",
        council: shared.council,
        registrationNo: shared.registrationNo.replaceAll(" ", "").toUpperCase(),
        registeredOn: shared.registeredOn,
        validUntil: shared.validUntil,
      },
      sameNumberElsewhere: [{ staffId: other.id, employeeNo: other.employeeNo, fullName: other.fullName, council: "Karnataka Medical Council", status: "VERIFIED" }],
    });
  });

  it("the registered person cannot approve or reject it (403 self_change_forbidden; canDecide false)", async () => {
    const manager = await loginAs(ctx, { roles: ["hr_manager"] });
    const res = await enter(hrExec, await staffOf(manager));
    const inbox = await manager.browser.get(`${APPROVALS_URL}/inbox`);
    const listed = inbox.body.data.find((r) => r.id === res.body.approval.id);
    expect(listed?.canDecide ?? false).toBe(false);
    const own = await approve(manager, res.body.approval.id);
    expect(own.status).toBe(403);
    expect(own.body.code).toBe("self_change_forbidden");
    const rej = await manager.browser.post(`${APPROVALS_URL}/${res.body.approval.id}/reject`, { note: "Not me" });
    expect(rej.status).toBe(403);
    expect(rej.body.code).toBe("self_change_forbidden");
    expect((await approve(hrManager, res.body.approval.id)).status).toBe(200); // anyone else may
  });

  it("needs a re-authentication within 5 minutes (403 reauth_required), then works", async () => {
    const manager = await loginAs(ctx, { roles: ["hr_manager"] });
    const staff = await createStaffRecord(ctx.prisma);
    const res = await enter(hrExec, staff.id);
    ctx.clock.advance(6 * MIN);
    try {
      const stale = await approve(manager, res.body.approval.id);
      expect(stale.status).toBe(403);
      expect(stale.body.code).toBe("reauth_required");
      expect((await reauth(ctx, manager.browser, manager.user)).status).toBe(204);
      expect((await approve(manager, res.body.approval.id)).status).toBe(200);
    } finally {
      ctx.clock.advance(-6 * MIN);
    }
  });

  it("refused for an exited staff member (409 conflict; blockedBy staff_exited); the request stays waiting", async () => {
    const staff = await createStaffRecord(ctx.prisma);
    const res = await enter(hrExec, staff.id);
    await ownerExec("UPDATE staff SET status = 'EXITED' WHERE id = $1", [staff.id]);
    const detail = await hrManager.browser.get(`${APPROVALS_URL}/${res.body.approval.id}`);
    expect(detail.body.request.blockedBy).toBe("staff_exited");
    const out = await approve(hrManager, res.body.approval.id);
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: "conflict", reason: "staff_exited" });
    expect((await hrManager.browser.get(`${APPROVALS_URL}/${res.body.approval.id}`)).body.request.status).toBe("PENDING");
    expect((await hrExec.browser.get(url(staff.id))).body.data[0].status).toBe("PENDING");
  });

  it("refused once the last valid day has passed (409 registration_expired { validUntil, today }; blockedBy registration_expired)", async () => {
    const staff = await createStaffRecord(ctx.prisma);
    const lastDay = today();
    const res = await enter(hrExec, staff.id, body({ registeredOn: null, validUntil: lastDay }));
    const next = await dayLater();
    const manager = await loginAs(next, { roles: ["hr_manager"] });
    const detail = await manager.browser.get(`${APPROVALS_URL}/${res.body.approval.id}`);
    expect(detail.body.request.blockedBy).toBe("registration_expired");
    const out = await approve(manager, res.body.approval.id);
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: "registration_expired", validUntil: lastDay, today: addDays(lastDay, 1) });
    expect((await manager.browser.get(`${APPROVALS_URL}/${res.body.approval.id}`)).body.request.status).toBe("PENDING");
    // On the last valid day itself, it could still be approved.
    expect((await hrManager.browser.get(`${APPROVALS_URL}/${res.body.approval.id}`)).body.request.blockedBy).toBeNull();
  });

  it("the approver signs the name it was entered under; a rename before approval blocks it (409 conflict staff_renamed; blockedBy staff_renamed); renamed back, it may be approved", async () => {
    const staff = await createStaffRecord(ctx.prisma);
    const res = await enter(hrExec, staff.id);
    const regId = res.body.registration.id;
    expect(res.body.registration.registeredName).toBe(staff.fullName);
    expect(await registrationKind.payload(ctx.prisma, regId)).toMatchObject({ staffId: staff.id, registeredName: staff.fullName });
    const v = (await ctx.prisma.staff.findUniqueOrThrow({ where: { id: staff.id }, select: { version: true } })).version;
    expect((await hrExec.browser.patch(`${STAFF_URL}/${staff.id}`, { fullName: `${staff.fullName} Kumar`, version: v })).status).toBe(200);
    // What the verifier signs never moves with the staff record.
    expect(await registrationKind.payload(ctx.prisma, regId)).toMatchObject({ registeredName: staff.fullName });
    const detail = await hrManager.browser.get(`${APPROVALS_URL}/${res.body.approval.id}`);
    expect(detail.body.request.blockedBy).toBe("staff_renamed");
    expect(detail.body.request.detail.staff.fullName).toBe(`${staff.fullName} Kumar`);
    expect(detail.body.request.detail.registration.registeredName).toBe(staff.fullName);
    const inbox = (await hrManager.browser.get(`${APPROVALS_URL}/inbox`)).body.data.find((r) => r.id === res.body.approval.id);
    expect(inbox.blockedBy).toBe("staff_renamed");
    const out = await approve(hrManager, res.body.approval.id);
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: "conflict", reason: "staff_renamed" });
    expect((await hrManager.browser.get(`${APPROVALS_URL}/${res.body.approval.id}`)).body.request.status).toBe("PENDING");
    expect((await hrExec.browser.get(`${url(staff.id)}/${regId}`)).body.registration).toMatchObject({ status: "PENDING", verifiedAt: null });
    // Renamed back to the name it was entered under: the verifier checked that name, so it may be approved.
    expect((await hrExec.browser.patch(`${STAFF_URL}/${staff.id}`, { fullName: staff.fullName, version: v + 1 })).status).toBe(200);
    expect((await approve(hrManager, res.body.approval.id)).status).toBe(200);
    expect((await hrExec.browser.get(`${url(staff.id)}/${regId}`)).body.registration).toMatchObject({ status: "VERIFIED", current: true });
  });

  it("a verified registration is NAME_CHANGED (not current) once the staff member is renamed; HR enters it again under the new name for a second person to verify", async () => {
    const staff = await createStaffRecord(ctx.prisma);
    const reg = await verifiedFor(staff.id);
    const v = (await ctx.prisma.staff.findUniqueOrThrow({ where: { id: staff.id }, select: { version: true } })).version;
    const newName = `${staff.fullName} Kumar`;
    expect((await hrExec.browser.patch(`${STAFF_URL}/${staff.id}`, { fullName: newName, version: v })).status).toBe(200);
    const after = (await hrExec.browser.get(`${url(staff.id)}/${reg.id}`)).body.registration;
    expect(after).toMatchObject({ status: "NAME_CHANGED", current: false, expiringSoon: false, registeredName: staff.fullName });
    const again = await verifiedFor(staff.id, body({ registrationNo: reg.registrationNo }));
    expect(again).toMatchObject({ status: "VERIFIED", current: true, registeredName: newName });
    expect((await hrExec.browser.get(`${url(staff.id)}/${reg.id}`)).body.registration.status).toBe("NAME_CHANGED");
  });

  const DOC_PERMS = [
    "inpatient.admission.read",
    "inpatient.bed.read",
    "inpatient.chart.read",
    "inpatient.death.certify",
    "inpatient.death.record",
    "inpatient.death.void.propose",
    "inpatient.device.record",
    "inpatient.discharge.advise",
    "inpatient.discharge.read",
    "inpatient.discharge.summary.sign",
    "inpatient.discharge.summary.write", // slice 24
    "inpatient.ews.review",
    "inpatient.lama.record",
    "inpatient.medication.order",
    "inpatient.order.place",
    "inpatient.referral_out.record",
    "inpatient.round.write",
    "inpatient.stay_end.read", // slice 25
    "inpatient.transfer.request",
    "lab.report.read",
    "mis.scorecard.own",
    "opd.appointment.mine",
    "opd.consult.note",
    "opd.consult.queue",
    "opd.note.read",
    "opd.order.place",
    "opd.order.read",
    "opd.outcome.read",
    "opd.outcome.write",
    "opd.prescription.read",
    "opd.prescription.write",
    "opd.schedule.read",
    "opd.visit.read",
    "opd.vitals.read",
    "opd.vitals.record",
    "ot.booking.write",
    "ot.operation_note.write",
    "ot.schedule.read",
    "patients.allergy.read",
    "patients.allergy.record",
    "patients.patient.read",
    "pharmacy.formulary.read",
    "pharmacy.master.read",
    "pharmacy.non_formulary.request",
    "radiology.report.read",
    "records.deficiency.read",
  ];

  it("a rename takes the clinical role away on the person's very next request (this process's cache too), and re-entering under the new name gives it back", async () => {
    const doctor = await loginAs(ctx, { roles: ["doctor"] });
    const staffId = await staffOf(doctor);
    const accessNow = async () => (await doctor.browser.me()).body.permissions.map((p) => p.code);
    expect(await accessNow()).toEqual(DOC_PERMS); // and now cached
    const v = (await ctx.prisma.staff.findUniqueOrThrow({ where: { id: staffId }, select: { version: true, fullName: true } }));
    expect((await hrExec.browser.patch(`${STAFF_URL}/${staffId}`, { fullName: `${v.fullName} Kumar`, version: v.version })).status).toBe(200);
    expect(await accessNow()).toEqual([]);
    await verifiedFor(staffId);
    expect(await accessNow()).toEqual(DOC_PERMS);
  });

  it("a rejected or withdrawn request shows on the registration as REJECTED or WITHDRAWN", async () => {
    const staff = await createStaffRecord(ctx.prisma);
    const a = await enter(hrExec, staff.id);
    expect((await hrManager.browser.post(`${APPROVALS_URL}/${a.body.approval.id}/reject`, { note: "Number not on the register" })).status).toBe(200);
    const b = await enter(hrExec, staff.id);
    expect((await hrExec.browser.post(`${APPROVALS_URL}/${b.body.approval.id}/withdraw`, {})).status).toBe(200);
    const list = (await hrExec.browser.get(url(staff.id))).body.data;
    expect(list.map((r) => [r.status, r.current])).toEqual([
      ["WITHDRAWN", false],
      ["REJECTED", false],
    ]);
  });
});

describe("POST /hr/staff/:id/registrations/:registrationId/revoke", () => {
  const revoke = (who, staffId, regId, b = { reason: "SUSPENDED_BY_COUNCIL" }) => who.browser.post(`${url(staffId)}/${regId}/revoke`, b);

  it("revokes a verified one at once: 200 REVOKED, by whom and why; NOTIFY for the person's login; a repeat changes nothing", async () => {
    const person = await loginAs(ctx, { roles: ["cashier"] });
    const staffId = await staffOf(person);
    const reg = await verifiedFor(staffId);
    const listener = await listenAuth();
    try {
      const res = await revoke(hrExec, staffId, reg.id, { reason: "OTHER", note: "Council letter of 2 March" });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.registration).toMatchObject({
        id: reg.id,
        status: "REVOKED",
        current: false,
        revokedBy: { id: hrExec.user.id, displayName: expect.any(String) },
        revokeReason: "OTHER",
        revokeNote: "Council letter of 2 March",
      });
      expect(res.body.registration.revokedAt).toEqual(expect.any(String));
      expect(res.body.revoked).toEqual([reg.id]);
      expect(res.body.stillCurrent).toBe(false);
      expect(await listener.waitFor(`u:${person.user.id}`)).toBe(true);
      const again = await revoke(hrManager, staffId, reg.id, { reason: "ENTERED_IN_ERROR" });
      expect(again.status).toBe(200);
      expect(again.body).toEqual({ registration: res.body.registration, revoked: [], stillCurrent: false });
    } finally {
      await listener.close();
    }
  });

  it("the person's very next request sees it (D5, this process's cache too): the clinical grant stops counting on revoke, and counts again once a renewal is verified", async () => {
    const doctor = await loginAs(ctx, { roles: ["doctor"] }); // the fixture verifies a MEDICAL registration first
    const staffId = await staffOf(doctor);
    // The permissions come from the session's principal, which this process caches.
    const accessNow = async () => {
      const me = (await doctor.browser.me()).body;
      return { roles: me.roles.map((r) => r.code), permissions: me.permissions.map((p) => p.code) };
    };
    const asDoctor = {
      roles: ["doctor"],
      permissions: [
        "inpatient.admission.read",
        "inpatient.bed.read",
        "inpatient.chart.read",
        "inpatient.death.certify",
        "inpatient.death.record",
        "inpatient.death.void.propose",
        "inpatient.device.record",
        "inpatient.discharge.advise",
        "inpatient.discharge.read",
        "inpatient.discharge.summary.sign",
        "inpatient.discharge.summary.write", // slice 24
        "inpatient.ews.review",
        "inpatient.lama.record",
        "inpatient.medication.order",
        "inpatient.order.place",
        "inpatient.referral_out.record",
        "inpatient.round.write",
        "inpatient.stay_end.read", // slice 25
        "inpatient.transfer.request",
        "lab.report.read",
        "mis.scorecard.own",
        "opd.appointment.mine",
        "opd.consult.note",
        "opd.consult.queue",
        "opd.note.read",
        "opd.order.place",
        "opd.order.read",
        "opd.outcome.read",
        "opd.outcome.write",
        "opd.prescription.read",
        "opd.prescription.write",
        "opd.schedule.read",
        "opd.visit.read",
        "opd.vitals.read",
        "opd.vitals.record",
        "ot.booking.write",
        "ot.operation_note.write",
        "ot.schedule.read",
        "patients.allergy.read",
        "patients.allergy.record",
        "patients.patient.read",
        "pharmacy.formulary.read",
        "pharmacy.master.read",
        "pharmacy.non_formulary.request",
        "radiology.report.read",
        "records.deficiency.read",
      ],
    };
    expect(await accessNow()).toEqual(asDoctor); // and now cached
    const [current] = (await hrExec.browser.get(url(staffId))).body.data.filter((r) => r.current);
    expect((await revoke(hrExec, staffId, current.id)).status).toBe(200);
    expect(await accessNow()).toEqual({ roles: [], permissions: [] });
    await verifiedFor(staffId);
    expect(await accessNow()).toEqual(asDoctor);
  });

  it("a council reason revokes every verified registration of that profession (any number or council, expired or renamed ones too), in one go; the role stops at once", async () => {
    const doctor = await loginAs(ctx, { roles: ["doctor"] }); // a MEDICAL registration from the fixture
    const staffId = await staffOf(doctor);
    const [fixture] = (await hrExec.browser.get(url(staffId))).body.data;
    const renewal = await verifiedFor(staffId, body({ council: "Karnataka Medical Council" }));
    const pharmacy = await verifiedFor(staffId, body({ profession: "PHARMACY" }));
    // One that ran out long ago (in the database's date as well as the app's).
    const { registrationId: lapsed } = await addVerifiedRegistration(ctx.prisma, staffId, "MEDICAL", { validUntil: addDays(today(), -10) });
    expect((await hrExec.browser.get(`${url(staffId)}/${lapsed}`)).body.registration.status).toBe("EXPIRED");
    const accessNow = async () => (await doctor.browser.me()).body.roles.map((r) => r.code);
    expect(await accessNow()).toEqual(["doctor"]);
    const res = await revoke(hrExec, staffId, renewal.id, { reason: "SUSPENDED_BY_COUNCIL", note: "Council order 12" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.revoked).toEqual([fixture.id, renewal.id, lapsed].sort());
    expect(res.body.stillCurrent).toBe(false);
    expect(res.body.registration).toMatchObject({ id: renewal.id, status: "REVOKED", revokeReason: "SUSPENDED_BY_COUNCIL", revokeNote: "Council order 12" });
    const list = Object.fromEntries((await hrExec.browser.get(url(staffId))).body.data.map((r) => [r.id, r]));
    expect(list[fixture.id]).toMatchObject({ status: "REVOKED", revokeReason: "SUSPENDED_BY_COUNCIL", revokeNote: "Council order 12", revokedBy: { id: hrExec.user.id } });
    expect(list[pharmacy.id]).toMatchObject({ status: "VERIFIED", current: true }); // another profession: untouched
    expect(await accessNow()).toEqual([]);
  });

  it("REMOVED_FROM_REGISTER revokes an expired one and a renamed one of that profession too, so none can count again; a waiting one is left to its request", async () => {
    const staff = await createStaffRecord(ctx.prisma);
    const lapsing = await verifiedFor(staff.id, body({ registeredOn: null, validUntil: today() }));
    const oldName = await verifiedFor(staff.id);
    const v = (await ctx.prisma.staff.findUniqueOrThrow({ where: { id: staff.id }, select: { version: true } })).version;
    expect((await hrExec.browser.patch(`${STAFF_URL}/${staff.id}`, { fullName: `${staff.fullName} Kumar`, version: v })).status).toBe(200);
    const current = await verifiedFor(staff.id);
    const waiting = await enter(hrExec, staff.id);
    const next = await dayLater();
    const exec = await loginAs(next, { roles: ["hr_executive"] });
    const statusOf = async (id) => (await exec.browser.get(`${url(staff.id)}/${id}`)).body.registration.status;
    expect([await statusOf(lapsing.id), await statusOf(oldName.id), await statusOf(current.id)]).toEqual(["EXPIRED", "NAME_CHANGED", "VERIFIED"]);
    const res = await exec.browser.post(`${url(staff.id)}/${current.id}/revoke`, { reason: "REMOVED_FROM_REGISTER" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.revoked).toEqual([lapsing.id, oldName.id, current.id].sort());
    expect(res.body.stillCurrent).toBe(false);
    expect([await statusOf(lapsing.id), await statusOf(oldName.id)]).toEqual(["REVOKED", "REVOKED"]);
    expect(await statusOf(waiting.body.registration.id)).toBe("PENDING");
  });

  it("ENTERED_IN_ERROR and OTHER revoke only the chosen one: stillCurrent says another current one remains, and the role keeps working", async () => {
    const doctor = await loginAs(ctx, { roles: ["doctor"] });
    const staffId = await staffOf(doctor);
    const [fixture] = (await hrExec.browser.get(url(staffId))).body.data;
    const renewal = await verifiedFor(staffId);
    const accessNow = async () => (await doctor.browser.me()).body.roles.map((r) => r.code);
    const first = await revoke(hrExec, staffId, renewal.id, { reason: "ENTERED_IN_ERROR" });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ revoked: [renewal.id], stillCurrent: true });
    expect((await hrExec.browser.get(`${url(staffId)}/${fixture.id}`)).body.registration).toMatchObject({ status: "VERIFIED", current: true });
    expect(await accessNow()).toEqual(["doctor"]);
    const last = await revoke(hrExec, staffId, fixture.id, { reason: "OTHER", note: "Left the speciality" });
    expect(last.body).toMatchObject({ revoked: [fixture.id], stillCurrent: false });
    expect(await accessNow()).toEqual([]);
  });

  it("stillCurrent counts only a current one: an expired or renamed one left behind does not", async () => {
    const staff = await createStaffRecord(ctx.prisma);
    const old = await verifiedFor(staff.id);
    const v = (await ctx.prisma.staff.findUniqueOrThrow({ where: { id: staff.id }, select: { version: true } })).version;
    expect((await hrExec.browser.patch(`${STAFF_URL}/${staff.id}`, { fullName: `${staff.fullName} Kumar`, version: v })).status).toBe(200);
    const renewed = await verifiedFor(staff.id);
    const res = await revoke(hrExec, staff.id, renewed.id, { reason: "ENTERED_IN_ERROR" });
    expect(res.body).toMatchObject({ revoked: [renewed.id], stillCurrent: false });
    expect((await hrExec.browser.get(`${url(staff.id)}/${old.id}`)).body.registration.status).toBe("NAME_CHANGED");
  });

  it("an expired one shows EXPIRED the day after its last valid day, and may be revoked too", async () => {
    const staff = await createStaffRecord(ctx.prisma);
    const reg = await verifiedFor(staff.id, body({ registeredOn: null, validUntil: today() }));
    expect(reg).toMatchObject({ status: "VERIFIED", current: true, expiringSoon: true });
    const next = await dayLater();
    const exec = await loginAs(next, { roles: ["hr_executive"] });
    expect((await exec.browser.get(`${url(staff.id)}/${reg.id}`)).body.registration).toMatchObject({ status: "EXPIRED", current: false, expiringSoon: false });
    const res = await exec.browser.post(`${url(staff.id)}/${reg.id}/revoke`, { reason: "REMOVED_FROM_REGISTER" });
    expect(res.status).toBe(200);
    expect(res.body.registration.status).toBe("REVOKED");
  });

  it("409 conflict for one never verified (withdraw or reject the request instead); 404 for another staff member's; 422 OTHER without a note", async () => {
    const staff = await createStaffRecord(ctx.prisma);
    const other = await createStaffRecord(ctx.prisma);
    const waiting = await enter(hrExec, staff.id);
    const res = await revoke(hrExec, staff.id, waiting.body.registration.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("conflict");
    expect((await revoke(hrExec, other.id, waiting.body.registration.id)).status).toBe(404);
    expect((await revoke(hrExec, staff.id, randomUUID())).status).toBe(404);
    const bad = await revoke(hrExec, staff.id, waiting.body.registration.id, { reason: "OTHER" });
    expect(bad.status).toBe(422);
    expect(bad.body.errors.map((e) => e.field)).toEqual(["note"]);
  });

  it("nobody revokes on their own staff record (403 self_change_forbidden, before the re-authentication); IT may not revoke", async () => {
    const exec = await loginAs(ctx, { roles: ["hr_executive"] });
    const mine = await verifiedFor(await staffOf(exec));
    ctx.clock.advance(6 * MIN); // no recent re-authentication: still 403 self_change_forbidden, not reauth_required
    try {
      const res = await revoke(exec, await staffOf(exec), mine.id);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("self_change_forbidden");
    } finally {
      ctx.clock.advance(-6 * MIN);
    }
    expect((await revoke(itAdmin, await staffOf(exec), mine.id)).status).toBe(403);
    expect((await hrExec.browser.get(`${url(await staffOf(exec))}/${mine.id}`)).body.registration.status).toBe("VERIFIED");
  });

  it("needs a re-authentication within 5 minutes (403 reauth_required)", async () => {
    const exec = await loginAs(ctx, { roles: ["hr_executive"] });
    const staff = await createStaffRecord(ctx.prisma);
    const reg = await verifiedFor(staff.id);
    ctx.clock.advance(6 * MIN);
    try {
      const stale = await revoke(exec, staff.id, reg.id);
      expect(stale.status).toBe(403);
      expect(stale.body.code).toBe("reauth_required");
      expect((await reauth(ctx, exec.browser, exec.user)).status).toBe(204);
      expect((await revoke(exec, staff.id, reg.id)).status).toBe(200);
    } finally {
      ctx.clock.advance(-6 * MIN);
    }
  });
});

// The routes refuse your own staff record from the session first; the
// service refuses it again for any other caller (the demo seed enters through
// enterRegistration), with the same 403 rather than the database's HIS08 (a 500).
describe("the service refuses your own staff record too", () => {
  it("entering or revoking on it is 403 self_change_forbidden, before anything is written", async () => {
    const exec = await loginAs(ctx, { roles: ["hr_executive"] });
    const staffId = await staffOf(exec);
    const asExec = { userId: exec.user.id };
    const noApprovals = {
      requestApproval: () => {
        throw new Error("not reached: the registration is refused first");
      },
    };
    const entered = withTx(ctx.prisma, asExec, (tx) =>
      enterRegistration(tx, { approvals: noApprovals, makerId: exec.user.id, staffId, body: createRegistrationRequest.parse(body()) }),
    );
    await expect(entered).rejects.toMatchObject({ status: 403, code: "self_change_forbidden" });
    expect(await ctx.prisma.professionalRegistration.count({ where: { staffId } })).toBe(0);

    const mine = await verifiedFor(staffId);
    const noCache = { cache: { invalidateUser: () => {} } };
    const revoked = revokeRegistration({ prisma: ctx.prisma, auth: noCache, ctx: asExec, staffId, registrationId: mine.id, body: { reason: "ENTERED_IN_ERROR" }, today: today() });
    await expect(revoked).rejects.toMatchObject({ status: 403, code: "self_change_forbidden" });
    expect((await hrExec.browser.get(`${url(staffId)}/${mine.id}`)).body.registration.status).toBe("VERIFIED");
  });
});

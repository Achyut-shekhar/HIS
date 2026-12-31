// Admissions through the API (spec AD3 to AD9): start from a waiting request, the estimate, the general consent, holding and allotting
// a bed, undoing and cancelling, the wristband, and the ward receiving the patient with the assessment. Each route with a permitted
// user, one without and one outside their scope; ward answers carry no money; the database clock decides a hold's expiry.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { approvedTariffs, createService, createTestContext, ownerExec, resetRateLimits } from "#test/helpers.js";
import { IP, allot, assessmentBody, consentBody, getAdmission, inWard, ipWorld, key, receive, recordConsent, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";

let ctx;
let w;
let extraPriced;
let extraUnpriced;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await ipWorld(ctx);
  extraPriced = await createService(ctx.prisma, { category: "INVESTIGATION", name: "Admission bundle" });
  extraUnpriced = await createService(ctx.prisma, { category: "INVESTIGATION", name: "Unpriced extra" });
  await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: extraPriced.code, amountPaise: 25_000 }]);
}, 180_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const post = (who, path, body, headers = key()) => who.browser.post(`${IP}${path}`, body, headers);
const fresh = async (opts = { panel: true }) => startAdmission(w, (await waitingRequest(ctx, w)).requestId, opts);
const sqlOf = async (sql, params) => (await ownerExec(sql, params)).rows;

describe("POST /inpatient/admissions", () => {
  it("starts a cash admission from a waiting request: IP number, STARTED, a deposit that is short, blocked by consent and deposit", async () => {
    const { requestId, patient } = await waitingRequest(ctx, w);
    const res = await post(w.desk, "/admissions", { admissionRequestId: requestId });
    expect(res.status).toBe(201);
    const a = res.body.admission;
    expect(a.admissionNo).toMatch(/^IP-\d{4}-\d{6,}$/);
    expect(a).toMatchObject({ status: "STARTED", version: 0, payer: { kind: "CASH" }, isEmergency: false, requestedWardType: "GENERAL", bed: null, dayOfStay: null, canAllot: false });
    expect(a.patient.id).toBe(patient.id);
    expect(a.blockers).toEqual(["CONSENT_REQUIRED", "DEPOSIT_SHORT"]);
    expect(a.deposit).toMatchObject({ status: "SHORT", minimumPaise: 500_000, depositedPaise: 0, shortByPaise: 500_000 });
    expect(res.headers.location).toBe(`/api/v1/inpatient/admissions/${a.id}`);
    // the inpatient encounter exists, waiting, with no token and no fee
    const [enc] = await sqlOf("SELECT type::text AS type, status::text AS status, token_no AS token FROM encounter WHERE id = $1", [a.encounterId]);
    expect(enc).toEqual({ type: "IPD", status: "WAITING", token: null });
    expect(await sqlOf("SELECT 1 FROM charge WHERE encounter_id = $1", [a.encounterId])).toEqual([]);
  });

  it("a panel admission needs no deposit; a replay of the same key answers the same admission", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    const k = key();
    const body = { admissionRequestId: requestId, payer: { kind: "PANEL", priceListId: w.o.panel.id, reference: "POL-77" } };
    const first = await post(w.desk, "/admissions", body, k);
    expect(first.status).toBe(201);
    expect(first.body.admission.deposit.status).toBe("NOT_NEEDED_PANEL");
    expect(first.body.admission.payer).toMatchObject({ kind: "PANEL", reference: "POL-77" });
    expect(first.body.admission.blockers).toEqual(["CONSENT_REQUIRED"]);
    const again = await post(w.desk, "/admissions", body, k);
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.admission.id).toBe(first.body.admission.id);
  });

  it("refuses a second admission for a request that has one (409 admission_live_exists) and the desk's outside-the-portal step meanwhile", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    expect((await post(w.desk, "/admissions", { admissionRequestId: requestId })).status).toBe(201);
    const second = await post(w.desk, "/admissions", { admissionRequestId: requestId });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("admission_live_exists");
    const [rq] = await sqlOf("SELECT version FROM admission_request WHERE id = $1", [requestId]);
    const handled = await post(w.desk, `/admission-requests/${requestId}/admitted`, { version: rq.version, externalIpNumber: "EXT-1" }, {});
    expect(handled.status).toBe(409);
    expect(handled.body.code).toBe("admission_live_exists");
  });

  it("is for the admission desk only, and a guessed request is a 404", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    expect((await post(w.nurseA, "/admissions", { admissionRequestId: requestId })).status).toBe(403);
    expect((await post(w.doctor, "/admissions", { admissionRequestId: requestId })).status).toBe(403);
    expect((await post(w.desk, "/admissions", { admissionRequestId: crypto.randomUUID() })).status).toBe(404);
    expect((await w.desk.browser.post(`${IP}/admissions`, { admissionRequestId: requestId })).status).toBe(400); // no Idempotency-Key
    expect((await post(w.desk, "/admissions", { admissionRequestId: requestId, price: 5 })).status).toBe(422); // never a price
  });
});

describe("the estimate", () => {
  it("prices the room and the extras from the admission's list; an unpriced extra stays out of the total", async () => {
    const a = await fresh({ panel: false });
    const res = await post(w.desk, `/admissions/${a.id}/estimates`, {
      bedClass: "GENERAL",
      expectedDays: 3,
      extras: [{ serviceId: extraPriced.id, quantity: 2 }, { serviceId: extraUnpriced.id, quantity: 1 }],
    });
    expect(res.status).toBe(201);
    const e = res.body.admission.estimate;
    expect(e).toMatchObject({ versionNo: 1, bedClass: "GENERAL", expectedDays: 3 });
    expect(e.lines.map((l) => [l.kind, l.quantity, l.unitPricePaise, l.lineTotalPaise, l.priced])).toEqual([
      ["ROOM", 3, 150_000, 450_000, true],
      ["EXTRA", 2, 25_000, 50_000, true],
      ["EXTRA", 1, null, null, false],
    ]);
    expect(e.totalPaise).toBe(500_000);
    const second = await post(w.desk, `/admissions/${a.id}/estimates`, { bedClass: "PRIVATE", expectedDays: 1, extras: [] });
    expect(second.body.admission.estimate).toMatchObject({ versionNo: 2, bedClass: "PRIVATE", totalPaise: 500_000 });
    // a panel admission without a panel tariff: every line says Price not set
    const panel = await fresh();
    const none = await post(w.desk, `/admissions/${panel.id}/estimates`, { bedClass: "GENERAL", expectedDays: 2, extras: [] });
    expect(none.body.admission.estimate.lines[0]).toMatchObject({ priced: false, unitPricePaise: null });
    expect(none.body.admission.estimate.totalPaise).toBe(0);
  });

  it("refuses an accommodation service as an extra, a duplicate and a price; only the desk estimates", async () => {
    const a = await fresh();
    const [room] = await sqlOf("SELECT service_id::text AS id FROM bed_class WHERE code = 'GENERAL'");
    expect((await post(w.desk, `/admissions/${a.id}/estimates`, { bedClass: "GENERAL", expectedDays: 2, extras: [{ serviceId: room.id, quantity: 1 }] })).status).toBe(422);
    expect((await post(w.desk, `/admissions/${a.id}/estimates`, { bedClass: "GENERAL", expectedDays: 2, extras: [], totalPaise: 1 })).status).toBe(422);
    expect((await post(w.nurseA, `/admissions/${a.id}/estimates`, { bedClass: "GENERAL", expectedDays: 2, extras: [] })).status).toBe(403);
  });
});

describe("the general consent", () => {
  it("is recorded once, voided with a reason and recorded again; not in the future", async () => {
    const a = await fresh();
    const done = await recordConsent(w, a.id, { signer: { kind: "RELATIVE", name: "Meena Rawat", relationship: "Daughter", phone: "9876543210" } });
    expect(done.consent).toMatchObject({ kind: "GENERAL", signer: { kind: "RELATIVE", name: "Meena Rawat" }, voided: null });
    expect(done.blockers).toEqual([]);
    const dup = await post(w.desk, `/admissions/${a.id}/consents`, consentBody());
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("consent_exists");
    const future = await post(w.desk, `/admissions/${a.id}/consents`, consentBody({ signedAt: new Date(Date.now() + 3_600_000).toISOString() }));
    expect(future.status).toBe(422);
    const voided = await post(w.desk, `/admissions/${a.id}/consents/${done.consent.id}/void`, { reason: "Wrong form number" }, {});
    expect(voided.status).toBe(200);
    expect(voided.body.admission.consent).toBeNull();
    expect(voided.body.admission.consents[0].voided).toMatchObject({ reason: "Wrong form number" });
    expect(voided.body.admission.blockers).toContain("CONSENT_REQUIRED");
    expect((await post(w.desk, `/admissions/${a.id}/consents`, consentBody())).status).toBe(201);
  });

  it("the test helper signs by the app's clock, so a file that runs for minutes is not refused as 'in the future'", async () => {
    // A long file under a loaded full run left the wall clock minutes ahead of the app's frozen clock (decision 0021).
    const a = await fresh();
    ctx.clock.advance(-5 * 60_000);
    try {
      expect((await post(w.desk, `/admissions/${a.id}/consents`, consentBody())).status).toBe(201);
    } finally {
      ctx.clock.advance(5 * 60_000);
    }
  });
});

describe("holding, allotting, undoing and cancelling a bed", () => {
  it("allots a bed, writes the stay and the event, moves the request to ADMITTED and refuses it again", async () => {
    const a = await fresh();
    const bed = w.bedsA.general[0];
    const refused = await post(w.desk, `/admissions/${a.id}/allotment`, { bedId: bed, version: a.version, classDifferenceReason: null });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("consent_required");
    const withConsent = await recordConsent(w, a.id);
    const ok = await post(w.desk, `/admissions/${a.id}/allotment`, { bedId: bed, version: withConsent.version, classDifferenceReason: null });
    expect(ok.status).toBe(200);
    expect(ok.body.admission).toMatchObject({ status: "ALLOTTED", bed: { id: bed, unitId: w.wardA.id, bedClass: "GENERAL" }, dayOfStay: 1 });
    const [req] = await sqlOf("SELECT status::text AS s FROM admission_request WHERE id = $1", [a.admissionRequestId]);
    expect(req.s).toBe("ADMITTED");
    const events = await sqlOf("SELECT from_state::text AS f, to_state::text AS t, via FROM bed_state_event WHERE bed_id = $1 ORDER BY at DESC, id DESC LIMIT 1", [bed]);
    expect(events[0]).toEqual({ f: "VACANT_CLEAN", t: "OCCUPIED", via: "ALLOT" });
    const stale = await post(w.desk, `/admissions/${a.id}/allotment`, { bedId: w.bedsA.general[1], version: withConsent.version, classDifferenceReason: null });
    expect(stale.status).toBe(409);
  });

  it("refuses a cash admission without the deposit (409 deposit_short), a bed of another class without a reason (422), an occupied bed", async () => {
    const cash = await fresh({ panel: false });
    const consented = await recordConsent(w, cash.id);
    const short = await post(w.desk, `/admissions/${cash.id}/allotment`, { bedId: w.bedsA.general[1], version: consented.version, classDifferenceReason: null });
    expect(short.status).toBe(409);
    expect(short.body.code).toBe("deposit_short");
    const a = await fresh();
    const c = await recordConsent(w, a.id);
    const noReason = await post(w.desk, `/admissions/${a.id}/allotment`, { bedId: w.bedsA.private[0], version: c.version, classDifferenceReason: null });
    expect(noReason.status).toBe(422);
    expect(noReason.body.code).toBe("bed_class_reason_required");
    const withReason = await post(w.desk, `/admissions/${a.id}/allotment`, { bedId: w.bedsA.private[0], version: c.version, classDifferenceReason: "No general bed free" });
    expect(withReason.status).toBe(200);
    const b = await fresh();
    const cb = await recordConsent(w, b.id);
    const taken = await post(w.desk, `/admissions/${b.id}/allotment`, { bedId: w.bedsA.private[0], version: cb.version, classDifferenceReason: "x here" });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe("bed_not_available");
  });

  it("undo gives the bed back and the request returns to waiting; the same patient can be allotted again", async () => {
    const a = await fresh();
    const bed = await newClean();
    const allotted = await allot(w, a, bed);
    const undone = await post(w.desk, `/admissions/${a.id}/allotment/undo`, { version: allotted.version, reason: "Wrong ward" }, {});
    expect(undone.status).toBe(200);
    expect(undone.body.admission).toMatchObject({ status: "STARTED", bed: null });
    expect((await sqlOf("SELECT state::text AS s FROM bed WHERE id = $1", [bed]))[0].s).toBe("VACANT_CLEAN");
    expect((await sqlOf("SELECT status::text AS s FROM admission_request WHERE id = $1", [a.admissionRequestId]))[0].s).toBe("REQUESTED");
    const again = await allot(w, undone.body.admission, bed);
    expect(again.status).toBe("ALLOTTED");
    expect((await post(w.desk, `/admissions/${a.id}/allotment/undo`, { version: 0, reason: "stale" }, {})).status).toBe(409);
  });

  it("cancel frees the bed (or the hold), cancels the inpatient encounter and the request waits again; not after the ward received the patient", async () => {
    const a = await fresh();
    const bed = await newClean();
    const allotted = await allot(w, a, bed);
    const cancelled = await post(w.desk, `/admissions/${a.id}/cancel`, { version: allotted.version, reason: "Family chose another hospital" }, {});
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.admission).toMatchObject({ status: "CANCELLED", bed: null, cancelReason: "Family chose another hospital" });
    expect((await sqlOf("SELECT status::text AS s FROM encounter WHERE id = $1", [a.encounterId]))[0].s).toBe("CANCELLED");
    expect((await sqlOf("SELECT state::text AS s FROM bed WHERE id = $1", [bed]))[0].s).toBe("VACANT_CLEAN");
    const held = await fresh();
    const bed2 = await newClean();
    expect((await post(w.desk, `/admissions/${held.id}/reservations`, { bedId: bed2 })).status).toBe(201);
    expect((await post(w.desk, `/admissions/${held.id}/cancel`, { version: held.version, reason: "Not needed now" }, {})).status).toBe(200);
    expect((await sqlOf("SELECT state::text AS s FROM bed WHERE id = $1", [bed2]))[0].s).toBe("VACANT_CLEAN");
    const ward = await inWard(ctx, w, await newClean());
    const late = await post(w.desk, `/admissions/${ward.admission.id}/cancel`, { version: ward.admission.version, reason: "Too late" }, {});
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("admission_state_changed");
  });

  it("a held bed is refused to others, released once, and an expired hold (the database clock) is taken by the next allotment", async () => {
    const a = await fresh();
    const bed = await newClean();
    const res = await post(w.desk, `/admissions/${a.id}/reservations`, { bedId: bed });
    expect(res.status).toBe(201);
    expect(res.body.reservation).toMatchObject({ admissionId: a.id, state: "LIVE" });
    const hours = (new Date(res.body.reservation.expiresAt) - new Date(res.body.reservation.reservedAt)) / 3_600_000;
    expect(hours).toBe(4);
    const b = await fresh();
    const cb = await recordConsent(w, b.id);
    const body = { bedId: bed, version: cb.version, classDifferenceReason: null };
    const blocked = await post(w.desk, `/admissions/${b.id}/allotment`, body);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("bed_not_available");
    // five minutes before the end the hold still stands; after it the next allotment takes the bed
    await setExpiry(bed, "now() + interval '5 minutes'", "now() - interval '3 hours 55 minutes'");
    expect((await post(w.desk, `/admissions/${b.id}/allotment`, body)).status).toBe(409);
    await setExpiry(bed, "now() - interval '1 second'", "now() - interval '4 hours 1 second'");
    const taken = await post(w.desk, `/admissions/${b.id}/allotment`, body);
    expect(taken.status).toBe(200);
    expect((await sqlOf("SELECT release_reason AS r FROM bed_reservation WHERE id = $1", [res.body.reservation.id]))[0].r).toBe("EXPIRED");
    // releasing a hold that is gone
    const gone = await post(w.desk, `/reservations/${res.body.reservation.id}/release`, {}, {});
    expect(gone.status).toBe(409);
    expect(gone.body.code).toBe("reservation_not_live");
  });

  it("a live hold is released by the desk; the bed is vacant and clean again", async () => {
    const a = await fresh();
    const bed = await newClean();
    const res = await post(w.desk, `/admissions/${a.id}/reservations`, { bedId: bed });
    const released = await post(w.desk, `/reservations/${res.body.reservation.id}/release`, {}, {});
    expect(released.status).toBe(200);
    expect((await sqlOf("SELECT state::text AS s FROM bed WHERE id = $1", [bed]))[0].s).toBe("VACANT_CLEAN");
    expect((await post(w.nurseA, `/reservations/${res.body.reservation.id}/release`, {}, {})).status).toBe(403);
  });
});

describe("the wristband", () => {
  it("the first print is FIRST, a reprint needs a reason, the nurse of the ward may print, another ward's nurse gets 404", async () => {
    const a = await fresh();
    expect((await post(w.desk, `/admissions/${a.id}/wristband-prints`, { reason: null })).status).toBe(409); // no bed yet
    const allotted = await allot(w, a, await newClean());
    const first = await post(w.desk, `/admissions/${a.id}/wristband-prints`, { reason: null });
    expect(first.status).toBe(201);
    expect(first.body.print).toMatchObject({ kind: "FIRST", reason: null });
    expect(first.body.band).toMatchObject({ admissionNo: allotted.admissionNo, uhid: allotted.patient.uhid, patientName: allotted.patient.fullName });
    const noReason = await post(w.desk, `/admissions/${a.id}/wristband-prints`, { reason: null });
    expect(noReason.status).toBe(422);
    expect(noReason.body.code).toBe("reprint_reason_required");
    const re = await post(w.nurseA, `/admissions/${a.id}/wristband-prints`, { reason: "Band torn" });
    expect(re.status).toBe(201);
    expect(re.body.print.kind).toBe("REPRINT");
    expect((await post(w.nurseB, `/admissions/${a.id}/wristband-prints`, { reason: "x here" })).status).toBe(404);
    expect((await getAdmission(w.desk.browser, a.id)).wristband.printedCount).toBe(2);
  });
});

describe("receiving the patient in the ward", () => {
  const start = Date.now();
  afterEach(() => ctx.clock.set(start));
  it("records the assessment with flags, moves the admission to IN_WARD and the inpatient encounter to IN_CONSULTATION", async () => {
    const a = await fresh();
    const bed = await newClean();
    const allotted = await allot(w, a, bed);
    const out = await receive(w.nurseA, allotted, { pulse: 140, systolic: 190, diastolic: 120 });
    expect(out.admission).toMatchObject({ status: "IN_WARD", dayOfStay: 1 });
    expect(out.admission.wardArrivedAt).not.toBeNull();
    expect(out.assessment).toMatchObject({ versionNo: 1, consciousness: "ALERT", identityChecked: true });
    expect(out.assessment.vitals).toMatchObject({ temperatureC: 37.2, pulse: 140, systolic: 190, diastolic: 120, respiratoryRate: 16, spo2: 98, pain: 2 });
    expect(out.assessment.vitals.flags.PULSE).toBe("HIGH");
    expect((await sqlOf("SELECT status::text AS s FROM encounter WHERE id = $1", [a.encounterId]))[0].s).toBe("IN_CONSULTATION");
    const again = await post(w.nurseA, `/admissions/${a.id}/receive`, { version: out.admission.version, assessment: assessmentBody() });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("admission_state_changed");
  });

  it("needs the wristband check (422), the nurse of the bed's ward (404 for another ward, 403 for the desk), one vital and a stable version", async () => {
    const a = await fresh();
    const allotted = await allot(w, a, await newClean());
    const url = `/admissions/${a.id}/receive`;
    const unchecked = await post(w.nurseA, url, { version: allotted.version, assessment: assessmentBody({ identityChecked: false }) });
    expect(unchecked.status).toBe(422);
    expect(unchecked.body.code).toBe("wristband_check_required");
    expect((await post(w.nurseB, url, { version: allotted.version, assessment: assessmentBody() })).status).toBe(404);
    expect((await post(w.desk, url, { version: allotted.version, assessment: assessmentBody() })).status).toBe(403);
    expect((await post(w.nurseA, url, { version: allotted.version, assessment: assessmentBody({ temperature: null, pulse: null, systolic: null, diastolic: null, respiratoryRate: null, spo2: null }) })).status).toBe(422);
    expect((await post(w.nurseA, url, { version: allotted.version + 3, assessment: assessmentBody() })).status).toBe(409);
    expect((await post(w.nurseA, url, { version: allotted.version, assessment: assessmentBody({ price: 1 }) })).status).toBe(422);
  });

  it("the day of stay follows the hospital's midnight on the app's clock", async () => {
    const ward = await inWard(ctx, w, await newClean());
    const read = async () => (await getAdmission(w.desk.browser, ward.admission.id)).dayOfStay;
    expect(await read()).toBe(1);
    ctx.clock.advance(24 * 3_600_000);
    expect(await read()).toBe(2);
    ctx.clock.advance(24 * 3_600_000);
    expect(await read()).toBe(3);
  });
});

describe("who sees an admission, and what", () => {
  it("the ward nurse of the bed's unit sees it without any money; another ward's nurse, and a STARTED admission, are not found", async () => {
    const started = await fresh();
    expect((await w.nurseA.browser.get(`${IP}/admissions/${started.id}`)).status).toBe(404); // no bed yet: only hospital-wide holders
    const ward = await inWard(ctx, w, await newClean());
    const own = await w.nurseA.browser.get(`${IP}/admissions/${ward.admission.id}`);
    expect(own.status).toBe(200);
    expect(own.body.admission).not.toHaveProperty("deposit");
    expect(own.body.admission).not.toHaveProperty("estimate");
    expect(JSON.stringify(own.body)).not.toMatch(/paise/i);
    expect((await w.nurseB.browser.get(`${IP}/admissions/${ward.admission.id}`)).status).toBe(404);
    expect((await w.housekeeper.browser.get(`${IP}/admissions/${ward.admission.id}`)).status).toBe(403);
    const desk = await w.desk.browser.get(`${IP}/admissions/${ward.admission.id}`);
    expect(desk.body.admission.deposit.status).toBe("NOT_NEEDED_PANEL");
    expect(desk.body.admission.youCan.manage).toBe(true);
  });

  it("a doctor sees the admissions of their own department only", async () => {
    const ward = await inWard(ctx, w, await newClean());
    expect((await w.doctor.browser.get(`${IP}/admissions/${ward.admission.id}`)).status).toBe(200);
    const { doctorIn } = await import("#test/opd-fixtures.js");
    const { createOpdDepartment } = await import("#test/opd-fixtures.js");
    const other = await doctorIn(ctx, (await createOpdDepartment(ctx.prisma)).id);
    const res = await other.browser.get(`${IP}/admissions/${ward.admission.id}`);
    expect(res.status).toBe(404);
    const search = await other.browser.post(`${IP}/admissions/search`, {});
    expect(search.body.entries.map((e) => e.id)).not.toContain(ward.admission.id);
  });

  it("search is scoped: the desk finds by status and text, a nurse only the admissions in her ward", async () => {
    const ward = await inWard(ctx, w, await newClean());
    const found = await w.desk.browser.post(`${IP}/admissions/search`, { statuses: ["IN_WARD"], text: ward.patient.uhid });
    expect(found.body.entries.map((e) => e.id)).toEqual([ward.admission.id]);
    expect(found.body.entries[0]).toMatchObject({ status: "IN_WARD", depositStatus: "NOT_NEEDED_PANEL", payerKind: "PANEL", dayOfStay: 1 });
    const mine = await w.nurseA.browser.post(`${IP}/admissions/search`, { statuses: ["IN_WARD"] });
    expect(mine.body.entries.map((e) => e.id)).toContain(ward.admission.id);
    expect(mine.body.entries.every((e) => e.bed?.unitId === w.wardA.id)).toBe(true);
    expect(mine.body.entries[0].depositStatus).toBeNull();
    const other = await w.nurseB.browser.post(`${IP}/admissions/search`, { statuses: ["IN_WARD"] });
    expect(other.body.entries.map((e) => e.id)).not.toContain(ward.admission.id);
    expect((await w.desk.browser.post(`${IP}/admissions/search`, { cursor: "nope" })).status).toBe(422);
  });
});

describe("the hospital's date on the wristband and in My ward (F2)", () => {
  /** Sets the instants the guard stamped (the app clock cannot move the database's now()); the guard is off for the statement. */
  async function stampAt(id, instant) {
    await ownerExec("ALTER TABLE admission DISABLE TRIGGER admission_guard");
    try {
      await ownerExec("UPDATE admission SET allotted_at = $2::timestamptz, ward_arrived_at = $2::timestamptz WHERE id = $1", [id, instant]);
    } finally {
      await ownerExec("ALTER TABLE admission ENABLE TRIGGER admission_guard");
    }
  }
  it("18:29:59Z is still that hospital day and 18:30:00Z is the next one, on the band and in the ward census", async () => {
    const before = await inWard(ctx, w, await newClean());
    const after = await inWard(ctx, w, await newClean());
    await stampAt(before.admission.id, "2031-03-10T18:29:59Z");
    await stampAt(after.admission.id, "2031-03-10T18:30:00Z");
    const band = async (a) => (await post(w.desk, `/admissions/${a.admission.id}/wristband-prints`, { reason: "Band torn" })).body.band.admittedOn;
    expect(await band(before)).toBe("2031-03-10");
    expect(await band(after)).toBe("2031-03-11");
    const census = (await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/census`)).body;
    const on = (a) => census.beds.find((b) => b.patient?.admissionId === a.admission.id).patient.admittedOn;
    expect(on(before)).toBe("2031-03-10");
    expect(on(after)).toBe("2031-03-11");
  });
});

describe("GET /inpatient/admission-requests/:id with an admission started (F4)", () => {
  it("carries liveAdmissionId while the admission is started and null once it is cancelled; the 409 names the admission", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    const url = `${IP}/admission-requests/${requestId}`;
    expect((await w.desk.browser.get(url)).body.request.liveAdmissionId).toBeNull();
    const a = await startAdmission(w, requestId, { panel: true });
    expect((await w.desk.browser.get(url)).body.request.liveAdmissionId).toBe(a.id);
    const cancelRequest = await post(w.desk, `/admission-requests/${requestId}/cancel`, { version: 0, reason: "Patient declined" });
    expect(cancelRequest.status).toBe(409);
    expect(cancelRequest.body).toMatchObject({ code: "admission_live_exists", admissionId: a.id });
    const cancelled = await post(w.desk, `/admissions/${a.id}/cancel`, { version: (await getAdmission(w.desk.browser, a.id)).version, reason: "Family chose another hospital" });
    expect(cancelled.status).toBe(200);
    expect((await w.desk.browser.get(url)).body.request.liveAdmissionId).toBeNull();
  });
});

// ---- helpers
async function newClean() {
  const code = `Y${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const { ensureBeds } = await import("#modules/inpatient/index.js");
  await ensureBeds(ctx.prisma, [{ unitId: w.wardA.id, bedClass: "GENERAL", codes: [code] }]);
  return (await sqlOf("SELECT id::text AS id FROM bed WHERE code = $1", [code]))[0].id;
}

/** Moves the expiry of the live hold on a bed (the guard that fixes it at four hours is switched off for the statement). */
async function setExpiry(bedId, sqlExpr, reservedExpr) {
  await ownerExec("ALTER TABLE bed_reservation DISABLE TRIGGER bed_reservation_guard");
  try {
    await ownerExec(`UPDATE bed_reservation SET expires_at = ${sqlExpr}, reserved_at = ${reservedExpr} WHERE bed_id = $1 AND released_at IS NULL`, [bedId]);
  } finally {
    await ownerExec("ALTER TABLE bed_reservation ENABLE TRIGGER bed_reservation_guard");
  }
}

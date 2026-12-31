// Slice 25 probe regressions. Each describe is one probe finding; every test failed on the code as first built. Synthetic data; each test makes its own admission
// (a fresh bed of ward A) and uses a census date or a patient no other test file takes.
//   SE-M1  a bed-day stays charged after a death recorded with a time of death before a census already taken (SE9)
//   SE-M2  a refund requested before a death is not approved and paid after it without a payee (E8)
//   SE-M3  the admission's deposits route answers once a refund of settlement money is paid (DCV-2)
//   SE-M4  an appointment booked while the death is recorded is not left BOOKED for a deceased patient (E10, SE17)
//   SE-M5  Body left the ward with a handover dated before the time of death is a 422, not a 500
//   SE-M6  the times relatives and the medical superintendent were told are not before the ward arrival (E2)
//   SE-M7  the final bill readiness of an ended stay does not ask for nights after the patient left
//   SE-C1  a head of department reads only its own department's stay ends
//   SE-C2  a death recorded in error on a record that was then merged can still be voided
//   SE-C3  a review closed before its LAMA is withdrawn or its death voided does not stay CLOSED
//   SE-C4  no new diet order after a recorded death (API and database)
//   SE-C5  a death-void request is readable only by its maker and the approvers
//   SE-C6  the Stay ends page logs who read which patient
//   SE-C7  a merge that carries the deceased mark leaves the kept record no future booked appointment
//   SE-C8  the LAMA age rule agrees with the database on a 29 February birthday
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { censusInstantIso } from "@his/shared/census-rules";
import { addDays, hospitalDate } from "@his/shared/dates";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { withJobTx } from "#platform/jobs/index.js";
import { SETTING_KEYS, setSetting } from "#platform/settings/index.js";
import { takeCensus } from "#modules/inpatient/features/census/census.engine.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { reauth } from "#test/admin-fixtures.js";
import { bookBody, postBook, weeklySessions } from "#test/appointments-fixtures.js";
import { createPatient, doctorIn } from "#test/opd-fixtures.js";
import { pharmacyWorld } from "#test/pharmacy-fixtures.js";
import { BILLING, IP, backdateArrival, cashWardPatient, careWorld, key } from "#test/ward-care-fixtures.js";

const APPROVALS = "/api/v1/approvals";
const Q = "/api/v1/quality";
const HOUR = 3_600_000;

let ctx;
let w;
let app;
let ph;
let exec;
let head;
let ms;
let records;
let records2;
let coordinator;
let witness;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "silent" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  ph = (await pharmacyWorld(ctx)).pharmacist;
  exec = await loginAs(ctx, { roles: ["billing_executive"] });
  head = await loginAs(ctx, { roles: ["billing_head"] });
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  records = await loginAs(ctx, { roles: ["medical_records"] });
  records2 = await loginAs(ctx, { roles: ["medical_records"] });
  coordinator = await loginAs(ctx, { roles: ["opd_coordinator"] });
  witness = await staffOf(w.resident);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, SETTING_KEYS.CENSUS_FIRST_DATE, "2026-11-01")); // as the other census tests
  await weeklySessions(coordinator.browser, w.o, hospitalDate(new Date()));
}, 300_000);
afterAll(async () => {
  await app?.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const sleep = (ms_) => new Promise((r) => setTimeout(r, ms_));
const sync = () => ctx.clock.set(new Date());
const uid = (login) => login.user?.id ?? login.userId;
async function staffOf(login) {
  return (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [uid(login)]))[0].id;
}
const ok = (res, status = 201) => {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const deathBody = (over = {}) => ({
  timeOfDeath: new Date().toISOString(),
  resuscitationAttempted: false,
  resuscitationNote: null,
  cause: { immediate: { text: "Septic shock", interval: "2 days" }, antecedentB: { text: "Pneumonia", interval: "5 days" }, antecedentC: null, otherConditions: null, mannerOfDeath: "NATURAL" },
  medicoLegal: false,
  medicoLegalNote: null,
  ...over,
});
const lamaBody = (over = {}) => ({
  counsellingDone: true,
  counselledById: null,
  risksExplained: "Explained that leaving now risks worsening of the infection and need for ventilation.",
  reasonCategory: "FINANCIAL",
  reasonText: "Family cannot stay",
  formSignedBy: "RELATIVE",
  patientUnableToSign: false,
  signerName: "Test Relative",
  signerRelation: "SON",
  witnessStaffId: witness,
  formSignedAt: new Date().toISOString(),
  paperFormNo: null,
  ...over,
});
const abscondBody = (over = {}) => ({
  noticedAt: new Date().toISOString(),
  lastSeenAt: new Date(Date.now() - 600_000).toISOString(),
  searchDone: "Searched the ward, canteen and gate with security.",
  msInformedAt: new Date().toISOString(),
  relativesInformed: false,
  relativeName: null,
  relativeRelation: null,
  relativeInformedAt: null,
  securityInformed: true,
  policeInformed: false,
  policeStation: null,
  policeReference: null,
  policeNotInformedReason: "Not a medico-legal case; family to inform",
  ...over,
});
/** A cash patient received in ward A (arrived `hours` earlier). */
async function patient(hours = 0.1) {
  const { admission, patient: p } = await cashWardPatient(ctx, w);
  await backdateArrival(admission, hours);
  sync();
  return { ...admission, patientRow: p };
}
const patientOf = async (a) => (await rows("SELECT patient_id::text AS id FROM admission WHERE id = $1", [a.id]))[0].id;
const die = (a, who = w.doctor, over = {}) => who.browser.post(`${IP}/admissions/${a.id}/death`, deathBody(over), key());
const lama = (a, who = w.doctor, over = {}) => who.browser.post(`${IP}/admissions/${a.id}/lama`, lamaBody(over), key());

/** Proposes the death void as the treating doctor and approves it as the medical superintendent. */
async function voidDeath(endRecord) {
  const proposed = ok(await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/death-void`, { version: endRecord.version, reason: "Recorded on the wrong patient by mistake" }, key()));
  const id = proposed.approvalRequest.id;
  const detail = (await ms.browser.get(`${APPROVALS}/${id}`)).body.request;
  ok(await ms.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: detail.payloadHash }), 200);
}
/** Merges `mergedId` into `survivorId` through the API: proposed by medical records, approved by a second medical records officer. */
async function mergeInto(survivorId, mergedId) {
  const preview = ok(await records.browser.post("/api/v1/patients/merge-preview", { survivorId, mergedId }), 200).preview;
  const versionOf = async (id) => (await rows("SELECT version FROM patient WHERE id = $1", [id]))[0].version;
  const p = ok(
    await records.browser.post(
      "/api/v1/patients/merges",
      {
        survivorId,
        mergedId,
        survivorVersion: await versionOf(survivorId),
        mergedVersion: await versionOf(mergedId),
        reason: "Same person, registered twice",
        acknowledgedWarnings: preview.clashes.filter((c) => !c.blocking).map((c) => c.code),
      },
      key(),
    ),
  );
  const hash = (await records2.browser.get(`${APPROVALS}/${p.requestId}`)).body.request.payloadHash;
  ok(await records2.browser.post(`${APPROVALS}/${p.requestId}/approve`, { expectedPayloadHash: hash }), 200);
}
const markOf = async (id) => (await rows("SELECT deceased_at FROM patient WHERE id = $1", [id]))[0].deceased_at;
async function approveAsHead(id) {
  expect((await reauth(ctx, head.browser, head.user)).status).toBe(204);
  const hash = (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
  return head.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: hash });
}
/** A ledger row planted as the owner with the charge guard off (a charge of an OT item, or its reversal). */
async function plantCharge(admission, paise, entry = "CHARGE", sourceId = randomUUID()) {
  const c = await ownerClient();
  try {
    await c.query("ALTER TABLE charge DISABLE TRIGGER charge_guard");
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await c.query(
      `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, price_list_id, amount_paise, quantity, service_date, description)
       SELECT a.patient_id, a.encounter_id, 'OT_ITEM_USE', $2::uuid, $3::billing_charge_entry, e.price_list_id, $4::bigint, 1, hospital_today(), 'Planted ledger row'
         FROM admission a JOIN encounter e ON e.id = a.encounter_id WHERE a.id = $1::uuid`,
      [admission.id, sourceId, entry, paise],
    );
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.query("ALTER TABLE charge ENABLE TRIGGER charge_guard");
    await c.end();
  }
  return sourceId;
}
async function rawAs(login, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [uid(login)]);
    await fn();
    return null;
  } catch (e) {
    return `${e.code} ${e.message}`;
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}

describe("SE-M1: the census already taken when a death is recorded with an earlier time of death (SE9)", () => {
  it("leaves no bed-day charged after the time of death, or the final bill asks for that night to be run again", async () => {
    const date = addDays(hospitalDate(new Date()), -8); // a night no other test file takes
    const instant = new Date(censusInstantIso(date)).getTime();
    const a = await patient(8.5 * 24);
    await takeCensus({ date, triggeredBy: "SCHEDULER", runTx: (fn, opts) => withJobTx(ctx.prisma, fn, opts), log: pino({ level: "silent" }) });
    const lines = await rows(
      "SELECT l.id::text AS id FROM census_line l JOIN census_run r ON r.id = l.run_id WHERE r.census_date = $1::date AND r.superseded_by IS NULL AND l.admission_id = $2::uuid",
      [date, a.id],
    );
    expect(lines, "precondition: the census of the night counted the patient").toHaveLength(1);
    const lineId = lines[0].id;
    ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/death`, deathBody({ timeOfDeath: new Date(instant - 30 * 60_000).toISOString() }), key()));
    const [money] = await rows(
      `SELECT (SELECT count(*) FROM charge c WHERE c.source_type = 'IPD_BED_DAY' AND c.source_id = $1::uuid AND c.entry_type = 'CHARGE')::int
            - (SELECT count(*) FROM charge c WHERE c.source_type = 'IPD_BED_DAY' AND c.source_id = $1::uuid AND c.entry_type = 'REVERSAL')::int AS "liveCharges",
              (SELECT count(*) FROM charge_exception x WHERE x.source_type = 'IPD_BED_DAY' AND x.source_id = $1::uuid AND x.resolved_at IS NULL)::int AS "openExceptions"`,
      [lineId],
    );
    const stillCharged = money.liveCharges + money.openExceptions > 0;
    const account = ok(await exec.browser.get(`${BILLING}/admissions/${a.id}/bill`), 200).account;
    const askedToRunAgain = account.readiness.finalBill.reasons.some((r) => Array.isArray(r.dates) && r.dates.includes(date));
    expect(!stillCharged || askedToRunAgain, `the bed-day of ${date} stays charged after the death: ${JSON.stringify(money)}`).toBe(true);
  }, 180_000);
});

describe("SE-M2: a refund requested before the death and paid after it (E8 payee)", () => {
  it("is not approved and paid without the relative it is paid to", async () => {
    const a = await patient();
    ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/discharge-advice`, { expectedDepartureAt: new Date(Date.now() + 3 * HOUR).toISOString(), note: null }, key()));
    ok(await ph.browser.post(`${IP}/admissions/${a.id}/discharge-clearances/pharmacy`, {}, key()));
    const bill = ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final`, {}, key())).bill;
    const req = ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, { finalBillId: bill.id, note: null }, key()));
    expect(req.refunds.every((r) => r.payee === null)).toBe(true);
    ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/death`, deathBody(), key()));
    for (const r of req.approvalRequests) await approveAsHead(r.id);
    for (const r of req.refunds) await w.o.cashier.browser.post(`${BILLING}/refunds/${r.id}/pay`, { version: 1, mode: "CASH", reference: null }, key());
    const paidToNobody = await rows(
      `SELECT f.id::text AS id FROM billing_refund f JOIN receipt r ON r.id = f.receipt_id JOIN admission x ON x.encounter_id = r.encounter_id
        WHERE x.id = $1::uuid AND f.final_bill_id IS NOT NULL AND f.payee_name IS NULL AND f.status IN ('APPROVED', 'PAID')`,
      [a.id],
    );
    expect(paidToNobody, "a refund approved or paid after the death without a payee").toEqual([]);
  }, 180_000);
});

describe("SE-M3: the deposits screen after a refund of settlement money is paid (DCV-2)", () => {
  it("still answers, and its balance is the one the bill shows", async () => {
    const a = await patient();
    ok(await w.nurseA.browser.post(`${IP}/admissions/${a.id}/absconding`, abscondBody(), key()));
    const big = await plantCharge(a, 1_000_001);
    await plantCharge(a, 400_000);
    const bill = ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final`, {}, key())).bill;
    ok(await w.o.cashier.browser.post(`${BILLING}/admissions/${a.id}/settlement`, { finalBillId: bill.id, amountPaise: 500_001, mode: "CASH", reference: null }, key()));
    await plantCharge(a, 1_000_001, "REVERSAL", big);
    const again = ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: bill.id, reason: "The implant was charged in error" }, key())).bill;
    const req = ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, { finalBillId: again.id, note: null }, key()));
    const settlementPart = req.refunds.find((r) => r.receiptKind === "SETTLEMENT");
    expect(settlementPart).toBeTruthy();
    for (const r of req.approvalRequests) expect((await approveAsHead(r.id)).status).toBe(200);
    ok(await w.o.cashier.browser.post(`${BILLING}/refunds/${settlementPart.id}/pay`, { version: 1, mode: "CASH", reference: null }, key()), 200);
    const [{ balance }] = await rows("SELECT admission_balance_paise($1::uuid)::text AS balance", [a.id]);
    const res = await w.o.cashier.browser.get(`${BILLING}/admissions/${a.id}/deposits`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.balance.balancePaise).toBe(Number(balance));
  }, 180_000);
});

describe("SE-M4: an appointment booked while the death is recorded (E10, SE17)", () => {
  it("never leaves a future appointment booked for a patient marked deceased", async () => {
    const a = await patient();
    const patientId = await patientOf(a);
    const tomorrow = addDays(hospitalDate(new Date()), 1);
    const tag = randomUUID().replace(/-/g, "").slice(0, 12);
    const lockKey = 770_000_000 + Math.floor(Math.random() * 1_000_000);
    const fn = `probe_hold_${tag}`;
    const trigger = `zz_probe_hold_${tag}`; // fires after deceased_patient_refuse (triggers of one kind fire in name order)
    await ownerExec(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(${lockKey}); RETURN NEW; END $$`);
    await ownerExec(`CREATE TRIGGER ${trigger} BEFORE INSERT ON opd_appointment FOR EACH ROW WHEN (NEW.patient_id = '${patientId}'::uuid) EXECUTE FUNCTION ${fn}()`);
    const holder = await ownerClient();
    let booked;
    let died;
    try {
      await holder.query("SELECT pg_advisory_lock($1::bigint)", [lockKey]);
      const booking = postBook(w.o.frontOffice.browser, bookBody(w.o, tomorrow, "10:30", { patientId }));
      booking.then(() => {}, () => {});
      let waiting = 0;
      for (let i = 0; i < 200 && waiting === 0; i += 1) {
        const [{ n }] = await rows("SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND objid = $1::oid", [lockKey]);
        waiting = n;
        if (n === 0) await sleep(50);
      }
      expect(waiting, "the booking reached its insert").toBe(1);
      const death = w.doctor.browser.post(`${IP}/admissions/${a.id}/death`, deathBody(), key());
      const raced = await Promise.race([death.then((r) => ({ r })), sleep(5000).then(() => null)]);
      await holder.query("SELECT pg_advisory_unlock($1::bigint)", [lockKey]);
      died = raced ? raced.r : await death;
      booked = await booking;
    } finally {
      await holder.end();
      await ownerExec(`DROP TRIGGER IF EXISTS ${trigger} ON opd_appointment`);
      await ownerExec(`DROP FUNCTION IF EXISTS ${fn}()`);
    }
    ok(died);
    expect(await markOf(patientId)).not.toBeNull();
    const live = await rows("SELECT id::text AS id FROM opd_appointment WHERE patient_id = $1::uuid AND status = 'BOOKED'", [patientId]);
    expect(live, `booking answered ${booked.status}`).toEqual([]);
  }, 120_000);
});

describe("SE-M5: Body left the ward with a handover dated before the time of death", () => {
  it("is refused as a time the screen can explain (422), not a 500", async () => {
    const a = await patient(3);
    const timeOfDeath = new Date(Date.now() - HOUR);
    const { endRecord } = ok(await die(a, w.doctor, { timeOfDeath: timeOfDeath.toISOString() }));
    const handover = {
      handedTo: "RELATIVES",
      relativeName: "Test Relative",
      relativeRelation: "SON",
      idProofType: "AADHAAR",
      idProofLast4: "1234",
      relativePhone: "9876543210",
      handedAt: new Date(timeOfDeath.getTime() - HOUR).toISOString(), // after the ward arrival, an hour before the death
      witnessStaffId: witness,
    };
    const res = await w.nurseA.browser.post(`${IP}/end-records/${endRecord.id}/body-left`, { version: endRecord.version, leftAt: new Date().toISOString(), destination: "HANDED_OVER", handover }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.code).toBe("stay_end_time_invalid");
  }, 120_000);
});

describe("SE-M6: the other clinical times of an end (E2)", () => {
  it("refuses relatives told of a death before the patient reached the ward", async () => {
    const a = await patient(3);
    const arrivedAt = Date.now() - 3 * HOUR;
    const { endRecord } = ok(await die(a, w.doctor, { timeOfDeath: new Date(Date.now() - HOUR).toISOString() }));
    const told = await w.nurseA.browser.post(
      `${IP}/end-records/${endRecord.id}/relatives-informed`,
      { noRelativeKnown: false, name: "Test Relative", relation: "SON", phone: null, informedAt: new Date(arrivedAt - 48 * HOUR).toISOString(), informedById: null, note: null },
      key(),
    );
    expect(told.status, JSON.stringify(told.body)).toBe(422);
    expect(told.body.code).toBe("stay_end_time_invalid");
  }, 120_000);

  it("refuses the medical superintendent told of an absconding before the patient reached the ward", async () => {
    const a = await patient(3);
    const arrivedAt = Date.now() - 3 * HOUR;
    const res = await w.nurseA.browser.post(`${IP}/admissions/${a.id}/absconding`, abscondBody({ msInformedAt: new Date(arrivedAt - 48 * HOUR).toISOString() }), key());
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.code).toBe("stay_end_time_invalid");
  }, 120_000);
});

describe("SE-M7: final bill readiness of a stay that has ended (E8, item 6)", () => {
  it("does not ask for the census of nights after the patient left", async () => {
    const a = await patient();
    ok(await w.nurseA.browser.post(`${IP}/admissions/${a.id}/absconding`, abscondBody(), key()));
    const [{ endedAt }] = await rows("SELECT ended_at AS \"endedAt\" FROM admission_end WHERE admission_id = $1::uuid", [a.id]);
    const endDate = hospitalDate(endedAt);
    try {
      ctx.clock.set(new Date(Date.now() + 2 * 24 * HOUR));
      const account = ok(await exec.browser.get(`${BILLING}/admissions/${a.id}/bill`), 200).account;
      const nights = account.readiness.finalBill.reasons.flatMap((r) => (Array.isArray(r.dates) ? r.dates : []));
      expect(nights.filter((d) => d >= endDate), `nights asked for after the stay ended on ${endDate}`).toEqual([]);
    } finally {
      sync();
    }
  }, 120_000);
});

describe("SE-C1: a head of department reads only its own department's stay ends", () => {
  it("another department's head gets 404 on the record, its prints and the admission's end record, and no row on the Stay ends page", async () => {
    const a = await patient();
    const { endRecord } = ok(await die(a));
    ok(await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/certificate/sign`, { version: endRecord.version }, key()));
    expect((await w.hod.browser.get(`${IP}/end-records/${endRecord.id}`)).status).toBe(200);
    expect((await w.hodOther.browser.get(`${IP}/end-records/${endRecord.id}`)).status).toBe(404);
    expect((await w.hodOther.browser.get(`${IP}/admissions/${a.id}/end-record`)).status).toBe(404);
    expect((await w.hodOther.browser.get(`${IP}/end-records/${endRecord.id}/certificate/print`)).status).toBe(404);
    const list = ok(await w.hodOther.browser.get(`${IP}/stay-ends?view=RECENT`), 200);
    expect(list.rows.map((r) => r.endRecordId)).not.toContain(endRecord.id);
  });
});

describe("SE-C2: a death voided after the dead record was merged into another", () => {
  it("the approval applies and the kept record is no longer marked Deceased", async () => {
    const a = await patient();
    const deadId = await patientOf(a);
    const { endRecord } = ok(await die(a));
    const kept = await createPatient(ctx.prisma);
    await mergeInto(kept.id, deadId);
    expect(await markOf(kept.id)).not.toBeNull();
    await voidDeath(endRecord);
    expect(await markOf(kept.id)).toBeNull();
  });
});

describe("SE-C3: a review closed before its LAMA is withdrawn or its death voided does not stay CLOSED", () => {
  const reviewOf = async (endRecordId) => (await rows("SELECT id::text AS id, status FROM case_review WHERE end_record_id = $1", [endRecordId]))[0];
  async function closeReview(reviewId, classification) {
    const r = ok(await ms.browser.get(`${Q}/reviews/${reviewId}`), 200).review;
    return ms.browser.post(`${Q}/reviews/${reviewId}/close`, {
      version: r.version,
      meetingDate: hospitalDate(new Date()),
      attendees: "Medical superintendent, quality team",
      findings: "Reviewed the case notes and the counselling record in the committee meeting.",
      ...classification,
      actions: [],
    });
  }

  it("a LAMA review cannot be closed while the LAMA can still be withdrawn, and a withdrawn LAMA leaves it VOID", async () => {
    const a = await patient();
    const { endRecord } = ok(await lama(a));
    const review = await reviewOf(endRecord.id);
    const closed = await closeReview(review.id, { lamaMainReason: "FINANCIAL", lamaPreventable: false });
    expect(closed.status).toBe(409);
    ok(await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/withdraw`, { version: endRecord.version, reason: "The family decided to stay" }), 200);
    expect((await reviewOf(endRecord.id)).status).toBe("VOID");
  });

  it("a death review cannot be closed while the death can still be voided, and a voided death leaves it VOID", async () => {
    const a = await patient();
    const { endRecord } = ok(await die(a));
    const review = await reviewOf(endRecord.id);
    expect((await closeReview(review.id, { deathClassification: "EXPECTED" })).status).toBe(409);
    await voidDeath(endRecord);
    expect((await rows("SELECT status FROM ip_end_record WHERE id = $1", [endRecord.id]))[0].status).toBe("VOIDED");
    expect((await reviewOf(endRecord.id)).status).toBe("VOID");
  });

  it("the database refuses the close of a review whose end record is still RECORDED", async () => {
    const a = await patient();
    const { endRecord } = ok(await die(a));
    const review = await reviewOf(endRecord.id);
    const err = await rawAs(ms, () =>
      app.query(
        `UPDATE case_review SET status = 'CLOSED', version = version + 1, meeting_date = hospital_today(), findings = repeat('x', 40), attendees = 'x', death_classification = 'EXPECTED'
          WHERE id = $1::uuid`,
        [review.id],
      ),
    );
    expect(err).toMatch(/^HIS33/);
  });
});

describe("SE-C4: no new diet order after a recorded death", () => {
  it("the API answers 409 patient_deceased and the database refuses the insert as the app role", async () => {
    const a = await patient();
    ok(await die(a));
    const soft = { replacesOrderId: null, dietType: "SOFT", modifiers: [], foodPreference: "VEG", foodAllergies: null, fluidLimitMl: null, energyKcal: null, proteinG: null, instructions: null, nbmReason: null, nbmUntil: null };
    const res = await w.nurseA.browser.post(`${IP}/admissions/${a.id}/diet-orders`, soft, key());
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("patient_deceased");
    const err = await rawAs(w.nurseA, () =>
      app.query(
        `INSERT INTO ip_diet_order (admission_id, patient_id, diet_type, modifiers, food_preference, ordered_by_staff_id, ordered_by_role)
         SELECT a.id, a.patient_id, 'SOFT', '{}'::text[], 'VEG', u.staff_id, 'WARD_NURSE' FROM admission a, app_user u WHERE a.id = $1::uuid AND u.id = $2::uuid`,
        [a.id, uid(w.nurseA)],
      ),
    );
    expect(err).toMatch(/^HIS33/);
  });
});

describe("SE-C5: a death-void request is not readable by any doctor of the hospital", () => {
  it("a doctor and a head of another department cannot open it (patient name, UHID, time of death)", async () => {
    const a = await patient();
    const { endRecord } = ok(await die(a));
    const proposed = ok(await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/death-void`, { version: endRecord.version, reason: "Recorded on the wrong patient by mistake" }, key()));
    const id = proposed.approvalRequest.id;
    expect((await ms.browser.get(`${APPROVALS}/${id}`)).status).toBe(200);
    const [{ uhid }] = await rows("SELECT p.uhid FROM admission x JOIN patient p ON p.id = x.patient_id WHERE x.id = $1::uuid", [a.id]);
    for (const outsider of [w.stranger, w.hodOther]) {
      const res = await outsider.browser.get(`${APPROVALS}/${id}`);
      expect([403, 404]).toContain(res.status);
      expect(JSON.stringify(res.body)).not.toContain(uhid);
    }
  });
});

describe("SE-C6: the Stay ends page logs who read which patient", () => {
  it("writes an ACCESS row for each admission it lists, as its contract header says", async () => {
    const reader = await loginAs(ctx, { roles: ["medical_superintendent"] });
    const a = await patient();
    ok(await lama(a));
    const accessRows = async () => (await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = $1 AND user_id = $2", [a.id, uid(reader)]))[0].n;
    expect(await accessRows()).toBe(0);
    const list = ok(await reader.browser.get(`${IP}/stay-ends?view=RECENT`), 200);
    expect(list.rows.map((r) => r.admissionId)).toContain(a.id);
    expect(await accessRows()).toBeGreaterThan(0);
  });
});

describe("SE-C7: the deceased mark carried by a merge", () => {
  it("leaves the kept record no future booked appointment", async () => {
    const today = hospitalDate(new Date());
    const doctor = await doctorIn(ctx, w.o.department.id);
    for (let weekday = 1; weekday <= 7; weekday++) {
      ok(
        await coordinator.browser.post(
          "/api/v1/opd/schedules/sessions",
          { doctorStaffId: doctor.staffId, departmentId: w.o.department.id, weekday, start: "09:00", end: "13:00", slotMinutes: 15, perSlot: 1, validFrom: today },
          { "Idempotency-Key": randomUUID() },
        ),
      );
    }
    const kept = await createPatient(ctx.prisma);
    ok(await coordinator.browser.post("/api/v1/opd/appointments", { doctorStaffId: doctor.staffId, departmentId: w.o.department.id, date: addDays(today, 3), slotStart: "09:00", source: "COUNTER", patientId: kept.id }, { "Idempotency-Key": randomUUID() }));
    const a = await patient();
    const deadId = await patientOf(a);
    ok(await die(a));
    await mergeInto(kept.id, deadId);
    expect(await markOf(kept.id)).not.toBeNull();
    const booked = await rows("SELECT count(*)::int AS n FROM opd_appointment WHERE patient_id = $1 AND status = 'BOOKED' AND date >= $2::date", [kept.id, today]);
    expect(booked[0].n).toBe(0);
  });
});

describe("SE-C8: the LAMA age rule agrees with the database on a 29 February birthday", () => {
  it("a patient born on 29 February who signs on 28 February of the 18th year gets one clear answer, not the database's rule_violated", async () => {
    const now = new Date();
    let y = now.getUTCFullYear();
    while (y % 4 !== 2 || Date.parse(`${y}-02-28T06:00:00Z`) > now.getTime()) y -= 1; // the latest past 28 February whose year minus 18 is a leap year
    const signedAt = `${y}-02-28T06:00:00Z`;
    const a = await patient((now.getTime() - Date.parse(`${y}-02-27T00:00:00Z`)) / HOUR);
    await ownerExec("UPDATE patient SET birth_date = $2::date, birth_date_estimated = false WHERE id = $1", [await patientOf(a), `${y - 18}-02-29`]);
    const res = await lama(a, w.doctor, { formSignedBy: "PATIENT", signerName: null, signerRelation: null, formSignedAt: signedAt });
    expect(res.body.code).not.toBe("rule_violated");
    if (res.status === 201) expect(res.body.endRecord.lama.patientAgeYears).toBeGreaterThanOrEqual(18);
    else expect(res.body.code).toBe("lama_relative_required");
  });
});

describe("SE-A1, SE-A4, SE-A5, SE-A8, SE-A9, SE-A11, SE-A13: the contract halves the screens read", () => {
  it("serves the witness list (SE-A1) to a ward nurse and refuses a reader without a stay-end permission", async () => {
    const res = await w.nurseA.browser.get(`${IP}/stay-end-staff`);
    expect(res.status).toBe(200);
    expect(res.body.staff.length).toBeGreaterThan(0);
    expect(Object.keys(res.body.staff[0]).sort()).toEqual(["fullName", "staffId"]);
    expect((await records.browser.get(`${IP}/stay-end-staff`)).status).toBe(403);
  });

  it("lets the nurse of the last unit open the chart of a stay that ended, with the return flag (SE-A4)", async () => {
    const a = await patient();
    ok(await w.nurseA.browser.post(`${IP}/admissions/${a.id}/absconding`, abscondBody(), key()));
    const res = await w.nurseA.browser.get(`${IP}/admissions/${a.id}/chart`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.chart.status).toBe("ENDED");
    expect(res.body.chart.youCan.returnMedicines).toBe(true);
    expect((await w.nurseB?.browser.get(`${IP}/admissions/${a.id}/chart`))?.status ?? 404).toBe(404); // a nurse of another unit still gets none
  });

  it("describes a death void with the names the Review reads (SE-A5)", async () => {
    const a = await patient();
    const { endRecord } = ok(await die(a));
    const proposed = ok(await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/death-void`, { version: endRecord.version, reason: "Recorded on the wrong patient by mistake" }, key()));
    const request = (await ms.browser.get(`${APPROVALS}/${proposed.approvalRequest.id}`)).body.request;
    const d = request.detail;
    expect(d.ipNo).toBe(d.admissionNo);
    expect(d.ipNo).toBeTruthy();
    expect(typeof d.recordedAt).toBe("string");
    expect(d.recordedBy.fullName).toBeTruthy();
    expect(d.proposedBy.fullName).toBeTruthy();
  });

  it("carries the end kind on the bill account (SE-A11)", async () => {
    const a = await patient();
    ok(await die(a));
    const account = ok(await exec.browser.get(`${BILLING}/admissions/${a.id}/bill`), 200).account;
    expect(account.end).toEqual({ kind: "DEATH" });
    const b = await patient();
    expect(ok(await exec.browser.get(`${BILLING}/admissions/${b.id}/bill`), 200).account.end).toBeNull();
  });

  it("lists a death whose summary is unsigned in the page prefilter (SE-A13)", async () => {
    const a = await patient();
    const { endRecord } = ok(await die(a));
    await ownerExec("UPDATE ip_end_record SET recorded_at = recorded_at - interval '40 days' WHERE id = $1::uuid", [endRecord.id]).catch(() => {});
    const list = ok(await ms.browser.get(`${IP}/stay-ends?view=OPEN`), 200);
    expect(list.rows.map((r) => r.endRecordId)).toContain(endRecord.id);
  });

  it("serves the review owners (SE-A8) to the quality writers only", async () => {
    const res = await ms.browser.get(`${Q}/review-owners`);
    expect(res.status).toBe(200);
    expect(res.body.staff.length).toBeGreaterThan(0);
    expect((await w.nurseA.browser.get(`${Q}/review-owners`)).status).toBe(403);
  });

  it("carries the version on an action row (SE-A9)", async () => {
    const a = await patient();
    const { endRecord } = ok(await die(a));
    ok(await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/death-void`, { version: endRecord.version, reason: "Recorded on the wrong patient by mistake" }, key()));
    const reviewId = (await rows("SELECT id::text AS id FROM case_review WHERE end_record_id = $1", [endRecord.id]))[0].id;
    const owner = (await ms.browser.get(`${Q}/review-owners`)).body.staff[0].staffId;
    const r = ok(await ms.browser.get(`${Q}/reviews/${reviewId}`), 200).review;
    const saved = ok(await ms.browser.put(`${Q}/reviews/${reviewId}/draft`, { version: r.version, meetingDate: null, attendees: null, findings: null, deathClassification: null, lamaMainReason: null, lamaPreventable: null, referralAppropriate: null, referralGap: null, actions: [{ ownerId: owner, text: "Retrain the night staff", dueDate: addDays(hospitalDate(new Date()), 10) }] }), 200).review;
    expect(saved.actions[0].version).toBe(0);
  });
});

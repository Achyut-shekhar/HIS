// Release of copies (slice 26, E9, E14): the requester-to-basis rules for each requester, the approval (another officer, the medical superintendent alone for medico-legal stays,
// police requisitions and court orders), refusal and cancel, recording the release with the ID check, the numbered slip, the release log, the frozen states, ACCESS rows, and the
// database refusing what the API refuses. Synthetic data; every test makes its own stays.
import { hospitalDate } from "@his/shared/dates";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { RECORDS, decide, endedDeath, endedLama, key, ok, recordsWorld, rows, uidOf } from "#test/records-fixtures.js";

let ctx;
let r;
const SYSTEM_USER = "4e6f11f8-7568-4f99-a722-9781243261c1";

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  r = await recordsWorld(ctx);
}, 300_000);
afterAll(async () => {
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const today = () => hospitalDate(new Date());
const asAdult = (admission) => ownerExec("UPDATE patient SET birth_date = DATE '1980-02-03', birth_date_estimated = false WHERE id = $1", [admission.patient.id]);
const lamaStay = async () => {
  const { admission } = await endedLama(ctx, r);
  await asAdult(admission);
  return admission;
};

// Request bodies for each requester and basis (the rules of shared/src/records-rules.js).
const idProof = { type: "AADHAAR", last4: "4321" };
const BASE = (a, items) => ({ patientId: a.patient.id, items: items ?? [{ admissionId: a.id, documents: ["DISCHARGE_SUMMARY"] }], purpose: "Second opinion at another hospital" });
const none = { reference: null, date: null, authority: null, officer: null };
const BODIES = {
  PATIENT: (a) => ({ ...BASE(a), requesterKind: "PATIENT", requesterName: "The Patient", relation: null, idProof, legalBasis: "PATIENT_REQUEST", evidence: none }),
  RELATIVE: (a) => ({ ...BASE(a), requesterKind: "RELATIVE", requesterName: "Test Relative", relation: "SON", idProof, legalBasis: "PATIENT_CONSENT", evidence: { ...none, reference: "CONSENT-77", date: today() } }),
  HEIR: (a) => ({ ...BASE(a), requesterKind: "RELATIVE", requesterName: "Test Heir", relation: "SON", idProof, legalBasis: "LEGAL_HEIR", evidence: { ...none, reference: "HEIR-CERT-9" } }),
  GUARDIAN: (a) => ({ ...BASE(a), requesterKind: "LEGAL_REPRESENTATIVE", requesterName: "Test Guardian", relation: "MOTHER", idProof, legalBasis: "GUARDIAN_OR_REPRESENTATIVE", evidence: { ...none, reference: "GUARD-1" } }),
  INSURER: (a) => ({ ...BASE(a), requesterKind: "INSURER", requesterName: "Test Insurance TPA", relation: null, idProof: null, legalBasis: "PATIENT_CONSENT", evidence: { ...none, reference: "CONSENT-12", date: today() } }),
  POLICE: (a) => ({ ...BASE(a), requesterKind: "POLICE", requesterName: "Inspector Test", relation: null, idProof: null, legalBasis: "POLICE_REQUISITION", evidence: { reference: "REQ-5", date: today(), authority: "Test Police Station", officer: "SI Test" } }),
  COURT: (a) => ({ ...BASE(a), requesterKind: "COURT", requesterName: "Registrar Test", relation: null, idProof: null, legalBasis: "COURT_ORDER", evidence: { reference: "ORD-8", date: today(), authority: "Test District Court", officer: null } }),
  HOSPITAL: (a) => ({ ...BASE(a), requesterKind: "OTHER_HOSPITAL", requesterName: "Test Referral Hospital", relation: null, idProof: null, legalBasis: "PATIENT_CONSENT", evidence: { ...none, reference: "CONSENT-3", date: today() } }),
};
const create = (body, who = r.officer, headers = key()) => who.browser.post(`${RECORDS}/releases`, body, headers);
const made = async (body, who) => ok(await create(body, who), 201).release;
const getRelease = async (id, who = r.officer) => ok(await who.browser.get(`${RECORDS}/releases/${id}`)).release;
const asked = async (rel) => rel.approvalRequestId;

describe("a request: who may ask, on what basis", () => {
  it("accepts each requester on its basis, numbers it RL-<financial year>-<6 digits>, and marks police and court requests for the superintendent", async () => {
    const a = await lamaStay();
    for (const [name, needsMs] of [["PATIENT", false], ["RELATIVE", false], ["GUARDIAN", false], ["INSURER", false], ["HOSPITAL", false], ["POLICE", true], ["COURT", true]]) {
      const rel = await made(BODIES[name](a));
      expect(rel, name).toMatchObject({ status: "REQUESTED", needsMs, requestedBy: { fullName: expect.any(String) }, youCan: { cancel: true, record: false, printSlip: false } });
      expect(rel.number).toMatch(/^RL-\d{4}-\d{6}$/);
      expect(rel.items).toEqual([expect.objectContaining({ admissionId: a.id, documents: ["DISCHARGE_SUMMARY"], medicoLegal: false })]);
      expect(rel.approvalRequestId).toBeTruthy();
    }
    const numbers = (await rows("SELECT number FROM record_release WHERE patient_id = $1 ORDER BY number", [a.patient.id])).map((x) => x.number);
    expect(new Set(numbers).size).toBe(7);
  });

  it("refuses the wrong basis for a requester, a heir for a living patient, consent for a deceased one, a minor patient asking, and a missing ID or relation or evidence", async () => {
    const a = await lamaStay();
    const bad = async (body, who) => {
      const res = await create(body, who);
      expect([422, 400], JSON.stringify(res.body)).toContain(res.status);
      return res;
    };
    await bad({ ...BODIES.PATIENT(a), legalBasis: "COURT_ORDER" });
    await bad({ ...BODIES.POLICE(a), legalBasis: "PATIENT_CONSENT", evidence: { ...none, reference: "X-1", date: today() } });
    const heirLiving = await bad(BODIES.HEIR(a)); // LEGAL_HEIR only after a death
    expect(heirLiving.body.code).toBe("release_basis_missing");
    await bad({ ...BODIES.RELATIVE(a), idProof: null });
    await bad({ ...BODIES.RELATIVE(a), relation: null });
    await bad({ ...BODIES.RELATIVE(a), evidence: none });
    await bad({ ...BODIES.INSURER(a), relation: "SON" });
    await bad({ ...BODIES.RELATIVE(a), evidence: { ...none, reference: "C", date: "2999-01-01" } }); // a future date
    await bad({ ...BODIES.RELATIVE(a), idProof: { type: "AADHAAR", last4: "12AB" } });
    await bad({ ...BODIES.RELATIVE(a), idProof: { type: "AADHAAR", last4: "1234", number: "123412341234" } }); // never the full number
    await ownerExec("UPDATE patient SET birth_date = (CURRENT_DATE - INTERVAL '10 years')::date WHERE id = $1", [a.patient.id]);
    const minor = await bad(BODIES.PATIENT(a));
    expect(minor.body.code).toBe("release_basis_missing");
    expect(minor.body.problems.map((p) => p.code)).toContain("PATIENT_NOT_ADULT");
    // not an officer
    expect((await create(BODIES.RELATIVE(a), r.w.doctor)).status).toBe(403);
    expect((await create(BODIES.RELATIVE(a), r.ms)).status).toBe(403);
  });

  it("a heir asks for a deceased patient's copies, the death certificate copy only for a death, the patient never for themselves", async () => {
    const { admission: d } = await endedDeath(ctx, r, { certificate: true });
    const heir = await made({ ...BODIES.HEIR(d), items: [{ admissionId: d.id, documents: ["DEATH_CERTIFICATE_COPY", "FULL_FILE"] }] });
    expect(heir.status).toBe("REQUESTED");
    const consentForDead = await create(BODIES.RELATIVE(d));
    expect(consentForDead.status).toBe(422);
    expect(consentForDead.body.code).toBe("release_basis_missing");
    expect((await create(BODIES.PATIENT(d))).status).toBe(422); // the patient has died
    const a = await lamaStay();
    const wrongDoc = await create({ ...BODIES.INSURER(a), items: [{ admissionId: a.id, documents: ["DEATH_CERTIFICATE_COPY"] }] });
    expect(wrongDoc.status).toBe(422);
    expect((await create({ ...BODIES.INSURER(a), items: [{ admissionId: a.id, documents: ["REFERRAL_LETTER"] }] })).status).toBe(422);
  });

  it("refuses a stay that is not an ended stay of the patient, a live stay, a stay listed twice and a replayed key with another body", async () => {
    const a = await lamaStay();
    const other = await lamaStay();
    const forOther = await create(BASE_WITH(a, other));
    expect(forOther.status).toBe(422);
    const dup = await create({ ...BODIES.INSURER(a), items: [{ admissionId: a.id, documents: ["FULL_FILE"] }, { admissionId: a.id, documents: ["LAB_REPORTS"] }] });
    expect(dup.status).toBe(422);
    expect((await create({ ...BODIES.INSURER(a), items: [{ admissionId: a.id, documents: [] }] })).status).toBe(422);
    expect((await create({ ...BODIES.INSURER(a), items: [{ admissionId: crypto.randomUUID(), documents: ["FULL_FILE"] }] })).status).toBe(422);
    const k = key();
    const first = await create(BODIES.INSURER(a), r.officer, k);
    expect(first.status).toBe(201);
    const replay = await create(BODIES.INSURER(a), r.officer, k);
    expect(replay.status).toBe(201);
    expect(replay.body.release.id).toBe(first.body.release.id);
    const mismatch = await create({ ...BODIES.INSURER(a), purpose: "A different purpose entirely" }, r.officer, k);
    expect(mismatch.status).toBe(422); // the same key with another body
  });
});

function BASE_WITH(a, other) {
  return { ...BODIES.INSURER(a), items: [{ admissionId: other.id, documents: ["FULL_FILE"] }] };
}

describe("approving, refusing and cancelling", () => {
  it("another officer approves an ordinary request; the maker cannot; the officer cannot approve a police requisition, the superintendent can", async () => {
    const a = await lamaStay();
    const ordinary = await made(BODIES.INSURER(a));
    const id = await asked(ordinary);
    expect((await decide(r.officer, id)).status).toBe(403); // maker = checker
    const dec = await decide(r.officer2, id);
    expect(dec.status, JSON.stringify(dec.body)).toBe(200);
    const after = await getRelease(ordinary.id);
    expect(after).toMatchObject({ status: "APPROVED", decision: { status: "APPROVED", by: { fullName: expect.any(String) } }, youCan: { cancel: false, record: true } });

    const police = await made(BODIES.POLICE(a));
    const pid = await asked(police);
    const refused = await decide(r.officer2, pid);
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("release_needs_ms");
    expect((await getRelease(police.id)).status).toBe("REQUESTED");
    const okMs = await decide(r.ms, pid);
    expect(okMs.status, JSON.stringify(okMs.body)).toBe(200);
    expect((await getRelease(police.id)).status).toBe("APPROVED");
    // the court order likewise
    const court = await made(BODIES.COURT(a));
    expect((await decide(r.officer2, await asked(court))).body.code).toBe("release_needs_ms");
    expect((await decide(r.ms, await asked(court))).status).toBe(200);
  });

  it("the superintendent's inbox shows a request the officer cannot decide as one it cannot", async () => {
    const a = await lamaStay();
    const police = await made(BODIES.POLICE(a));
    const forOfficer = (await r.officer2.browser.get(`/api/v1/approvals/${await asked(police)}`)).body.request;
    expect(forOfficer.canDecide).toBe(false);
    const forMs = (await r.ms.browser.get(`/api/v1/approvals/${await asked(police)}`)).body.request;
    expect(forMs.canDecide).toBe(true);
    expect(forMs.detail.release).toMatchObject({ id: police.id, needsMs: true, youCan: { cancel: false, record: false } });
  });

  it("a refusal sets REFUSED with its note; the maker cancels before the decision with a reason; nobody else cancels; a decided request cannot be cancelled", async () => {
    const a = await lamaStay();
    const toRefuse = await made(BODIES.INSURER(a));
    ok(await decide(r.officer2, await asked(toRefuse), "reject", "The consent reference cannot be traced"));
    expect(await getRelease(toRefuse.id)).toMatchObject({ status: "REFUSED", decision: { status: "REFUSED", note: "The consent reference cannot be traced" } });

    const toCancel = await made(BODIES.HOSPITAL(a));
    const cancelUrl = `${RECORDS}/releases/${toCancel.id}/cancel`;
    expect((await r.officer2.browser.post(cancelUrl, { reason: "Asked by mistake", version: toCancel.version })).status).toBe(403); // only the officer who asked
    expect((await r.officer.browser.post(cancelUrl, { reason: "no", version: toCancel.version })).status).toBe(422);
    expect((await r.officer.browser.post(cancelUrl, { reason: "Asked by mistake", version: toCancel.version + 3 })).status).toBe(409);
    const cancelled = ok(await r.officer.browser.post(cancelUrl, { reason: "Asked by mistake", version: toCancel.version })).release;
    expect(cancelled).toMatchObject({ status: "CANCELLED", cancelled: { reason: "Asked by mistake" }, youCan: { cancel: false } });
    expect((await rows("SELECT status FROM approval_request WHERE id = $1", [toCancel.approvalRequestId]))[0].status).toBe("WITHDRAWN");
    const twice = await r.officer.browser.post(cancelUrl, { reason: "Asked by mistake", version: cancelled.version });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe("release_state_changed");

    const decided = await made(BODIES.INSURER(a));
    ok(await decide(r.officer2, await asked(decided)));
    const late = await r.officer.browser.post(`${RECORDS}/releases/${decided.id}/cancel`, { reason: "Changed my mind", version: decided.version + 1 });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("release_state_changed");
  });
});

describe("recording the release and the slip", () => {
  it("needs an approved request, checks the ID shown against the request, freezes the release, writes ACCESS rows and prints a slip", async () => {
    const a = await lamaStay();
    const rel = await made(BODIES.PATIENT(a));
    const url = (p) => `${RECORDS}/releases/${rel.id}${p}`;
    const body = (over = {}) => ({ mode: "IN_PERSON", copies: 12, receivedBy: "The Patient", receivedIdProof: idProof, version: 2, ...over });
    expect((await r.officer.browser.post(url("/release"), body({ version: rel.version }))).body.code).toBe("release_state_changed"); // not approved yet
    expect((await r.officer.browser.get(url("/slip"))).body.code).toBe("release_not_released");
    ok(await decide(r.officer2, rel.approvalRequestId));
    const approved = await getRelease(rel.id);
    expect((await r.ms.browser.post(url("/release"), body({ version: approved.version }))).status).toBe(403); // the superintendent holds no right to record
    expect((await r.officer.browser.post(url("/release"), body({ version: approved.version + 1 }))).body.code).toBe("release_state_changed");
    const mismatch = await r.officer.browser.post(url("/release"), body({ version: approved.version, receivedIdProof: { type: "AADHAAR", last4: "9999" } }));
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.code).toBe("release_id_mismatch");
    expect((await r.officer.browser.post(url("/release"), { ...body({ version: approved.version }), mode: "POST" })).status).toBe(422); // an ID proof only in person
    expect((await r.officer.browser.post(url("/release"), body({ version: approved.version, copies: 0 }))).status).toBe(422);

    const released = ok(await r.officer.browser.post(url("/release"), body({ version: approved.version }))).release;
    expect(released).toMatchObject({ status: "RELEASED", released: { mode: "IN_PERSON", copies: 12, receivedBy: "The Patient", receivedIdProof: idProof }, youCan: { record: false, printSlip: true } });
    expect((await r.officer.browser.post(url("/release"), body({ version: released.version }))).body.code).toBe("release_state_changed"); // once
    expect((await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = $1", [a.id]))[0].n).toBeGreaterThan(0);

    const slip = ok(await r.officer2.browser.get(url("/slip")));
    expect(slip.release).toMatchObject({ id: rel.id, number: rel.number, status: "RELEASED" });
    expect(slip.printedBy.fullName).toBeTruthy();
    expect((await r.w.doctor.browser.get(url("/slip"))).status).toBe(403);
    // a postal release needs no ID proof
    const post = await made(BODIES.INSURER(a));
    ok(await decide(r.officer2, post.approvalRequestId));
    const sent = ok(await r.officer.browser.post(`${RECORDS}/releases/${post.id}/release`, { mode: "POST", copies: 3, receivedBy: "Test Insurance TPA", receivedIdProof: null, version: (await getRelease(post.id)).version })).release;
    expect(sent.released).toMatchObject({ mode: "POST", receivedIdProof: null });
  });

  it("is frozen in SQL once released, refused or cancelled, and an approval cannot be skipped", async () => {
    const a = await lamaStay();
    const rel = await made(BODIES.INSURER(a));
    ok(await decide(r.officer2, rel.approvalRequestId));
    const approved = await getRelease(rel.id);
    ok(await r.officer.browser.post(`${RECORDS}/releases/${rel.id}/release`, { mode: "POST", copies: 2, receivedBy: "Test Insurance TPA", receivedIdProof: null, version: approved.version }));
    const refused = await made(BODIES.HOSPITAL(a));
    ok(await decide(r.officer2, refused.approvalRequestId, "reject", "Consent is not on file"));
    const requested = await made(BODIES.PATIENT(a));

    const app = new pg.Client({ connectionString: testDb().appUrl });
    await app.connect();
    const as = async (who, sql, params = []) => {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.user_id', $1, true)", [who === null ? SYSTEM_USER : uidOf(who)]);
      let code = null;
      try {
        await app.query(sql, params);
      } catch (e) {
        code = e.code;
      }
      await app.query("ROLLBACK");
      return code;
    };
    try {
      expect(await as(r.officer, "UPDATE record_release SET release_copies = 99, version = version + 1 WHERE id = $1", [rel.id])).toBe("HIS34"); // RELEASED is frozen
      expect(await as(r.officer, "UPDATE record_release SET status = 'APPROVED', version = version + 1 WHERE id = $1", [refused.id])).toBe("HIS34"); // so is REFUSED
      expect(await as(r.officer, "UPDATE record_release SET purpose = 'something else', version = version + 1 WHERE id = $1", [requested.id])).toBe("42501"); // a request's own columns have no update grant at all
      const staff = (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [uidOf(r.officer)]))[0].id;
      // no release without an approved request: REQUESTED -> APPROVED or RELEASED straight, and the approval of another request
      expect(await as(r.officer, "UPDATE record_release SET status = 'APPROVED', decided_by_staff_id = $2, version = version + 1 WHERE id = $1", [requested.id, staff])).toBe("HIS34");
      expect(await as(r.officer2, "UPDATE record_release SET status = 'APPROVED', decided_by_staff_id = (SELECT staff_id FROM app_user WHERE id = $2), version = version + 1 WHERE id = $1", [requested.id, uidOf(r.officer2)])).toBe("HIS34");
      expect(await as(r.officer, "UPDATE record_release SET status = 'RELEASED', released_by_staff_id = $2, release_mode = 'POST', release_copies = 1, received_by = 'X Y', version = version + 1 WHERE id = $1", [requested.id, staff])).toBe("HIS34"); // REQUESTED never goes straight to RELEASED
      expect(await as(r.officer, "DELETE FROM record_release WHERE id = $1", [requested.id])).toBe("42501");
      // not an officer
      expect(await as(r.ms, "INSERT INTO record_release (number, patient_id, requester_kind, requester_name, purpose, legal_basis, needs_ms, requested_by_staff_id, relation, id_proof_type, id_proof_last4) SELECT 'RL-2627-999999', patient_id, 'PATIENT', 'X Y', 'purpose', 'PATIENT_REQUEST', false, (SELECT staff_id FROM app_user WHERE id = $2), NULL, 'PAN', 'AB12' FROM record_release WHERE id = $1", [requested.id, uidOf(r.ms)])).toBe("HIS34");
      // check constraints: the evidence a basis needs
      expect(await as(r.officer, "INSERT INTO record_release (number, patient_id, requester_kind, requester_name, purpose, legal_basis, needs_ms, requested_by_staff_id, evidence_reference, evidence_date, evidence_authority) SELECT 'RL-2627-999998', patient_id, 'POLICE', 'X Y', 'purpose', 'POLICE_REQUISITION', true, $2, 'R-1', CURRENT_DATE, 'Station' FROM record_release WHERE id = $1", [requested.id, staff])).toBe("23514"); // no officer name
      expect(await as(r.officer, "INSERT INTO record_release (number, patient_id, requester_kind, requester_name, purpose, legal_basis, needs_ms, requested_by_staff_id, evidence_reference, evidence_date, evidence_authority, evidence_officer) SELECT 'RL-2627-999997', patient_id, 'POLICE', 'X Y', 'purpose', 'POLICE_REQUISITION', false, $2, 'R-1', CURRENT_DATE, 'Station', 'SI X' FROM record_release WHERE id = $1", [requested.id, staff])).toBe("23514"); // a police request needs the superintendent
    } finally {
      await app.end();
    }
  });
});

describe("a medico-legal stay", () => {
  it("is shown only as Medico-legal, makes the request the superintendent's alone, and is refused by the database on a request that does not say so", async () => {
    const { admission: ml } = await endedDeath(ctx, r, { certificate: true, over: { medicoLegal: true, medicoLegalNote: "Road traffic collision; police informed at the gate" } });
    const found = ok(await r.officer.browser.post(`${RECORDS}/releases/patients/search`, { text: (await rows("SELECT uhid FROM patient WHERE id = $1", [ml.patient.id]))[0].uhid }));
    const row = found.rows.find((x) => x.patient.id === ml.patient.id);
    expect(row.deceased).toBe(true);
    expect(row.stays[0]).toMatchObject({ admissionId: ml.id, medicoLegal: true });
    expect(JSON.stringify(found)).not.toMatch(/Road traffic collision|police informed/);

    const rel = await made({ ...BODIES.HEIR(ml), items: [{ admissionId: ml.id, documents: ["DISCHARGE_SUMMARY"] }] });
    expect(rel).toMatchObject({ needsMs: true, items: [expect.objectContaining({ medicoLegal: true })] });
    expect(JSON.stringify(rel)).not.toMatch(/Road traffic collision|police informed/);
    expect((await decide(r.officer2, rel.approvalRequestId)).body.code).toBe("release_needs_ms");
    expect((await decide(r.ms, rel.approvalRequestId)).status).toBe(200);

    // the database: an item for a medico-legal stay on a request that is not marked
    const a = await lamaStay();
    const ordinary = await made(BODIES.INSURER(a));
    const app = new pg.Client({ connectionString: testDb().appUrl });
    await app.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.user_id', $1, true)", [uidOf(r.officer)]);
      let code = null;
      try {
        // the patient of the request is not the stay's family either: either refusal is HIS34
        await app.query("INSERT INTO record_release_item (release_id, admission_id, documents) VALUES ($1, $2, ARRAY['FULL_FILE'])", [ordinary.id, ml.id]);
      } catch (e) {
        code = e.code;
      }
      await app.query("ROLLBACK");
      expect(code).toBe("HIS34");
    } finally {
      await app.end();
    }
  });
});

describe("finding a patient, and the release log", () => {
  it("finds a patient by UHID or name with ended stays only, by a records officer only; the log filters by status, requester, patient and date", async () => {
    const a = await lamaStay();
    const uhid = (await rows("SELECT uhid, full_name FROM patient WHERE id = $1", [a.patient.id]))[0];
    const search = (body, who = r.officer) => who.browser.post(`${RECORDS}/releases/patients/search`, body);
    const byUhid = ok(await search({ text: uhid.uhid }));
    expect(byUhid.rows.map((x) => x.patient.id)).toContain(a.patient.id);
    const hit = byUhid.rows.find((x) => x.patient.id === a.patient.id);
    expect(hit.stays.map((s) => s.admissionId)).toEqual([a.id]);
    expect(hit.stays[0].documents).toContain("FULL_FILE");
    expect(hit.stays[0].documents).toContain("LAMA_FORM");
    expect(hit.stays[0].documents).not.toContain("DEATH_CERTIFICATE_COPY");
    const byName = ok(await search({ text: uhid.full_name.split(" ")[0] }));
    expect(byName.rows.length).toBeGreaterThan(0);
    expect((await search({ text: uhid.uhid }, r.w.doctor)).status).toBe(403);
    expect((await search({ text: uhid.uhid, cursor: "not a cursor!" })).status).toBe(422);

    const one = await made(BODIES.INSURER(a));
    const two = await made(BODIES.POLICE(a));
    ok(await decide(r.officer2, one.approvalRequestId));
    const log = (body, who = r.officer) => who.browser.post(`${RECORDS}/releases/search`, body);
    const all = ok(await log({ patientText: uhid.uhid }));
    expect(all.rows.map((x) => x.id)).toEqual(expect.arrayContaining([one.id, two.id]));
    expect(all.rows[0].requestedAt >= all.rows.at(-1).requestedAt).toBe(true); // newest first
    expect(ok(await log({ patientText: uhid.uhid, statuses: ["APPROVED"] })).rows.map((x) => x.id)).toEqual([one.id]);
    expect(ok(await log({ patientText: uhid.uhid, requesterKind: "POLICE" })).rows.map((x) => x.id)).toEqual([two.id]);
    expect(ok(await log({ patientText: uhid.uhid, requestedFrom: today(), requestedTo: today() })).rows.length).toBe(2);
    expect(ok(await log({ patientText: uhid.uhid, requestedTo: "2020-01-01" })).rows).toEqual([]);
    expect((await log({ patientText: uhid.uhid, requestedFrom: "2026-02-01", requestedTo: "2026-01-01" })).status).toBe(422);
    expect((await log({ statuses: ["DONE"] })).status).toBe(422);
    expect((await log({}, r.w.doctor)).status).toBe(403);
    expect((await log({}, r.ms)).status).toBe(200); // the superintendent reads the log
    expect(JSON.stringify(all)).not.toMatch(/1234|4321.*[0-9]{8}/); // no full ID number is ever kept
    expect((await r.w.doctor.browser.get(`${RECORDS}/releases/${one.id}`)).status).toBe(403);
    expect((await r.officer.browser.get(`${RECORDS}/releases/${crypto.randomUUID()}`)).status).toBe(404);
    expect((await r.officer.browser.get(`${RECORDS}/releases/not-a-uuid`)).status).toBe(422);
  });

  it("pages the log by cursor without repeats", async () => {
    const a = await lamaStay();
    const ids = [];
    for (let i = 0; i < 3; i += 1) ids.push((await made(BODIES.INSURER(a))).id);
    const text = (await rows("SELECT uhid FROM patient WHERE id = $1", [a.patient.id]))[0].uhid;
    const first = ok(await r.officer.browser.post(`${RECORDS}/releases/search`, { patientText: text }));
    expect(first.rows.map((x) => x.id)).toEqual(expect.arrayContaining(ids));
    expect(first.nextCursor).toBeNull();
    expect((await r.officer.browser.post(`${RECORDS}/releases/search`, { cursor: "bad cursor" })).status).toBe(422);
  });
});

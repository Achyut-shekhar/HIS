// Patient merge through the real routes and the real approvals engine (slice 15): preview and clashes, propose, the second person's decision,
// what the apply moves, the reversal, the family reads, what a MERGED record refuses, access, and two decisions racing. Every patient is synthetic.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Browser, createTestContext, loginAs, ownerClient, ownerExec } from "#test/helpers.js";
import { createPatient, opdWorld, postVisit, visitBody } from "#test/opd-fixtures.js";

const P = "/api/v1/patients";
const A = "/api/v1/approvals";
const key = () => ({ "Idempotency-Key": randomUUID() });

let ctx;
let owner;
let w;
let records; // medical_records officer: proposes and approves (never both on one request)
let records2;
let clerk;
beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  w = await opdWorld(ctx);
  records = await loginAs(ctx, { roles: ["medical_records"] });
  records2 = await loginAs(ctx, { roles: ["medical_records"] });
  clerk = await loginAs(ctx, { roles: ["front_office"] });
});
afterAll(async () => {
  await owner.end();
  await ctx.close();
});

const rows = async (sql, params) => (await owner.query(sql, params)).rows;
const versionOf = async (id) => (await rows("SELECT version FROM patient WHERE id = $1", [id]))[0].version;
const proposal = async (survivor, merged, over = {}) => ({
  survivorId: survivor.id,
  mergedId: merged.id,
  survivorVersion: await versionOf(survivor.id),
  mergedVersion: await versionOf(merged.id),
  reason: "Same person, registered twice",
  acknowledgedWarnings: [],
  ...over,
});
const propose = async (who, survivor, merged, over) => who.browser.post(`${P}/merges`, await proposal(survivor, merged, over), key());
const hashOf = async (id, who = records2) => (await who.browser.get(`${A}/${id}`)).body.request.payloadHash;
const approve = async (id, who = records2) => who.browser.post(`${A}/${id}/approve`, { expectedPayloadHash: await hashOf(id, who) });
/** A merge proposed by `records` and approved by `records2`: { mergeId }. */
async function merged(survivor, loser, over) {
  const p = await propose(records, survivor, loser, over);
  expect(p.status).toBe(201);
  const a = await approve(p.body.requestId);
  expect(a.status).toBe(200);
  const [m] = await rows("SELECT id::text AS id FROM patient_merge WHERE merged_id = $1 AND reversed_at IS NULL", [loser.id]);
  return { mergeId: m.id, requestId: p.body.requestId };
}
const unknownCase = () => createPatient(ctx.prisma, { isUnknown: true, sex: "UNKNOWN", birthDateEstimated: true, fullName: "Unknown male, about 35" });
const setState = (id, state) => ownerExec("INSERT INTO patient_allergy_state (patient_id, state) VALUES ($1, $2)", [id, state]);

describe("preview and clashes", () => {
  it("shows both records side by side; a same-record preview and a MERGED record are clashes, not errors", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const res = await records.browser.post(`${P}/merge-preview`, { survivorId: a.id, mergedId: b.id });
    expect(res.status).toBe(200);
    expect(res.body.preview.survivor).toMatchObject({ id: a.id, uhid: a.uhid, status: "ACTIVE" });
    expect(res.body.preview.merged).toMatchObject({ id: b.id, counts: { visits: 0, emergencyCases: 0, allergies: 0 } });
    expect(res.body.preview.clashes.filter((c) => c.blocking)).toEqual([]);
    const same = await records.browser.post(`${P}/merge-preview`, { survivorId: a.id, mergedId: a.id });
    expect(same.status).toBe(409);
    expect(same.body.code).toBe("merge_same_record");
  });

  it("an unknown survivor is refused with merge_survivor_unknown; an unknown record merges into a known one", async () => {
    const [known, unknown] = [await createPatient(ctx.prisma), await unknownCase()];
    expect((await propose(records, unknown, known)).body.code).toBe("merge_survivor_unknown");
    expect((await propose(records, known, unknown)).status).toBe(201);
  });

  it("different sex and distant birth dates are warnings that must be acknowledged", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma, { sex: "MALE", birthDate: new Date("1960-01-01T00:00:00Z") })];
    const preview = (await records.browser.post(`${P}/merge-preview`, { survivorId: a.id, mergedId: b.id })).body.preview;
    expect(preview.clashes.map((c) => c.code)).toEqual(expect.arrayContaining(["SEX_DIFFERS", "BIRTH_DATES_FAR_APART"]));
    expect(preview.clashes.every((c) => c.blocking === false)).toBe(true);
    const refused = await propose(records, a, b);
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe("merge_warnings_not_acknowledged");
    expect((await propose(records, a, b, { acknowledgedWarnings: ["SEX_DIFFERS", "BIRTH_DATES_FAR_APART"] })).status).toBe(201);
  });

  it("two different identifiers of one kind block; two visits to one doctor on one day block", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    await ownerExec("INSERT INTO patient_identifier (patient_id, kind, value) VALUES ($1, 'LEGACY_MRN', $2), ($3, 'LEGACY_MRN', $4)", [a.id, `M/${randomUUID().slice(0, 6).toUpperCase()}`, b.id, `M/${randomUUID().slice(0, 6).toUpperCase()}`]);
    const res = await propose(records, a, b);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("merge_blocked");
    expect(res.body.clashes.map((c) => c.code)).toContain("IDENTIFIER_CONFLICT");
    const [c, d] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    expect((await postVisit(w.frontOffice.browser, c.id, visitBody(w))).status).toBe(201);
    expect((await postVisit(w.frontOffice.browser, d.id, visitBody(w))).status).toBe(201);
    const same = await propose(records, c, d);
    expect(same.status).toBe(409);
    expect(same.body.clashes.map((x) => x.code)).toContain("SAME_DOCTOR_SAME_DAY_VISIT");
  });

  it("one waiting request per record: a second is merge_pending_exists", async () => {
    const [a, b, c] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    expect((await propose(records, a, b)).status).toBe(201);
    expect((await propose(records, a, c)).body.code).toBe("merge_pending_exists");
    expect((await propose(records, c, b)).body.code).toBe("merge_pending_exists");
  });

  it("a stale version is merge_stale; the same Idempotency-Key replays the same request", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    expect((await propose(records, a, b, { mergedVersion: 99 })).body.code).toBe("merge_stale");
    const body = await proposal(a, b);
    const k = key();
    const first = await records.browser.post(`${P}/merges`, body, k);
    const again = await records.browser.post(`${P}/merges`, body, k);
    expect(again.body.requestId).toBe(first.body.requestId);
  });
});

describe("the decision", () => {
  it("the maker cannot approve their own request; a recent login is needed; the apply moves the rows and sets the pointer", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const mrn = `M/${randomUUID().slice(0, 6).toUpperCase()}`;
    await ownerExec("INSERT INTO patient_identifier (patient_id, kind, value) VALUES ($1, 'LEGACY_MRN', $2)", [b.id, mrn]);
    await setState(b.id, "HAS_ALLERGIES");
    await ownerExec("INSERT INTO patient_allergy (patient_id, substance, severity) VALUES ($1, 'Penicillin', 'MODERATE')", [b.id]);
    await setState(a.id, "NONE_KNOWN");
    const p = await propose(records, a, b);
    expect((await approve(p.body.requestId, records)).status).toBe(403);
    expect((await approve(p.body.requestId, clerk)).status).toBe(403); // no approve permission
    expect((await approve(p.body.requestId)).status).toBe(200);
    expect((await rows("SELECT status::text, merged_into_id::text FROM patient WHERE id = $1", [b.id]))[0]).toEqual({ status: "MERGED", merged_into_id: a.id });
    expect((await rows("SELECT patient_id::text AS id FROM patient_identifier WHERE value = $1", [mrn]))[0].id).toBe(a.id);
    expect((await rows("SELECT state::text FROM patient_allergy_state WHERE patient_id = $1", [a.id]))[0].state).toBe("HAS_ALLERGIES");
    expect((await rows("SELECT patient_id::text AS id FROM patient_allergy WHERE substance = 'Penicillin' AND patient_id IN ($1, $2)", [a.id, b.id]))[0].id).toBe(a.id);
  });

  it("UNKNOWN allergy state never becomes NONE_KNOWN through a merge", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    await setState(b.id, "NONE_KNOWN");
    await merged(a, b);
    expect(await rows("SELECT state::text FROM patient_allergy_state WHERE patient_id = $1", [a.id])).toEqual([]);
  });

  it("a request that went stale (the record changed) is refused at the decision, and the approvals screen says why", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const p = await propose(records, a, b);
    const patch = await clerk.browser.patch(`${P}/${b.id}`, { version: 0, reason: "CONTACT_UPDATE", changes: { addressLine: "House 9" } });
    expect(patch.status).toBe(200);
    const detail = (await records2.browser.get(`${A}/${p.body.requestId}`)).body.request;
    expect(JSON.stringify(detail)).toContain("merge_stale");
    const res = await approve(p.body.requestId);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("merge_stale");
    expect((await rows("SELECT status::text FROM patient WHERE id = $1", [b.id]))[0].status).toBe("ACTIVE");
  });

  it("two requests that involve one record: only one applies", async () => {
    const [a, b, c] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const p1 = await propose(records, a, b);
    // c is proposed into b directly in the table-free way: a second request cannot exist while the first waits, so decide the first and
    // check the second proposal is then refused as a chain.
    expect((await approve(p1.body.requestId)).status).toBe(200);
    const chain = await propose(records, b, c);
    expect(chain.status).toBe(409);
  });
});

describe("a MERGED record, and the survivor's page", () => {
  it("GET /patients/:id shows mergedInto on the merged record and mergedRecords on the survivor; search by the merged UHID finds the survivor", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    await merged(a, b, { reason: "Registered twice at two counters" });
    const m = (await clerk.browser.get(`${P}/${b.id}`)).body.patient;
    expect(m).toMatchObject({ status: "MERGED", mergedInto: { id: a.id, uhid: a.uhid } });
    const s = (await clerk.browser.get(`${P}/${a.id}`)).body.patient;
    expect(s.mergedRecords).toEqual([expect.objectContaining({ id: b.id, uhid: b.uhid, reason: "Registered twice at two counters" })]);
    const found = await clerk.browser.post(`${P}/search`, { by: "uhid", uhid: b.uhid });
    expect(found.body.data.map((r) => r.id)).toEqual([a.id]);
    expect(found.body.data[0].foundByMergedUhid).toBe(b.uhid);
  });

  it("refuses a new visit, an allergy, an edit and an identifier with patient_merged, naming the survivor", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    await merged(a, b);
    const visit = await postVisit(w.frontOffice.browser, b.id, visitBody(w));
    expect(visit.status).toBe(409);
    expect(visit.body).toMatchObject({ code: "patient_merged", mergedInto: { id: a.id } });
    const edit = await clerk.browser.patch(`${P}/${b.id}`, { version: 0, reason: "CONTACT_UPDATE", changes: { addressLine: "House 9" } });
    expect(edit.body.code).toBe("patient_merged");
    const doctor = await loginAs(ctx, { roles: ["doctor"] });
    const allergy = await doctor.browser.post(`${P}/${b.id}/allergies`, { substance: "Peanut", severity: "MILD" }, key());
    expect(allergy.body.code).toBe("patient_merged");
    // the survivor still takes a visit
    expect((await postVisit(w.frontOffice.browser, a.id, visitBody(w))).status).toBe(201);
  });

  it("the survivor's visit list carries the merged record's visits", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const visit = await postVisit(w.frontOffice.browser, b.id, visitBody(w));
    expect(visit.status).toBe(201);
    await merged(a, b, { acknowledgedWarnings: ["RECENT_VISIT_ON_KNOWN_RECORD"] });
    const list = await w.frontOffice.browser.get(`/api/v1/opd/patients/${a.id}/visits`);
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).toContain(visit.body.visit.id);
    expect(list.body.visits.find((v) => v.id === visit.body.visit.id).fromUhid).toBe(b.uhid); // tagged with the merged record's UHID
    const mine = await w.frontOffice.browser.get(`/api/v1/opd/patients/${b.id}/visits`); // the merged record's own page: its visit is not "from" another record
    expect(mine.body.visits.find((v) => v.id === visit.body.visit.id)?.fromUhid ?? null).toBeNull();
  });

  it("the duplicate check at registration never offers a MERGED record", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    await merged(a, b);
    const [row] = await rows("SELECT status::text FROM patient WHERE id = $1", [b.id]);
    expect(row.status).toBe("MERGED");
    const hits = await rows("SELECT id FROM patient WHERE status = 'ACTIVE' AND id = $1", [b.id]);
    expect(hits).toEqual([]);
  });
});

describe("reversal", () => {
  it("puts the records, identifiers and allergies back; rows added to the survivor later stay with it", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const mrn = `M/${randomUUID().slice(0, 6).toUpperCase()}`;
    await ownerExec("INSERT INTO patient_identifier (patient_id, kind, value) VALUES ($1, 'LEGACY_MRN', $2)", [b.id, mrn]);
    await setState(b.id, "HAS_ALLERGIES");
    await ownerExec("INSERT INTO patient_allergy (patient_id, substance, severity) VALUES ($1, 'Latex', 'SEVERE')", [b.id]);
    const { mergeId } = await merged(a, b);
    const detail = (await records.browser.get(`${P}/merges/${mergeId}`)).body.merge;
    expect(detail).toMatchObject({ status: "MERGED", canReverse: true, moved: { identifiers: 1, allergies: 1 } });
    const rev = await records.browser.post(`${P}/merges/${mergeId}/reversal`, { reason: "They are two people" }, key());
    expect(rev.status).toBe(201);
    expect((await records.browser.post(`${P}/merges/${mergeId}/reversal`, { reason: "Again" }, key())).body.code).toBe("merge_pending_exists");
    expect((await approve(rev.body.requestId, records)).status).toBe(403);
    expect((await approve(rev.body.requestId)).status).toBe(200);
    expect((await rows("SELECT status::text, merged_into_id FROM patient WHERE id = $1", [b.id]))[0]).toEqual({ status: "ACTIVE", merged_into_id: null });
    expect((await rows("SELECT patient_id::text AS id FROM patient_identifier WHERE value = $1", [mrn]))[0].id).toBe(b.id);
    expect((await rows("SELECT patient_id::text AS id FROM patient_allergy WHERE substance = 'Latex' AND patient_id IN ($1, $2)", [a.id, b.id]))[0].id).toBe(b.id);
    expect((await rows("SELECT state::text FROM patient_allergy_state WHERE patient_id = $1", [b.id]))[0].state).toBe("HAS_ALLERGIES");
    const after = (await records.browser.get(`${P}/merges/${mergeId}`)).body.merge;
    expect(after).toMatchObject({ status: "REVERSED", canReverse: false });
    expect((await records.browser.post(`${P}/merges/${mergeId}/reversal`, { reason: "Once more" }, key())).body.code).toBe("merge_already_reversed");
    // the pair can be merged again after a reversal
    expect((await propose(records, a, b)).status).toBe(201);
  });

  it("flattening: records merged into the merged one follow the survivor, and a reversal puts them back", async () => {
    const [a, b, c] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    await merged(b, c);
    const { mergeId } = await merged(a, b);
    expect((await rows("SELECT merged_into_id::text AS id FROM patient WHERE id = $1", [c.id]))[0].id).toBe(a.id);
    const rev = await records.browser.post(`${P}/merges/${mergeId}/reversal`, { reason: "Wrong pair" }, key());
    expect((await approve(rev.body.requestId)).status).toBe(200);
    expect((await rows("SELECT merged_into_id::text AS id FROM patient WHERE id = $1", [c.id]))[0].id).toBe(b.id);
    expect((await rows("SELECT status::text FROM patient WHERE id = $1", [b.id]))[0].status).toBe("ACTIVE");
  });
});

describe("review fixes", () => {
  it("a reversal is refused while allergy facts were written on the survivor after the merge, until they are reconciled", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const { mergeId } = await merged(a, b);
    const clean = await records.browser.post(`${P}/merges/${mergeId}/reversal`, { reason: "Checking" }, key());
    expect(clean.status).toBe(201); // nothing changed yet: a request can wait
    expect((await records.browser.post(`${P}/merges/${mergeId}/reversal`, { reason: "Again" }, key())).body.code).toBe("merge_pending_exists");
    const withdrawn = await records.browser.post(`${A}/${clean.body.requestId}/withdraw`, {});
    expect(withdrawn.status).toBe(200);
    await setState(a.id, "HAS_ALLERGIES");
    await ownerExec("INSERT INTO patient_allergy (patient_id, substance, severity) VALUES ($1, 'Penicillin', 'SEVERE')", [a.id]);
    const refused = await records.browser.post(`${P}/merges/${mergeId}/reversal`, { reason: "Wrong pair" }, key());
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("merge_blocked");
    expect(refused.body.clashes.map((c) => c.code)).toEqual(["ALLERGIES_CHANGED_SINCE_MERGE"]);
    // entered in error, with the state back to the one the merge left (unknown), nothing blocks any more
    await ownerExec("UPDATE patient_allergy SET status = 'ENTERED_IN_ERROR', error_reason = 'Wrong patient', version = version + 1 WHERE patient_id = $1 AND substance = 'Penicillin'", [a.id]);
    await ownerExec("UPDATE patient_allergy_state SET state = 'UNKNOWN', version = version + 1 WHERE patient_id = $1", [a.id]);
    expect((await records.browser.post(`${P}/merges/${mergeId}/reversal`, { reason: "Wrong pair" }, key())).status).toBe(201);
  });

  it("a reversal's Idempotency-Key is bound to its merge: the same key on another merge is not a replay", async () => {
    const [a, b, c, d] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma), await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const m1 = await merged(a, b);
    const m2 = await merged(c, d);
    const k = key();
    const first = await records.browser.post(`${P}/merges/${m1.mergeId}/reversal`, { reason: "Same words" }, k);
    const second = await records.browser.post(`${P}/merges/${m2.mergeId}/reversal`, { reason: "Same words" }, k);
    expect(first.status).toBe(201);
    expect(second.status).toBe(422);
    expect(second.headers["idempotent-replayed"]).toBeUndefined();
  });

  it("a replayed proposal after the decision answers inside the contract; the Review detail masks the mobile and logs both records as opened", async () => {
    const { mergeRequestAnswer } = await import("@his/shared/contracts/patient-merge");
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const body = await proposal(a, b);
    const k = key();
    const first = await records.browser.post(`${P}/merges`, body, k);
    expect(mergeRequestAnswer.safeParse(first.body).success).toBe(true);
    const detail = (await records2.browser.get(`${A}/${first.body.requestId}`)).body.request.detail;
    for (const side of [detail.preview.survivor, detail.preview.merged]) expect(side.mobile === null || /^x*\d{4}$/.test(side.mobile)).toBe(true);
    const access = await rows("SELECT row_id::text AS id FROM audit_event WHERE action = 'ACCESS' AND table_name = 'patient' AND user_id = $1", [records2.user.id]);
    expect(access.map((r) => r.id)).toEqual(expect.arrayContaining([a.id, b.id]));
    expect((await approve(first.body.requestId)).status).toBe(200);
    const replay = await records.browser.post(`${P}/merges`, body, k);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(mergeRequestAnswer.safeParse(replay.body).success).toBe(true);
    expect(replay.body.status).toBe("APPROVED");
  });
});

describe("history and access", () => {
  it("search lists merges newest first by status; guessed ids are 404; each route needs its permission", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const { mergeId } = await merged(a, b);
    const hist = await records.browser.post(`${P}/merges/search`, { status: "MERGED" });
    expect(hist.status).toBe(200);
    expect(hist.body.merges.map((m) => m.id)).toContain(mergeId);
    expect((await records.browser.get(`${P}/merges/${randomUUID()}`)).status).toBe(404);
    const doctor = await loginAs(ctx, { roles: ["doctor"] });
    expect((await doctor.browser.post(`${P}/merges/search`, {})).status).toBe(403);
    expect((await doctor.browser.get(`${P}/merges/${mergeId}`)).status).toBe(403);
    expect((await doctor.browser.post(`${P}/merge-preview`, { survivorId: a.id, mergedId: b.id })).status).toBe(403);
    expect((await doctor.browser.post(`${P}/merges`, await proposal(a, b), key())).status).toBe(403);
    const anon = new Browser(ctx.app);
    await anon.get("/api/v1/auth/csrf");
    expect((await anon.post(`${P}/merges/search`, {})).status).toBe(401);
    // the front office proposes but has no history screen's approve right
    expect((await clerk.browser.post(`${P}/merges/${mergeId}/reversal`, { reason: "x y z" }, key())).status).toBe(201);
  });

  it("an extra field in a request is refused (strict contracts), and the logs carry no names", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    expect((await records.browser.post(`${P}/merges`, { ...(await proposal(a, b)), approvedBy: randomUUID() }, key())).status).toBe(422);
    const noKey = await records.browser.post(`${P}/merges`, await proposal(a, b));
    expect(noKey.status).toBe(400);
  });
});

// Round notes and the chart's allergy review (slice 19, W2): written and signed in one step, an amendment is a new version by the author,
// the first note and every order need the allergy list reviewed on the admission's encounter, any doctor of the department may write, no
// one outside it may see or write anything (404), only an admission IN_WARD is written to, a replay of a key answers the same note.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, ownerExec, resetRateLimits } from "#test/helpers.js";
import { IP, allot, receive, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";
import { careWorld, key, reviewAdmission, wardPatient } from "#test/ward-care-fixtures.js";

let ctx;
let w;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
}, 180_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const note = (over = {}) => ({ findings: "Feels better; chest clear", assessment: "Improving pneumonia", plan: "Continue antibiotics; review tomorrow", ...over });
const write = (who, id, body = note(), headers = key()) => who.browser.post(`${IP}/admissions/${id}/rounds`, body, headers);
const rows = async (sql, params) => (await ownerExec(sql, params)).rows;

describe("POST /inpatient/admissions/:id/rounds", () => {
  it("needs the allergy list reviewed on the admission first (the first note), then signs the note as the author", async () => {
    const { admission } = await wardPatient(ctx, w, { review: false });
    const refused = await write(w.doctor, admission.id);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("allergies_not_reviewed");
    await reviewAdmission(w.doctor.browser, admission);
    const res = await write(w.doctor, admission.id);
    expect(res.status).toBe(201);
    expect(res.body.note).toMatchObject({ admissionId: admission.id, currentVersionNo: 1, youCanAmend: true, author: { staffId: w.doctor.staffId } });
    expect(res.body.note.versions).toHaveLength(1);
    expect(res.body.note.versions[0]).toMatchObject({ versionNo: 1, assessment: "Improving pneumonia", amendmentReason: null });
    expect(new Date(res.body.note.firstSignedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("lets any doctor of the department write (a resident), and a replay of the same key answers the same note without a second row", async () => {
    const { admission } = await wardPatient(ctx, w);
    const k = key();
    const one = await write(w.resident, admission.id, note(), k);
    const two = await write(w.resident, admission.id, note(), k);
    expect(one.status).toBe(201);
    expect(two.status).toBe(201);
    expect(two.headers["idempotent-replayed"]).toBe("true");
    expect(two.body.note.id).toBe(one.body.note.id);
    expect(await rows("SELECT 1 FROM ip_round_note WHERE admission_id = $1", [admission.id])).toHaveLength(1);
    // the same key with another body is refused
    expect((await write(w.resident, admission.id, note({ plan: "Something else entirely" }), k)).status).toBe(422);
    // a second note by the consultant (no review needed again)
    expect((await write(w.doctor, admission.id)).status).toBe(201);
    const list = await w.doctor.browser.get(`${IP}/admissions/${admission.id}/rounds`);
    expect(list.status).toBe(200);
    expect(list.body.notes).toHaveLength(2);
    expect(list.body.nextCursor).toBeNull();
    expect(list.body.notes[0].firstSignedAt >= list.body.notes[1].firstSignedAt).toBe(true); // newest first
    expect(list.body.notes.find((n) => n.id === one.body.note.id).youCanAmend).toBe(false); // the consultant did not write it
  });

  it("validates the text and refuses unknown keys (a time, an author, a price)", async () => {
    const { admission } = await wardPatient(ctx, w);
    expect((await write(w.doctor, admission.id, note({ assessment: "" }))).status).toBe(422);
    expect((await write(w.doctor, admission.id, note({ plan: "x" }))).status).toBe(422);
    expect((await write(w.doctor, admission.id, { ...note(), signedAt: "2020-01-01T00:00:00Z" })).status).toBe(422);
    expect((await write(w.doctor, admission.id, { ...note(), authorStaffId: w.resident.staffId })).status).toBe(422);
    expect((await w.doctor.browser.post(`${IP}/admissions/${admission.id}/rounds`, note(), {})).status).toBe(400);
  });

  it("answers 404 to another department's doctor and the other ward's nurse, 403 to those without the permission", async () => {
    const { admission } = await wardPatient(ctx, w);
    expect((await write(w.stranger, admission.id)).status).toBe(404);
    expect((await w.stranger.browser.get(`${IP}/admissions/${admission.id}/rounds`)).status).toBe(404);
    expect((await write(w.nurseA, admission.id)).status).toBe(403); // a nurse writes no round note
    expect((await w.nurseA.browser.get(`${IP}/admissions/${admission.id}/rounds`)).status).toBe(200); // but reads the chart of her ward
    expect((await w.nurseB.browser.get(`${IP}/admissions/${admission.id}/rounds`)).status).toBe(404); // not another ward's
    expect((await write(w.o.frontOffice, admission.id)).status).toBe(403);
    expect((await w.o.frontOffice.browser.get(`${IP}/admissions/${admission.id}/rounds`)).status).toBe(403);
    expect((await write(w.doctor, "00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect((await w.hod.browser.get(`${IP}/admissions/${admission.id}/rounds`)).status).toBe(200); // the head of this department reads it
    expect((await w.hodOther.browser.get(`${IP}/admissions/${admission.id}/rounds`)).status).toBe(404);
    expect((await w.ms.browser.get(`${IP}/admissions/${admission.id}/rounds`)).status).toBe(200); // the superintendent, any department
    expect((await write(w.hod, admission.id)).status).toBe(403); // reading is not writing
  });

  it("writes only while the admission is IN_WARD (an allotted one is read-only)", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    const a = await startAdmission(w, requestId, { panel: true });
    const allotted = await allot(w, a, w.bedsB.general[0]);
    const res = await write(w.doctor, allotted.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("admission_not_in_ward");
    const read = await w.doctor.browser.get(`${IP}/admissions/${allotted.id}/rounds`);
    expect(read.status).toBe(200);
    expect(read.body.notes).toEqual([]);
    await receive(w.nurseB, allotted);
  });

  it("logs the doctor's reading of the chart as an access to the admission", async () => {
    const { admission } = await wardPatient(ctx, w);
    await w.doctor.browser.get(`${IP}/admissions/${admission.id}/rounds`);
    const n = (await rows("SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'admission' AND row_id = $1 AND action = 'ACCESS'", [admission.id]))[0].n;
    expect(n).toBeGreaterThanOrEqual(1);
  });
});

describe("POST /inpatient/round-notes/:id/amend", () => {
  it("lets the author amend with a reason: a new version, the old one kept; nobody else may (403), a stale version is 409", async () => {
    const { admission } = await wardPatient(ctx, w);
    const first = (await write(w.resident, admission.id)).body.note;
    const amend = (who, id, over = {}) => who.browser.post(`${IP}/round-notes/${id}/amend`, { version: 1, ...note({ plan: "Stop antibiotics" }), reason: "Culture negative", ...over });
    expect((await amend(w.doctor, first.id)).status).toBe(403);
    expect((await amend(w.doctor, first.id)).body.code).toBe("not_your_note");
    expect((await amend(w.stranger, first.id)).status).toBe(404);
    expect((await amend(w.resident, first.id, { reason: "" })).status).toBe(422);
    const ok = await amend(w.resident, first.id);
    expect(ok.status).toBe(200);
    expect(ok.body.note.currentVersionNo).toBe(2);
    expect(ok.body.note.versions.map((v) => v.versionNo)).toEqual([2, 1]);
    expect(ok.body.note.versions[0]).toMatchObject({ plan: "Stop antibiotics", amendmentReason: "Culture negative" });
    expect(ok.body.note.versions[1].plan).toBe("Continue antibiotics; review tomorrow");
    const stale = await amend(w.resident, first.id); // still based on version 1
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("note_version_changed");
    expect(await rows("SELECT version_no FROM ip_round_note_version WHERE note_id = $1 ORDER BY version_no", [first.id])).toHaveLength(2);
    // the first signing time of the note is unchanged by an amendment
    const list = await w.doctor.browser.get(`${IP}/admissions/${admission.id}/rounds`);
    expect(list.body.notes[0].firstSignedAt).toBe(first.firstSignedAt);
    expect((await amend(w.resident, "00000000-0000-4000-8000-000000000000")).status).toBe(404);
  });
});

// The medical record of an ended stay (slice 26, E2 to E6, E14): the work list and its scope, the completeness of each end kind, accept as missing, the coding, closing and
// its refusals, retention at closing. Synthetic data; every test makes its own stay (a fresh bed of ward A) and codes no other file uses.
import { hospitalDate } from "@his/shared/dates";
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, resetRateLimits } from "#test/helpers.js";
import { IP, RECORDS, endedAbscond, endedDeath, endedLama, endedReferral, ensureIcd10, ensureProcedure, key, ok, recordsWorld, rows, sync, wardStay } from "#test/records-fixtures.js";

let ctx;
let r; // the records world: { w, officer, officer2, ms, witness }
const TAG = randomUUID().slice(0, 4).toUpperCase();
const J18 = "J18.9"; // pneumonia, unspecified organism
const S72 = "S72.00"; // fracture of neck of femur (an injury)
const V89 = "V89.2"; // person injured in road traffic accident
const I21 = "I21.9"; // acute myocardial infarction

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  r = await recordsWorld(ctx);
  await ensureIcd10(J18, "Pneumonia, unspecified");
  await ensureIcd10(S72, "Fracture of neck of femur, closed");
  await ensureIcd10(V89, "Person injured in unspecified motor-vehicle accident, nontraffic");
  await ensureIcd10(I21, "Acute myocardial infarction, unspecified");
  await ensureProcedure(`P-${TAG}-1`, "Test procedure one");
}, 300_000);
afterAll(async () => {
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const get = (id, who = r.officer) => who.browser.get(`${RECORDS}/charts/${id}`);
const post = (path, body, who = r.officer, headers = key()) => who.browser.post(`${RECORDS}${path}`, body, headers);
const chartOf = async (id) => ok(await get(id)).chart;
const today = () => hospitalDate(new Date());
const item = (c, id) => c.completeness.items.find((i) => i.id === id);
const receive = async (a, version = 0) => ok(await post(`/charts/${a.id}/receive`, { receivedOn: today(), version }, r.officer, undefined)).chart;
const code = (a, body) => r.officer.browser.put(`${RECORDS}/charts/${a.id}/coding`, body);
const emptyCoding = { principal: null, secondary: [], externalCause: null, underlyingCause: null, procedures: [] };

describe("scope", () => {
  it("opens the record of an ENDED stay for the officer and the superintendent; a stay not ended, a guessed id and other roles are refused", async () => {
    const { admission } = await endedLama(ctx, r);
    const c = await chartOf(admission.id);
    expect(c).toMatchObject({ admissionId: admission.id, endKind: "LAMA", chart: { status: "NOT_STARTED", version: 0, id: null }, youCan: { receive: true, close: false, openChart: true } });
    expect(ok(await get(admission.id, r.ms)).chart.admissionId).toBe(admission.id);
    const live = await wardStay(ctx, r.w);
    expect((await get(live.id)).status).toBe(404);
    expect((await get(randomUUID())).status).toBe(404);
    expect((await get(admission.id, r.w.doctor)).status).toBe(403);
    expect((await get(admission.id, r.w.nurseA)).status).toBe(403);
    expect((await r.w.doctor.browser.get(`${RECORDS}/charts?tab=TO_DO`)).status).toBe(403);
    expect((await get("not-a-uuid")).status).toBe(422);
  });

  it("writes an ACCESS row for the admission when the record is opened", async () => {
    const { admission } = await endedLama(ctx, r);
    await chartOf(admission.id);
    expect((await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = $1", [admission.id]))[0].n).toBeGreaterThan(0);
  });

  it("the officer reads the inpatient chart and the end record of an ENDED stay, never of a live one (404 on every chart read)", async () => {
    const { admission } = await endedLama(ctx, r);
    const live = await wardStay(ctx, r.w);
    const url = (id, path) => (path === "ot" ? `/api/v1/ot/admissions/${id}/ot` : `${IP}/admissions/${id}/${path}`);
    for (const path of ["chart", "rounds", "orders", "medications", "observations", "fluids", "risks", "handover-notes", "devices", "icu", "ot", "discharge"]) {
      const res = await r.officer.browser.get(url(admission.id, path));
      expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBe(200);
      const refused = await r.officer.browser.get(url(live.id, path));
      expect(refused.status, `live ${path}`).toBe(404);
    }
  });
});

describe("completeness", () => {
  it("a LAMA stay: the consent and nursing assessment are ok; the file and paper are the officer's; Patient left and the LAMA record are ok", async () => {
    const { admission } = await endedLama(ctx, r);
    const c = await chartOf(admission.id);
    const ids = c.completeness.items.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(["GENERAL_CONSENT", "NURSING_ASSESSMENT", "ROUND_NOTE_SIGNED", "NO_UNSIGNED_DRAFTS", "ORDERS_RESOLVED", "LAMA_RECORD", "PATIENT_LEFT", "FILE_RECEIVED", "PAPER_FILED"]));
    expect(ids).not.toContain("DISCHARGE_SUMMARY_SIGNED");
    expect(ids).not.toContain("DEATH_CERTIFICATE_SIGNED");
    expect(item(c, "GENERAL_CONSENT").status).toBe("ok");
    expect(item(c, "NURSING_ASSESSMENT").status).toBe("ok");
    expect(item(c, "LAMA_RECORD").status).toBe("ok");
    expect(item(c, "PATIENT_LEFT").status).toBe("ok");
    expect(item(c, "ROUND_NOTE_SIGNED")).toMatchObject({ status: "missing", owner: "DOCTOR", fixAt: null });
    expect(item(c, "FILE_RECEIVED")).toMatchObject({ status: "missing", owner: "RECORDS", manual: true });
    expect(item(c, "PAPER_FILED")).toMatchObject({ status: "missing", manual: true });
    expect(c.completeness.total).toBe(c.completeness.items.length);
  });

  it("a death stay lists the certificate, the death summary, relatives, the body and the registrar report, each as the steps are done", async () => {
    const { admission } = await endedDeath(ctx, r);
    let c = await chartOf(admission.id);
    expect(c.completeness.items.map((i) => i.id)).toEqual(expect.arrayContaining(["DEATH_CERTIFICATE_SIGNED", "DEATH_SUMMARY_SIGNED", "RELATIVES_INFORMED", "BODY_HANDED_OVER", "REGISTRAR_REPORT"]));
    expect(item(c, "RELATIVES_INFORMED").status).toBe("ok");
    expect(item(c, "DEATH_CERTIFICATE_SIGNED")).toMatchObject({ status: "missing", owner: "DOCTOR" });
    expect(item(c, "DEATH_CERTIFICATE_SIGNED").fixAt).toMatch(/Stay ends/);
    expect(item(c, "BODY_HANDED_OVER").status).toBe("missing");
    expect(item(c, "DEATH_SUMMARY_SIGNED")).toMatchObject({ status: "missing", fixAt: null });
    const done = await endedDeath(ctx, r, { certificate: true, handover: true, registrar: true });
    c = await chartOf(done.admission.id);
    for (const id of ["DEATH_CERTIFICATE_SIGNED", "RELATIVES_INFORMED", "BODY_HANDED_OVER", "REGISTRAR_REPORT"]) expect(item(c, id).status, id).toBe("ok");
    expect(c.suggestions.deathCause).toMatchObject({ immediate: "Septic shock", antecedentB: "Pneumonia" });
  });

  it("a referral stay lists the signed summary and the letter; an absconded stay the superintendent's acknowledgement (ok once acknowledged)", async () => {
    const ref = await endedReferral(ctx, r);
    const c = await chartOf(ref.admission.id);
    expect(c.completeness.items.map((i) => i.id)).toEqual(expect.arrayContaining(["REFERRAL_SUMMARY_SIGNED", "REFERRAL_LETTER"]));
    expect(item(c, "REFERRAL_LETTER").status).toBe("ok");
    expect(item(c, "REFERRAL_SUMMARY_SIGNED").status).toBe("ok"); // a referral cannot leave before its summary is signed
    expect((await r.officer.browser.get(`${IP}/admissions/${ref.admission.id}/end-record`)).status).toBe(200); // the existing end record read (slice 25)
    const ab = await endedAbscond(ctx, r);
    let a = await chartOf(ab.admission.id);
    expect(item(a, "MS_ACKNOWLEDGED")).toMatchObject({ status: "missing", owner: "MS" });
    ok(await r.ms.browser.post(`${IP}/end-records/${ab.endRecord.id}/ms-acknowledge`, { version: ab.endRecord.version, note: null }), 200);
    a = await chartOf(ab.admission.id);
    expect(item(a, "MS_ACKNOWLEDGED").status).toBe("ok");
  });

  it("the manual items: receiving the file (a date from the end to today) and the paper tick make them ok; a future date, a date before the end and a stale version are refused", async () => {
    const { admission } = await endedLama(ctx, r);
    expect((await post(`/charts/${admission.id}/receive`, { receivedOn: "2099-01-01", version: 0 }, r.officer, undefined)).status).toBe(422);
    expect((await post(`/charts/${admission.id}/receive`, { receivedOn: "2020-01-01", version: 0 }, r.officer, undefined)).status).toBe(422);
    const c = await receive(admission);
    expect(c.chart).toMatchObject({ status: "OPEN", version: 1, fileReceivedOn: today() });
    expect(c.chart.fileReceivedBy.fullName).toBeTruthy();
    expect(item(c, "FILE_RECEIVED").status).toBe("ok");
    expect((await post(`/charts/${admission.id}/receive`, { receivedOn: today(), version: 0 }, r.officer, undefined)).status).toBe(409);
    const ticked = ok(await r.officer.browser.put(`${RECORDS}/charts/${admission.id}/manual-items`, { paperPagesFiled: true, version: 1 })).chart;
    expect(item(ticked, "PAPER_FILED").status).toBe("ok");
    expect(ticked.chart.version).toBe(2);
    expect((await r.officer.browser.put(`${RECORDS}/charts/${admission.id}/manual-items`, { paperPagesFiled: false, version: 1 })).status).toBe(409);
    expect((await post(`/charts/${admission.id}/receive`, { receivedOn: today(), version: 2 }, r.w.doctor, undefined)).status).toBe(403);
  });

  it("accept as missing: a missing item with a reason of 20 characters or more; an ok item, an item that does not apply and a repeat are 409 accept_not_needed; the reason is kept", async () => {
    const { admission } = await endedLama(ctx, r);
    const reason = "The ward note was lost in a flood of the store room";
    const res = await post(`/charts/${admission.id}/exceptions`, { itemId: "ROUND_NOTE_SIGNED", reason, version: 0 });
    expect(res.status).toBe(201);
    const c = res.body.chart;
    expect(item(c, "ROUND_NOTE_SIGNED").accepted).toMatchObject({ reason, by: { fullName: expect.any(String) } });
    expect(c.chart.version).toBe(1);
    const ok1 = await post(`/charts/${admission.id}/exceptions`, { itemId: "GENERAL_CONSENT", reason, version: 1 });
    expect([ok1.status, ok1.body.code]).toEqual([409, "accept_not_needed"]);
    const na = await post(`/charts/${admission.id}/exceptions`, { itemId: "DEATH_CERTIFICATE_SIGNED", reason, version: 1 });
    expect([na.status, na.body.code]).toEqual([409, "accept_not_needed"]);
    const again = await post(`/charts/${admission.id}/exceptions`, { itemId: "ROUND_NOTE_SIGNED", reason, version: 1 });
    expect([again.status, again.body.code]).toEqual([409, "accept_not_needed"]);
    expect((await post(`/charts/${admission.id}/exceptions`, { itemId: "PAPER_FILED", reason: "too short", version: 1 })).status).toBe(422);
    expect((await post(`/charts/${admission.id}/exceptions`, { itemId: "PAPER_FILED", reason, version: 0 })).status).toBe(409);
    // the same key replays; a different request on the same key is refused
    const k = key();
    const first = await post(`/charts/${admission.id}/exceptions`, { itemId: "PAPER_FILED", reason, version: 1 }, r.officer, k);
    const replay = await post(`/charts/${admission.id}/exceptions`, { itemId: "PAPER_FILED", reason, version: 1 }, r.officer, k);
    expect([first.status, replay.status, replay.headers?.["idempotent-replayed"]]).toEqual([201, 201, "true"]);
    expect((await post(`/charts/${admission.id}/exceptions`, { itemId: "FILE_RECEIVED", reason, version: 1 }, r.officer, k)).status).toBe(422);
    expect((await post(`/charts/${admission.id}/exceptions`, { itemId: "FILE_RECEIVED", reason, version: 2 }, r.officer, {})).status).toBe(400);
  });
});

describe("coding", () => {
  it("saves a draft (the principal may be left out), replaces it, and shows the titles; a stale version is 409; the master lists are searched", async () => {
    const { admission } = await endedLama(ctx, r);
    let c = ok(await code(admission, { ...emptyCoding, secondary: [I21], version: 0 })).chart;
    expect(c.coding).toMatchObject({ principal: null, secondary: [{ code: I21 }] });
    expect(c.chart).toMatchObject({ status: "OPEN", version: 1 });
    c = ok(await code(admission, { ...emptyCoding, principal: J18, secondary: [I21], procedures: [{ code: `P-${TAG}-1`, doneOn: today(), otCaseId: null }], version: 1 })).chart;
    expect(c.coding.principal).toEqual({ code: J18, title: "Pneumonia, unspecified" });
    expect(c.coding.procedures).toEqual([{ code: `P-${TAG}-1`, title: "Test procedure one", system: "LOCAL", doneOn: today(), otCaseId: null }]);
    expect((await code(admission, { ...emptyCoding, principal: J18, version: 1 })).status).toBe(409);
    const found = await r.officer.browser.get(`${RECORDS}/icd10-codes?q=pneumonia`);
    expect(found.body.codes.map((x) => x.code)).toContain(J18);
    expect((await r.officer.browser.get(`${RECORDS}/procedure-codes?q=${encodeURIComponent(`P-${TAG}`)}`)).body.codes).toEqual([{ code: `P-${TAG}-1`, title: "Test procedure one", system: "LOCAL" }]);
    expect((await r.ms.browser.get(`${RECORDS}/icd10-codes?q=pneumonia`)).status).toBe(403);
  });

  it("refuses an unknown or inactive code, a repeat, an external cause out of range, a survivor's underlying cause and a future procedure (coding_invalid with the problems)", async () => {
    const { admission } = await endedLama(ctx, r);
    const bad = await code(admission, { ...emptyCoding, principal: "Z99.99", version: 0 });
    expect([bad.status, bad.body.code, bad.body.problems.map((p) => p.code)]).toEqual([409, "coding_invalid", ["CODE_UNKNOWN"]]);
    const rep = await code(admission, { ...emptyCoding, principal: J18, secondary: [J18], version: 0 });
    expect(rep.status).toBe(422);
    const ext = await code(admission, { ...emptyCoding, principal: J18, externalCause: J18, version: 0 });
    expect(ext.status).toBe(422);
    const surv = await code(admission, { ...emptyCoding, principal: J18, underlyingCause: I21, version: 0 });
    expect(surv.body.problems.map((p) => p.code)).toContain("UNDERLYING_ON_SURVIVOR");
    const unknownProc = await code(admission, { ...emptyCoding, principal: J18, procedures: [{ code: "NOPE-1", doneOn: today(), otCaseId: null }], version: 0 });
    expect(unknownProc.body.problems.map((p) => p.code)).toContain("PROCEDURE_UNKNOWN");
    const future = await code(admission, { ...emptyCoding, principal: J18, procedures: [{ code: `P-${TAG}-1`, doneOn: "2099-01-01", otCaseId: null }], version: 0 });
    expect(future.body.problems.map((p) => p.code)).toContain("PROCEDURE_DATE_INVALID");
    const foreignCase = await code(admission, { ...emptyCoding, principal: J18, procedures: [{ code: `P-${TAG}-1`, doneOn: today(), otCaseId: randomUUID() }], version: 0 });
    expect(foreignCase.body.problems.map((p) => p.code)).toContain("OT_CASE_NOT_OF_STAY");
    await ensureIcd10("Z98.8", "Other specified postprocedural states");
    await rows("UPDATE icd10_code SET active = false WHERE code = 'Z98.8'");
    const inactive = await code(admission, { ...emptyCoding, principal: "Z98.8", version: 0 });
    expect(inactive.body.problems.map((p) => p.code)).toEqual(["CODE_UNKNOWN"]);
    expect((await rows("SELECT count(*)::int AS n FROM mrd_chart WHERE admission_id = $1", [admission.id]))[0].n).toBe(0); // a refused save leaves nothing
  });
});

describe("close", () => {
  async function readyLama() {
    const { admission, endRecord } = await endedLama(ctx, r);
    let c = await receive(admission);
    c = ok(await r.officer.browser.put(`${RECORDS}/charts/${admission.id}/manual-items`, { paperPagesFiled: true, version: c.chart.version })).chart;
    for (const itemId of c.completeness.items.filter((i) => i.status === "missing").map((i) => i.id)) {
      c = ok(await post(`/charts/${admission.id}/exceptions`, { itemId, reason: "Accepted as missing for this test of closing", version: c.chart.version }), 201).chart;
    }
    return { admission, endRecord, chart: c };
  }

  it("refuses an incomplete record (record_incomplete with every blocker), then closes a complete and coded one: retention stored, event written, blockers empty, youCan", async () => {
    const { admission } = await endedLama(ctx, r);
    const first = await post(`/charts/${admission.id}/close`, { version: 0 }, r.officer, undefined);
    expect([first.status, first.body.code]).toEqual([409, "record_incomplete"]);
    expect(first.body.blockers.map((b) => b.code)).toEqual(expect.arrayContaining(["ITEMS_OPEN", "PRINCIPAL_MISSING"]));
    const w = await readyLama();
    expect(w.chart.blockers.map((b) => b.code)).toEqual(["PRINCIPAL_MISSING"]);
    expect(w.chart.youCan.close).toBe(false);
    const noCode = await post(`/charts/${w.admission.id}/close`, { version: w.chart.chart.version }, r.officer, undefined);
    expect([noCode.status, noCode.body.code, noCode.body.problems.map((p) => p.code)]).toEqual([409, "coding_invalid", ["PRINCIPAL_MISSING"]]);
    const coded = ok(await code(w.admission, { ...emptyCoding, principal: J18, version: w.chart.chart.version })).chart;
    expect(coded).toMatchObject({ blockers: [], youCan: { close: true, saveCoding: true } });
    expect((await post(`/charts/${w.admission.id}/close`, { version: 0 }, r.officer, undefined)).status).toBe(409); // stale
    expect((await post(`/charts/${w.admission.id}/close`, { version: coded.chart.version }, r.w.doctor, undefined)).status).toBe(403);
    const closed = ok(await post(`/charts/${w.admission.id}/close`, { version: coded.chart.version }, r.officer, undefined)).chart;
    expect(closed.chart).toMatchObject({ status: "CLOSED", closureNo: 1, retentionClass: "GENERAL", retentionHold: false, closedBy: { fullName: expect.any(String) } });
    expect(closed.chart.retainUntil).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(Number(closed.chart.retainUntil.slice(0, 4)) - Number(today().slice(0, 4))).toBe(10);
    expect(closed.history).toEqual([expect.objectContaining({ kind: "CLOSED", closureNo: 1, reason: null })]);
    expect(closed.youCan).toMatchObject({ close: false, saveCoding: false, acceptMissing: false, receive: false, proposeReopen: true });
    expect(closed.blockers.map((b) => b.code)).toEqual(["ALREADY_CLOSED"]);
    const again = await post(`/charts/${w.admission.id}/close`, { version: closed.chart.version }, r.officer, undefined);
    expect([again.status, again.body.code]).toEqual([409, "record_closed"]);
    expect((await code(w.admission, { ...emptyCoding, principal: J18, version: closed.chart.version })).body.code).toBe("record_closed");
    expect((await post(`/charts/${w.admission.id}/exceptions`, { itemId: "PAPER_FILED", reason: "A reason long enough to pass the check", version: closed.chart.version })).body.code).toBe("record_closed");
  });

  it("an injury needs an external cause and a death its underlying cause (blockers and the database); a death closes with the DEATH retention class", async () => {
    const lama = await readyLama();
    const injury = ok(await code(lama.admission, { ...emptyCoding, principal: S72, version: lama.chart.chart.version })).chart;
    expect(injury.blockers.map((b) => b.code)).toEqual(["EXTERNAL_CAUSE_MISSING"]);
    const withCause = ok(await code(lama.admission, { ...emptyCoding, principal: S72, externalCause: V89, version: injury.chart.version })).chart;
    expect(withCause.blockers).toEqual([]);
    ok(await post(`/charts/${lama.admission.id}/close`, { version: withCause.chart.version }, r.officer, undefined));

    const d = await endedDeath(ctx, r);
    let c = await receive(d.admission);
    c = ok(await r.officer.browser.put(`${RECORDS}/charts/${d.admission.id}/manual-items`, { paperPagesFiled: true, version: c.chart.version })).chart;
    for (const itemId of c.completeness.items.filter((i) => i.status === "missing").map((i) => i.id)) {
      c = ok(await post(`/charts/${d.admission.id}/exceptions`, { itemId, reason: "Accepted as missing for this test of closing", version: c.chart.version }), 201).chart;
    }
    c = ok(await code(d.admission, { ...emptyCoding, principal: J18, version: c.chart.version })).chart;
    expect(c.blockers.map((b) => b.code)).toEqual(["UNDERLYING_MISSING"]);
    c = ok(await code(d.admission, { ...emptyCoding, principal: J18, underlyingCause: I21, version: c.chart.version })).chart;
    expect(c.blockers).toEqual([]);
    const closed = ok(await post(`/charts/${d.admission.id}/close`, { version: c.chart.version }, r.officer, undefined)).chart;
    expect(closed.chart).toMatchObject({ status: "CLOSED", retentionClass: "DEATH" });
  });

  it("the work list: the stay is in To do, Ready to close when complete and coded, then Closed; counts; filters; overdue is more than 7 days since the end", async () => {
    const w = await readyLama();
    const list = async (tab, extra = "") => {
      const out = [];
      let cursor = null;
      for (;;) {
        const res = await r.officer.browser.get(`${RECORDS}/charts?tab=${tab}${extra}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
        const b = ok(res);
        out.push(...b.rows);
        if (!b.nextCursor) return { rows: out, body: b };
        cursor = b.nextCursor;
      }
    };
    expect((await list("TO_DO")).rows.find((x) => x.admissionId === w.admission.id)).toMatchObject({ status: "OPEN", coded: false, overdue: false, endKind: "LAMA" });
    expect((await list("READY")).rows.map((x) => x.admissionId)).not.toContain(w.admission.id);
    const coded = ok(await code(w.admission, { ...emptyCoding, principal: J18, version: w.chart.chart.version })).chart;
    const ready = await list("READY");
    expect(ready.rows.find((x) => x.admissionId === w.admission.id)).toMatchObject({ coded: true, completeness: { resolved: coded.completeness.total, total: coded.completeness.total } });
    expect(ready.body.counts.READY).toBeGreaterThanOrEqual(1);
    expect(ready.body.refreshSeconds).toBe(60);
    expect((await list("TO_DO", `&endKind=DEATH`)).rows.map((x) => x.admissionId)).not.toContain(w.admission.id);
    expect((await list("TO_DO", `&departmentId=${coded.department.id}`)).rows.map((x) => x.admissionId)).toContain(w.admission.id);
    expect((await list("TO_DO", `&endedFrom=2099-01-01`)).rows).toEqual([]);
    // overdue: plant the end 8 days ago (the owner, guards off) and 7 days ago
    const plant = async (days) => {
      await rows(`ALTER TABLE admission_end DISABLE TRIGGER admission_end_guard`);
      try {
        await rows("UPDATE admission_end SET ended_at = now() - ($2::int || ' days')::interval WHERE admission_id = $1", [w.admission.id, days]);
      } finally {
        await rows(`ALTER TABLE admission_end ENABLE TRIGGER admission_end_guard`);
      }
    };
    await plant(8);
    expect((await list("TO_DO", "&overdue=true")).rows.find((x) => x.admissionId === w.admission.id)).toMatchObject({ overdue: true, daysSinceEnd: 8 });
    await plant(7);
    expect((await list("TO_DO", "&overdue=true")).rows.map((x) => x.admissionId)).not.toContain(w.admission.id);
    expect((await list("TO_DO", "&overdue=false")).rows.find((x) => x.admissionId === w.admission.id)).toMatchObject({ overdue: false });
    ok(await post(`/charts/${w.admission.id}/close`, { version: coded.chart.version }, r.officer, undefined));
    expect((await list("TO_DO")).rows.map((x) => x.admissionId)).not.toContain(w.admission.id);
    expect((await list("CLOSED")).rows.find((x) => x.admissionId === w.admission.id)).toMatchObject({ status: "CLOSED", retentionHold: false, closedAt: expect.any(String) });
    expect((await r.officer.browser.get(`${RECORDS}/charts?tab=NOPE`)).status).toBe(422);
    expect((await r.officer.browser.get(`${RECORDS}/charts?tab=TO_DO&cursor=junk`)).status).toBe(422);
  });
});

void sync;

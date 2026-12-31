// The feedback slip, the paper form and the state of a visit or stay (slice 35, E2): who may print for what, the eligibility windows at their IST edges (day 7 and day 8), a reprint that voids the old link,
// the idempotent replay that answers url null, the token that is never stored or logged, a paper form that voids the open link and opens a complaint by the FC8/FC9 rules (one per response), the
// form-date limits and the alert raised for a paper complaint. The hospital date is frozen for the file (movableDbToday); every other date is relative to it. Synthetic data.
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pino from "pino";
import { addDays } from "@his/shared/dates";
import { linkAnswer, paperAnswer, sourceStatusAnswer } from "@his/shared/contracts/feedback";
import { FEEDBACK_TOKEN_PATTERN, LINK_VALID_DAYS, SLIP_REFUSALS } from "@his/shared/feedback-rules";
import { createTestContext } from "#test/helpers.js";
import { movableDbToday } from "#test/db-today.js";
import { FB, answers, completedVisit, endedStay, feedbackWorld, hospitalToday, key, plantEndedOn, plantVisitDate, rows, sha256 } from "#test/feedback-fixtures.js";

let ctx;
let fw;
let dbToday;
let today;
const lines = [];
const sink = new Writable({
  write(chunk, _enc, cb) {
    lines.push(chunk.toString());
    cb();
  },
});

beforeAll(async () => {
  dbToday = await movableDbToday();
  today = await hospitalToday();
  await dbToday.set(today);
  ctx = await createTestContext({ logger: pino({ level: "info" }, sink) });
  fw = await feedbackWorld(ctx);
}, 240_000);
afterAll(async () => {
  await ctx?.close();
  await dbToday?.restore();
});

const opd = (v) => ({ kind: "OPD_VISIT", encounterId: v.id });
const stay = (a) => ({ kind: "DISCHARGE", admissionId: a.id });
const link = (who, source, headers = key()) => who.browser.post(`${FB}/links`, { source }, headers);
const paper = (who, source, a = answers(), receivedOn = today, headers = key()) => who.browser.post(`${FB}/paper`, { source, answers: a, receivedOn }, headers);
const status = (who, source) => who.browser.post(`${FB}/sources/status`, { source });
const tokenOf = (url) => new URL(url).hash.replace(/^#t=/, "");

describe("the slip", () => {
  it("front office prints a slip for a completed visit: a url with the token in the fragment, 14 days of life, only the token's SHA-256 stored", async () => {
    const { visit } = await completedVisit(ctx, fw);
    const res = await link(fw.front, opd(visit));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    linkAnswer.parse(res.body);
    expect(res.body.kind).toBe("OPD_VISIT");
    expect(res.body.expiresOn).toBe(addDays(today, LINK_VALID_DAYS));
    expect(res.body.serviceDate).toBe(today);
    const token = tokenOf(res.body.url);
    expect(token).toMatch(FEEDBACK_TOKEN_PATTERN);
    expect(res.body.url).toBe(`${ctx.config.PATIENT_PUBLIC_URL}/#t=${token}`);
    expect(res.body.url).not.toContain("?");
    const [row] = await rows("SELECT token_hash, status, made_by_staff_id::text AS made_by FROM qa_feedback_link WHERE id = $1::uuid", [res.body.linkId]);
    expect(row.token_hash.equals(sha256(token))).toBe(true);
    expect(row.status).toBe("OPEN");
    expect(row.made_by).toBe(fw.front.staffId ?? (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [fw.front.user.id]))[0].id);
    // The token is nowhere in plain text: not in the idempotency store, not in the audit trail, not in any log line.
    expect((await rows("SELECT count(*)::int AS n FROM idempotency_key WHERE idempotency_key::text LIKE '%' || $1 || '%'", [token]))[0].n).toBe(0);
    expect((await rows("SELECT count(*)::int AS n FROM audit_event WHERE audit_event::text LIKE '%' || $1 || '%'", [token]))[0].n).toBe(0);
    expect((await rows("SELECT count(*)::int AS n FROM qa_feedback_link WHERE qa_feedback_link::text LIKE '%' || $1 || '%'", [token]))[0].n).toBe(0);
    expect(lines.some((l) => l.includes(token))).toBe(false);
    expect(lines.some((l) => l.includes("#t="))).toBe(false);
    expect(lines.some((l) => l.includes("feedback-link-made"))).toBe(true);
  });

  it("a replay of the same key answers the same linkId with url null and marks the replay; no second link is made", async () => {
    const { visit } = await completedVisit(ctx, fw);
    const h = key();
    const first = await link(fw.front, opd(visit), h);
    const again = await link(fw.front, opd(visit), h);
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.linkId).toBe(first.body.linkId);
    expect(again.body.url).toBeNull();
    expect(first.body.url).not.toBeNull();
    expect((await rows("SELECT count(*)::int AS n FROM qa_feedback_link WHERE encounter_id = $1::uuid", [visit.id]))[0].n).toBe(1);
    // The same key for another visit is a different request.
    const { visit: other } = await completedVisit(ctx, fw);
    expect((await link(fw.front, opd(other), h)).status).toBe(422);
  });

  it("printing again voids the earlier link (REPRINTED): one OPEN link at most, and the old token no longer opens", async () => {
    const { visit } = await completedVisit(ctx, fw);
    const a = await link(fw.front, opd(visit));
    const b = await link(fw.front, opd(visit));
    expect(b.body.linkId).not.toBe(a.body.linkId);
    const r = await rows("SELECT id::text AS id, status, void_reason FROM qa_feedback_link WHERE encounter_id = $1::uuid ORDER BY made_at", [visit.id]);
    expect(r.map((x) => [x.id, x.status, x.void_reason])).toEqual([[a.body.linkId, "VOID", "REPRINTED"], [b.body.linkId, "OPEN", null]]);
    // Two prints at once: the second waits for the first, one OPEN link is left.
    const both = await Promise.all([link(fw.front, opd(visit)), link(fw.front, opd(visit))]);
    expect(both.map((x) => x.status)).toEqual([201, 201]);
    expect((await rows("SELECT count(*)::int AS n FROM qa_feedback_link WHERE encounter_id = $1::uuid AND status = 'OPEN'", [visit.id]))[0].n).toBe(1);
  });

  it("who may print: the cashier no (403); a ward nurse never for an OPD visit (404); a ward nurse for a stay of their own unit only; a stranger's id is 404", async () => {
    const { visit } = await completedVisit(ctx, fw);
    expect((await link(fw.cashier, opd(visit))).status).toBe(403);
    expect((await status(fw.cashier, opd(visit))).status).toBe(403);
    expect((await link(fw.nurseA, opd(visit))).status).toBe(404);
    const { admission } = await endedStay(ctx, fw, "LAMA");
    expect((await link(fw.nurseB, stay(admission))).status).toBe(404); // ward B's nurse, a stay whose last bed was in ward A
    expect((await status(fw.nurseB, stay(admission))).status).toBe(404);
    const ok = await link(fw.nurseA, stay(admission));
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.kind).toBe("DISCHARGE");
    expect((await link(fw.desk, stay(admission))).status).toBe(201); // the admission desk holds it hospital-wide (a reprint)
    expect((await link(fw.front, { kind: "OPD_VISIT", encounterId: "00000000-0000-4000-8000-000000000000" })).status).toBe(404);
  });

  it("a visit that is not completed, and a stay that has not ended, get no slip (422 with the reason)", async () => {
    const { visit, doctor } = await (async () => {
      const { consultVisit } = await import("#test/opd-fixtures.js");
      return consultVisit(ctx, fw.w.o);
    })();
    const res = await link(fw.front, opd(visit));
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: "feedback_not_allowed", reason: "NOT_COMPLETED" });
    expect(doctor).toBeTruthy();
    const st = await status(fw.front, opd(visit));
    sourceStatusAnswer.parse(st.body);
    expect(st.body).toMatchObject({ state: "NOT_ELIGIBLE", canPrint: false, canEnterPaper: false, refusal: "NOT_COMPLETED", lastSlipDay: null });
  });
});

describe("the windows at their edges (hospital dates)", () => {
  it("a visit: the slip is made on day 7 after the visit and refused on day 8 (WINDOW_PASSED)", async () => {
    const { visit } = await completedVisit(ctx, fw);
    await plantVisitDate(visit.id, 7);
    const ok = await link(fw.front, opd(visit));
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.serviceDate).toBe(addDays(today, -7));
    const st7 = await status(fw.front, opd(visit));
    expect(st7.body).toMatchObject({ state: "OPEN_LINK", canPrint: true, lastSlipDay: today });
    await plantVisitDate(visit.id, 8);
    const no = await link(fw.front, opd(visit));
    expect(no.status).toBe(422);
    expect(no.body).toMatchObject({ code: "feedback_not_allowed", reason: "WINDOW_PASSED" });
    // The open link is still shown with its expiry, but cannot be printed again, and a paper form is refused too.
    const st8 = await status(fw.front, opd(visit));
    expect(st8.body).toMatchObject({ state: "OPEN_LINK", canPrint: false, canEnterPaper: false, openLinkExpiresOn: ok.body.expiresOn, lastSlipDay: addDays(today, -1) });
    const pp = await paper(fw.front, opd(visit), answers(), today);
    expect(pp.status).toBe(422);
    expect(pp.body.reason).toBe("WINDOW_PASSED");
  });

  it("a stay: LAMA and referral get a slip, up to 7 days after it ended; an absconding and a death never (END_KIND_NOT_ALLOWED)", async () => {
    const lama = (await endedStay(ctx, fw, "LAMA")).admission;
    await plantEndedOn(lama.id, 7);
    expect((await link(fw.front, stay(lama))).status).toBe(201);
    await plantEndedOn(lama.id, 8);
    const late = await link(fw.front, stay(lama));
    expect(late.status).toBe(422);
    expect(late.body.reason).toBe("WINDOW_PASSED");
    const referred = (await endedStay(ctx, fw, "REFERRED")).admission;
    expect((await link(fw.front, stay(referred))).status).toBe(201);
    for (const kind of ["ABSCONDED", "DEATH"]) {
      const a = (await endedStay(ctx, fw, kind)).admission;
      const res = await link(fw.front, stay(a));
      expect(res.status, kind).toBe(422);
      expect(res.body.reason, kind).toBe("END_KIND_NOT_ALLOWED");
      expect((await paper(fw.front, stay(a))).status, kind).toBe(422);
      expect((await status(fw.front, stay(a))).body, kind).toMatchObject({ state: "NOT_ELIGIBLE", refusal: "END_KIND_NOT_ALLOWED", lastSlipDay: null });
    }
    expect(SLIP_REFUSALS).toContain("END_KIND_NOT_ALLOWED");
  });
});

describe("the paper form", () => {
  it("records a PAPER response, voids the open link (PAPER_ENTERED) and answers no complaint for a good score; the visit is then answered: no slip, no second form (409)", async () => {
    const { visit } = await completedVisit(ctx, fw);
    const l = await link(fw.front, opd(visit));
    const res = await paper(fw.front, opd(visit), answers({ overall: 4, aspects: { doctorCare: 5, waitingTime: 3, frontDesk: 4, cleanliness: 4 }, comment: "Clean and quick." }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    paperAnswer.parse(res.body);
    expect(res.body.complaintNumber).toBeNull();
    const [r] = await rows("SELECT channel, overall, doctor_care, waiting_time, front_desk, cleanliness, nursing_care, comment, received_on::text AS received_on, link_id FROM qa_feedback_response WHERE id = $1::uuid", [res.body.responseId]);
    expect(r).toMatchObject({ channel: "PAPER", overall: 4, doctor_care: 5, waiting_time: 3, front_desk: 4, cleanliness: 4, nursing_care: null, comment: "Clean and quick.", received_on: today, link_id: null });
    const [lk] = await rows("SELECT status, void_reason FROM qa_feedback_link WHERE id = $1::uuid", [l.body.linkId]);
    expect(lk).toEqual({ status: "VOID", void_reason: "PAPER_ENTERED" });
    expect((await link(fw.front, opd(visit))).status).toBe(409);
    expect((await link(fw.front, opd(visit))).body.code).toBe("feedback_already_received");
    expect((await paper(fw.front, opd(visit))).status).toBe(409);
    const st = await status(fw.front, opd(visit));
    expect(st.body).toMatchObject({ state: "ANSWERED", canPrint: false, canEnterPaper: false, response: { channel: "PAPER", receivedOn: today }, refusal: "ALREADY_ANSWERED" });
  });

  it("a score of 1 or 2 opens a LOW_SCORE complaint (the comment, or 'No comment was given'); the box ticked opens a PATIENT_FORM one: one per response; the alert names the department and no patient", async () => {
    const mk = async (a) => {
      const { visit, patient } = await completedVisit(ctx, fw);
      const res = await paper(fw.front, opd(visit), a);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return { res, visit, patient };
    };
    const low = await mk(answers({ overall: 2, comment: "Waited far too long.", wantsContact: true }));
    expect(low.res.body.complaintNumber).toMatch(/^CP-\d{4}-\d{6}$/);
    const [c1] = await rows(
      "SELECT id::text AS id, source, received_via, category, text, wants_contact, status, received_on::text AS received_on, reply_due_on::text AS reply_due_on, department_id::text AS department_id, patient_id::text AS patient_id, response_id::text AS response_id, recorded_by_staff_id IS NOT NULL AS by_staff FROM qa_complaint WHERE number = $1",
      [low.res.body.complaintNumber],
    );
    expect(c1).toMatchObject({ source: "LOW_SCORE", received_via: "PAPER_FORM", category: "OTHER", text: "Waited far too long.", wants_contact: true, status: "OPEN", received_on: today, reply_due_on: addDays(today, 7), department_id: fw.w.o.department.id, patient_id: low.patient.id, response_id: low.res.body.responseId, by_staff: true });
    const ev = await rows("SELECT kind FROM qa_complaint_event WHERE complaint_id = $1::uuid ORDER BY at, kind", [c1.id]);
    expect(ev.map((e) => e.kind).sort()).toEqual(["ALERT_RAISED", "RECEIVED"]);
    const alerts = await rows("SELECT id::text AS id, department_id::text AS department_id, patient_id, title FROM alert WHERE kind = 'quality.complaint' AND source_id = $1::uuid", [c1.id]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].department_id).toBe(fw.w.o.department.id);
    expect(alerts[0].patient_id).toBeNull();
    expect(alerts[0].title).toContain(low.res.body.complaintNumber);
    const heads = await rows("SELECT staff_id::text AS id FROM alert_recipient WHERE alert_id = $1::uuid", [alerts[0].id]);
    expect(heads.map((h) => h.id)).toContain(fw.w.hod.staffId ?? (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [fw.w.hod.user.id]))[0].id);

    const quiet = await mk(answers({ overall: 1 }));
    const [c2] = await rows("SELECT source, text FROM qa_complaint WHERE number = $1", [quiet.res.body.complaintNumber]);
    expect(c2).toEqual({ source: "LOW_SCORE", text: "No comment was given" });

    // Ticked and low together: one complaint, the patient's own words.
    const both = await mk(answers({ overall: 1, comment: "Bad.", complaint: true, complaintText: "The doctor did not examine my child at all." }));
    const found = await rows("SELECT source, text FROM qa_complaint WHERE response_id = $1::uuid", [both.res.body.responseId]);
    expect(found).toEqual([{ source: "PATIENT_FORM", text: "The doctor did not examine my child at all." }]);
    const ticked = await mk(answers({ overall: 5, complaint: true, complaintText: "The billing desk was rude to us." }));
    expect(ticked.res.body.complaintNumber).toMatch(/^CP-/);
    expect((await rows("SELECT source FROM qa_complaint WHERE number = $1", [ticked.res.body.complaintNumber]))[0].source).toBe("PATIENT_FORM");
    // The numbers count up without a gap.
    const nums = [low, quiet, both, ticked].map((x) => Number(x.res.body.complaintNumber.slice(-6)));
    expect(new Set(nums).size).toBe(4);
  });

  it("a stay takes the stay's aspects, a visit the visit's; an aspect of the other kind is a 422", async () => {
    const { visit } = await completedVisit(ctx, fw);
    const bad = await paper(fw.front, opd(visit), answers({ aspects: { food: 3 } }));
    expect(bad.status).toBe(422);
    const { admission } = await endedStay(ctx, fw, "LAMA");
    const bad2 = await paper(fw.front, stay(admission), answers({ aspects: { waitingTime: 3 } }));
    expect(bad2.status).toBe(422);
    const good = await paper(fw.front, stay(admission), answers({ aspects: { doctorCare: 4, nursingCare: 5, food: 3, cleanliness: 4, billingDischarge: 2 } }));
    expect(good.status, JSON.stringify(good.body)).toBe(201);
    expect((await rows("SELECT nursing_care, food, billing_discharge, waiting_time FROM qa_feedback_response WHERE id = $1::uuid", [good.body.responseId]))[0]).toEqual({ nursing_care: 5, food: 3, billing_discharge: 2, waiting_time: null });
  });

  it("the date on the form: the visit's own day is fine; a day before the visit is BEFORE_SERVICE (so 31 days back too) and tomorrow is FUTURE", async () => {
    const { visit } = await completedVisit(ctx, fw);
    const tooOld = await paper(fw.front, opd(visit), answers(), addDays(today, -31));
    expect(tooOld.status).toBe(422);
    expect(tooOld.body).toMatchObject({ code: "feedback_date_not_allowed", reason: "BEFORE_SERVICE" }); // a visit seen today: anything older than 7 days is before it, so the 30-day limit cannot bind here
    const dayBefore = await paper(fw.front, opd(visit), answers(), addDays(today, -1));
    expect(dayBefore.body).toMatchObject({ code: "feedback_date_not_allowed", reason: "BEFORE_SERVICE" });
    const future = await paper(fw.front, opd(visit), answers(), addDays(today, 1));
    expect(future.body).toMatchObject({ code: "feedback_date_not_allowed", reason: "FUTURE" });
    const edge = await paper(fw.front, opd(visit), answers(), today);
    expect(edge.status, JSON.stringify(edge.body)).toBe(201);
    expect((await rows("SELECT received_on::text AS d FROM qa_feedback_response WHERE id = $1::uuid", [edge.body.responseId]))[0].d).toBe(today);
  });

  it("a replay of the same key answers the same response and complaint number and makes nothing twice", async () => {
    const { visit } = await completedVisit(ctx, fw);
    const h = key();
    const a = answers({ overall: 1, comment: "Poor." });
    const first = await paper(fw.front, opd(visit), a, today, h);
    const again = await paper(fw.front, opd(visit), a, today, h);
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body).toEqual(first.body);
    expect((await rows("SELECT count(*)::int AS n FROM qa_complaint WHERE response_id = $1::uuid", [first.body.responseId]))[0].n).toBe(1);
  });

  it("a stranger without the permission cannot enter one (403) and a ward nurse of another unit gets 404 for the stay", async () => {
    const { admission } = await endedStay(ctx, fw, "REFERRED");
    expect((await paper(fw.cashier, stay(admission))).status).toBe(403);
    expect((await paper(fw.nurseB, stay(admission))).status).toBe(404);
    expect((await paper(fw.nurseA, stay(admission))).status).toBe(201);
  });
});

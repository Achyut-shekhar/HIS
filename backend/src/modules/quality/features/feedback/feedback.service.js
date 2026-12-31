// The feedback slip, the paper form and the state of a visit or stay (slice 35, E2). Shapes: shared/src/contracts/feedback.js (the header lists the routes). The refusals come from the shared rules
// (slipRefusal, paperDateProblem, complaintFromAnswers), checked here first; the database (HIS43) refuses the same as a backstop. The hospital date every rule here uses is the DATABASE's (dbToday): the guards
// judge the slip window, the link's life and the form date by it, so the service never disagrees with them. A visit or stay outside the caller's reach is 404 (never 403).
// The token: 32 random bytes (base64url), shown once in the answer's url, never stored (only its SHA-256), never logged, never in an idempotency row (a replay answers url null).
// Lock order (a creating request): the idempotency key, then the source's named lock, then the source's OPEN link FOR UPDATE; the patient page's his_feedback_submit takes the link alone, so no cycle.
import { createHash, randomBytes } from "node:crypto";
import { ALERT_KINDS } from "@his/shared/alert-rules";
import { addDays, financialYearLabel } from "@his/shared/dates";
import { FEEDBACK_TOKEN_BYTES, LINK_VALID_DAYS, complaintFromAnswers, paperDateProblem, replyDueOn, slipLastDay, slipRefusal } from "@his/shared/feedback-rules";
import { PROBLEM } from "@his/shared/problems";
import { raiseAlert } from "#platform/alerts/index.js";
import { withTx } from "#platform/db/tx.js";
import { lockByName } from "#platform/db/locks.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/series.js";
import * as repo from "./feedback.repo.js";

export const SLIP_PERMISSION = "quality.feedback.slip";
export const LINK_SCOPE = "quality.feedback_link";
export const PAPER_SCOPE = "quality.feedback_paper";
export const COMPLAINT_NUMBER_SERIES = "quality.complaint";

const notFound = () => problems.notFound();
const notAllowed = (reason) => new HttpProblem(422, PROBLEM.FEEDBACK_NOT_ALLOWED, "No feedback slip or paper form can be made for this visit or stay", { reason });
const alreadyReceived = () => new HttpProblem(409, PROBLEM.FEEDBACK_ALREADY_RECEIVED, "This visit or stay has been answered already");

/** The staff id of the session; 403 no_staff_record when the login has none (the staff id is never taken from a request). */
function ownStaffId(caller) {
  if (!caller.staffId) throw new HttpProblem(403, PROBLEM.NO_STAFF_RECORD, "This login is not linked to a staff record");
  return caller.staffId;
}

/**
 * The source row the caller may use under quality.feedback.slip, or null (404): an OPD visit needs the permission hospital-wide; a stay needs it hospital-wide or for the unit of the stay's last bed.
 */
async function reach(db, caller, source) {
  const scope = caller.perms?.get(SLIP_PERMISSION);
  if (!scope) return null;
  const src = await repo.findSource(db, source);
  if (!src) return null;
  if (scope.all === true) return src;
  if (src.kind === "DISCHARGE" && src.unitId && scope.units.has(src.unitId)) return src;
  return null;
}

/** The shape slipRefusal reads. */
const ruleSource = (src) =>
  src.kind === "OPD_VISIT"
    ? { kind: "OPD_VISIT", status: src.status, serviceDate: src.serviceDate }
    : { kind: "DISCHARGE", status: src.status, endKind: src.endKind, endedOn: src.endedOn };
const serviceDateOf = (src) => (src.kind === "OPD_VISIT" ? src.serviceDate : src.endedOn);

/**
 * The eligibility of a source for a slip or a paper form, as the errors the routes answer: 422 feedback_not_allowed { reason } from the shared rule, then 409 feedback_already_received when the
 * source has a response. (The shared rule's ALREADY_ANSWERED is the status route's word; here an answered source is the 409 the contract names.)
 */
async function requireEligible(tx, src, today) {
  const refusal = slipRefusal(ruleSource(src), { today, answered: false });
  if (refusal !== null) throw notAllowed(refusal);
  if (await repo.responseOf(tx, src)) throw alreadyReceived();
}

const urlOf = (config, token) => `${config.PATIENT_PUBLIC_URL}/#t=${token}`;
const sha256 = (token) => createHash("sha256").update(token, "utf8").digest();

/**
 * POST /quality/feedback/links (Idempotency-Key) [quality.feedback.slip] -> { replayed, status: 201, link: { linkId, url, expiresOn, departmentName, serviceDate, kind } }.
 * Voids the source's OPEN link (REPRINTED) and makes a new one. A replay of the same key answers the same linkId with url null.
 */
export async function makeLink({ prisma, ctx, caller, idem, body, config }) {
  const staffId = ownStaffId(caller);
  let token = null;
  const out = await withTx(prisma, ctx, async (tx) => {
    const done = await idempotent(tx, idem, async () => {
      await repo.lockTimeout(tx);
      const key = body.source.kind === "OPD_VISIT" ? body.source.encounterId : body.source.admissionId;
      await lockByName(tx, `quality.feedback:${key}`);
      const src = await reach(tx, caller, body.source);
      if (!src) throw notFound();
      const today = await repo.dbToday(tx);
      await requireEligible(tx, src, today);
      const open = await repo.openLinkOf(tx, src, { lock: true });
      if (open) await repo.voidLink(tx, open.id, "REPRINTED");
      token = randomBytes(FEEDBACK_TOKEN_BYTES).toString("base64url");
      const id = await repo.insertLink(tx, { tokenHash: sha256(token), src, expiresOn: addDays(today, LINK_VALID_DAYS), madeByStaffId: staffId });
      return { status: 201, resourceId: id };
    });
    const view = await repo.linkView(tx, done.resourceId);
    return { replayed: done.replayed, status: done.status, view };
  });
  return {
    replayed: out.replayed,
    status: out.status,
    link: { linkId: out.view.id, url: out.replayed || token === null ? null : urlOf(config, token), expiresOn: out.view.expiresOn, departmentName: out.view.departmentName, serviceDate: out.view.serviceDate, kind: out.view.kind },
  };
}

/**
 * POST /quality/feedback/paper (Idempotency-Key) [quality.feedback.slip] -> { replayed, status: 201, paper: { responseId, complaintNumber } }. Records a PAPER response, voids an OPEN link
 * (PAPER_ENTERED), and opens a complaint by FC8/FC9 (the number, the timeline, and the alert raised in this transaction). The complaint is received on the day the form is entered (the date on the
 * form is the response's received date): its reply is due 7 days after that.
 */
export async function enterPaper({ prisma, ctx, caller, idem, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const done = await idempotent(tx, idem, async () => {
      await repo.lockTimeout(tx);
      const key = body.source.kind === "OPD_VISIT" ? body.source.encounterId : body.source.admissionId;
      await lockByName(tx, `quality.feedback:${key}`);
      const src = await reach(tx, caller, body.source);
      if (!src) throw notFound();
      const today = await repo.dbToday(tx);
      await requireEligible(tx, src, today);
      const dateProblem = paperDateProblem(today, body.receivedOn, serviceDateOf(src));
      if (dateProblem !== null) throw new HttpProblem(422, PROBLEM.FEEDBACK_DATE_NOT_ALLOWED, "The date on the form is not allowed", { reason: dateProblem });
      const open = await repo.openLinkOf(tx, src, { lock: true });
      if (open) await repo.voidLink(tx, open.id, "PAPER_ENTERED");
      const responseId = await repo.insertPaperResponse(tx, { src, answers: body.answers, receivedOn: body.receivedOn });
      const opened = complaintFromAnswers(body.answers, "PAPER");
      if (opened !== null) {
        // The counter is taken after the other writes of the request (its row lock is held to commit).
        const label = financialYearLabel(today);
        const n = await nextInSeries(tx, { series: COMPLAINT_NUMBER_SERIES, period: label });
        const number = `CP-${label}-${String(n).padStart(6, "0")}`;
        const complaintId = await repo.insertPaperComplaint(tx, {
          number,
          source: opened.source,
          text: opened.text,
          src,
          responseId,
          wantsContact: body.answers.wantsContact === true,
          receivedOn: today,
          replyDueOn: replyDueOn(today),
          recordedByStaffId: staffId,
        });
        await repo.insertComplaintEvent(tx, { complaintId, kind: "RECEIVED", byStaffId: staffId });
        // No patient in the alert: it names the complaint and its department only.
        await raiseAlert(tx, { kind: "quality.complaint", sourceKind: ALERT_KINDS["quality.complaint"].sourceKind, sourceId: complaintId, title: `Complaint ${number} for ${src.departmentName}`.slice(0, 200), departmentId: src.departmentId, now });
        await repo.insertComplaintEvent(tx, { complaintId, kind: "ALERT_RAISED", byStaffId: staffId });
      }
      return { status: 201, resourceId: responseId };
    });
    return { replayed: done.replayed, status: done.status, paper: { responseId: done.resourceId, complaintNumber: await repo.complaintNumberOf(tx, done.resourceId) } };
  });
}

/**
 * POST /quality/feedback/sources/status [quality.feedback.slip] -> the state of a visit or stay (sourceStatusAnswer): ANSWERED, then NOT_ELIGIBLE, then OPEN_LINK, then ELIGIBLE. An OPEN_LINK whose
 * source is past the slip window still shows its expiry but cannot be printed again (canPrint false).
 */
export async function sourceStatus({ prisma, caller, body }) {
  const src = await reach(prisma, caller, body.source);
  if (!src) throw notFound();
  const today = await repo.dbToday(prisma);
  const response = await repo.responseOf(prisma, src);
  const refusal = slipRefusal(ruleSource(src), { today, answered: response !== null });
  const base = { kind: src.kind, canPrint: false, canEnterPaper: false, openLinkExpiresOn: null, response: null, refusal: null };
  const serviceDate = serviceDateOf(src);
  const eligibleKind = src.kind === "OPD_VISIT" ? src.status === "COMPLETED" : src.status === "ENDED" && ["DISCHARGED", "LAMA", "REFERRED"].includes(src.endKind);
  const lastSlipDay = eligibleKind && serviceDate ? slipLastDay(serviceDate) : null;
  if (response) return { ...base, state: "ANSWERED", response: { channel: response.channel, receivedOn: response.receivedOn }, refusal: "ALREADY_ANSWERED", lastSlipDay };
  const open = await repo.openLinkOf(prisma, src);
  if (refusal === "WINDOW_PASSED" && open) return { ...base, state: "OPEN_LINK", openLinkExpiresOn: open.expiresOn, lastSlipDay };
  if (refusal !== null) return { ...base, state: "NOT_ELIGIBLE", refusal, lastSlipDay };
  if (open) return { ...base, state: "OPEN_LINK", canPrint: true, canEnterPaper: true, openLinkExpiresOn: open.expiresOn, lastSlipDay };
  return { ...base, state: "ELIGIBLE", canPrint: true, canEnterPaper: true, lastSlipDay };
}

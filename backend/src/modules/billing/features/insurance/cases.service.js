// The insurance case of an admission (slice 27, E4 and E6, the manual tracker of cashless insurance, BI1): the case page, the list, eligibility, the steps, the close and the
// pre-authorisation form. The server opens and cancels cases (the admission's trigger and the payer change); a request never does. Every step is an append-only event the
// database orders (HIS35); this service checks first so the screen gets a plain problem.
//
// Lock order (every writer): the Idempotency-Key, the admission FOR UPDATE, its encounter FOR UPDATE, the case FOR UPDATE, then the bill rows. A step that sends documents
// also writes a record_release row through the records module, in the same transaction, so a refused step leaves no release behind.
import { hospitalDate } from "@his/shared/dates";
import {
  DOCUMENT_STEPS,
  EVENT_KIND_LABELS,
  POLICY_EXPIRED_WARNING,
  allowedSteps,
  closable,
  eligibilityEditable,
  stepAllowed,
  stepDateProblem,
  stepTimeProblem,
  STEP_TIME_PROBLEM_TEXT,
} from "@his/shared/insurance-rules";
import { PROBLEM } from "@his/shared/problems";
import { DOCUMENT_KINDS } from "@his/shared/records-rules";
import { formatPaise } from "@his/shared/money";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { recordInsurerRelease } from "#modules/records/index.js";
import { approvalIdOf } from "../../internal/proposal.js";
import { lockAdmission } from "../../internal/admission-account.js";
import * as repo from "./insurance.repo.js";
import { CLAIM_CLOSE_KIND, CLAIM_CLOSE_LOCK } from "./claim-close.kind.js";
import { listRow, patientOf, readCase } from "./case-view.js";

export const STEP_SCOPE = "billing.insurance_step";
export const CLOSE_SCOPE = "billing.insurance_close";
export { CLAIM_CLOSE_KIND, CLAIM_CLOSE_LOCK };
export const SEARCH_PAGE = 30;
const LOCK_TIMEOUT = "3s";

const held = (caller, code) => caller?.permissions?.get(code)?.all === true;
const encodeOffset = (n) => Buffer.from(`o:${n}`).toString("base64url");
function decodeOffset(cursor) {
  if (cursor === undefined || cursor === null) return 0;
  const m = /^o:(\d{1,6})$/.exec(Buffer.from(String(cursor), "base64url").toString("utf8"));
  return m ? Number(m[1]) : 0;
}
const fieldProblem = (field, message) => problems.validation([{ field, message }]);
const notAllowed = (status, text = "That step does not come after the case's current status") =>
  new HttpProblem(409, PROBLEM.CASE_STEP_NOT_ALLOWED, text, { status, allowed: allowedSteps(status) });
const closed = () => new HttpProblem(409, PROBLEM.CASE_CLOSED, "This case is closed or cancelled: nothing more is recorded");
const stale = () => problems.conflict();

// ---- Reads
/** POST /billing/insurance/cases/search -> CaseListAnswer. */
export async function searchCases({ prisma, body, now }) {
  const offset = decodeOffset(body.cursor);
  const text = body.text?.trim() ? body.text.trim() : undefined;
  const rows = await repo.openCaseRows(prisma, { text, payerId: body.payerId });
  const mapped = rows.map((r) => ({ r, row: listRow(r, { now }) }));
  const counts = { TO_ACT: 0, WAITING: 0, CLAIMS: 0, OUTSTANDING: 0 };
  for (const m of mapped) if (m.row.tab) counts[m.row.tab] += 1;
  const mine = mapped.filter((m) => m.row.tab === body.tab);
  const page = mine.slice(offset, offset + SEARCH_PAGE);
  const payers = await prisma.$queryRaw`SELECT id::text AS id, name FROM price_list WHERE payer_type::text IN ('INSURER', 'TPA', 'GOVT_SCHEME') AND active ORDER BY name`;
  return {
    now: now.toISOString(),
    today: hospitalDate(now),
    counts,
    payers,
    rows: page.map((m) => m.row),
    nextCursor: offset + SEARCH_PAGE < mine.length ? encodeOffset(offset + SEARCH_PAGE) : null,
  };
}

/** GET /billing/insurance/cases/:id -> { case }; writes an ACCESS row. 404 unknown id. */
export async function getCase({ prisma, ctx, caller, id, now }) {
  const found = await repo.caseHead(prisma, id);
  if (!found) throw problems.notFound();
  await withTx(prisma, ctx, (tx) => recordAccess(tx, "ins_case", id));
  const out = await readCase(prisma, { id, caller, now });
  return { case: out.view };
}

/** GET /billing/admissions/:admissionId/insurance -> { insurance } (the block of the bill and admission pages, or null). */
export { insuranceBlock } from "./case-view.js";

/** For the settlement service (Payer will pay from a case): the case lookups, so it never reaches into this feature's repository. */
export const { admissionOfCase, liveCaseOfAdmission, lockCase } = repo;

// ---- Locking
/** The admission, its encounter, then the case, locked in that order; 404 when either is missing. */
async function lockedCase(tx, caseId) {
  const admissionId = await repo.admissionOfCase(tx, caseId);
  if (!admissionId) throw problems.notFound();
  const adm = await lockAdmission(tx, admissionId);
  const c = await repo.lockCase(tx, caseId);
  if (!adm || !c) throw problems.notFound();
  return { adm, c };
}

// ---- Eligibility (E4.1)
/** PUT /billing/insurance/cases/:id/eligibility -> { case }. A new event and a new eligibility row each time, until the claim is submitted. */
export async function saveEligibility({ prisma, ctx, caller, id, body, now }) {
  const today = hospitalDate(now);
  await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    const { c } = await lockedCase(tx, id);
    if (["CLOSED", "CANCELLED"].includes(c.status)) throw closed();
    if (c.version !== body.version) throw stale();
    if (!eligibilityEditable(c.status)) throw notAllowed(c.status, "Eligibility can no longer be corrected: the claim is submitted");
    if (body.payerId !== c.priceListId) throw fieldProblem("payerId", "The payer must be the payer of this admission");
    const head = await repo.caseHead(tx, id);
    const admissionDate = hospitalDate(new Date(head.admittedAt));
    if (body.policyValidUntil < admissionDate && !body.policyWarningAcknowledged) throw fieldProblem("policyWarningAcknowledged", POLICY_EXPIRED_WARNING);
    if (body.consentSignedOn !== null && body.consentSignedOn > today) throw fieldProblem("consentSignedOn", "The consent cannot be signed in the future");
    await repo.insertEvent(tx, { caseId: c.id, kind: "ELIGIBILITY", occurredAt: now.toISOString() });
    await repo.insertEligibility(tx, { ...body, caseId: c.id, priceListId: c.priceListId });
  });
  const out = await readCase(prisma, { id, caller, now });
  return { case: out.view };
}

// ---- The steps (E4.2 to E4.6) and the documents they send (E6)
/** The event row a step body makes (the fields the table keeps; the rest goes to details). */
function eventOf(body, { caseId, now }) {
  const base = { caseId, kind: body.kind, occurredAt: body.occurredAt ?? now.toISOString() };
  switch (body.kind) {
    case "PREAUTH_SENT":
      return { ...base, reference: body.reference, amountPaise: body.requestedPaise, howSent: body.howSent, note: body.provisionalDiagnosis, documents: body.documents,
        details: { diagnosisCode: body.diagnosisCode, plannedTreatment: body.plannedTreatment, expectedDays: body.expectedDays } };
    case "QUERY_RECEIVED":
      return { ...base, note: body.question, reference: body.reference };
    case "QUERY_ANSWERED":
      return { ...base, note: body.answer, howSent: body.howSent, documents: body.documents };
    case "APPROVED":
      return { ...base, amountPaise: body.approvedPaise, reference: body.reference };
    case "DENIED":
      return { ...base, note: body.reason, reference: body.reference };
    case "ENHANCEMENT_SENT":
      return { ...base, amountPaise: body.requestedPaise, note: body.reason, reference: body.reference, howSent: body.howSent, documents: body.documents };
    case "FINAL_SENT":
      return { ...base, reference: body.reference, howSent: body.howSent, documents: body.documents };
    case "FINAL_RECEIVED":
      return { ...base, amountPaise: body.approvedPaise, reference: body.reference, note: body.note, details: { coPayPaise: body.coPayPaise, nonPayablePaise: body.nonPayablePaise } };
    case "CLAIM_SUBMITTED":
      return { ...base, reference: body.claimNumber, howSent: body.howSent, documents: body.documents, details: { claimNumber: body.claimNumber } };
    case "PAYMENT_RECEIVED":
      return { ...base, amountPaise: body.amountPaise, receivedOn: body.receivedOn, reference: body.paymentReference, details: { paymentReference: body.paymentReference } };
    case "DEDUCTION":
      return { ...base, amountPaise: body.amountPaise, deductionReason: body.reasonCode, note: body.note };
    case "CLAIM_REJECTED":
      return { ...base, note: body.reason, reference: body.reference };
    default:
      throw new Error("unknown step kind"); // the contract is strict: a bug
  }
}

/**
 * POST /billing/insurance/cases/:id/events -> { status: 201, replayed, caseId }. The body is one of the contract's twelve steps. Problems: 404; 409 conflict (a stale `version`),
 * case_closed, case_step_not_allowed { status, allowed }, bill_not_current, consent_missing, medico_legal_release_required, payment_above_credit { outstandingPaise };
 * 403 release_needs_ms; 422 case_step_time_invalid { reason }, validation (an unknown ICD-10 code, documents without how they were sent).
 */
export async function recordStep({ prisma, ctx, caller, idem, id, body, now }) {
  const today = hospitalDate(now);
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const { adm, c } = await lockedCase(tx, id);
      if (["CLOSED", "CANCELLED"].includes(c.status)) throw closed();
      if (c.version !== body.version) throw stale();
      if (!stepAllowed(c.status, body.kind)) throw notAllowed(c.status);
      // the time the step happened
      if (body.kind === "PAYMENT_RECEIVED") {
        const p = stepDateProblem(body.receivedOn, today);
        if (p) throw new HttpProblem(422, PROBLEM.CASE_STEP_TIME_INVALID, STEP_TIME_PROBLEM_TEXT[p] ?? "Enter a date from the last 7 days", { reason: p });
      } else {
        const p = stepTimeProblem(body.occurredAt, now);
        if (p) throw new HttpProblem(422, PROBLEM.CASE_STEP_TIME_INVALID, STEP_TIME_PROBLEM_TEXT[p], { reason: p });
      }
      const eligibility = await repo.latestEligibility(tx, c.id);
      const money = await repo.moneyOfCase(tx, { caseId: c.id, admissionId: adm.id });
      const outstanding = money.creditPaise > 0 ? money.creditPaise - money.paymentsPaise - money.deductionsPaise - money.writtenOffPaise : 0;
      switch (body.kind) {
        case "PREAUTH_SENT":
          if (c.status === "ELIGIBILITY" && eligibility === null) throw notAllowed(c.status, "Check eligibility first");
          if (body.diagnosisCode !== null && !(await repo.icd10Exists(tx, body.diagnosisCode))) throw fieldProblem("diagnosisCode", "That is not a code of the ICD-10 list");
          break;
        case "FINAL_SENT": {
          const final = await repo.liveFinalOf(tx, adm.id);
          if (!final || !final.current) throw new HttpProblem(409, PROBLEM.BILL_NOT_CURRENT, "Make the final bill (current) before the final approval is asked for");
          break;
        }
        case "CLAIM_SUBMITTED":
          if (adm.status !== "ENDED" || money.creditPaise === 0) throw notAllowed(c.status, "The claim is submitted after the stay has ended with Payer will pay approved from this case");
          break;
        case "PAYMENT_RECEIVED":
        case "DEDUCTION":
          if (body.amountPaise > outstanding) throw new HttpProblem(409, PROBLEM.PAYMENT_ABOVE_CREDIT, "Payments and deductions cannot go above the credit", { outstandingPaise: Math.max(0, outstanding) });
          break;
        case "CLAIM_REJECTED":
          if (outstanding <= 0) throw new HttpProblem(409, PROBLEM.PAYMENT_ABOVE_CREDIT, "Nothing is outstanding on this claim", { outstandingPaise: 0 });
          break;
        default:
      }
      // the documents of the step are a release of copies (E6): consent first, then a medico-legal stay's approved release
      let releaseId = null;
      const documents = body.documents ?? [];
      if (DOCUMENT_STEPS.includes(body.kind) && documents.length > 0) {
        if (!body.howSent) throw fieldProblem("howSent", "Choose how it was sent");
        if (!eligibility || eligibility.consentSignedOn === null) throw new HttpProblem(409, PROBLEM.CONSENT_MISSING, "The patient's consent to share records with the payer is not recorded on this case");
        let linkId = null;
        if (await repo.medicoLegalOf(tx, adm.id)) {
          // only what the superintendent approved for the stay goes on that approval (the payer's own forms are not records of the stay)
          const covers = (l) => l.documents.includes("FULL_FILE") || documents.every((d) => !DOCUMENT_KINDS.includes(d) || l.documents.includes(d));
          const required = (text) => new HttpProblem(409, PROBLEM.MEDICO_LEGAL_RELEASE_REQUIRED, text);
          let link;
          if (body.medicoLegalReleaseId) {
            link = await repo.medicoLegalReleaseOf(tx, { releaseId: body.medicoLegalReleaseId, patientId: c.patientId, admissionId: adm.id });
            if (!link) throw required("That is not an approved release for the insurer for this stay");
            if (!covers(link)) throw required("That release does not cover every record of the stay in this pack: the superintendent approved other documents");
          } else {
            // none named: the newest approved release for the insurer that covers this pack
            link = (await repo.approvedInsurerReleases(tx, { patientId: c.patientId, admissionId: adm.id })).find(covers);
            if (!link) throw required("This stay is medico-legal: documents go to the payer only on a release the medical superintendent approved");
          }
          linkId = link.id;
        } else if (body.medicoLegalReleaseId) {
          throw fieldProblem("medicoLegalReleaseId", "This stay is not medico-legal: leave the release out");
        }
        if (!caller.staffId) throw problems.forbidden();
        const head = await repo.caseHead(tx, c.id);
        const rel = await recordInsurerRelease(tx, {
          caseId: c.id,
          patientId: c.patientId,
          admissionId: adm.id,
          documents,
          howSent: body.howSent,
          payerName: head.payerName,
          consentSignedOn: eligibility.consentSignedOn,
          staffId: caller.staffId,
          stepLabel: EVENT_KIND_LABELS[body.kind],
          medicoLegalReleaseId: linkId,
          today,
        });
        releaseId = rel.releaseId;
      }
      await repo.insertEvent(tx, { ...eventOf(body, { caseId: c.id, now }), releaseId });
      return { status: 201, resourceId: c.id };
    });
  });
  const view = await readCase(prisma, { id, caller, now });
  return { status: out.status, replayed: out.replayed, case: view.view };
}

// ---- Closing (E4.6, BI18)
/**
 * POST /billing/insurance/cases/:id/close -> { status, replayed, case } (closed at outstanding 0) or { status: 201, replayed, proposal: { changeId, approvalRequestId } } (a write-off for
 * the billing head). 409 claim_not_closable { outstandingPaise }, claim_close_pending { approvalRequestId }, case_step_not_allowed, case_closed, conflict (stale `version`).
 */
export async function closeClaim({ prisma, ctx, caller, idem, approvals, id, body, now }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const { adm, c } = await lockedCase(tx, id);
      if (["CLOSED", "CANCELLED"].includes(c.status)) throw closed();
      if (c.version !== body.version) throw stale();
      if (!closable(c.status)) throw notAllowed(c.status, "A claim is closed after a denial, a submitted claim or a settlement");
      const pending = await repo.pendingClose(tx, c.id);
      if (pending) throw new HttpProblem(409, PROBLEM.CLAIM_CLOSE_PENDING, "A write-off for this claim already waits for the billing head", { approvalRequestId: pending.approvalRequestId });
      const money = await repo.moneyOfCase(tx, { caseId: c.id, admissionId: adm.id });
      const outstanding = money.creditPaise > 0 ? money.creditPaise - money.paymentsPaise - money.deductionsPaise - money.writtenOffPaise : 0;
      // Slice 28 (E7, BL12): a direct close only when the payer paid in full; any deduction, a rejection or money outstanding closes through the billing head's approval.
      const directOk = outstanding === 0 && money.deductionsPaise === 0;
      if (body.writeOff === null) {
        if (!directOk) {
          throw new HttpProblem(409, PROBLEM.CLAIM_NOT_CLOSABLE, outstanding !== 0 ? "Money is still outstanding: propose closing, or record what was received" : "A deduction was recorded: propose closing for the billing head to approve", {
            outstandingPaise: Math.max(0, outstanding),
            deductionsPaise: money.deductionsPaise,
          });
        }
        if (!held(caller, "billing.insurance.write")) throw problems.forbidden();
        await repo.insertEvent(tx, { caseId: c.id, kind: "CLOSED", occurredAt: now.toISOString(), amountPaise: 0 });
        return { status: 200, resourceId: c.id, kind: "CLOSED" };
      }
      if (!held(caller, "billing.claim.close.propose")) throw problems.forbidden();
      if (directOk) throw new HttpProblem(409, PROBLEM.CLAIM_NOT_CLOSABLE, "The payer paid in full: close the claim directly", { outstandingPaise: 0, deductionsPaise: 0 });
      if (body.writeOff.amountPaise !== Math.max(0, outstanding)) {
        throw new HttpProblem(409, PROBLEM.CLAIM_NOT_CLOSABLE, "The write-off must be exactly the outstanding amount", { outstandingPaise: Math.max(0, outstanding) });
      }
      const writeOffPaise = Math.max(0, outstanding);
      const closeId = await repo.insertClose(tx, { caseId: c.id, writeOffPaise, reason: body.writeOff.reason });
      await approvals.requestApproval(tx, { kind: CLAIM_CLOSE_KIND, subjectId: closeId, summary: (writeOffPaise > 0 ? `Write off ₹${formatPaise(writeOffPaise)} and close an insurance claim` : `Close an insurance claim after deductions of ₹${formatPaise(money.deductionsPaise)}`).slice(0, 200) });
      return { status: 201, resourceId: closeId, kind: "PROPOSED" };
    });
  });
  if (out.kind === "PROPOSED" || (out.replayed && out.status === 201)) {
    return { status: 201, replayed: out.replayed, approvalRequestId: await approvalIdOf(prisma, CLAIM_CLOSE_KIND, out.resourceId) };
  }
  const view = await readCase(prisma, { id, caller, now });
  return { status: 200, replayed: out.replayed, case: view.view };
}

// ---- The pre-authorisation form (BI10): the case's facts for the doctor to sign on paper
/** GET /billing/insurance/cases/:id/preauth-form -> { form }. Needs eligibility and a pre-authorisation step on the case (404 otherwise); writes an ACCESS row. */
export async function preauthForm({ prisma, ctx, id, now }) {
  const head = await repo.caseHead(prisma, id);
  if (!head) throw problems.notFound();
  await withTx(prisma, ctx, (tx) => recordAccess(tx, "ins_case", id));
  const [elig, events, bed, consultant, estimate, printer] = await Promise.all([
    repo.latestEligibility(prisma, id),
    repo.eventsOf(prisma, id),
    repo.bedOfAdmission(prisma, head.admissionId),
    repo.consultantOf(prisma, head.admissionId),
    repo.latestEstimateTotal(prisma, head.admissionId),
    repo.staffOfUser(prisma, ctx.userId),
  ]);
  const pre = [...events].reverse().find((e) => e.kind === "PREAUTH_SENT");
  if (!elig || !pre) throw problems.notFound();
  return {
    form: {
      case: { id: head.id, ipNo: head.ipNo },
      patient: patientOf(head, hospitalDate(now)),
      admission: {
        admittedAt: new Date(head.admittedAt).toISOString(),
        department: { id: head.departmentId, name: head.departmentName },
        consultant: consultant ? { staffId: consultant.staffId, fullName: consultant.fullName } : null,
        ward: bed ? { id: bed.wardId, name: bed.wardName } : null,
        bed: bed ? { id: bed.bedId, code: bed.bedCode } : null,
        bedClass: bed?.bedClass ?? null,
      },
      payer: { id: head.priceListId, name: head.payerName, payerType: head.payerType },
      policyNumber: elig.policyNumber,
      memberName: elig.memberName,
      relationship: elig.relationship,
      policyValidUntil: elig.policyValidUntil,
      requestedPaise: pre.amountPaise,
      provisionalDiagnosis: pre.note,
      diagnosisCode: pre.details?.diagnosisCode ?? null,
      plannedTreatment: pre.details?.plannedTreatment ?? "",
      expectedDays: pre.details?.expectedDays ?? 1,
      estimate: estimate === null ? null : { totalPaise: estimate },
      printedAt: now.toISOString(),
      printedBy: { staffId: printer?.staffId ?? null, fullName: printer?.fullName ?? "" },
    },
  };
}

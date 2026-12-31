// Reports (spec R6, R8, Radiology 5). The radiologist drafts a finished study from its template, then verifies and releases it in one
// step (version 1, which the database ties to the saved draft's text) and may amend it later (version 2 and on, with a reason).
// Clinicians read only released versions; a critical finding marked in a draft is shown to the doctor as "pending" (never its text).
// The doctor's imaging card gives each ordered study in words (spec R8).
import { bookedText, CONTRAST_STATUS_TEXT, IMAGING_STATUS_TEXT, isCriticalOverdue, pacsViewerUrl, REPORT_SECTIONS } from "@his/shared/contracts/radiology";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { contrastCheckFor, decimal, decodeOffset, HOSPITAL_NAME, iso, lockTimeout, pageOf, patientBrief, person } from "../../internal/radiology-common.js";
import { lockBooking } from "../../internal/study-rows.js";
import { raiseCriticalAlert } from "../critical/critical.alerts.js";
import * as repo from "./reporting.repo.js";

export const RELEASE_SCOPE = "radiology.report_release";
export const AMEND_SCOPE = "radiology.report_amend";

/** The state of a critical entry at `now`: "open", "overdue" or "closed". */
export const criticalState = (openedAt, closedAt, now) => (closedAt ? "closed" : isCriticalOverdue(openedAt, now) ? "overdue" : "open");

/** POST /radiology/reporting/search { tab, cursor }: { studies, nextCursor }. */
export async function searchReporting({ prisma, tab, cursor, today }) {
  const offset = decodeOffset(cursor);
  const { rows, nextCursor } = pageOf(await repo.reportingPage(prisma, { tab, offset, limit: 51 }), offset);
  return {
    studies: rows.map((r) => ({
      bookingId: r.bookingId,
      version: r.version,
      accession: r.accession,
      studyName: r.studyName,
      modality: r.modality,
      patient: patientBrief(r, today),
      doctor: { fullName: r.doctorName },
      finishedAt: iso(r.finishedAt),
      hasDraft: r.hasDraft === true,
      critical: r.critical === true,
      releasedAt: iso(r.releasedAt),
      latestVersionNo: r.latestVersionNo ?? null,
      priority: r.priority,
    })),
    nextCursor,
  };
}

const versionList = (versions) => versions.map((v) => ({ versionNo: v.versionNo, releasedAt: iso(v.releasedAt), amendReason: v.reason }));

/** The Draft answer: the saved draft, the newest released text, or the template. The draft's `version` counts its saves; a released study's is its newest report version. */
function draftView(facts, draft, versions, template, today) {
  const latest = versions.at(-1);
  const text = latest ?? draft ?? { ...template, critical: false };
  return {
    bookingId: facts.id,
    version: latest ? latest.versionNo : draft ? draft.version + 1 : 0,
    accession: facts.accession,
    studyName: facts.studyName,
    modality: facts.modality,
    clinicalQuestion: facts.clinicalQuestion,
    patient: patientBrief(facts, today),
    technique: text.technique,
    findings: text.findings,
    impression: text.impression,
    critical: text.critical === true,
    templateFilled: !latest && !draft,
    savedAt: latest ? iso(latest.releasedAt) : draft ? iso(draft.savedAt) : null,
    savedBy: latest ? person(latest.releasedByStaffId, latest.releasedByName) : draft ? person(draft.savedByStaffId, draft.savedByName) : null,
    released: latest !== undefined,
    versions: versionList(versions),
  };
}

async function loadDraftView(db, id, today) {
  const facts = await repo.studyFacts(db, id);
  if (!facts) throw problems.notFound();
  const [draft, versions, template] = await Promise.all([repo.draftOf(db, id), repo.versionsOf(db, id), repo.templateOf(db, id)]);
  return draftView(facts, draft, versions, template, today);
}

/** The booking locked, finished. 404; 409 study_not_finished. */
async function lockFinished(tx, id) {
  const b = await lockBooking(tx, id);
  if (!b) throw problems.notFound();
  if (b.status !== "FINISHED") throw new HttpProblem(409, PROBLEM.STUDY_NOT_FINISHED, "The study is not finished yet");
  return b;
}

/** GET /radiology/studies/:bookingId/report-draft: { draft }. 404; 409 study_not_finished. Logged as an access to the booking. */
export async function getDraft({ prisma, ctx, id, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const facts = await repo.studyFacts(tx, id);
    if (!facts) throw problems.notFound();
    if (facts.status !== "FINISHED") throw new HttpProblem(409, PROBLEM.STUDY_NOT_FINISHED, "The study is not finished yet");
    await recordAccess(tx, "rad_booking", id);
    return { draft: await loadDraftView(tx, id, today) };
  });
}

/** PUT /radiology/studies/:bookingId/report-draft: { draft }. 409 conflict (stale), report_frozen (already released: amend instead), study_not_finished. */
export async function saveDraft({ prisma, ctx, id, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    await lockFinished(tx, id);
    if ((await repo.versionsOf(tx, id)).length > 0) throw new HttpProblem(409, PROBLEM.REPORT_FROZEN, "This report is released: amend it instead");
    const existing = await repo.lockDraft(tx, id);
    const text = { bookingId: id, technique: body.technique, findings: body.findings, impression: body.impression, critical: body.critical };
    if (!existing) {
      if (body.version !== 0) throw problems.conflict();
      await repo.insertDraft(tx, text);
    } else {
      if (body.version !== existing.version + 1) throw problems.conflict();
      if ((await repo.updateDraft(tx, { ...text, version: existing.version })) !== 1) throw new Error("saveDraft: the locked draft did not change");
    }
    return { draft: await loadDraftView(tx, id, today) };
  });
}

/** The sections of `text` that are empty, in print order. */
const emptySections = (text) => REPORT_SECTIONS.filter((s) => (text[s] ?? "") === "");

/** The release or amend answer: the draft, the new version's summary and the critical entry it opened. */
async function released(tx, id, opened, today) {
  const draft = await loadDraftView(tx, id, today);
  const latest = draft.versions.at(-1);
  return { draft, report: { versionNo: latest.versionNo, releasedAt: latest.releasedAt }, critical: opened ? { id: opened } : null };
}

/**
 * POST /radiology/studies/:bookingId/release { version }: 201 { draft, report, critical }. Verify and release in one step: version 1, the
 * saved draft's text. 409 conflict (stale), already_released, study_not_finished, report_incomplete { sections } (nothing saved, or a section is empty).
 */
export async function release({ prisma, ctx, idem, id, body, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      await lockFinished(tx, id);
      if ((await repo.versionsOf(tx, id)).length > 0) throw new HttpProblem(409, PROBLEM.ALREADY_RELEASED, "This report is already released");
      const draft = await repo.draftOf(tx, id);
      if (!draft) throw new HttpProblem(409, PROBLEM.REPORT_INCOMPLETE, "Save the report before releasing it", { sections: [...REPORT_SECTIONS] });
      if (body.version !== draft.version + 1) throw problems.conflict();
      const sections = emptySections(draft);
      if (sections.length > 0) throw new HttpProblem(409, PROBLEM.REPORT_INCOMPLETE, "Fill in every section before releasing the report", { sections });
      const versionId = await repo.insertVersion(tx, { bookingId: id, versionNo: 1, reason: null, ...draft });
      const opened = draft.critical ? await repo.insertCritical(tx, { bookingId: id, reportVersionId: versionId }) : null;
      if (opened) await raiseCriticalAlert(tx, opened, now); // E4: same transaction as the entry
      return { status: 201, resourceId: versionId, opened };
    });
    const view = await released(tx, id, null, today);
    return { replayed: out.replayed, status: out.status, draft: view.draft, report: view.report, critical: out.replayed || !out.opened ? null : { id: out.opened } };
  });
}

/**
 * POST /radiology/studies/:bookingId/amend { version, reason, technique, findings, impression, critical }: { replayed, status, draft, report, critical }.
 * `version` is the newest report version number. 409 conflict (stale), not_released, study_not_finished.
 */
export async function amend({ prisma, ctx, idem, id, body, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      await lockFinished(tx, id);
      const versions = await repo.versionsOf(tx, id);
      const latest = versions.at(-1);
      if (!latest) throw new HttpProblem(409, PROBLEM.NOT_RELEASED, "This report is not released yet: release it first");
      if (body.version !== latest.versionNo) throw problems.conflict();
      const versionId = await repo.insertVersion(tx, {
        bookingId: id,
        versionNo: latest.versionNo + 1,
        reason: body.reason,
        technique: body.technique,
        findings: body.findings,
        impression: body.impression,
        critical: body.critical,
      });
      // An amendment marked critical opens an entry unless one is still open (as in the lab).
      const opened = body.critical && !(await repo.hasOpenCritical(tx, id)) ? await repo.insertCritical(tx, { bookingId: id, reportVersionId: versionId }) : null;
      if (opened) await raiseCriticalAlert(tx, opened, now);
      return { status: 201, resourceId: versionId, opened };
    });
    const draft = await loadDraftView(tx, id, today);
    const latest = draft.versions.at(-1);
    return { replayed: out.replayed, status: out.status, draft, report: { versionNo: latest.versionNo, releasedAt: latest.releasedAt }, critical: out.replayed || !out.opened ? null : { id: out.opened } };
  });
}

/** A released version as the printable report. */
function reportView(facts, versions, version, today) {
  const latest = versions.at(-1);
  return {
    versionNo: version.versionNo,
    latestVersionNo: latest.versionNo,
    amended: version.versionNo > 1,
    amendReason: version.reason,
    releasedAt: iso(version.releasedAt),
    hospitalName: HOSPITAL_NAME,
    accession: facts.accession,
    patient: patientBrief(facts, today),
    studyName: facts.studyName,
    modality: facts.modality,
    clinicalQuestion: facts.clinicalQuestion,
    technique: version.technique,
    findings: version.findings,
    impression: version.impression,
    critical: version.critical === true,
    doctor: { fullName: facts.doctorName },
    performedAt: iso(facts.startedAt),
    releasedBy: person(version.releasedByStaffId, version.releasedByName),
    versions: versionList(versions),
  };
}

/** GET /radiology/studies/:bookingId/report?version=: { report }. 404; 409 not_released. Logged as an access to the report version. */
export async function getReport({ prisma, ctx, id, versionNo, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const facts = await repo.studyFacts(tx, id);
    if (!facts) throw problems.notFound();
    const versions = await repo.versionsOf(tx, id);
    if (versions.length === 0) throw new HttpProblem(409, PROBLEM.NOT_RELEASED, "This report is not released yet");
    const version = versionNo === undefined ? versions.at(-1) : versions.find((v) => v.versionNo === versionNo);
    if (!version) throw problems.notFound();
    await recordAccess(tx, "rad_report_version", version.id);
    return { report: reportView(facts, versions, version, today) };
  });
}

/** The doctor's word for one card row. */
export function statusWord(r) {
  if (r.itemStatus === "CANCELLED") return "CANCELLED";
  switch (r.bookingStatus) {
    case "FINISHED":
      return r.reportCount > 1 ? "AMENDED" : r.reportCount === 1 ? "REPORT_READY" : "DONE_REPORT_PENDING";
    case "STARTED":
      return "IN_PROGRESS";
    case "CHECKED_IN":
      return "CHECKED_IN";
    case "BOOKED":
      return "BOOKED";
    default:
      return r.bookable === true ? "TO_BE_BOOKED" : "WAITING_FOR_PAYMENT";
  }
}

/**
 * GET /radiology/visits/:encounterId/imaging: { visitId, studies }. `full`: the caller may read reports (radiology.report.read); the OPD nurse
 * (radiology.status.read only) gets the words, the booking and nothing clinical. `pacsTemplate`: PACS_VIEWER_URL_TEMPLATE or null.
 * `staffId`: whoever may acknowledge. 404 when there is no visit. Logs an access to the visit and to each released report shown.
 */
export async function getVisitImaging({ prisma, ctx, encounterId, staffId, full, pacsTemplate, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    if (!(await repo.visitExists(tx, encounterId))) throw problems.notFound();
    const rows = await repo.cardRows(tx, encounterId, staffId);
    const studies = [];
    for (const r of rows) {
      const word = statusWord(r);
      const booking = r.bookingId && word !== "CANCELLED" ? { startsAt: iso(r.startsAt), machineName: r.machineName, text: bookedText(r.startsAt, r.machineName) } : null;
      let contrast = null;
      if (full && r.usesContrast && word !== "CANCELLED") {
        if (r.storedCreatinine !== null) contrast = { status: "OK", text: CONTRAST_STATUS_TEXT.OK, creatinine: { value: decimal(r.storedCreatinine), at: iso(r.storedCreatinineAt) } };
        else {
          const check = await contrastCheckFor(tx, r.patientId, now);
          contrast = { status: check.status, text: check.text, creatinine: check.creatinine };
        }
      }
      let releasedReport = null;
      if (full && r.reportCount > 0) {
        const facts = await repo.studyFacts(tx, r.bookingId);
        const versions = await repo.versionsOf(tx, r.bookingId);
        releasedReport = reportView(facts, versions, versions.at(-1), today);
        await recordAccess(tx, "rad_report_version", versions.at(-1).id);
      }
      const state = r.criticalId ? criticalState(r.criticalOpenedAt, r.criticalClosedAt, now) : null;
      const finished = r.bookingStatus === "FINISHED";
      studies.push({
        orderItemId: r.orderItemId,
        name: r.name,
        modality: r.modality,
        usesContrast: r.usesContrast === true,
        status: word,
        statusText: IMAGING_STATUS_TEXT[word],
        payLater: r.payLater === true,
        booking,
        accession: full ? (r.accession ?? null) : null,
        contrast,
        released: releasedReport,
        criticalPending: full && finished && r.reportCount === 0 && r.draftCritical === true,
        critical: full && r.criticalId ? { id: r.criticalId, status: state, acknowledgeable: state !== "closed" && staffId !== null && (staffId === (r.emergencyDoctorStaffId ?? r.orderingDoctorStaffId) || r.ipdMay === true) } : null,
        pacsUrl: full && finished && r.accession && pacsTemplate ? pacsViewerUrl(pacsTemplate, r.accession) : null,
        pacsSearchText: full && finished && r.accession && !pacsTemplate ? `Search the PACS for accession ${r.accession}` : null,
      });
    }
    await recordAccess(tx, "encounter", encounterId);
    return { visitId: encounterId, studies };
  });
}

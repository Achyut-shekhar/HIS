// Release of copies (slice 26, E9): a request for copies of ended stays' documents, approved by a second person (another records officer, or the medical superintendent for
// medico-legal stays, police requisitions and court orders), then recorded as released, with a numbered slip. Lock order: the release row (a release touches no admission or chart
// row). Medico-legal facts are yes or no only. No fee, no outside copy of an ID: the kind and the last 4 characters (MR15, MR16).
import { ageOn, financialYearLabel, hospitalDate } from "@his/shared/dates";
import { ageText } from "@his/shared/patient-rules";
import { PROBLEM } from "@his/shared/problems";
import { documentAllowedFor, releaseBasisProblems, releaseNeedsMs } from "@his/shared/records-rules";
import { recordAccess, recordLookup } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/index.js";
import { deceasedOf, patientRootOf } from "#modules/patients/index.js";
import { decodeCursor, encodeCursor } from "../charts/charts.service.js";
import * as repo from "./releases.repo.js";

export const RELEASE_SCOPE = "records.release.request";
export const RELEASE_NUMBER_SERIES = "records.release";
export const PATIENT_PAGE = 20;
export const PAGE = 30;
export const MS_ONLY_PERMISSION = "records.chart.reopen.approve"; // what tells the medical superintendent from a records officer

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const held = (caller, code) => caller?.perms?.has(code) === true;
const person = (id, fullName) => (fullName === null || fullName === undefined ? null : { staffId: id, fullName });
const fieldProblem = (field, message) => problems.validation([{ field, message }]);
const releaseNumber = (day, n) => `RL-${financialYearLabel(day)}-${String(n).padStart(6, "0")}`;
const stateChanged = (text = "This request has moved on since you opened it: reload and try again") => new HttpProblem(409, PROBLEM.RELEASE_STATE_CHANGED, text);

function patientView(p, today) {
  return { id: p.patientId ?? p.id, uhid: p.uhid, fullName: p.patientName ?? p.fullName, sex: p.sex, ageText: ageText(p.birthDate, today, { estimated: p.birthDateEstimated === true }), ageYears: p.birthDate ? ageOn(p.birthDate, today).years : null };
}

// ---- The views
/** The ReleaseView of each row of `rows` (read with releases.repo's RELEASE_SELECT), for `caller` (null: no action allowed, as the approval's detail shows it). */
async function viewsOf(db, rows, { caller, now }) {
  const today = hospitalDate(now);
  const items = await repo.itemsOf(db, rows.map((r) => r.id));
  return rows.map((r) => {
    const status = r.status;
    const mine = caller && r.requestedById === caller.staffId;
    return {
      id: r.id,
      version: r.version,
      number: r.number,
      status,
      origin: r.origin,
      patient: patientView(r, today),
      requesterKind: r.requesterKind,
      requesterName: r.requesterName,
      relation: r.relation,
      idProof: r.idProofType ? { type: r.idProofType, last4: r.idProofLast4 } : null,
      purpose: r.purpose,
      legalBasis: r.legalBasis,
      evidence: { reference: r.evidenceReference, date: r.evidenceDate, authority: r.evidenceAuthority, officer: r.evidenceOfficer },
      items: items.filter((i) => i.releaseId === r.id).map((i) => ({ admissionId: i.admissionId, ipNo: i.ipNo, endKind: i.endKind, endedAt: i.endedAt ? iso(i.endedAt) : null, medicoLegal: i.medicoLegal === true, documents: i.documents })),
      needsMs: r.needsMs,
      requestedBy: person(r.requestedById, r.requestedByName),
      requestedAt: iso(r.requestedAt),
      approvalRequestId: r.approvalRequestId,
      decision: r.decidedAt ? { status: status === "REFUSED" ? "REFUSED" : "APPROVED", by: person(r.decidedById, r.decidedByName), at: iso(r.decidedAt), note: r.decisionNote } : null,
      cancelled: status === "CANCELLED" ? { by: person(r.cancelledById, r.cancelledByName), at: iso(r.cancelledAt), reason: r.cancelReason } : null,
      released:
        status === "RELEASED"
          ? {
              at: iso(r.releasedAt),
              mode: r.releaseMode,
              copies: r.releaseCopies,
              receivedBy: r.receivedBy,
              receivedIdProof: r.receivedIdType ? { type: r.receivedIdType, last4: r.receivedIdLast4 } : null,
              by: person(r.releasedById, r.releasedByName),
            }
          : null,
      youCan: {
        cancel: Boolean(mine) && status === "REQUESTED" && held(caller, "records.release.request"),
        record: status === "APPROVED" && held(caller, "records.release.record"),
        printSlip: status === "RELEASED" && held(caller, "records.release.read"),
      },
    };
  });
}
export async function releaseView(db, id, { caller, now }) {
  const row = await repo.releaseRow(db, id);
  if (!row) return null;
  return (await viewsOf(db, [row], { caller, now }))[0];
}

// ---- The patient search for a new request
const PATIENT_CURSOR = /^[A-Za-z0-9_-]{1,100}$/;
/** POST /records/releases/patients/search { text, cursor } -> { rows: [ReleasePatientRow], nextCursor }. Patients (the record that stays) with ended stays; the stays carry only a medico-legal flag. */
export async function searchPatients({ prisma, ctx, body, now }) {
  const today = hospitalDate(now);
  let after = null;
  if (body.cursor !== undefined) {
    if (!PATIENT_CURSOR.test(body.cursor)) throw fieldProblem("cursor", "Not a valid page");
    after = Buffer.from(body.cursor, "base64url").toString("utf8");
    if (!/^[A-Z0-9-]{1,30}$/.test(after)) throw fieldProblem("cursor", "Not a valid page");
  }
  const found = await repo.searchPatients(prisma, { text: body.text, after, limit: PATIENT_PAGE + 1 });
  const shown = found.slice(0, PATIENT_PAGE);
  // Logged like every patient lookup: who searched, how, and which ids came back (never what was typed).
  const byUhid = shown.some((p) => p.uhid === body.text.trim().toUpperCase());
  await recordLookup(prisma, ctx, { subject: "patient", mode: byUhid ? "uhid" : "name", ids: shown.map((p) => p.id) });
  const stays = await repo.staysOfPatients(prisma, shown.map((p) => p.id));
  const documentsOf = (s) => ["FULL_FILE", ...(s.summary ? ["DISCHARGE_SUMMARY"] : []), ...(s.lab ? ["LAB_REPORTS"] : []), ...(s.radiology ? ["RADIOLOGY_REPORTS"] : []), ...(s.operation ? ["OPERATION_NOTES"] : []),
    ...(s.endKind === "DEATH" && s.certificate ? ["DEATH_CERTIFICATE_COPY"] : []), ...(s.endKind === "REFERRED" && s.referral ? ["REFERRAL_LETTER"] : []), ...(s.endKind === "LAMA" && s.lama ? ["LAMA_FORM"] : [])];
  return {
    rows: shown.map((p) => ({
      patient: patientView(p, today),
      deceased: p.deceased === true,
      stays: stays.filter((s) => s.patientId === p.id).map((s) => ({
        admissionId: s.admissionId,
        ipNo: s.ipNo,
        endKind: s.endKind,
        endedAt: s.endedAt ? iso(s.endedAt) : null,
        department: { id: s.departmentId, name: s.departmentName },
        medicoLegal: s.medicoLegal === true,
        documents: documentsOf(s),
      })),
    })),
    nextCursor: found.length > PATIENT_PAGE ? Buffer.from(shown.at(-1).uhid).toString("base64url") : null,
  };
}

// ---- A new request
/**
 * POST /records/releases (IK) -> { replayed, status: 201, release }. 422 release_basis_missing { problems } (requester, basis, evidence, the patient's age or death), 422 validation for a stay that is not
 * an ended stay of the patient or a document that does not exist for its end. A medico-legal stay, a police requisition or a court order is marked needsMs (the medical superintendent decides).
 */
export async function createRelease({ prisma, ctx, idem, caller, body, now, approvals }) {
  if (!caller.staffId) throw problems.forbidden();
  const today = hospitalDate(now);
  const out = await withTx(prisma, ctx, async (tx) => {
    const done = await idempotent(tx, idem, async () => {
      const asked = await repo.patientRow(tx, body.patientId);
      if (!asked) throw problems.notFound();
      const root = (await patientRootOf(tx, body.patientId))?.id ?? asked.id;
      const patient = root === asked.id ? asked : await repo.patientRow(tx, root);
      const deceased = (await deceasedOf(tx, root)) !== null;
      const found = releaseBasisProblems(body, { patientDeceased: deceased, today });
      if (body.requesterKind === "PATIENT") {
        if (deceased) found.push({ code: "PATIENT_DECEASED", text: "The patient has died: copies go to a legal heir or on an order" });
        else if (patient.birthDate && ageOn(patient.birthDate, today).years < 18) found.push({ code: "PATIENT_NOT_ADULT", text: "A patient under 18 does not ask for copies: a parent or guardian does" });
      }
      if (found.length > 0) throw new HttpProblem(422, PROBLEM.RELEASE_BASIS_MISSING, "The request does not meet the rules for releasing copies", { problems: found });
      const stays = new Map((await repo.familyStays(tx, { patientId: root, admissionIds: body.items.map((i) => i.admissionId), insurer: body.requesterKind === "INSURER" })).map((s) => [s.id, s]));
      for (const item of body.items) {
        const stay = stays.get(item.admissionId);
        if (!stay) throw fieldProblem("items", "A stay is not an ended stay of this patient");
        if (item.documents.some((d) => !documentAllowedFor(d, stay.endKind))) throw fieldProblem("items", "A document does not exist for the way that stay ended");
      }
      const needsMs = releaseNeedsMs({ anyMedicoLegal: [...stays.values()].some((s) => s.medicoLegal), legalBasis: body.legalBasis });
      const n = await nextInSeries(tx, { series: RELEASE_NUMBER_SERIES, period: financialYearLabel(today) }); // the counter last
      const id = await repo.insertRelease(tx, { ...body, patientId: root, number: releaseNumber(today, n), needsMs, staffId: caller.staffId });
      for (const item of body.items) await repo.insertItem(tx, { releaseId: id, admissionId: item.admissionId, documents: item.documents });
      const req = await approvals.requestApproval(tx, { kind: "records.release", subjectId: id, summary: `Release of copies ${releaseNumber(today, n)}` });
      if (!(await repo.attachApproval(tx, { id, approvalRequestId: req.id }))) throw new Error("records.release: the approval could not be attached"); // a bug
      return { status: 201, resourceId: id };
    });
    return { replayed: done.replayed, status: done.status, id: done.resourceId };
  });
  return { replayed: out.replayed, status: out.status, release: await releaseView(prisma, out.id, { caller, now }) };
}

// ---- The log
/** POST /records/releases/search -> { now, rows: [ReleaseView], nextCursor } (newest first). */
export async function searchReleases({ prisma, caller, body, now }) {
  const after = decodeCursor(body.cursor);
  const rows = await repo.searchReleases(prisma, { ...body, statuses: body.statuses ?? null, patientText: body.patientText ?? null, requesterKind: body.requesterKind ?? null, requestedFrom: body.requestedFrom ?? null, requestedTo: body.requestedTo ?? null, after, limit: PAGE + 1 });
  const shown = rows.slice(0, PAGE);
  return { now: now.toISOString(), rows: await viewsOf(prisma, shown, { caller, now }), nextCursor: rows.length > PAGE ? encodeCursor(shown.at(-1).createdKey, shown.at(-1).id) : null };
}

/** GET /records/releases/:id -> { release }; writes an ACCESS row for the request. */
export async function getRelease({ prisma, ctx, caller, id, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const view = await releaseView(tx, id, { caller, now });
    if (!view) throw problems.notFound();
    await recordAccess(tx, "record_release", id);
    return { release: view };
  });
}

// ---- Cancel, record, slip
/** POST /records/releases/:id/cancel { reason, version } -> { release }. By the officer who asked, before the decision: the approval is withdrawn (the kind's onDecided cancels the request). */
export async function cancelRelease({ prisma, approvals, auth, actor, caller, id, body, now, ip, requestId }) {
  const row = await repo.releaseRow(prisma, id);
  if (!row) throw problems.notFound();
  if (row.requestedById !== caller.staffId) throw problems.forbidden();
  if (row.status !== "REQUESTED" || row.version !== body.version) throw stateChanged();
  await approvals.decide({ prisma, auth, actor, id: row.approvalRequestId, action: "withdraw", note: body.reason, expectedPayloadHash: null, now, ip, requestId });
  return { release: await releaseView(prisma, id, { caller, now }) };
}

const sameId = (a, b) => a && b && a.type === b.type && String(a.last4).toUpperCase() === String(b.last4).toUpperCase();

/** POST /records/releases/:id/release { mode, copies, receivedBy, receivedIdProof, version } -> { release }. An APPROVED request only; ACCESS rows per stay. */
export async function recordRelease({ prisma, ctx, caller, id, body, now }) {
  if (!caller.staffId) throw problems.forbidden();
  return withTx(prisma, ctx, async (tx) => {
    const locked = await repo.lockRelease(tx, id);
    if (!locked) throw problems.notFound();
    if (locked.status !== "APPROVED" || locked.version !== body.version) throw stateChanged("This request is not waiting to be released any more: reload and try again");
    await repo.lockItemPatients(tx, id);
    if (!(await repo.allItemsInFamily(tx, id))) throw stateChanged("A stay of this request no longer belongs to the patient: reload and try again");
    const asked = locked.idProofType ? { type: locked.idProofType, last4: locked.idProofLast4 } : null;
    if (body.mode === "IN_PERSON" && asked && !sameId(asked, body.receivedIdProof)) {
      throw new HttpProblem(422, PROBLEM.RELEASE_ID_MISMATCH, "The ID shown does not match the ID proof of the request");
    }
    if (!(await repo.setReleased(tx, { id, version: body.version, staffId: caller.staffId, ...body }))) throw stateChanged();
    for (const item of await repo.itemsOf(tx, [id])) await recordAccess(tx, "admission", item.admissionId);
    return { release: await releaseView(tx, id, { caller, now }) };
  });
}

/** GET /records/releases/:id/slip -> { release, printedAt, printedBy } (RELEASED only: 409 release_not_released); writes an ACCESS row for the request. */
export async function releaseSlip({ prisma, ctx, caller, id, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const view = await releaseView(tx, id, { caller, now });
    if (!view) throw problems.notFound();
    if (view.status !== "RELEASED") throw new HttpProblem(409, PROBLEM.RELEASE_NOT_RELEASED, "The slip is printed after the copies are released");
    await recordAccess(tx, "record_release", id);
    const name = await tx.$queryRaw`SELECT s.id::text AS id, s.full_name AS "fullName" FROM staff s WHERE s.id = ${caller.staffId}::uuid`;
    return { release: view, printedAt: now.toISOString(), printedBy: { staffId: name[0]?.id ?? caller.staffId, fullName: name[0]?.fullName ?? "" } };
  });
}

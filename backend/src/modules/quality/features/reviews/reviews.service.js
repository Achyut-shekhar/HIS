// The Reviews API (slice 25, E9): the list, one case (an ACCESS row), save a draft, close, addendum, and the actions with their owner and Done.
// Lock order: the review FOR UPDATE, then its actions. The guards (HIS33) are the backstop for each rule checked here. A case is created by the event, never by a request.
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { REVIEW_TAB_KINDS, reviewCloseProblems, reviewClassificationStray, reviewDaysLeft, reviewDaysText, reviewOverdue } from "@his/shared/stay-end-rules";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import * as repo from "./reviews.repo.js";
import { REVIEW_READ, REVIEW_WRITE, scopeOrThrow } from "./reviews.scope.js";

export const PAGE = 30;
export const ADDENDUM_SCOPE = "quality.review.addendum";

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const person = (staffId, fullName) => (fullName === null || fullName === undefined ? null : { staffId, fullName });
const fieldProblem = (field, message) => problems.validation([{ field, message }]);

// ---- Cursors: "<key>|<id>", base64url. Only one this server made decodes (the key is a date, or a microsecond instant for the closed list).
const CURSOR = /^(\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d\.\d{6}Z)?)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const encodeCursor = (key, id) => Buffer.from(`${key}|${id}`).toString("base64url");
function decodeCursor(text, { instant }) {
  if (text === undefined) return null;
  const m = /^[A-Za-z0-9_-]{1,100}$/.test(text) ? CURSOR.exec(Buffer.from(text, "base64url").toString("utf8")) : null;
  if (!m || m[1].includes("T") !== instant) throw fieldProblem("cursor", "Not a valid page");
  return { key: m[1], id: m[2] };
}

// ---- Views
/** GET /quality/review-owners: serving staff an action can be given to, by name (at most 500). */
export async function reviewOwners(db, q = null) {
  return repo.servingStaffList(db, 500, q);
}

const actionView = (a, today, withPatient) => ({
  id: a.id,
  version: a.version,
  reviewId: a.reviewId,
  kind: a.kind,
  text: a.text,
  owner: person(a.ownerId, a.ownerName),
  dueDate: a.dueDate,
  status: a.status,
  overdue: a.status === "OPEN" && a.dueDate < today,
  doneAt: iso(a.doneAt),
  doneNote: a.doneNote,
  patient: withPatient ? { id: a.patientId, uhid: a.uhid, fullName: a.patientName } : null,
});

function rowView(r, today, counts) {
  const daysLeft = reviewDaysLeft(r.dueDate, today);
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
    department: { id: r.departmentId, name: r.departmentName },
    source: r.inpatient ? "INPATIENT" : "EMERGENCY",
    eventAt: iso(r.eventAt),
    dueDate: r.dueDate,
    daysLeft,
    daysText: reviewDaysText(daysLeft),
    overdue: reviewOverdue({ status: r.status, dueDate: r.dueDate, today }),
    closedAt: iso(r.closedAt),
    closedLate: r.closedLate,
    medicoLegal: r.medicoLegal,
    broughtDead: r.broughtDead,
    actions: counts ?? { total: 0, open: 0, overdue: 0 },
  };
}

/** ReviewDetail of a row the caller may see (`mayWrite`: holds quality.review.write). */
async function detailOf(db, r, { today, mayWrite }) {
  const actions = (await repo.actionsOf(db, r.id)).map((a) => actionView(a, today, false));
  const addenda = (await repo.addendaOf(db, r.id)).map((d) => ({ id: d.id, text: d.text, addedBy: person(d.byId, d.byName), addedAt: iso(d.addedAt) }));
  return {
    ...rowView(r, today, null),
    actions,
    version: r.version,
    admissionId: r.admissionId,
    edCaseId: r.edCaseId,
    meetingDate: r.meetingDate,
    attendees: r.attendees,
    findings: r.findings,
    classification: {
      deathClassification: r.deathClassification,
      lamaMainReason: r.lamaMainReason,
      lamaPreventable: r.lamaPreventable,
      referralAppropriate: r.referralAppropriate,
      referralGap: r.referralGap,
    },
    addenda,
    closedBy: person(r.closedById, r.closedByName),
    // Close is offered only when the server would accept it: not while the LAMA or death is still RECORDED (the patient has not left; SE-C3)
    youCan: { saveDraft: mayWrite && r.status === "OPEN", close: mayWrite && r.status === "OPEN" && (await repo.endRecordStatusOf(db, r.id)) !== "RECORDED", addAddendum: mayWrite && r.status === "CLOSED" },
  };
}

// ---- Reads
/** GET /quality/reviews?tab=&filter=&departmentId=&cursor= -> ReviewsAnswer. */
export async function listReviews({ prisma, caller, query, now }) {
  const today = hospitalDate(now);
  const scope = await scopeOrThrow(prisma, caller, REVIEW_READ);
  const after = decodeCursor(query.cursor, { instant: query.filter === "CLOSED" });
  const rows = await repo.listReviews(prisma, { kinds: REVIEW_TAB_KINDS[query.tab], filter: query.filter, departmentId: scope, pick: query.departmentId, today, after, limit: PAGE + 1 });
  const shown = rows.slice(0, PAGE);
  const counts = await repo.actionCounts(prisma, shown.map((r) => r.id), today);
  const last = shown.at(-1);
  return {
    now: now.toISOString(),
    today,
    tab: query.tab,
    filter: query.filter,
    departments: await repo.departmentsWithReviews(prisma, { departmentId: scope }),
    rows: shown.map((r) => rowView(r, today, counts.get(r.id))),
    nextCursor: rows.length > PAGE ? encodeCursor(query.filter === "CLOSED" ? last.closedText : last.dueDate, last.id) : null,
  };
}

/** GET /quality/review-actions?filter=&departmentId=&cursor= -> ActionsAnswer. */
export async function listActions({ prisma, caller, query, now }) {
  const today = hospitalDate(now);
  const scope = await scopeOrThrow(prisma, caller, REVIEW_READ);
  const after = decodeCursor(query.cursor, { instant: false });
  const rows = await repo.listActions(prisma, { filter: query.filter, departmentId: scope, pick: query.departmentId, today, after, limit: PAGE + 1 });
  const shown = rows.slice(0, PAGE);
  const last = shown.at(-1);
  return {
    now: now.toISOString(),
    today,
    rows: shown.map((a) => actionView(a, today, true)),
    nextCursor: rows.length > PAGE ? encodeCursor(last.dueDate, last.id) : null,
  };
}

/** GET /quality/reviews/:id -> { review }. Writes an ACCESS row (patient data). */
export async function getReview({ prisma, ctx, caller, id, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const scope = await scopeOrThrow(tx, caller, REVIEW_READ);
    const r = await repo.reviewRow(tx, id, { departmentId: scope });
    if (!r) throw problems.notFound();
    await recordAccess(tx, "case_review", id);
    return { review: await detailOf(tx, r, { today: hospitalDate(now), mayWrite: caller.perms.has(REVIEW_WRITE) }) };
  });
}

// ---- Writes
const reviewClosed = () => new HttpProblem(409, PROBLEM.REVIEW_CLOSED, "This review is closed: only an addendum can be added");
const stale = () => new HttpProblem(409, PROBLEM.NOTE_VERSION_STALE, "Someone saved this review since you opened it: reload and try again");

/** Locks the review the caller may write (404 outside the scope), refuses a closed or void one and a moved version. */
async function lockOpen(tx, { caller, id, version }) {
  const scope = await scopeOrThrow(tx, caller, REVIEW_WRITE);
  const r = await repo.lockReview(tx, id, { departmentId: scope });
  if (!r) throw problems.notFound();
  if (r.status !== "OPEN") throw reviewClosed();
  if (r.version !== version) throw stale();
  return r;
}

const classificationOf = (b) => ({
  deathClassification: b.deathClassification,
  lamaMainReason: b.lamaMainReason,
  lamaPreventable: b.lamaPreventable,
  referralAppropriate: b.referralAppropriate,
  referralGap: b.referralGap,
});

async function checkForm(tx, { kind, body, today }) {
  if (body.meetingDate !== null && body.meetingDate > today) throw fieldProblem("meetingDate", "The meeting date cannot be later than today");
  const stray = reviewClassificationStray(kind, classificationOf(body));
  if (stray.length > 0) throw fieldProblem(stray[0], "This does not belong to this kind of review");
  const owners = [...new Set(body.actions.map((a) => a.ownerId))];
  const serving = await repo.servingStaffIds(tx, owners);
  if (owners.some((o) => !serving.has(o))) throw fieldProblem("actions", "Choose an owner who is serving");
}

async function save({ prisma, ctx, caller, id, body, now, close }) {
  return withTx(prisma, ctx, async (tx) => {
    const today = hospitalDate(now);
    const r = await lockOpen(tx, { caller, id, version: body.version });
    await checkForm(tx, { kind: r.kind, body, today });
    if (close) {
      // A LAMA or referral can still be withdrawn, and a death voided, until the stay has ended: the review is closed after that (SE-C3).
      if ((await repo.endRecordStatusOf(tx, id)) === "RECORDED") {
        throw new HttpProblem(409, PROBLEM.CONFLICT, "The patient has not left yet: the review can be closed once the stay has ended");
      }
      const missing = reviewCloseProblems({ kind: r.kind, meetingDate: body.meetingDate, findings: body.findings, classification: classificationOf(body) }, today);
      if (missing.length > 0) throw new HttpProblem(409, PROBLEM.REVIEW_NOT_CLOSABLE, "This review cannot be closed yet", { missing });
    }
    await repo.replaceActions(tx, id, body.actions);
    if ((await repo.saveReview(tx, { id, version: body.version, close, f: body })) !== 1) throw stale();
    const row = await repo.reviewRow(tx, id);
    return { review: await detailOf(tx, row, { today, mayWrite: true }) };
  });
}

/** PUT /quality/reviews/:id/draft -> { review }. A draft save replaces the meeting, attendees, findings, classification and the open actions; done actions stay. */
export const saveDraft = (args) => save({ ...args, close: false });
/** POST /quality/reviews/:id/close -> { review }. 409 review_not_closable { missing } with every gap at once; closing after the due date is recorded as closed late (by the database). */
export const closeReview = (args) => save({ ...args, close: true });

/** POST /quality/reviews/:id/addendum (IK) -> { replayed, status: 201, review }: appended to a CLOSED review with who and when. */
export async function addAddendum({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      const scope = await scopeOrThrow(tx, caller, REVIEW_WRITE);
      const r = await repo.lockReview(tx, id, { departmentId: scope });
      if (!r) throw problems.notFound();
      if (r.status !== "CLOSED") throw new HttpProblem(409, PROBLEM.CONFLICT, "An addendum is added to a review once it is closed");
      if (r.version !== body.version) throw stale();
      await repo.insertAddendum(tx, { reviewId: id, staffId: caller.staffId, text: body.text });
      return { status: 201, resourceId: id };
    });
    const row = await repo.reviewRow(tx, id);
    return { replayed: out.replayed, status: out.status, review: await detailOf(tx, row, { today: hospitalDate(now), mayWrite: true }) };
  });
}

/** POST /quality/review-actions/:id/done -> { action }. Only the action's owner (a 404 for anyone else); allowed after the review has closed. */
export async function markDone({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const a = await repo.lockAction(tx, id);
    if (!a || !caller.staffId || a.ownerId !== caller.staffId || a.removedAt !== null || a.reviewStatus === "VOID") throw problems.notFound();
    if (a.status === "DONE") throw new HttpProblem(409, PROBLEM.REVIEW_ACTION_DONE, "This action is already marked done");
    if (a.version !== body.version) throw stale();
    if ((await repo.markActionDone(tx, { id, version: body.version, note: body.note })) !== 1) throw stale();
    return { action: actionView(await repo.actionRow(tx, id), hospitalDate(now), false) };
  });
}

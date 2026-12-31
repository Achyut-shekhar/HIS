// The medical record of an ended stay (slice 26, E2 to E6): the work list, the record with its completeness, coding and history, receiving the file, the manual tick,
// accepting an item as missing, saving the coding and closing. Lock order: the admission FOR UPDATE, then the chart row (the same as every end-record write, so a close
// and a late write of the stay serialise). The guards (HIS34) are the backstop for each rule checked here; HIS34 itself is answered as 409 record_closed.
// A stay that has not ended is a 404 (the officer never sees one). Nothing here reads the restricted medico-legal record.
import { ageOn, hospitalDate } from "@his/shared/dates";
import { ageText } from "@his/shared/patient-rules";
import { PROBLEM } from "@his/shared/problems";
import {
  CHARTS_REFRESH_SECONDS,
  CODING_PROBLEM_TEXT,
  RECORD_BLOCKER_TEXT,
  OVERDUE_AFTER_DAYS,
  chartOverdue,
  codingProblems,
  daysSinceEnd,
  itemResolved,
  retainUntil,
  retentionClassFor,
  ruleInForce,
} from "@his/shared/records-rules";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { completenessOf, medicoLegalOf } from "./completeness.js";
import * as repo from "./charts.repo.js";
import { CLOSE, CODE, READ } from "./charts.scope.js";

export const PAGE = 30;
export const ACCEPT_SCOPE = "records.chart.exception";
export const SEARCH_LIMIT = 30;
export const REOPEN_SCOPE = "records.chart.reopen";

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const person = (staffId, fullName) => (fullName === null || fullName === undefined ? null : { staffId: staffId ?? null, fullName });
const held = (caller, code) => caller.perms?.has(code) === true;
const fieldProblem = (field, message) => problems.validation([{ field, message }]);
const stale = () => problems.conflict("Someone changed this record since you opened it: reload and try again");
const recordClosed = () => new HttpProblem(409, PROBLEM.RECORD_CLOSED, "The medical record is closed: reopen it to change it");

// A stay's chart status: NOT_STARTED until the officer first acts on it.
const statusOf = (chart) => chart?.status ?? "NOT_STARTED";
const isClosed = (chart) => chart?.status === "CLOSED";

// ---- Cursors: "<microsecond instant>|<id>", base64url. Only one this server made decodes.
const CURSOR = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
export const encodeCursor = (key, id) => Buffer.from(`${key}|${id}`).toString("base64url");
export function decodeCursor(text) {
  if (text === undefined) return null;
  const m = /^[A-Za-z0-9_-]{1,100}$/.test(text) ? CURSOR.exec(Buffer.from(text, "base64url").toString("utf8")) : null;
  if (!m) throw fieldProblem("cursor", "Not a valid page");
  return { key: m[1], id: m[2] };
}

// ---- Coding as the rules take it, and as the contract shows it
function codingOf(diagnoses, procedures) {
  const live = (role) => diagnoses.filter((d) => d.role === role).sort((a, b) => a.position - b.position);
  const row = (d) => (d ? { code: d.code, title: d.title } : null);
  return {
    principal: row(live("PRINCIPAL")[0]),
    secondary: live("SECONDARY").map((d) => ({ code: d.code, title: d.title })),
    externalCause: row(live("EXTERNAL_CAUSE")[0]),
    underlyingCause: row(live("UNDERLYING_DEATH")[0]),
    procedures: procedures.map((p) => ({ code: p.code, title: p.title, system: p.system, doneOn: p.doneOn, otCaseId: p.otCaseId })),
  };
}
const rulesInput = (coding) => ({
  principal: coding.principal?.code ?? null,
  secondary: coding.secondary.map((c) => c.code),
  externalCause: coding.externalCause?.code ?? null,
  underlyingCause: coding.underlyingCause?.code ?? null,
  procedures: coding.procedures.map((p) => ({ code: p.code, doneOn: p.doneOn })),
});

/** What stops Close now: [{ code, text }] (empty when it can close). */
function blockersOf({ chart, completeness, coding, endKind }) {
  if (isClosed(chart)) return [{ code: "ALREADY_CLOSED", text: RECORD_BLOCKER_TEXT.ALREADY_CLOSED }];
  const out = [];
  if (completeness.items.some((i) => !itemResolved(i))) out.push({ code: "ITEMS_OPEN", text: RECORD_BLOCKER_TEXT.ITEMS_OPEN });
  out.push(...codingProblems(rulesInput(coding), { endKind, forClose: true }));
  return out;
}

// ---- The work list
/** ChartRows of the candidate stays `rows` (one facts query, one exceptions query, one coded query for all of them). */
async function rowViews(db, rows, { today }) {
  const ids = rows.map((r) => r.admissionId);
  const facts = new Map((await repo.factsOf(db, ids)).map((f) => [f.id, f]));
  const chartIds = rows.map((r) => r.chartId).filter(Boolean);
  const exceptions = await repo.exceptionsOf(db, chartIds);
  const coded = await repo.codedIds(db, ids);
  const live = await repo.liveCodingOf(db, ids);
  /** Whether the saved coding of the stay would let Close through: the same rules close applies (the principal, an external cause for an injury, the underlying cause of a death, active codes). */
  const codingReady = (admissionId, endKind) => {
    const mine = live.diagnoses.filter((d) => d.admissionId === admissionId);
    const codes = (role) => mine.filter((d) => d.role === role).sort((a, b) => a.position - b.position).map((d) => d.code);
    const coding = { principal: codes("PRINCIPAL")[0] ?? null, secondary: codes("SECONDARY"), externalCause: codes("EXTERNAL_CAUSE")[0] ?? null, underlyingCause: codes("UNDERLYING_DEATH")[0] ?? null, procedures: [] };
    return codingProblems(coding, { endKind, forClose: true }).length === 0 && mine.every((d) => d.active) && !live.inactiveProcedures.has(admissionId);
  };
  return rows.map((r) => {
    const f = facts.get(r.admissionId);
    const chart = r.chartId ? { fileReceivedOn: r.fileReceivedOn, paperPagesFiled: r.paperPagesFiled } : null;
    const c = completenessOf(f, chart, exceptions.filter((x) => x.chartId === r.chartId));
    const closed = r.chartStatus === "CLOSED";
    return {
      view: {
        admissionId: r.admissionId,
        ipNo: r.ipNo,
        patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
        department: { id: r.departmentId, name: r.departmentName },
        consultant: person(r.consultantId, r.consultantName),
        endKind: r.endKind,
        endedAt: iso(r.endedAt),
        daysSinceEnd: daysSinceEnd(r.endedOn, today),
        overdue: chartOverdue({ endedAt: r.endedOn, today, closed }),
        status: r.chartStatus ?? "NOT_STARTED",
        completeness: { resolved: c.resolved, total: c.total },
        coded: coded.has(r.admissionId),
        medicoLegal: medicoLegalOf(f),
        closedAt: closed ? iso(r.closedAt) : null,
        retainUntil: closed ? r.retainUntil : null,
        retentionHold: closed && r.retentionClass !== null && r.retainUntil === null,
        changedAfterClosure: r.changedAfterClosure === true,
      },
      key: r.endedKey,
      id: r.admissionId,
      ready: !closed && c.resolved === c.total && coded.has(r.admissionId) && codingReady(r.admissionId, r.endKind),
    };
  });
}

/** GET /records/charts?tab=&departmentId=&endKind=&endedFrom=&endedTo=&overdue=&cursor= -> ChartListAnswer. */
export async function listCharts({ prisma, query, now }) {
  const today = hospitalDate(now);
  const after = decodeCursor(query.cursor);
  const filters = { departmentId: query.departmentId, endKind: query.endKind, endedFrom: query.endedFrom, endedTo: query.endedTo, overdue: query.overdue };
  const common = { filters, today, overdueDays: OVERDUE_AFTER_DAYS };
  // One consistent read for the answer's numbers: a read-only transaction would be heavier than the staleness of a polled list.
  const open = await repo.listCandidates(prisma, { tab: "TO_DO", ...common });
  const openViews = await rowViews(prisma, open, { today });
  const closedCounts = await repo.closedCounts(prisma, common);
  const counts = { TO_DO: openViews.length, READY: openViews.filter((v) => v.ready).length, CLOSED: closedCounts.closed, CHANGED: closedCounts.changed, DUE_REVIEW: closedCounts.due };

  let shown;
  let more;
  if (query.tab === "TO_DO" || query.tab === "READY") {
    const all = query.tab === "READY" ? openViews.filter((v) => v.ready) : openViews;
    const rest = after ? all.filter((v) => v.key > after.key || (v.key === after.key && v.id > after.id)) : all;
    shown = rest.slice(0, PAGE);
    more = rest.length > PAGE;
  } else {
    const rows = await repo.listCandidates(prisma, { tab: query.tab, ...common, after, limit: PAGE + 1 });
    const views = await rowViews(prisma, rows.slice(0, PAGE), { today });
    shown = views;
    more = rows.length > PAGE;
  }
  const last = shown.at(-1);
  return {
    now: now.toISOString(),
    today,
    refreshSeconds: CHARTS_REFRESH_SECONDS,
    tab: query.tab,
    counts,
    departments: await repo.departmentsWithEndedStays(prisma),
    rows: shown.map((v) => v.view),
    nextCursor: more && last ? encodeCursor(last.key, last.id) : null,
  };
}

// ---- The record
async function suggestionsOf(db, stay) {
  const [prov, finals, cert, procs] = await Promise.all([
    repo.provisionalCode(db, stay.admissionRequestId),
    repo.latestFinalDiagnoses(db, stay.admissionId),
    stay.endKind === "DEATH" ? repo.latestCertificate(db, stay.endRecordId) : null,
    repo.otProcedures(db, stay.admissionId),
  ]);
  return {
    provisional: prov ? { code: prov.code, title: prov.title } : null,
    finalDiagnoses: finals,
    deathCause: cert ? { immediate: cert.immediate, antecedentB: cert.antecedentB, antecedentC: cert.antecedentC, otherConditions: cert.otherConditions } : null,
    procedures: procs.map((p) => ({ otCaseId: p.otCaseId, procedure: p.procedure, date: p.date, service: p.service })),
  };
}

/** The RecordView of the ENDED stay `stay` (a stayRow), for the caller. */
async function recordView(db, stay, { caller, now }) {
  const today = hospitalDate(now);
  const chart = await repo.chartOf(db, stay.admissionId);
  const [f] = await repo.factsOf(db, [stay.admissionId]);
  const exceptions = chart ? await repo.exceptionsOf(db, [chart.id]) : [];
  const completeness = completenessOf(f, chart, exceptions);
  const coding = chart ? codingOf(await repo.diagnosesOf(db, [chart.id]), await repo.proceduresOf(db, chart.id)) : codingOf([], []);
  const history = chart ? (await repo.eventsOf(db, chart.id)).map((e) => ({ kind: e.kind, closureNo: e.closureNo, at: iso(e.at), by: person(e.byId, e.byName), reason: e.reason, approvalRequestId: e.approvalRequestId })) : [];
  const closed = isClosed(chart);
  const changed = chart && closed ? await repo.changedAfter(db, { encounterId: stay.encounterId, closedAt: chart.closedAt }) : [];
  const reopenPending = chart ? await repo.reopenPendingOf(db, chart.id) : null;
  const blockers = blockersOf({ chart, completeness, coding, endKind: stay.endKind });
  const mayWork = !closed;
  return {
    admissionId: stay.admissionId,
    ipNo: stay.ipNo,
    patient: {
      id: stay.patientId,
      uhid: stay.uhid,
      fullName: stay.patientName,
      sex: stay.sex,
      ageText: ageText(stay.birthDate, today, { estimated: stay.birthDateEstimated === true }),
      ageYears: ageOn(stay.birthDate, today).years,
    },
    department: { id: stay.departmentId, name: stay.departmentName },
    consultant: person(stay.consultantId, stay.consultantName),
    ward: stay.unitId ? { id: stay.unitId, name: stay.unitName } : null,
    bed: stay.bedId ? { id: stay.bedId, code: stay.bedCode } : null,
    admittedAt: iso(stay.admittedAt),
    endKind: stay.endKind,
    endedAt: iso(stay.endedAt),
    daysSinceEnd: daysSinceEnd(stay.endedOn, today),
    overdue: chartOverdue({ endedAt: stay.endedOn, today, closed }),
    medicoLegal: completeness.medicoLegal,
    chart: {
      id: chart?.id ?? null,
      status: statusOf(chart),
      version: chart?.version ?? 0,
      fileReceivedOn: chart?.fileReceivedOn ?? null,
      fileReceivedBy: chart?.fileReceivedById ? person(chart.fileReceivedById, chart.fileReceivedByName) : null,
      closureNo: chart?.closureNo ?? 0,
      closedAt: iso(chart?.closedAt),
      closedBy: chart?.closedById ? person(chart.closedById, chart.closedByName) : null,
      retentionClass: closed ? chart.retentionClass : null,
      retainUntil: closed ? chart.retainUntil : null,
      retentionHold: closed && chart.retentionClass !== null && chart.retainUntil === null,
      retentionRuleId: closed ? chart.retentionRuleId : null,
    },
    completeness: { items: completeness.items, resolved: completeness.resolved, total: completeness.total },
    coding,
    suggestions: await suggestionsOf(db, stay),
    history,
    changedAfterClosure: changed.map((c) => ({ kind: c.kind, reportId: c.reportId, test: c.test, versionNo: c.versionNo, changedAt: iso(c.changedAt), by: person(c.byId, c.byName) ?? { staffId: null, fullName: "Unknown" } })),
    reopenPending: reopenPending ?? null,
    blockers,
    youCan: {
      receive: mayWork && held(caller, CODE),
      tickManual: mayWork && held(caller, CODE),
      acceptMissing: mayWork && held(caller, CODE),
      saveCoding: mayWork && held(caller, CODE),
      close: mayWork && held(caller, CLOSE) && blockers.length === 0,
      proposeReopen: closed && held(caller, "records.chart.reopen.propose") && reopenPending === null,
      openChart: held(caller, READ),
    },
  };
}

/** GET /records/charts/:admissionId -> { chart }. The record of an ENDED stay (a 404 for any other); writes an ACCESS row for the admission (as the chart does). */
export async function getChart({ prisma, ctx, caller, admissionId, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const stay = await repo.stayRow(tx, admissionId);
    if (!stay) throw problems.notFound();
    await recordAccess(tx, "admission", admissionId);
    return { chart: await recordView(tx, stay, { caller, now }) };
  });
}

// ---- Writes. Each takes the admission FOR UPDATE, then the chart; a chart that does not exist yet is created by the first write (version 0).
/**
 * Locks the stay and its chart for a write that changes the record: 404 unless ENDED, 409 record_closed when CLOSED, 409 conflict when the version the caller saw is not
 * the chart's (0 before the first save: the chart is created here). Returns { stay, chart } with chart { id, status, version, ... } (a fresh one is version 0).
 */
async function lockedChart(tx, { admissionId, version, fileReceivedOn = null, fileReceivedById = null }) {
  const stay = await repo.stayRow(tx, admissionId);
  if (!stay) throw problems.notFound();
  const adm = await repo.lockAdmission(tx, admissionId);
  if (!adm || adm.status !== "ENDED") throw problems.notFound();
  let chart = await repo.lockChart(tx, admissionId);
  if (chart === null) {
    if (version !== 0) throw stale();
    const id = await repo.insertChart(tx, { admissionId, patientId: stay.patientId, fileReceivedOn, fileReceivedById });
    chart = { id, status: "OPEN", version: 0, closureNo: 0, created: true };
  } else {
    if (chart.status === "CLOSED") throw recordClosed();
    if (chart.version !== version) throw stale();
  }
  return { stay, chart };
}

const need = (staffId) => {
  if (!staffId) throw problems.forbidden();
  return staffId;
};

/** POST /records/charts/:admissionId/receive -> { chart }: the physical file received (a date from the day the stay ended to today). */
export async function receiveFile({ prisma, ctx, caller, admissionId, body, now }) {
  const staffId = need(caller.staffId);
  const today = hospitalDate(now);
  return withTx(prisma, ctx, async (tx) => {
    const pre = await repo.stayRow(tx, admissionId);
    if (!pre) throw problems.notFound();
    if (body.receivedOn > today) throw fieldProblem("receivedOn", "The file cannot be received in the future");
    if (body.receivedOn < pre.endedOn) throw fieldProblem("receivedOn", "The file cannot be received before the stay ended");
    const { chart } = await lockedChart(tx, { admissionId, version: body.version, fileReceivedOn: body.receivedOn, fileReceivedById: staffId });
    // A chart made by this very request already has the file recorded; an existing one is updated.
    if (!chart.created && (await repo.saveFileReceived(tx, { id: chart.id, version: body.version, receivedOn: body.receivedOn, staffId })) !== 1) throw stale();
    if (chart.created && (await repo.bumpVersion(tx, { id: chart.id, version: 0 })) !== 1) throw stale();
    return { chart: await recordView(tx, (await repo.stayRow(tx, admissionId)), { caller, now }) };
  });
}

/** PUT /records/charts/:admissionId/manual-items -> { chart }: tick or untick Paper pages filed. */
export async function tickManual({ prisma, ctx, caller, admissionId, body, now }) {
  need(caller.staffId);
  return withTx(prisma, ctx, async (tx) => {
    const { chart } = await lockedChart(tx, { admissionId, version: body.version });
    if ((await repo.savePaperTick(tx, { id: chart.id, version: body.version, filed: body.paperPagesFiled })) !== 1) throw stale();
    return { chart: await recordView(tx, await repo.stayRow(tx, admissionId), { caller, now }) };
  });
}

/** POST /records/charts/:admissionId/exceptions (IK) -> { replayed, chart }: accept a missing item as missing, with a reason. 409 accept_not_needed for an item that is complete, does not apply or is accepted already. */
export async function acceptMissing({ prisma, ctx, idem, caller, admissionId, body, now }) {
  const staffId = need(caller.staffId);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      const { stay, chart } = await lockedChart(tx, { admissionId, version: body.version });
      const [f] = await repo.factsOf(tx, [admissionId]);
      const existing = await repo.exceptionsOf(tx, [chart.id]);
      const record = chart.created ? { fileReceivedOn: null, paperPagesFiled: false } : await repo.chartOf(tx, admissionId);
      void stay;
      const item = completenessOf(f, record, existing).items.find((i) => i.id === body.itemId);
      if (!item || item.status !== "missing" || item.accepted) {
        throw new HttpProblem(409, PROBLEM.ACCEPT_NOT_NEEDED, "That item is complete, does not apply to this stay, or is already accepted as missing");
      }
      await repo.insertException(tx, { chartId: chart.id, itemId: body.itemId, reason: body.reason, staffId });
      if ((await repo.bumpVersion(tx, { id: chart.id, version: body.version })) !== 1) throw stale();
      return { status: 201, resourceId: chart.id };
    });
    return { replayed: out.replayed, status: out.status, chart: await recordView(tx, await repo.stayRow(tx, admissionId), { caller, now }) };
  });
}

const CODE_PROBLEM_TEXT = Object.freeze({
  CODE_UNKNOWN: "Choose a code from the ICD-10 list: this one is not in it or is no longer active",
  PROCEDURE_UNKNOWN: "Choose a procedure from the procedure list: this one is not in it or is no longer active",
  PROCEDURE_DATE_INVALID: "A procedure is done from the day of admission to today",
  OT_CASE_NOT_OF_STAY: "That operation theatre case belongs to another stay",
});
const codingInvalid = (list) => new HttpProblem(409, PROBLEM.CODING_INVALID, "The coding breaks a rule", { problems: list });

/** PUT /records/charts/:admissionId/coding -> { chart }: the draft coding replaces the saved one. The structural rules and the master lists are checked; the missing parts are checked at close. */
export async function saveCoding({ prisma, ctx, caller, admissionId, body, now }) {
  need(caller.staffId);
  const today = hospitalDate(now);
  return withTx(prisma, ctx, async (tx) => {
    const { stay, chart } = await lockedChart(tx, { admissionId, version: body.version });
    const found = [...codingProblems(body, { endKind: stay.endKind, forClose: false })];
    const codes = [...new Set([body.principal, ...body.secondary, body.externalCause, body.underlyingCause].filter(Boolean))];
    const active = await repo.activeIcd10(tx, codes);
    if (codes.some((c) => !active.has(c))) found.push({ code: "CODE_UNKNOWN", text: CODE_PROBLEM_TEXT.CODE_UNKNOWN });
    const procCodes = [...new Set(body.procedures.map((p) => p.code))];
    const activeProc = await repo.activeProcedures(tx, procCodes);
    if (procCodes.some((c) => !activeProc.has(c))) found.push({ code: "PROCEDURE_UNKNOWN", text: CODE_PROBLEM_TEXT.PROCEDURE_UNKNOWN });
    const admittedOn = hospitalDate(stay.admittedAt);
    if (body.procedures.some((p) => p.doneOn > today || p.doneOn < admittedOn)) found.push({ code: "PROCEDURE_DATE_INVALID", text: CODE_PROBLEM_TEXT.PROCEDURE_DATE_INVALID });
    const cases = await repo.otCaseIdsOf(tx, admissionId);
    if (body.procedures.some((p) => p.otCaseId !== null && !cases.has(p.otCaseId))) found.push({ code: "OT_CASE_NOT_OF_STAY", text: CODE_PROBLEM_TEXT.OT_CASE_NOT_OF_STAY });
    if (found.length > 0) throw codingInvalid(found);

    await repo.supersedeDiagnoses(tx, chart.id);
    await repo.supersedeProcedures(tx, chart.id);
    if (body.principal) await repo.insertDiagnosis(tx, { chartId: chart.id, role: "PRINCIPAL", code: body.principal, position: 0 });
    for (const [i, code] of body.secondary.entries()) await repo.insertDiagnosis(tx, { chartId: chart.id, role: "SECONDARY", code, position: i + 1 });
    if (body.externalCause) await repo.insertDiagnosis(tx, { chartId: chart.id, role: "EXTERNAL_CAUSE", code: body.externalCause, position: 0 });
    if (body.underlyingCause) await repo.insertDiagnosis(tx, { chartId: chart.id, role: "UNDERLYING_DEATH", code: body.underlyingCause, position: 0 });
    for (const [i, p] of body.procedures.entries()) await repo.insertProcedure(tx, { chartId: chart.id, code: p.code, doneOn: p.doneOn, otCaseId: p.otCaseId, position: i + 1 });
    if ((await repo.bumpVersion(tx, { id: chart.id, version: body.version })) !== 1) throw stale();
    return { chart: await recordView(tx, await repo.stayRow(tx, admissionId), { caller, now }) };
  });
}

/** POST /records/charts/:admissionId/close -> { chart }. 409 record_incomplete { blockers }, coding_invalid { problems }, record_closed (already), conflict (stale version). */
export async function closeChart({ prisma, ctx, caller, admissionId, body, now }) {
  const staffId = need(caller.staffId);
  const today = hospitalDate(now);
  return withTx(prisma, ctx, async (tx) => {
    const stay = await repo.stayRow(tx, admissionId);
    if (!stay) throw problems.notFound();
    const adm = await repo.lockAdmission(tx, admissionId);
    if (!adm || adm.status !== "ENDED") throw problems.notFound();
    const chart = await repo.lockChart(tx, admissionId);
    if (chart?.status === "CLOSED") throw recordClosed();
    if ((chart?.version ?? 0) !== body.version) throw stale();
    // Everything below is read after the locks: a late write of the stay (which holds the admission FOR SHARE) has committed or waits for this close.
    const [f] = await repo.factsOf(tx, [admissionId]);
    const full = chart ? await repo.chartOf(tx, admissionId) : null;
    const exceptions = chart ? await repo.exceptionsOf(tx, [chart.id]) : [];
    const completeness = completenessOf(f, full, exceptions);
    const coding = chart ? codingOf(await repo.diagnosesOf(tx, [chart.id]), await repo.proceduresOf(tx, chart.id)) : codingOf([], []);
    const blockers = blockersOf({ chart: full, completeness, coding, endKind: stay.endKind });
    if (blockers.length > 0) {
      const itemsOpen = blockers.some((b) => b.code === "ITEMS_OPEN");
      if (itemsOpen || chart === null) throw new HttpProblem(409, PROBLEM.RECORD_INCOMPLETE, "The record cannot be closed yet", { blockers });
      throw codingInvalid(blockers.filter((b) => b.code in CODING_PROBLEM_TEXT));
    }
    // The saved codes are checked against the master again: a code withdrawn since the save is not closed into the record.
    const stillUnknown = [];
    const saved = [coding.principal, ...coding.secondary, coding.externalCause, coding.underlyingCause].filter(Boolean).map((c) => c.code);
    const activeNow = await repo.activeIcd10(tx, [...new Set(saved)]);
    if (saved.some((c) => !activeNow.has(c))) stillUnknown.push({ code: "CODE_UNKNOWN", text: CODE_PROBLEM_TEXT.CODE_UNKNOWN });
    const savedProcs = [...new Set(coding.procedures.map((x) => x.code))];
    const activeProcs = await repo.activeProcedures(tx, savedProcs);
    if (savedProcs.some((c) => !activeProcs.has(c))) stillUnknown.push({ code: "PROCEDURE_UNKNOWN", text: CODE_PROBLEM_TEXT.PROCEDURE_UNKNOWN });
    if (stillUnknown.length > 0) throw codingInvalid(stillUnknown);
    // Retention: the class of the stay, the rule in force today, the date it gives (a hold has none).
    const medicoLegal = medicoLegalOf(f);
    const retentionClass = retentionClassFor({ medicoLegal, endKind: stay.endKind, birthDate: stay.birthDate, admittedOn: hospitalDate(stay.admittedAt) });
    const rule = ruleInForce(await repo.retentionRules(tx), retentionClass, today);
    if (!rule) throw new HttpProblem(409, PROBLEM.CONFLICT, "No retention rule is in force for this kind of record: ask the medical superintendent to approve one");
    const until = retainUntil({ rule, endedOn: stay.endedOn, birthDate: stay.birthDate });
    const closureNo = chart.closureNo + 1;
    if ((await repo.closeChart(tx, { id: chart.id, version: body.version, closureNo, staffId, retentionClass, retainUntil: until, retentionRuleId: rule.id })) !== 1) throw stale();
    await repo.insertEvent(tx, { chartId: chart.id, kind: "CLOSED", closureNo, staffId });
    return { chart: await recordView(tx, await repo.stayRow(tx, admissionId), { caller, now }) };
  });
}

// ---- The masters' searches
/** GET /records/icd10-codes?q= and /procedure-codes?q=: active codes by code prefix or title words, at most 30. */
export const searchIcd10 = async (prisma, q) => ({ codes: await repo.searchIcd10(prisma, q, SEARCH_LIMIT) });
export const searchProcedures = async (prisma, q) => ({ codes: await repo.searchProcedures(prisma, q, SEARCH_LIMIT) });


/** The reads the Records to complete list shares with this feature (a feature calls another feature's service, never its repository). */
export const deficiencyReads = { departmentOfStaff: repo.departmentOfStaff, openStays: repo.openStays, factsOf: repo.factsOf, exceptionsOf: repo.exceptionsOf };

// ---- Reopening (E7)
/**
 * POST /records/charts/:admissionId/reopen (IK) { reason, version } -> { replayed, status: 201, approvalRequestId }. Only a CLOSED record (409 record_not_closed), at the version the
 * officer saw (409 conflict); one proposal waits at a time (409 record_reopen_pending). The medical superintendent decides in Approvals (kind records.chart_reopen).
 */
export async function proposeReopen({ prisma, ctx, idem, caller, admissionId, body, approvals }) {
  const staffId = need(caller.staffId);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      const stay = await repo.stayRow(tx, admissionId);
      if (!stay) throw problems.notFound();
      const adm = await repo.lockAdmission(tx, admissionId);
      if (!adm || adm.status !== "ENDED") throw problems.notFound();
      const chart = await repo.lockChart(tx, admissionId);
      if (!chart || chart.status !== "CLOSED") throw new HttpProblem(409, PROBLEM.RECORD_NOT_CLOSED, "Only a closed record can be reopened");
      if (chart.version !== body.version) throw stale();
      const pending = await repo.reopenPendingOf(tx, chart.id);
      if (pending) throw new HttpProblem(409, PROBLEM.RECORD_REOPEN_PENDING, "A reopening of this record already waits for the medical superintendent", { approvalRequestId: pending.approvalRequestId });
      const proposalId = await repo.insertReopenProposal(tx, { chartId: chart.id, closureNo: chart.closureNo, reason: body.reason, staffId });
      const req = await approvals.requestApproval(tx, { kind: "records.chart_reopen", subjectId: proposalId, summary: `Reopen the medical record of stay ${stay.ipNo}` });
      return { status: 201, resourceId: req.id };
    });
    return { replayed: out.replayed, status: out.status, approvalRequestId: out.resourceId };
  });
}

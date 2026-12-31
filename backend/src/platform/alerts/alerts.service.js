// The alert engine's API (slice 34, E3): the bell's count, My alerts, one alert, acknowledging it, every alert, the acknowledgement-times report and the acknowledgement-time settings.
// Shapes: shared/src/contracts/alerts.js. A login linked to a staff record sees and acknowledges its own alerts (no permission); alerts.read_all reads every alert but never acknowledges one.
// A guessed id, or an alert the caller was not told of and may not read, is 404 (the existence of an alert is not told to anyone who may not read it).
import { ALERT_KINDS, ALERT_KIND_CODES, ALERT_KIND_LABELS, ALERT_LIMITS, ALERT_RANGE_DAYS, ALERT_SETTING_SLOTS, alertOpenPathFor, CRITICAL_LIST_PERMISSIONS, ackMinutesInForce, ackStats, isAlertOverdue, isValidAckMinutes, levelHasDeadline, levelSpec, minutesToAcknowledge } from "@his/shared/alert-rules";
import { addDays, hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import * as repo from "./alerts.repo.js";

export const ACK_SCOPE = "alerts.acknowledge";
export const SETTING_SCOPE = "alerts.setting";
export const PAGE = 50;
const READ_ALL = "alerts.read_all";
const MANAGE_SETTINGS = "alerts.settings.manage";

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const person = (id, name) => (id ? { staffId: id, fullName: name } : null);
const validation = (field, message) => problems.validation([{ field, message }]);

/** The staff id of the session; 403 no_staff_record when the login has none. */
export function ownStaffId(caller) {
  if (!caller.staffId) throw new HttpProblem(403, PROBLEM.NO_STAFF_RECORD, "This login is not linked to a staff record");
  return caller.staffId;
}
const mayReadAll = (caller) => caller.perms.get(READ_ALL)?.all === true;

function decodeCursor(cursor) {
  if (cursor === undefined || cursor === null) return null;
  try {
    const { t, id } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof t === "string" && typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) && !Number.isNaN(Date.parse(t)) && t.length < 40) return { t, id };
  } catch {
    // fall through
  }
  throw validation("cursor", "Not a valid page");
}
const encodeCursor = (row) => Buffer.from(JSON.stringify({ t: row.raisedKey, id: row.id }), "utf8").toString("base64url");
function paged(rows) {
  const more = rows.length > PAGE;
  const shown = more ? rows.slice(0, PAGE) : rows;
  return { shown, nextCursor: more ? encodeCursor(shown[shown.length - 1]) : null };
}

const patientOf = (r) => (r.patientId ? { id: r.patientId, uhid: r.uhid, fullName: r.patientName } : null);
const overdueOf = (r, now) => isAlertOverdue({ status: r.status, levelStartedAt: r.levelStartedAt, levelDueAt: r.levelDueAt }, now);

function myRow(r, now, isLiveRecipient, caller) {
  return {
    id: r.id,
    kind: r.kind,
    kindLabel: ALERT_KIND_LABELS[r.kind],
    severity: r.severity,
    title: r.title,
    raisedAt: iso(r.raisedAt),
    level: r.level,
    levelStartedAt: iso(r.levelStartedAt),
    levelDueAt: iso(r.levelDueAt),
    status: r.status,
    overdue: overdueOf(r, now),
    patient: patientOf(r),
    openPath: alertOpenPathFor(r.kind, r.sourceId, { visitId: caller.perms.get("opd.visit.read")?.all === true ? (r.visitId ?? null) : null, canOpenCriticalList: CRITICAL_LIST_PERMISSIONS.some((c) => caller.perms.has(c)) }),
    acknowledgedAt: iso(r.acknowledgedAt),
    youCan: { acknowledge: r.status === "OPEN" && isLiveRecipient },
  };
}

// ---- The bell and My alerts
export async function countMine({ prisma, caller }) {
  return { open: await repo.countOpenFor(prisma, ownStaffId(caller)) };
}

export async function searchMine({ prisma, caller, body, now }) {
  const staffId = ownStaffId(caller);
  const rows = await repo.mineRows(prisma, { staffId, tab: body.tab, now: now(), cursor: decodeCursor(body.cursor), limit: PAGE + 1 });
  const { shown, nextCursor } = paged(rows);
  const at = now();
  // Every row of the first two tabs is one the caller was told of; the acknowledging tab's rows are not open, so nothing can be acknowledged there.
  return { rows: shown.map((r) => myRow(r, at, body.tab !== "ACKNOWLEDGED_BY_ME", caller)), nextCursor };
}

// ---- One alert
export async function getAlert({ prisma, ctx, caller, id, now }) {
  const staffId = ownStaffId(caller);
  const row = await repo.alertRow(prisma, id);
  const recipient = row ? await repo.isRecipient(prisma, id, staffId) : false;
  if (!row || !(recipient || mayReadAll(caller))) throw problems.notFound();
  if (row.patientId) await withTx(prisma, ctx, (tx) => recordAccess(tx, "patient", row.patientId)); // the alert names a patient: who opened it is logged, like a chart
  return { alert: await detailOf(prisma, row, staffId, now(), caller) };
}

async function detailOf(db, row, staffId, now, caller) {
  const [recipients, events] = await Promise.all([repo.recipientsOf(db, row.id), repo.eventsOf(db, row.id)]);
  const mine = recipients.some((r) => r.staffId === staffId);
  const live = mine && (await repo.isLiveRecipient(db, row.id, staffId));
  return {
    ...myRow(row, now, live, caller),
    sourceKind: row.sourceKind,
    sourceId: row.sourceId,
    named: person(row.namedId, row.namedName),
    department: row.departmentId ? { id: row.departmentId, name: row.departmentName } : null,
    unit: row.unitId ? { id: row.unitId, name: row.unitName } : null,
    ackNote: row.ackNote,
    acknowledgedBy: person(row.ackById, row.ackByName),
    settledAt: iso(row.settledAt),
    settledReason: row.settledReason,
    noRecipients: row.status === "OPEN" && row.noRecipientsAtAll,
    recipients: recipients.map((r) => ({ staffId: r.staffId, fullName: r.fullName, designation: r.designation, level: r.level, addedAt: iso(r.addedAt), isMe: r.staffId === staffId })),
    timeline: events.map((e) => ({ kind: e.kind, level: e.level, at: iso(e.at), by: person(e.byId, e.byName), note: e.note })),
  };
}

// ---- Acknowledging
/** POST /alerts/:id/acknowledge: { replayed, alert }. 404 not seen; 403 not_alert_recipient; 409 alert_not_open. */
export async function acknowledge({ prisma, ctx, caller, idem, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await repo.lockTimeout(tx);
      const a = await repo.lockAlert(tx, id);
      if (!a) throw problems.notFound();
      const recipient = await repo.isRecipient(tx, id, staffId);
      if (!recipient && !mayReadAll(caller)) throw problems.notFound();
      if (!recipient || !(await repo.isLiveRecipient(tx, id, staffId))) {
        throw new HttpProblem(403, PROBLEM.NOT_ALERT_RECIPIENT, "Only a person this alert has reached acknowledges it");
      }
      if (a.status !== "OPEN") throw new HttpProblem(409, PROBLEM.ALERT_NOT_OPEN, "This alert has been acknowledged, settled or cancelled already");
      const at = now();
      await repo.acknowledge(tx, { alertId: id, staffId, at, note: body.note });
      await repo.insertEvent(tx, { alertId: id, kind: "ACKNOWLEDGED", level: a.level, at, by: staffId, note: body.note });
      return { status: 200, resourceId: id };
    });
    const row = await repo.alertRow(tx, id);
    return { replayed: out.replayed, alert: await detailOf(tx, row, staffId, now(), caller) };
  });
}

// ---- Every alert, the report, the settings
export const lookups = () => ({
  kinds: ALERT_KIND_CODES.map((kind) => ({
    kind,
    label: ALERT_KINDS[kind].label,
    severity: ALERT_KINDS[kind].severity,
    levels: ALERT_KINDS[kind].levels.map((l) => ({ level: l.level, recipientType: l.type, defaultMinutes: l.defaultMinutes })),
  })),
});

export async function searchAll({ prisma, body, now }) {
  const at = now();
  const to = body.to ?? hospitalDate(at);
  const from = body.from ?? addDays(to, -(ALERT_RANGE_DAYS - 1));
  const rows = await repo.searchRows(prisma, { kind: body.kind, status: body.status, level: body.level, overdue: body.overdue, from, to, now: at, cursor: decodeCursor(body.cursor), limit: PAGE + 1 });
  const { shown, nextCursor } = paged(rows);
  return {
    rows: shown.map((r) => ({
      id: r.id,
      kind: r.kind,
      kindLabel: ALERT_KIND_LABELS[r.kind],
      severity: r.severity,
      title: r.title,
      raisedAt: iso(r.raisedAt),
      level: r.level,
      levelDueAt: iso(r.levelDueAt),
      status: r.status,
      overdue: overdueOf(r, at),
      noRecipients: r.status === "OPEN" && r.noRecipientsAtAll,
      acknowledgedBy: person(r.ackById, r.ackByName),
      acknowledgedAt: iso(r.acknowledgedAt),
      minutesToAcknowledge: r.status === "ACKNOWLEDGED" && r.acknowledgedAt ? minutesToAcknowledge(r.raisedAt, r.acknowledgedAt) : null,
    })),
    nextCursor,
  };
}

/** POST /alerts/report/ack-times: one row per kind, in catalogue order. Minutes run from the raise to the acknowledgement; the statistics are the shared ackStats. */
export async function ackTimes({ prisma, body }) {
  const rows = await repo.reportRows(prisma, { from: body.from, to: body.to });
  return {
    from: body.from,
    to: body.to,
    rows: ALERT_KIND_CODES.map((kind) => {
      const mine = rows.filter((r) => r.kind === kind);
      const acked = mine.filter((r) => r.status === "ACKNOWLEDGED");
      const levels = new Map();
      for (const r of acked) levels.set(r.ackLevel ?? 1, (levels.get(r.ackLevel ?? 1) ?? 0) + 1);
      const stats = ackStats(acked.map((r) => minutesToAcknowledge(r.raisedAt, r.acknowledgedAt)));
      return {
        kind,
        kindLabel: ALERT_KIND_LABELS[kind],
        raised: mine.length,
        acknowledged: acked.length,
        acknowledgedByLevel: [...levels.entries()].sort((x, y) => x[0] - y[0]).map(([level, count]) => ({ level, count })),
        medianMinutes: stats.medianMinutes,
        p90Minutes: stats.p90Minutes,
        stillOpen: mine.filter((r) => r.status === "OPEN").length,
        settledBySource: mine.filter((r) => r.status === "SETTLED").length,
        cancelled: mine.filter((r) => r.status === "CANCELLED").length,
      };
    }),
  };
}

export async function getSettings({ prisma, caller, now }) {
  const versions = await repo.allSettingVersions(prisma);
  const at = now();
  return {
    settings: ALERT_SETTING_SLOTS.map(({ kind, level, defaultMinutes }) => {
      const mine = versions.filter((v) => v.kind === kind && v.level === level);
      const minutes = ackMinutesInForce(mine, kind, level, at);
      const inForce = [...mine].reverse().find((v) => new Date(v.effectiveFrom).getTime() <= at.getTime());
      return {
        kind,
        kindLabel: ALERT_KIND_LABELS[kind],
        level,
        recipientType: levelSpec(kind, level).type,
        defaultMinutes,
        minutes,
        effectiveFrom: inForce && inForce.setById ? iso(inForce.effectiveFrom) : null,
        history: mine
          .filter((v) => v.setById)
          .reverse()
          .map((v) => ({ minutes: v.minutes, effectiveFrom: iso(v.effectiveFrom), reason: v.reason, setBy: person(v.setById, v.setByName) })),
      };
    }),
    youCan: { change: caller.perms.has(MANAGE_SETTINGS) },
  };
}

/** POST /alerts/settings: a new dated version from now (it never moves a deadline already running). 422 setting_invalid. { replayed, settings } */
export async function changeSetting({ prisma, ctx, caller, idem, body, now }) {
  const staffId = ownStaffId(caller);
  const refuse = (reason, title) => new HttpProblem(422, PROBLEM.SETTING_INVALID, title, { reason });
  if (!Object.hasOwn(ALERT_KINDS, body.kind)) throw refuse("UNKNOWN_KIND", "This kind of alert does not exist");
  if (!levelHasDeadline(body.kind, body.level)) throw refuse("NO_DEADLINE", "This level has no time to acknowledge");
  if (!isValidAckMinutes(body.minutes)) throw refuse("MINUTES", "Enter minutes from 5 to 1440, in steps of 5");
  if (typeof body.reason !== "string" || body.reason.trim().length < ALERT_LIMITS.reasonMin) throw validation("reason", "Write the reason");
  const out = await withTx(prisma, ctx, (tx) =>
    idempotent(tx, idem, async () => {
      const id = await repo.insertSetting(tx, { kind: body.kind, level: body.level, minutes: body.minutes, effectiveFrom: now(), reason: body.reason.trim(), setById: staffId });
      return { status: 201, resourceId: id };
    }),
  );
  return { replayed: out.replayed, status: out.status, ...(await getSettings({ prisma, caller, now })) };
}

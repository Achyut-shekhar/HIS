// The alert engine (slice 34, E3): raising an alert in the caller's transaction, settling it when its source closes, and moving it up a level (the job). Platform code: it never imports a module.
//
// An alert is written in the transaction of the event that causes it, so a rollback leaves nothing. Its recipients are found when each level starts and written down (alert_recipient); a level
// with nobody to tell is skipped at once with a LEVEL_SKIPPED event. The time to acknowledge a level comes from the dated settings in force when the level STARTS and is stored as level_due_at,
// so a later change never moves a deadline that is already running (QG13). The rules (the kinds and levels, the deadline, who is due) are the shared alert-rules.js.
import { ALERT_KINDS, ackMinutesInForce, levelDeadline, levelSpec, nextLevel, shouldEscalate } from "@his/shared/alert-rules";
import * as repo from "./alerts.repo.js";

const asDate = (v) => (v === undefined || v === null ? new Date() : v instanceof Date ? v : new Date(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const optionalId = (v, name) => {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || !UUID.test(v)) throw new TypeError(`raiseAlert: ${name} is a UUID or null`);
  return v;
};

/** The minutes in force for a level that starts at `startedAt`, and the version row they come from (null: the catalogue default): { minutes, versionId }. */
export function settingFor(versions, kind, level, startedAt) {
  const minutes = ackMinutesInForce(versions, kind, level, startedAt);
  const start = asDate(startedAt).getTime();
  let chosen = null;
  for (const v of versions) {
    if (v.kind !== kind || v.level !== level) continue;
    if (new Date(v.effectiveFrom).getTime() > start) continue;
    chosen = v; // oldest first, ties by insert order: the last one that applies wins, as in ackMinutesInForce
  }
  return { minutes, versionId: chosen?.id ?? null };
}

/** The deadline of a level that starts at `startedAt` and the version it was worked out from: { dueAt: Date|null, versionId }. */
async function deadlineOf(tx, kind, level, startedAt) {
  const { minutes, versionId } = await repo.settingVersions(tx, kind).then((v) => settingFor(v, kind, level, startedAt));
  const due = levelDeadline(startedAt, minutes);
  return { dueAt: due === null ? null : new Date(due), versionId };
}

/**
 * Tells the recipients of the level the alert is at, skipping levels with nobody. Skipping moves the alert up (an ESCALATED event, as for any move), so it ends on the first level that has
 * someone, or on the last level (with its LEVEL_SKIPPED event) when none has. `alert`: { id, kind, level, unitId, departmentId, namedStaffId }. Returns { level, recipients }.
 */
async function tell(tx, alert, now) {
  let level = alert.level;
  for (;;) {
    const spec = levelSpec(alert.kind, level);
    const staffIds = await repo.resolveRecipients(tx, { type: spec.type, roles: alert.recipientRoles ?? [...spec.roles], alert, now });
    // A level counts as reached only if it adds someone: people told at an earlier level are not added again, so a level that resolves only to them is empty (skipped at once).
    if (staffIds.length > 0 && (await repo.insertRecipients(tx, { alertId: alert.id, level, staffIds, at: now })) > 0) {
      return { level, recipients: staffIds.length };
    }
    await repo.insertEvent(tx, { alertId: alert.id, kind: "LEVEL_SKIPPED", level, at: now, note: "Nobody to tell at this level" });
    const next = nextLevel(alert.kind, level);
    if (next === null) return { level, recipients: 0 };
    await moveUp(tx, alert, next, now);
    level = next;
  }
}

/** Starts level `next` now: its deadline from the settings in force now, the ESCALATED event. */
async function moveUp(tx, alert, next, now) {
  const { dueAt, versionId } = await deadlineOf(tx, alert.kind, next, now);
  const moved = await repo.advanceLevel(tx, { alertId: alert.id, level: next, startedAt: now, dueAt, settingVersionId: versionId });
  if (moved !== 1) throw new Error("alert did not move up: it is no longer open at the level before"); // under our own lock: a bug, not a race
  await repo.insertEvent(tx, { alertId: alert.id, kind: "ESCALATED", level: next, at: now });
}

/**
 * Raises an alert in the caller's transaction (`tx` from withTx): level 1 is resolved at once. A second call for the same kind and source while one is OPEN returns the first one's id and writes
 * nothing. `now` is the app clock's instant (the caller's own `now()`); when absent, the real clock. `patientId`, `unitId`, `departmentId` and `namedStaffId` are ids or null; `title` names no patient.
 * The RAISED event carries nobody (the person whose act raised it is not shown through the alert). Returns the alert's id.
 * `recipientRoles` (slice 36, optional): narrows level 1 to some of the roles that level lists, for a kind whose audience depends on the alert (mis.digest: the president when the digest is LIVE, the medical
 * superintendent when it is SHADOW). It must be a non-empty subset of the level's own roles; only level 1 is narrowed (a kind with more levels escalates by its own spec).
 */
export async function raiseAlert(tx, { kind, sourceKind, sourceId, title, patientId = null, unitId = null, departmentId = null, namedStaffId = null, recipientRoles = null, now } = {}) {
  const def = ALERT_KINDS[kind];
  if (!def) throw new TypeError(`raiseAlert: unknown alert kind ${String(kind)}`);
  if (sourceKind !== undefined && sourceKind !== def.sourceKind) throw new TypeError(`raiseAlert: ${kind} is about a ${def.sourceKind}`);
  if (typeof sourceId !== "string" || !UUID.test(sourceId)) throw new TypeError("raiseAlert: sourceId is a UUID");
  if (typeof title !== "string" || title.trim().length < 1 || title.length > 200) throw new TypeError("raiseAlert: title is 1 to 200 characters");
  if (recipientRoles !== null) {
    const listed = levelSpec(kind, 1).roles;
    if (!Array.isArray(recipientRoles) || recipientRoles.length === 0 || !recipientRoles.every((r) => listed.includes(r))) throw new TypeError("raiseAlert: recipientRoles is some of the roles level 1 lists");
  }
  const at = asDate(now);
  const existing = await repo.openAlertOf(tx, { kind, sourceId });
  if (existing) return existing;
  const { dueAt, versionId } = await deadlineOf(tx, kind, 1, at);
  const a = {
    kind,
    severity: def.severity,
    sourceKind: def.sourceKind,
    sourceId,
    patientId: optionalId(patientId, "patientId"),
    unitId: optionalId(unitId, "unitId"),
    departmentId: optionalId(departmentId, "departmentId"),
    namedStaffId: optionalId(namedStaffId, "namedStaffId"),
    title: title.trim(),
    now: at,
    levelDueAt: dueAt,
    settingVersionId: versionId,
  };
  const id = await repo.insertAlert(tx, a);
  if (id === null) return repo.openAlertOf(tx, { kind, sourceId }); // another transaction raised it first
  await repo.insertEvent(tx, { alertId: id, kind: "RAISED", level: 1, at });
  await tell(tx, { id, kind, level: 1, unitId: a.unitId, departmentId: a.departmentId, namedStaffId: a.namedStaffId, recipientRoles }, at);
  return id;
}

/**
 * Settles the OPEN alert of a source (the source closed or was withdrawn), in the transaction that closes it. A no-op when there is none (an entry opened before the alert engine, or already
 * acknowledged and settled). Returns the alert's id, or null.
 */
export async function settleAlerts(tx, { kind, sourceId, reason = "SOURCE_CLOSED", now } = {}) {
  if (!Object.hasOwn(ALERT_KINDS, kind)) throw new TypeError(`settleAlerts: unknown alert kind ${String(kind)}`);
  if (reason !== "SOURCE_CLOSED" && reason !== "SOURCE_WITHDRAWN") throw new TypeError("settleAlerts: reason is SOURCE_CLOSED or SOURCE_WITHDRAWN");
  await repo.lockTimeout(tx);
  const a = await repo.lockOpenOf(tx, { kind, sourceId });
  if (!a) return null;
  const at = asDate(now);
  await repo.settle(tx, { alertId: a.id, reason, at });
  await repo.insertEvent(tx, { alertId: a.id, kind: "SETTLED", level: a.level, at, by: "ACTOR" });
  return a.id;
}

/**
 * Cancels the OPEN alert of a source whose alert no longer fits (a complaint moved to another department: the caller raises a new one), in the caller's transaction. An alert already
 * acknowledged or settled is left alone. A no-op when there is none. Returns the alert's id, or null.
 */
export async function cancelAlerts(tx, { kind, sourceId, now } = {}) {
  if (!Object.hasOwn(ALERT_KINDS, kind)) throw new TypeError(`cancelAlerts: unknown alert kind ${String(kind)}`);
  await repo.lockTimeout(tx);
  const a = await repo.lockOpenOf(tx, { kind, sourceId });
  if (!a) return null;
  const at = asDate(now);
  await repo.cancel(tx, { alertId: a.id, at });
  await repo.insertEvent(tx, { alertId: a.id, kind: "CANCELLED", level: a.level, at, by: "ACTOR" });
  return a.id;
}

/**
 * Moves one alert up a level if it is still OPEN, its deadline is reached at `now` and there is a level above (judged by the shared rule, under the row's lock). A row another transaction holds is
 * left to the next run; a second run, or a repeat, finds the new level's deadline in the future and does nothing. Returns { escalated, skipped, levelsMoved }.
 */
export async function escalateOne(tx, id, now) {
  await repo.lockTimeout(tx);
  const a = await repo.lockForEscalation(tx, id);
  if (!a) return { escalated: false, skipped: true, levelsMoved: 0 };
  if (!shouldEscalate({ kind: a.kind, status: a.status, level: a.level, levelDueAt: a.levelDueAt }, now)) return { escalated: false, skipped: false, levelsMoved: 0 };
  const next = nextLevel(a.kind, a.level);
  await moveUp(tx, a, next, now);
  const told = await tell(tx, { ...a, level: next }, now);
  return { escalated: true, skipped: false, levelsMoved: told.level - a.level };
}

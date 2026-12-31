// Renewals (slice 31, Hospital HR 7, spec E3): the list of what expires, the alerts the nightly job raised, and the acknowledgement of an expired registration report.
// Scope as everywhere in this slice (training/scope.js): HR and the medical superintendent read everyone, the nursing superintendent nursing staff; a person outside the scope is a 404.
// The acknowledgement is the medical superintendent's (hr.renewal.acknowledge), never the person the report is about, with a note of at least 10 characters (the database repeats both).
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { alertNeedsAcknowledgement, currentThreshold } from "@his/shared/training-rules";
import { withTx } from "#platform/db/tx.js";
import { problems } from "#platform/http/problem.js";
import { requireScope, scopeOf, staffRef } from "../training/scope.js";
import * as repo from "./renewals.repo.js";

export const RENEWALS_PAGE = 100;
const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', '3s', true)`;
const encode = (o) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
const decode = (cursor, shape) => {
  if (cursor === undefined) return null;
  try {
    const p = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    return shape(p);
  } catch {
    throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
};
const UUID = /^[0-9a-f-]{36}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const person = (r) => staffRef({ id: r.staffId, fullName: r.fullName, employeeNo: r.employeeNo, designation: r.designation, department: r.department });
const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());

/** POST /hr/renewals/search. */
export async function searchRenewals({ prisma, caller, body, now }) {
  const scope = requireScope(await scopeOf(prisma, caller.userId, "hr.renewal.read"));
  const today = hospitalDate(now());
  const after = decode(body.cursor, (p) => {
    if (!DAY.test(p.v) || typeof p.n !== "string" || !UUID.test(p.i)) throw new Error("bad");
    return { validUntil: p.v, name: p.n, id: p.i };
  });
  const rows = await repo.renewalRows(prisma, {
    scope,
    today,
    kind: body.kind ?? null,
    departmentId: body.departmentId ?? null,
    designationId: body.designationId ?? null,
    withinDays: body.withinDays,
    state: body.state,
    after,
    limit: RENEWALS_PAGE + 1,
  });
  const shown = rows.slice(0, RENEWALS_PAGE);
  const last = shown.at(-1);
  return {
    rows: shown.map((r) => ({
      kind: r.kind,
      subjectId: r.subjectId,
      staff: person(r),
      label: r.label,
      validUntil: r.validUntil,
      daysLeft: r.daysLeft,
      threshold: currentThreshold(r.kind, r.validUntil, today),
      alertId: r.alertId ?? null,
    })),
    nextCursor: rows.length > RENEWALS_PAGE ? encode({ v: last.validUntil, n: last.fullName, i: last.subjectId }) : null,
  };
}

function alertView(r, { mayAcknowledge, ownStaffId }) {
  const needs = alertNeedsAcknowledgement(r.kind, r.threshold);
  const acknowledged = r.acknowledgedAt !== null && r.acknowledgedAt !== undefined;
  return {
    id: r.id,
    kind: r.kind,
    subjectId: r.subjectId,
    staff: person(r),
    label: r.label ?? "",
    threshold: r.threshold,
    validUntil: r.validUntil,
    raisedOn: r.raisedOn,
    resolvedOn: r.resolvedOn ?? null,
    needsAcknowledgement: needs,
    acknowledgement: acknowledged ? { byName: r.acknowledgedByName ?? "", at: iso(r.acknowledgedAt), note: r.ackNote } : null,
    youCan: { acknowledge: needs && !acknowledged && mayAcknowledge && ownStaffId !== r.staffId },
  };
}

/** POST /hr/renewals/alerts/search. */
export async function searchAlerts({ prisma, caller, body }) {
  const scope = requireScope(await scopeOf(prisma, caller.userId, "hr.renewal.read"));
  const after = decode(body.cursor, (p) => {
    if (!DAY.test(p.d) || !UUID.test(p.i)) throw new Error("bad");
    return { raisedOn: p.d, id: p.i };
  });
  const rows = await repo.alertRows(prisma, {
    scope,
    kind: body.kind ?? null,
    threshold: body.threshold ?? null,
    acknowledgement: body.acknowledgement,
    openOnly: body.openOnly,
    after,
    limit: RENEWALS_PAGE + 1,
  });
  const shown = rows.slice(0, RENEWALS_PAGE);
  const last = shown.at(-1);
  const ctx = { mayAcknowledge: caller.perms.has("hr.renewal.acknowledge"), ownStaffId: caller.staffId };
  return {
    alerts: shown.map((r) => alertView(r, ctx)),
    nextCursor: rows.length > RENEWALS_PAGE ? encode({ d: last.raisedOn, i: last.id }) : null,
    waiting: await repo.waitingCount(prisma, scope),
  };
}

/** GET /hr/renewals/expired-count: what the Expired registrations menu place shows. */
export async function expiredCount({ prisma, caller }) {
  const scope = requireScope(await scopeOf(prisma, caller.userId, "hr.renewal.acknowledge"));
  return { waiting: await repo.waitingCount(prisma, scope) };
}

/** POST /hr/renewals/alerts/:id/acknowledge. */
export async function acknowledgeAlert({ prisma, ctx, caller, id, body }) {
  const scope = requireScope(await scopeOf(prisma, caller.userId, "hr.renewal.acknowledge"));
  await withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const locked = await repo.lockAlert(tx, id);
    const alert = locked && (await repo.findAlert(tx, scope, id));
    if (!alert) throw problems.notFound();
    if (caller.staffId && caller.staffId === locked.staffId) throw problems.forbidden(PROBLEM.OWN_RECORD, "Nobody acknowledges their own expired registration");
    if (!alertNeedsAcknowledgement(locked.kind, locked.threshold)) throw problems.conflict("Only an expired registration report is acknowledged");
    if (locked.acknowledgedAt) throw problems.conflict("This report was already acknowledged");
    const n = await repo.acknowledge(tx, id, body.note.trim());
    if (n !== 1) throw problems.conflict("This report was already acknowledged");
  });
  const fresh = await repo.findAlert(prisma, scope, id);
  return { alert: alertView(fresh, { mayAcknowledge: true, ownStaffId: caller.staffId }) };
}

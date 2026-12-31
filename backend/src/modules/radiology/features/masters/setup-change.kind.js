// The radiology.study_setup_change approval kind (slice 13, M1, M3, M5). One request is one op on an imaging study:
// DEFINITION_CREATE (a Radiology service with no definition yet: modality and the first version) or VERSION (a full new version:
// slot minutes, contrast, preparation and the report template, against a base version). The modality never changes.
//   propose: prepareSetupChange checks the change against the study as it is now;
//   describe: the change with the current "before" values and whether it went stale (the Review screen);
//   apply: in the approver's transaction, holding the radiology.master lock. A version is written APPROVED, naming the request
//          (HIS20); bookings keep the version they were made with.
import { ERROR_TEXT, RADIOLOGY_STUDY_SETUP_CHANGE } from "@his/shared/contracts/masters";
import { PROBLEM } from "@his/shared/problems";
import { findMasterChange, masterChanged, pendingExists, ruleViolated, safeSummary } from "#platform/masters/master-change.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import * as repo from "./setup.repo.js";

export const RADIOLOGY_MASTER_LOCK = "radiology.master";
export { RADIOLOGY_STUDY_SETUP_CHANGE };

const violation = (path, code, message = ERROR_TEXT[code] ?? code) => ({ path, code, message });
const definitionExists = () => new HttpProblem(409, PROBLEM.DEFINITION_EXISTS, "This study is already set up");

export async function prepareSetupChange(tx, body) {
  const c = body.change;
  switch (c.op) {
    case "DEFINITION_CREATE": {
      const s = await repo.serviceForSetup(tx, c.serviceId);
      if (!s || !s.eligible || !s.active) throw ruleViolated([violation("change.serviceId", "not_a_radiology_service", "Choose an active service of the Radiology department")]);
      if ((await repo.definitionIdOfService(tx, s.id)) !== null) throw definitionExists();
      if (await pendingExists(tx, RADIOLOGY_STUDY_SETUP_CHANGE, { op: "DEFINITION_CREATE", targetId: s.id })) throw definitionExists();
      return { op: c.op, targetId: s.id, summary: safeSummary(`Set up imaging study ${s.code} ${s.name}`) };
    }
    case "VERSION": {
      const d = await repo.definitionById(tx, c.definitionId);
      if (!d) throw problems.notFound();
      const newest = (await repo.versionsOf(tx, d.id))[0];
      if (newest.version !== c.baseVersion) throw masterChanged("This study has a newer version; reload it and propose again");
      return { op: c.op, targetId: d.id, summary: safeSummary(`New version of ${d.code} ${d.name}, after version ${newest.version}`) };
    }
    default:
      throw new Error("radiology.study_setup_change: unknown op");
  }
}

const versionView = (v) => ({
  version: v.version,
  status: v.status,
  effectiveFrom: v.effectiveFrom,
  slotMinutes: v.slotMinutes,
  usesContrast: v.usesContrast,
  preparation: v.preparation ?? null,
  templateTechnique: v.templateTechnique,
  templateFindings: v.templateFindings,
  templateImpression: v.templateImpression,
  note: v.note ?? null,
});

/** { subject, stale, existsNow, before } for a stored change. */
export async function assessSetupChange(db, change) {
  const c = change.payload.change;
  if (c.op === "DEFINITION_CREATE") {
    const s = await repo.serviceForSetup(db, c.serviceId);
    const taken = (await repo.definitionIdOfService(db, c.serviceId)) !== null;
    return { subject: { label: s.name, code: s.code }, stale: false, existsNow: taken || !s.eligible || !s.active, before: null };
  }
  const d = await repo.definitionById(db, c.definitionId);
  const versions = await repo.versionsOf(db, d.id);
  const base = versions.find((v) => v.version === c.baseVersion);
  return { subject: { label: d.name, code: d.code }, stale: versions[0].version !== c.baseVersion, existsNow: false, before: base ? versionView(base) : null };
}

async function loadChange(db, id) {
  const change = await findMasterChange(db, id);
  if (!change || change.kind !== RADIOLOGY_STUDY_SETUP_CHANGE) throw new Error("radiology.study_setup_change: no such change"); // rows are never deleted: a bug
  return change;
}

const payload = async (db, id) => (await loadChange(db, id)).payload;

async function describe(db, request) {
  const change = await loadChange(db, request.subjectId);
  const view = await assessSetupChange(db, change);
  const pending = request.status === "PENDING";
  return { op: change.op, note: change.payload.note ?? null, change: change.payload.change, ...view, stale: pending && view.stale, existsNow: pending && view.existsNow };
}

async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) {
    const view = await assessSetupChange(db, await loadChange(db, r.subjectId));
    out.set(r.id, { blockedBy: view.stale || view.existsNow ? PROBLEM.MASTER_CHANGED : null });
  }
  return out;
}

async function apply(tx, request, { today }) {
  const change = await loadChange(tx, request.subjectId);
  const c = change.payload.change;
  const note = change.payload.note === null || change.payload.note === undefined ? "Approved" : change.payload.note.slice(0, 300).trimEnd();
  if (c.op === "DEFINITION_CREATE") {
    const s = await repo.serviceForSetup(tx, c.serviceId);
    if (!s || !s.eligible || !s.active) throw masterChanged("This service can no longer be set up in radiology; reject this request");
    if ((await repo.definitionIdOfService(tx, s.id)) !== null) throw definitionExists();
    const definitionId = await repo.insertDefinition(tx, c);
    const versionId = await repo.insertApprovedVersion(tx, { definitionId, version: 1, effectiveFrom: today, note, approvalRequestId: request.id, c });
    return { op: c.op, definitionId, versionId, version: 1 };
  }
  // No row lock: nothing but this kind (under the radiology.master lock the engine holds) writes versions, and his_app cannot UPDATE a definition.
  const d = await repo.definitionById(tx, c.definitionId);
  if (!d) throw new Error("radiology.study_setup_change: a definition cannot be read"); // never deleted: a bug
  const newest = (await repo.versionsOf(tx, d.id))[0];
  if (newest.version !== c.baseVersion) throw masterChanged("This study has a newer version than the one this was proposed against; reject this request and propose again");
  const versionId = await repo.insertApprovedVersion(tx, { definitionId: d.id, version: newest.version + 1, effectiveFrom: today, note, approvalRequestId: request.id, c });
  return { op: c.op, definitionId: d.id, versionId, version: newest.version + 1 };
}

/** The kind createRadiologyModule registers. */
export const setupChangeKind = Object.freeze({
  kind: RADIOLOGY_STUDY_SETUP_CHANGE,
  title: "Imaging study setup change",
  approvePermission: "radiology.master.approve",
  readPermission: "radiology.master.read",
  lockName: RADIOLOGY_MASTER_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
});

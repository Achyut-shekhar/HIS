// The lab.test_setup_change approval kind (slice 13, M1, M3, M5). One request is one op on a lab test: DEFINITION_CREATE (a
// Laboratory service with no definition yet: container, parameters and the first set), DEFINITION_UPDATE (needs pathologist) or
// RANGE_SET (a full new set of ranges, critical limits and delta rules for the existing parameters, against a base version).
//   propose: prepareSetupChange checks the change against the test as it is now (422 rule_violated, 404, 409);
//   describe: the change with the current "before" values and whether it went stale (the Review screen);
//   apply: in the approver's transaction, holding the lab.master lock. A set is written APPROVED, naming the request (HIS20).
//          A base version that is no longer current is 409 master_changed; a service that has a definition now is 409 definition_exists.
import { ERROR_TEXT, LAB_TEST_SETUP_CHANGE, validateRangeSet } from "@his/shared/contracts/masters";
import { PROBLEM } from "@his/shared/problems";
import { findMasterChange, masterChanged, pendingExists, ruleViolated, safeSummary } from "#platform/masters/master-change.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import * as repo from "./setup.repo.js";

export const LAB_MASTER_LOCK = "lab.master";
export { LAB_TEST_SETUP_CHANGE };

const violation = (path, code, message = ERROR_TEXT[code] ?? code) => ({ path, code, message });
const definitionExists = () => new HttpProblem(409, PROBLEM.DEFINITION_EXISTS, "This test is already set up");

/** The ranges and rules with every field present (a rule row with nothing in it is not written). */
const cleanRules = (rules) => rules.filter((r) => r.criticalLow !== null || r.criticalHigh !== null || r.deltaKind !== null);

// ---- Propose and check
export async function prepareSetupChange(tx, body) {
  const c = body.change;
  switch (c.op) {
    case "DEFINITION_CREATE": {
      const s = await repo.serviceForSetup(tx, c.serviceId);
      if (!s || !s.eligible || !s.active) throw ruleViolated([violation("change.serviceId", "not_a_lab_service", "Choose an active service of the Laboratory department")]);
      if ((await repo.definitionIdOfService(tx, s.id)) !== null) throw definitionExists();
      if (await pendingExists(tx, LAB_TEST_SETUP_CHANGE, { op: "DEFINITION_CREATE", targetId: s.id })) throw definitionExists();
      return { op: c.op, targetId: s.id, summary: safeSummary(`Set up lab test ${s.code} ${s.name}`) };
    }
    case "DEFINITION_UPDATE": {
      const d = await repo.definitionById(tx, c.definitionId);
      if (!d) throw problems.notFound();
      if (d.needsPathologist === c.needsPathologist) throw ruleViolated([violation("change", "no_change", "Nothing is different from what is there now")]);
      return {
        op: c.op,
        targetId: d.id,
        summary: safeSummary(`${d.code}: ${c.needsPathologist ? "a pathologist releases the result" : "the technician releases the result"}`),
      };
    }
    case "RANGE_SET": {
      const d = await repo.definitionById(tx, c.definitionId);
      if (!d) throw problems.notFound();
      const newest = (await repo.versionsOf(tx, d.id))[0];
      if (newest.version !== c.baseVersion) throw masterChanged("This test has a newer set of ranges; reload it and propose again");
      const parameters = await repo.parametersOf(tx, d.id);
      const errors = validateRangeSet(parameters.map((p) => ({ code: p.code, kind: p.kind })), { ranges: c.ranges, rules: c.rules });
      if (errors.length > 0) throw ruleViolated(errors.map((e) => violation(`change.${e.path}`, e.code)));
      return { op: c.op, targetId: d.id, summary: safeSummary(`New ranges for ${d.code} ${d.name}, after version ${newest.version}`) };
    }
    default:
      throw new Error("lab.test_setup_change: unknown op");
  }
}

// ---- The request as the approver sees it
const parameterView = (p) => ({ code: p.code, name: p.name, unit: p.unit, kind: p.kind, decimals: p.decimals, position: p.position });

/** { subject, stale, existsNow, before } for a stored change. */
export async function assessSetupChange(db, change) {
  const c = change.payload.change;
  switch (c.op) {
    case "DEFINITION_CREATE": {
      const s = await repo.serviceForSetup(db, c.serviceId);
      const taken = (await repo.definitionIdOfService(db, c.serviceId)) !== null;
      return { subject: { label: s.name, code: s.code }, stale: false, existsNow: taken || !s.eligible || !s.active, before: null };
    }
    case "DEFINITION_UPDATE": {
      const d = await repo.definitionById(db, c.definitionId);
      return { subject: { label: d.name, code: d.code }, stale: false, existsNow: false, before: { needsPathologist: d.needsPathologist } };
    }
    case "RANGE_SET": {
      const d = await repo.definitionById(db, c.definitionId);
      const versions = await repo.versionsOf(db, d.id);
      const base = versions.find((v) => v.version === c.baseVersion);
      return {
        subject: { label: d.name, code: d.code },
        stale: versions[0].version !== c.baseVersion,
        existsNow: false,
        before: base
          ? { version: base.version, status: base.status, parameters: (await repo.parametersOf(db, d.id)).map(parameterView), ...(await repo.contentOfSet(db, base.id)) }
          : null,
      };
    }
    default:
      throw new Error("lab.test_setup_change: unknown op");
  }
}

async function loadChange(db, id) {
  const change = await findMasterChange(db, id);
  if (!change || change.kind !== LAB_TEST_SETUP_CHANGE) throw new Error("lab.test_setup_change: no such change"); // rows are never deleted: a bug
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

// ---- Apply
const noteOf = (note) => (note === null ? "Approved" : note.slice(0, 300).trimEnd());

async function apply(tx, request, { today }) {
  const change = await loadChange(tx, request.subjectId);
  const c = change.payload.change;
  const note = noteOf(change.payload.note ?? null);
  switch (c.op) {
    case "DEFINITION_CREATE": {
      const s = await repo.serviceForSetup(tx, c.serviceId);
      if (!s || !s.eligible || !s.active) throw masterChanged("This service can no longer be set up in the laboratory; reject this request");
      if ((await repo.definitionIdOfService(tx, s.id)) !== null) throw definitionExists();
      const definitionId = await repo.insertDefinition(tx, c);
      const parameterIds = await repo.insertParameters(tx, definitionId, c.parameters);
      const setId = await repo.insertApprovedSet(tx, {
        definitionId,
        version: 1,
        effectiveFrom: today,
        note,
        approvalRequestId: request.id,
        ranges: c.ranges,
        rules: cleanRules(c.rules),
        parameterIds,
      });
      return { op: c.op, definitionId, setId, version: 1 };
    }
    case "DEFINITION_UPDATE": {
      const d = await repo.definitionById(tx, c.definitionId, { lock: true });
      if (!d) throw new Error("lab.test_setup_change: a definition cannot be read"); // never deleted: a bug
      await repo.updatePathologistFlag(tx, c);
      return { op: c.op, definitionId: d.id };
    }
    case "RANGE_SET": {
      const d = await repo.definitionById(tx, c.definitionId, { lock: true });
      if (!d) throw new Error("lab.test_setup_change: a definition cannot be read"); // never deleted: a bug
      const newest = (await repo.versionsOf(tx, d.id))[0];
      if (newest.version !== c.baseVersion) throw masterChanged("This test has a newer set of ranges than the one this was proposed against; reject this request and propose again");
      const parameters = await repo.parametersOf(tx, d.id);
      const errors = validateRangeSet(parameters.map((p) => ({ code: p.code, kind: p.kind })), { ranges: c.ranges, rules: c.rules });
      if (errors.length > 0) throw ruleViolated(errors.map((e) => violation(`change.${e.path}`, e.code)));
      const setId = await repo.insertApprovedSet(tx, {
        definitionId: d.id,
        version: newest.version + 1,
        effectiveFrom: today,
        note,
        approvalRequestId: request.id,
        ranges: c.ranges,
        rules: cleanRules(c.rules),
        parameterIds: new Map(parameters.map((p) => [p.code, p.id])),
      });
      return { op: c.op, definitionId: d.id, setId, version: newest.version + 1 };
    }
    default:
      throw new Error("lab.test_setup_change: unknown op");
  }
}

/** The kind createLabModule registers. */
export const setupChangeKind = Object.freeze({
  kind: LAB_TEST_SETUP_CHANGE,
  title: "Lab test setup change",
  approvePermission: "lab.master.approve",
  readPermission: "lab.master.read",
  lockName: LAB_MASTER_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
});

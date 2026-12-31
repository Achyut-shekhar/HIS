// The inpatient.bed_setup approval kind (slice 17, W12): the admission desk proposes, the medical superintendent approves. One request is
// one op: WARD_CREATE, WARD_RENAME, WARD_SET_ACTIVE, BEDS_ADD, BED_CLASS_CHANGE, BED_SET_ACTIVE.
//   propose: prepare checks the change against the ward or bed as it is now (version, state, codes), holding the kind's lock;
//   describe/annotate: the change with the current "before" values, and why approving would now be refused (outdated, taken, not vacant);
//   apply: in the approver's transaction, under the same lock, checks everything again (a bed's state may have changed since): a refusal rolls
//          the approval back and the proposal stays pending. The database refuses a class change or deactivation of a bed that is not
//          VACANT_CLEAN or BLOCKED, and any bed change not backed by this approved request (HIS23).
import { SETUP_REFUSAL_TEXT, bedSetupRefusal } from "@his/shared/contracts/inpatient-setup";
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { findMasterChange, masterChanged, ruleViolated, safeSummary } from "#platform/masters/master-change.js";
import * as repo from "./setup.repo.js";

export const BED_SETUP_KIND = repo.BED_KIND;
export const BED_SETUP_LOCK = "inpatient.bed_setup";

const pendingProblem = () => new HttpProblem(409, PROBLEM.SETUP_PROPOSAL_PENDING, "A change to this is already waiting for approval");
const notVacant = () => new HttpProblem(409, PROBLEM.BED_NOT_VACANT_FOR_SETUP, SETUP_REFUSAL_TEXT.BED_NOT_VACANT_FOR_SETUP);
const codeTaken = (more = "") => new HttpProblem(409, PROBLEM.UNIT_CODE_TAKEN, `A ward or unit with this code already exists${more}`);
const outdated = () => masterChanged("Another change was approved after this was written; reject this request and write it again");
const violation = (path, code, message) => ruleViolated([{ path, code, message }]);

const refusalOf = (change, bed) => bedSetupRefusal(change.op === "BED_CLASS_CHANGE" ? "BED_CLASS_CHANGE" : change.active ? "BED_REACTIVATE" : "BED_DEACTIVATE", bed);

async function wardOf(db, id, { lock = false } = {}) {
  const u = lock ? await repo.lockUnit(db, id) : await repo.unitById(db, id);
  if (!u) throw problems.notFound();
  return u;
}
async function bedOf(db, id, { lock = false } = {}) {
  const b = lock ? await repo.lockBed(db, id) : await repo.bedById(db, id);
  if (!b) throw problems.notFound();
  return b;
}
async function bedClassOf(db, code) {
  const c = await repo.classByCode(db, code);
  if (!c || !c.active) throw violation("change.bedClass", "bed_class_not_active", "Choose an active bed class");
  return c;
}

/** A bed is reactivated only in an active ward (bed_guard, HIS23): said here, with the reason, instead of failing the approval. */
async function checkWardOfBedActive(db, bed, tail) {
  const ward = await repo.unitById(db, bed.unitId);
  if (!ward?.active) throw violation("change.active", "WARD_NOT_ACTIVE", `${SETUP_REFUSAL_TEXT.WARD_NOT_ACTIVE}${tail}`);
}

/** The refusals shared by proposing and applying a change that creates things. */
async function checkNewBeds(db, c) {
  const taken = await repo.takenBedCodes(db, c.codes);
  if (taken.length > 0) throw new HttpProblem(409, PROBLEM.BED_CODE_TAKEN, "A bed code is already used in the hospital", { codes: taken });
}
function checkWardActiveChange(c, ward, activeBeds) {
  if (!c.active && activeBeds > 0) throw violation("change.active", "WARD_HAS_ACTIVE_BEDS", SETUP_REFUSAL_TEXT.WARD_HAS_ACTIVE_BEDS);
  if (c.active === ward.active) throw violation("change.active", "no_change", c.active ? "The ward is already active" : "The ward is already inactive");
}

/** Proposing: { op, targetId, summary } or a problem. Runs inside the transaction, holding the kind's lock. */
export async function prepareBedSetup(tx, body) {
  const c = body.change;
  switch (c.op) {
    case "WARD_CREATE": {
      if (!(await repo.activeDepartment(tx, c.departmentId))) throw violation("change.departmentId", "department_not_active", "Choose an active department");
      if (await repo.unitCodeTaken(tx, c.code)) throw codeTaken();
      if (await repo.pendingWardCode(tx, c.code)) throw pendingProblem();
      return { op: c.op, targetId: null, summary: safeSummary(`Add ward ${c.code} ${c.name}`) };
    }
    case "WARD_RENAME":
    case "WARD_SET_ACTIVE": {
      const ward = await wardOf(tx, c.unitId);
      if (await repo.pendingOnTarget(tx, BED_SETUP_KIND, ward.id)) throw pendingProblem();
      if (ward.version !== c.baseVersion) throw problems.conflict();
      if (c.op === "WARD_SET_ACTIVE") checkWardActiveChange(c, ward, await repo.activeBedCount(tx, ward.id));
      const what = c.op === "WARD_RENAME" ? "Rename" : c.active ? "Reactivate" : "Deactivate";
      return { op: c.op, targetId: ward.id, summary: safeSummary(`${what} ward ${ward.code}`) };
    }
    case "BEDS_ADD": {
      const ward = await wardOf(tx, c.unitId);
      if (!ward.active) throw violation("change.unitId", "ward_not_active", "Beds are added to an active ward");
      if (await repo.pendingOnTarget(tx, BED_SETUP_KIND, ward.id)) throw pendingProblem();
      await bedClassOf(tx, c.bedClass);
      await checkNewBeds(tx, c);
      return { op: c.op, targetId: ward.id, summary: safeSummary(`Add ${c.codes.length} ${c.bedClass} bed${c.codes.length === 1 ? "" : "s"} to ward ${ward.code}`) };
    }
    case "BED_CLASS_CHANGE":
    case "BED_SET_ACTIVE": {
      const bed = await bedOf(tx, c.bedId);
      if (await repo.pendingOnTarget(tx, BED_SETUP_KIND, bed.id)) throw pendingProblem();
      if (bed.version !== c.baseVersion) throw problems.conflict();
      if (c.op === "BED_SET_ACTIVE" && bed.active === c.active) throw violation("change.active", "no_change", c.active ? "The bed is already active" : "The bed is already inactive");
      if (refusalOf(c, bed)) throw notVacant();
      if (c.op === "BED_SET_ACTIVE" && c.active) await checkWardOfBedActive(tx, bed, "");
      if (c.op === "BED_CLASS_CHANGE") {
        await bedClassOf(tx, c.bedClass);
        if (bed.bedClass === c.bedClass) throw violation("change.bedClass", "no_change", "The bed is already of this class");
        return { op: c.op, targetId: bed.id, summary: safeSummary(`Change bed ${bed.code} to ${c.bedClass}`) };
      }
      return { op: c.op, targetId: bed.id, summary: safeSummary(`${c.active ? "Reactivate" : "Deactivate"} bed ${bed.code}`) };
    }
    default:
      throw new Error("inpatient.bed_setup: unknown op");
  }
}

/** { subject, stale, existsNow, blocked, before, ... } of a stored change as the objects are now. */
export async function assessBedSetup(db, change) {
  const c = change.payload.change;
  const out = { subject: { label: "", code: null }, stale: false, existsNow: false, blocked: null, before: null };
  switch (c.op) {
    case "WARD_CREATE": {
      const dept = await repo.activeDepartment(db, c.departmentId);
      return { ...out, subject: { label: c.name, code: c.code }, existsNow: (await repo.unitCodeTaken(db, c.code)) || !dept, departmentName: dept?.name ?? null };
    }
    case "WARD_RENAME":
    case "WARD_SET_ACTIVE": {
      const w = await wardOf(db, c.unitId);
      const activeBeds = await repo.activeBedCount(db, w.id);
      const blocked = c.op === "WARD_SET_ACTIVE" && !c.active && activeBeds > 0 ? "WARD_HAS_ACTIVE_BEDS" : null;
      return { ...out, subject: { label: w.name, code: w.code }, stale: w.version !== c.baseVersion, blocked, before: c.op === "WARD_RENAME" ? { name: w.name } : { active: w.active, activeBeds } };
    }
    case "BEDS_ADD": {
      const w = await wardOf(db, c.unitId);
      const taken = await repo.takenBedCodes(db, c.codes);
      return { ...out, subject: { label: w.name, code: w.code }, existsNow: taken.length > 0 || !w.active, unitName: w.name, unitCode: w.code };
    }
    case "BED_CLASS_CHANGE":
    case "BED_SET_ACTIVE": {
      const b = await bedOf(db, c.bedId);
      const wardInactive = c.op === "BED_SET_ACTIVE" && c.active && !(await repo.unitById(db, b.unitId))?.active;
      return {
        ...out,
        subject: { label: b.code, code: b.code },
        stale: b.version !== c.baseVersion,
        blocked: refusalOf(c, b) ?? (wardInactive ? "WARD_NOT_ACTIVE" : null),
        before: c.op === "BED_CLASS_CHANGE" ? { bedClass: b.bedClass, className: b.className, state: b.state } : { active: b.active, state: b.state },
      };
    }
    default:
      throw new Error("inpatient.bed_setup: unknown op");
  }
}

async function loadChange(db, id) {
  const change = await findMasterChange(db, id);
  if (!change || change.kind !== BED_SETUP_KIND) throw new Error("inpatient.bed_setup: no such change"); // rows are never deleted: a bug
  return change;
}
const payload = async (db, id) => (await loadChange(db, id)).payload;

async function describe(db, request) {
  const change = await loadChange(db, request.subjectId);
  const view = await assessBedSetup(db, change);
  const pending = request.status === "PENDING";
  return { op: change.op, note: change.payload.note ?? null, change: change.payload.change, ...view, stale: pending && view.stale, existsNow: pending && view.existsNow, blocked: pending ? view.blocked : null };
}

async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) {
    const change = await loadChange(db, r.subjectId);
    const v = await assessBedSetup(db, change);
    out.set(r.id, { blockedBy: v.stale ? PROBLEM.MASTER_CHANGED : v.existsNow ? (change.op === "WARD_CREATE" ? PROBLEM.UNIT_CODE_TAKEN : PROBLEM.CONFLICT) : v.blocked === "BED_NOT_VACANT_FOR_SETUP" ? PROBLEM.BED_NOT_VACANT_FOR_SETUP : v.blocked });
  }
  return out;
}

const changed = (n) => {
  if (n !== 1) throw outdated(); // the row was locked and read in this transaction: only a version that moved gets here
};

async function apply(tx, request) {
  const change = await loadChange(tx, request.subjectId);
  const c = change.payload.change;
  switch (c.op) {
    case "WARD_CREATE": {
      if (!(await repo.activeDepartment(tx, c.departmentId))) throw violation("change.departmentId", "department_not_active", "The department is not active; reject this request");
      if (await repo.unitCodeTaken(tx, c.code)) throw codeTaken("; reject this request");
      return { op: c.op, unitId: await repo.insertUnit(tx, c) };
    }
    case "WARD_RENAME": {
      const w = await wardOf(tx, c.unitId, { lock: true });
      changed(w.version === c.baseVersion ? await repo.renameUnit(tx, { id: w.id, name: c.name, baseVersion: c.baseVersion }) : 0);
      return { op: c.op, unitId: w.id };
    }
    case "WARD_SET_ACTIVE": {
      const w = await wardOf(tx, c.unitId, { lock: true });
      if (w.version !== c.baseVersion) throw outdated();
      checkWardActiveChange(c, w, await repo.activeBedCount(tx, w.id));
      changed(await repo.setUnitActive(tx, { id: w.id, active: c.active, baseVersion: c.baseVersion }));
      return { op: c.op, unitId: w.id };
    }
    case "BEDS_ADD": {
      const w = await wardOf(tx, c.unitId, { lock: true });
      if (!w.active) throw violation("change.unitId", "ward_not_active", "The ward is not active; reject this request");
      const cls = await bedClassOf(tx, c.bedClass);
      await checkNewBeds(tx, c);
      await repo.insertBeds(tx, { unitId: w.id, bedClassId: cls.id, codes: c.codes });
      return { op: c.op, unitId: w.id, added: c.codes.length };
    }
    case "BED_CLASS_CHANGE":
    case "BED_SET_ACTIVE": {
      const b = await bedOf(tx, c.bedId, { lock: true });
      if (c.op === "BED_SET_ACTIVE" && c.active && !refusalOf(c, b)) await checkWardOfBedActive(tx, b, "; reject this request");
      if (refusalOf(c, b)) throw notVacant(); // checked again here: the bed's state may have changed since the proposal (every state change also moves the version, so this comes first)
      if (b.version !== c.baseVersion) throw outdated();
      if (c.op === "BED_CLASS_CHANGE") {
        const cls = await bedClassOf(tx, c.bedClass);
        changed(await repo.setBedClass(tx, { id: b.id, bedClassId: cls.id, baseVersion: c.baseVersion, requestId: request.id }));
      } else {
        changed(await repo.setBedActive(tx, { id: b.id, active: c.active, baseVersion: c.baseVersion, requestId: request.id }));
      }
      return { op: c.op, bedId: b.id };
    }
    default:
      throw new Error("inpatient.bed_setup: unknown op");
  }
}

/** The kind createInpatientModule registers. */
export const bedSetupKind = Object.freeze({
  kind: BED_SETUP_KIND,
  title: "Bed setup change",
  approvePermission: "inpatient.bed_setup.approve",
  readPermission: "inpatient.bed_setup.propose",
  lockName: BED_SETUP_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
});

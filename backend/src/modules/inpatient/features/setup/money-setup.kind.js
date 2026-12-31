// The inpatient.money_setup approval kind (slice 17, W12): the billing executive proposes, the billing head approves. One request is one op:
// CLASS_UPDATE (a bed class's display name and its room service, an active ACCOMMODATION service) or DEPOSIT_RULE (the minimum deposit and the
// low-balance line of a class, in paise, low below the minimum). Approving a rule, even with the values it already has, turns a PROVISIONAL
// rule into APPROVED. The database refuses a class or a rule that changes without its own approved request, decided by the user writing it
// in this very transaction (HIS23), and a rule whose low-balance line is not below its minimum (CHECK).
// An admission's earlier waivers are untouched; the deposit status of live admissions follows the new rule from approval (computed on read).
import { DEPOSIT_RULE_PROBLEM_TEXT, MONEY_SETUP_REVIEW_NOTE, depositRuleProblem } from "@his/shared/contracts/inpatient-setup";
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { findMasterChange, masterChanged, ruleViolated, safeSummary } from "#platform/masters/master-change.js";
import * as repo from "./setup.repo.js";

export const MONEY_SETUP_KIND = repo.MONEY_KIND;
export const MONEY_SETUP_LOCK = "inpatient.money_setup";

const pendingProblem = () => new HttpProblem(409, PROBLEM.SETUP_PROPOSAL_PENDING, "A change to this is already waiting for approval");
const notAccommodation = () => new HttpProblem(422, PROBLEM.SERVICE_NOT_ACCOMMODATION, "Choose an active accommodation service");
const lowNotBelow = () => new HttpProblem(422, PROBLEM.LOW_BALANCE_NOT_BELOW_MINIMUM, DEPOSIT_RULE_PROBLEM_TEXT.LOW_NOT_BELOW_MINIMUM);
const outdated = () => masterChanged("Another change was approved after this was written; reject this request and write it again");

async function classOf(db, code, opts) {
  const c = await repo.moneyClassByCode(db, code, opts);
  if (!c) throw problems.notFound();
  return c;
}
function checkRule(c) {
  if (depositRuleProblem(c) === "LOW_NOT_BELOW_MINIMUM") throw lowNotBelow();
}

/** Proposing: { op, targetId, summary } or a problem. Both ops are about a bed class (the target), each op its own object. */
export async function prepareMoneySetup(tx, body) {
  const c = body.change;
  const cls = await classOf(tx, c.bedClass);
  if (await repo.pendingOnTarget(tx, MONEY_SETUP_KIND, cls.id, [c.op])) throw pendingProblem();
  if (c.op === "CLASS_UPDATE") {
    if (cls.version !== c.baseVersion) throw problems.conflict();
    if (!(await repo.accommodationService(tx, c.serviceId))) throw notAccommodation();
    return { op: c.op, targetId: cls.id, summary: safeSummary(`Class ${cls.code}: name and room service`) };
  }
  if (!cls.rule) throw ruleViolated([{ path: "change.bedClass", code: "no_deposit_rule", message: "This class has no deposit rule yet: there is nothing to change" }]);
  if (cls.rule.version !== c.baseVersion) throw problems.conflict();
  checkRule(c);
  return { op: c.op, targetId: cls.id, summary: safeSummary(`Class ${cls.code}: deposit rule`) };
}

export async function assessMoneySetup(db, change) {
  const c = change.payload.change;
  const cls = await classOf(db, c.bedClass);
  const out = { subject: { label: cls.name, code: cls.code }, stale: false, existsNow: false, blocked: null, before: null, reviewNote: MONEY_SETUP_REVIEW_NOTE };
  if (c.op === "CLASS_UPDATE") {
    const next = await repo.accommodationService(db, c.serviceId);
    return { ...out, stale: cls.version !== c.baseVersion, blocked: next ? null : "SERVICE_NOT_ACCOMMODATION", service: next, before: { name: cls.name, service: cls.service } };
  }
  return {
    ...out,
    stale: !cls.rule || cls.rule.version !== c.baseVersion,
    before: cls.rule ? { minimumPaise: cls.rule.minimumPaise, lowBalancePaise: cls.rule.lowBalancePaise, status: cls.rule.status } : null,
  };
}

async function loadChange(db, id) {
  const change = await findMasterChange(db, id);
  if (!change || change.kind !== MONEY_SETUP_KIND) throw new Error("inpatient.money_setup: no such change"); // rows are never deleted: a bug
  return change;
}
const payload = async (db, id) => (await loadChange(db, id)).payload;

async function describe(db, request) {
  const change = await loadChange(db, request.subjectId);
  const view = await assessMoneySetup(db, change);
  const pending = request.status === "PENDING";
  return { op: change.op, note: change.payload.note ?? null, change: change.payload.change, ...view, stale: pending && view.stale, blocked: pending ? view.blocked : null };
}

async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) {
    const v = await assessMoneySetup(db, await loadChange(db, r.subjectId));
    out.set(r.id, { blockedBy: v.stale ? PROBLEM.MASTER_CHANGED : v.blocked ? PROBLEM.SERVICE_NOT_ACCOMMODATION : null });
  }
  return out;
}

async function apply(tx, request) {
  const change = await loadChange(tx, request.subjectId);
  const c = change.payload.change;
  const cls = await classOf(tx, c.bedClass, { lock: true });
  if (c.op === "CLASS_UPDATE") {
    if (cls.version !== c.baseVersion) throw outdated();
    if (!(await repo.accommodationService(tx, c.serviceId))) throw notAccommodation();
    if ((await repo.updateClass(tx, { id: cls.id, name: c.name, serviceId: c.serviceId, baseVersion: c.baseVersion, requestId: request.id })) !== 1) throw outdated();
    return { op: c.op, bedClassId: cls.id };
  }
  if (!cls.rule || cls.rule.version !== c.baseVersion) throw outdated();
  checkRule(c);
  if ((await repo.approveRule(tx, { ruleId: cls.rule.id, minimumPaise: c.minimumPaise, lowBalancePaise: c.lowBalancePaise, baseVersion: c.baseVersion, requestId: request.id })) !== 1) throw outdated();
  return { op: c.op, bedClassId: cls.id, ruleId: cls.rule.id };
}

/** The kind createInpatientModule registers. */
export const moneySetupKind = Object.freeze({
  kind: MONEY_SETUP_KIND,
  title: "Room class and deposit change",
  approvePermission: "inpatient.money_setup.approve",
  readPermission: "inpatient.money_setup.propose",
  lockName: MONEY_SETUP_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
});

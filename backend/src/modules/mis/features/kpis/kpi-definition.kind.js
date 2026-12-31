// The mis.kpi_definition approval kind (slice 37, M4): the quality team proposes a KPI's definition (and target), the medical superintendent signs. Signing inserts the next version of the dictionary in the same
// transaction as the decision, as the approver (apply). A proposal never carries a formula version from the client: it is the catalogue's when the proposal is made, and signing refuses a proposal whose formula
// version is no longer the catalogue's (the code changed what is counted: propose again). The maker is never the signer: the engine refuses it, and so does the database (HIS09).
//
// The payload is built from the stored proposal and the catalogue's own words for the KPI (its label, unit and source). A deploy that rewords one of those while a proposal waits makes that proposal
// undecidable (the signed hash no longer matches): reject it and propose again.
import { KPI_BY_CODE, KPI_DEFINITION_KIND } from "@his/shared/kpi-rules";
import { PROBLEM } from "@his/shared/problems";
import { lockByName } from "#platform/db/locks.js";
import { HttpProblem } from "#platform/http/problem.js";
import * as repo from "./kpis.repo.js";

export const KPI_LOCK = "mis.kpi";
/** One lock per KPI code, taken inside the kind's own lock, by the proposal and by the signature. */
export const kpiCodeLock = (code) => `mis.kpi:${code}`;

async function loadProposal(db, id) {
  const p = await repo.proposalById(db, id);
  if (!p) throw new Error("mis.kpi_definition: no such proposal"); // proposals are never deleted: a bug
  return p;
}

async function payload(db, subjectId) {
  const p = await loadProposal(db, subjectId);
  const k = KPI_BY_CODE[p.code];
  return {
    code: p.code,
    label: k.label,
    meaning: p.meaning,
    numerator: p.numerator ?? null,
    denominator: p.denominator ?? null,
    exclusions: p.exclusions ?? null,
    target: p.target ?? null,
    formulaVersion: p.formulaVersion,
    reason: p.reason,
    unit: k.unit,
    source: k.source,
  };
}

const versionView = (v) =>
  v
    ? { version: v.version, meaning: v.meaning, numerator: v.numerator ?? null, denominator: v.denominator ?? null, exclusions: v.exclusions ?? null, target: v.target ?? null, formulaVersion: v.formulaVersion, signedAt: new Date(v.signedAt).toISOString() }
    : null;

/** What the approver sees: the proposed text beside the signed version, the catalogue's words and formula version, and the target range. */
async function describe(db, request) {
  const p = await loadProposal(db, request.subjectId);
  const k = KPI_BY_CODE[p.code];
  const current = await repo.latestVersion(db, p.code);
  return {
    kpi: { code: k.code, label: k.label, category: k.category, unit: k.unit, source: k.source, formulaVersion: k.formulaVersion, formulaKind: k.formula.kind, targetRange: k.targetRange ?? null },
    proposed: { meaning: p.meaning, numerator: p.numerator ?? null, denominator: p.denominator ?? null, exclusions: p.exclusions ?? null, target: p.target ?? null, formulaVersion: p.formulaVersion, reason: p.reason },
    current: versionView(current),
    formulaVersionIsCurrent: p.formulaVersion === k.formulaVersion,
    proposedBy: p.proposedById ? { staffId: p.proposedById, fullName: p.proposedByName ?? "Former staff member" } : null,
  };
}

/** For lists: blockedBy when the proposal can no longer be signed (the formula version moved on). */
async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) {
    const p = await repo.proposalById(db, r.subjectId);
    out.set(r.id, { blockedBy: p && KPI_BY_CODE[p.code] && p.formulaVersion !== KPI_BY_CODE[p.code].formulaVersion ? "formula_version_changed" : null });
  }
  return out;
}

/** Writes the next version inside the approving transaction, as the approver. Returns null. */
async function apply(tx, request, { actor, now }) {
  const p = await loadProposal(tx, request.subjectId);
  await lockByName(tx, kpiCodeLock(p.code));
  const k = KPI_BY_CODE[p.code];
  if (!k || p.formulaVersion !== k.formulaVersion) {
    throw new HttpProblem(409, PROBLEM.CONFLICT, "What the code counts has changed since this was proposed; reject it, and propose the definition again", { reason: "formula_version_changed" });
  }
  const signedById = await repo.staffOfUser(tx, actor.userId);
  if (!signedById) throw new HttpProblem(403, PROBLEM.NO_STAFF_RECORD, "This login is not linked to a staff record");
  const latest = await repo.latestVersion(tx, p.code);
  await repo.insertVersion(tx, {
    code: p.code,
    version: (latest?.version ?? 0) + 1,
    meaning: p.meaning,
    numerator: p.numerator ?? null,
    denominator: p.denominator ?? null,
    exclusions: p.exclusions ?? null,
    target: p.target ?? null,
    formulaVersion: p.formulaVersion,
    reason: p.reason,
    proposalId: p.id,
    proposedById: p.proposedById,
    signedById,
    signedAt: now,
    approvalId: request.id,
  });
  return null;
}

export const kpiDefinitionKind = Object.freeze({
  kind: KPI_DEFINITION_KIND,
  title: "KPI definition",
  approvePermission: "mis.kpi.sign",
  readPermission: "mis.kpi.read",
  lockName: KPI_LOCK,
  requiresTwoFactor: false,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
});

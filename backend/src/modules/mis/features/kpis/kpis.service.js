// The KPI dictionary and proposals (slice 37, M4, M11). The catalogue is code (shared/src/kpi-rules.js); the dictionary is the signed versions of it. A proposal is the quality team's, signed by the medical
// superintendent through the approvals engine (kpi-definition.kind.js). Nothing here changes a signed version: a signature inserts the next one.
import { KPIS, KPI_BY_CODE, dictionaryStatus, isKpiCode, targetInRange } from "@his/shared/kpi-rules";
import { PROBLEM } from "@his/shared/problems";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { ownStaffId } from "../red-flags/rules.service.js";
import { KPI_LOCK, kpiCodeLock } from "./kpi-definition.kind.js";
import * as repo from "./kpis.repo.js";

export const PROPOSE_SCOPE = "mis.kpi_proposal";
export const KPI_READ = "mis.kpi.read";
export const KPI_PROPOSE = "mis.kpi.propose";
export const KPI_SIGN = "mis.kpi.sign";

const iso = (d) => new Date(d).toISOString();
const person = (id, name) => (id ? { staffId: id, fullName: name ?? "Former staff member" } : null);

export const versionView = (v) => ({
  id: v.id,
  code: v.code,
  version: v.version,
  meaning: v.meaning,
  numerator: v.numerator ?? null,
  denominator: v.denominator ?? null,
  exclusions: v.exclusions ?? null,
  target: v.target ?? null,
  formulaVersion: v.formulaVersion,
  reason: v.reason ?? null,
  proposedBy: person(v.proposedById, v.proposedByName),
  signedBy: person(v.signedById, v.signedByName),
  signedAt: iso(v.signedAt),
  approvalId: v.approvalId ?? null,
});

function kpiView(k, current, pending) {
  return {
    code: k.code,
    label: k.label,
    category: k.category,
    unit: k.unit,
    direction: k.direction,
    formulaVersion: k.formulaVersion,
    formulaKind: k.formula.kind,
    source: k.source,
    targetRange: k.targetRange ? { min: k.targetRange.min, max: k.targetRange.max } : null,
    status: dictionaryStatus(k, current),
    current: current ? versionView(current) : null,
    pending: pending ? { approvalId: pending.approvalId, proposedBy: person(pending.proposedById, pending.proposedByName), proposedAt: iso(pending.proposedAt) } : null,
  };
}

/** GET /mis/kpis: every KPI of the catalogue, in order, with its status, its signed version in force and a pending proposal. */
export async function listKpis({ prisma, caller }) {
  const [versions, pendings] = await Promise.all([repo.currentVersions(prisma), repo.pendingProposals(prisma)]);
  const current = new Map(versions.map((v) => [v.code, v]));
  const pending = new Map(pendings.map((p) => [p.code, p]));
  return { kpis: KPIS.map((k) => kpiView(k, current.get(k.code) ?? null, pending.get(k.code) ?? null)), youCan: { propose: caller.perms.has(KPI_PROPOSE), sign: caller.perms.has(KPI_SIGN) } };
}

/** GET /mis/kpis/:code/versions: the KPI and its signed versions, newest first. 404 kpi_unknown. */
export async function versionsOf({ prisma, code }) {
  if (!isKpiCode(code)) throw new HttpProblem(404, PROBLEM.KPI_UNKNOWN, "This KPI does not exist");
  const [versions, pendings] = await Promise.all([repo.versionsOf(prisma, code), repo.pendingProposals(prisma)]);
  return { kpi: kpiView(KPI_BY_CODE[code], versions[0] ?? null, pendings.find((p) => p.code === code) ?? null), versions: versions.map(versionView) };
}

const same = (a, b) => (a ?? null) === (b ?? null);

/**
 * POST /mis/kpis/:code/proposals (IK): the definition text, an optional target inside the KPI's range and a reason. The formula version is the catalogue's (never the client's). 404 kpi_unknown; 422
 * kpi_target_out_of_range { min, max, unit }; 409 kpi_proposal_pending; 422 kpi_definition_unchanged. Takes the kind's lock, then the code's, so two proposals for one KPI queue and the second finds the first.
 */
export async function propose({ prisma, ctx, caller, idem, approvals, code, body }) {
  const staffId = ownStaffId(caller);
  if (!isKpiCode(code)) throw new HttpProblem(404, PROBLEM.KPI_UNKNOWN, "This KPI does not exist");
  const k = KPI_BY_CODE[code];
  const target = body.target ?? null;
  if (!targetInRange(code, target)) {
    throw new HttpProblem(422, PROBLEM.KPI_TARGET_OUT_OF_RANGE, "That target is outside the range this KPI allows", { min: k.targetRange?.min ?? null, max: k.targetRange?.max ?? null, unit: k.unit });
  }
  const out = await withTx(prisma, ctx, (tx) =>
    idempotent(tx, idem, async () => {
      await lockByName(tx, KPI_LOCK);
      await lockByName(tx, kpiCodeLock(code));
      if (await repo.pendingOf(tx, code)) throw new HttpProblem(409, PROBLEM.KPI_PROPOSAL_PENDING, "A definition for this KPI is already waiting for the medical superintendent's signature");
      const latest = await repo.latestVersion(tx, code);
      const wanted = { meaning: body.meaning, numerator: body.numerator ?? null, denominator: body.denominator ?? null, exclusions: body.exclusions ?? null, target };
      if (latest && latest.formulaVersion === k.formulaVersion && latest.meaning === wanted.meaning && same(latest.numerator, wanted.numerator) && same(latest.denominator, wanted.denominator) && same(latest.exclusions, wanted.exclusions) && same(latest.target, wanted.target)) {
        throw new HttpProblem(422, PROBLEM.KPI_DEFINITION_UNCHANGED, "This is the same as the signed definition: change the text or the target, or propose it again after the code changes");
      }
      const proposalId = await repo.insertProposal(tx, { code, ...wanted, formulaVersion: k.formulaVersion, reason: body.reason, proposedById: staffId });
      const { id } = await approvals.requestApproval(tx, { kind: "mis.kpi_definition", subjectId: proposalId, summary: `KPI definition: ${k.label}, version ${(latest?.version ?? 0) + 1}`.slice(0, 200) });
      return { status: 201, resourceId: id };
    }),
  );
  return { replayed: out.replayed, status: out.status, answer: { approvalId: out.resourceId, code, formulaVersion: k.formulaVersion } };
}

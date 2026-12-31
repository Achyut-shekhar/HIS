// The demo data of the monthly MIS (slice 37, M14). Only the demo seed (src/demo-seed.js) calls this, after seedDemoMis. Re-runs add what is missing, never fail, and a run in a later month builds that month's
// pack; a second run in the same month adds nothing. Nothing is invented: the definitions are proposed by the quality team and signed by the medical superintendent through the real services and the approvals
// engine, the pack is built by the real builder from what the earlier seeds made, and the queries go through the real routes' services.
//
//   garima.rana (quality team) proposes a definition for every KPI; mahesh.dangwal (medical superintendent) signs all but two (lab and radiology turnaround stay "Not signed", so the pack says so), the three
//   infection KPIs are signed too and show "No data source" (nobody records infections yet), and one more proposal (a reworded OPD visits definition) is left waiting for the signature
//   the audience: the medical superintendent set the monthly MIS LIVE from the month before the seed's month
//   the pack of the month before the seed's month, built by the real builder at the seed's clock (so the doctors' window is open)
//   one doctor with a scorecard raises two queries on it; the medical superintendent answers the first, the second stays open
import { randomUUID } from "node:crypto";
import { KPIS, KPI_BY_CODE, previousMonth } from "@his/shared/kpi-rules";
import { hospitalDate } from "@his/shared/dates";
import { proposeKpiRequestFor } from "@his/shared/contracts/mis";
import { actorFromAuth, createApprovals } from "#platform/approvals/index.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { kpiDefinitionKind } from "../features/kpis/kpi-definition.kind.js";
import { propose, PROPOSE_SCOPE } from "../features/kpis/kpis.service.js";
import { buildPack } from "../features/monthly/pack.build.js";
import * as monthlyRepo from "../features/monthly/monthly.repo.js";
import { ANSWER_SCOPE, QUERY_SCOPE, answerQuery, raiseQuery } from "../features/scorecards/scorecards.service.js";

const QUALITY_USERNAME = "garima.rana"; // EMP-1031, quality team
const MS_USERNAME = "mahesh.dangwal"; // EMP-1021, the medical superintendent
/** Left "Not signed": the pack shows them as such. */
export const DEMO_UNSIGNED_KPIS = Object.freeze(["lab_tat_median", "rad_tat_median"]);
/** The KPI that gets a second, waiting proposal (a reworded definition). */
export const DEMO_WAITING_KPI = "opd_visits";
const WAITING_MEANING = "The OPD visits of the month: every patient seen by a doctor, counted once per visit. A follow-up visit within the same episode is a separate visit.";
const QUERY_TEXTS = Object.freeze(["My admissions look lower than my own register for the month. Please check which dates were counted.", "My average length of stay looks longer than my own count. Which discharges were included?"]);
const ANSWER_TEXT = "Checked against the admission register: every admission with you as consultant is counted on its admission date. Please bring your register to the next review.";

const ctxOf = (userId) => ({ userId, sessionId: null, requestId: null });
const idemOf = (scope, body) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, body) });

async function loginOf(prisma, username) {
  return prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
}

/** The engine's actor for a demo login, when it holds `code` hospital-wide at `at`; null otherwise. It counts as having just re-authenticated. */
async function actorWith(prisma, user, code, at) {
  const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: user.id, staffId: user.staffId }, at));
  if (permissions.get(code)?.all !== true) return null;
  return { actor: actorFromAuth({ userId: user.id, sessionId: null, permissions, reauthAt: at, authenticatedAt: at }), permissions };
}

const bodyFor = (k, over = {}) => ({ meaning: k.source.length >= 20 ? k.source : `${k.source} (as counted by the system)`, target: null, reason: "First definition for the monthly MIS, agreed with the head of each department", ...over });

/**
 * Seeds the demo data. `registries` is the mis module's { measures, monthly }. Returns { definitions, waiting, setting, pack, queries }; a part that cannot be made says why ({ skipped: true, reason }).
 * `part`: "definitions" makes only steps 1 and 2 (the demo seed runs it before the daily digest, so the digest's derived figures read signed
 * definitions), "pack" only steps 3 to 5 (after the daily numbers: the pack freezes and reads them), "all" (the default) both.
 */
export async function seedDemoMonthly(prisma, { now = () => new Date(), registries, logger = undefined, part = "all" } = {}) {
  if (!["all", "definitions", "pack"].includes(part)) throw new Error(`seedDemoMonthly: unknown part ${part}`);
  const instant = now();
  const thisMonth = hospitalDate(instant).slice(0, 7);
  const month = previousMonth(thisMonth);
  const sys = (fn) => withTx(prisma, { userId: SYSTEM_USER_ID }, fn);
  const report = { definitions: { proposed: 0, signed: 0 }, waiting: null, setting: null, pack: null, queries: { raised: 0, answered: 0 } };

  const quality = await loginOf(prisma, QUALITY_USERNAME);
  const ms = await loginOf(prisma, MS_USERNAME);
  if (!quality?.staffId || !ms?.staffId) return { ...report, skipped: true, reason: "NO_DEMO_LOGINS" };
  const maker = await actorWith(prisma, quality, "mis.kpi.propose", instant);
  const signer = await actorWith(prisma, ms, "mis.kpi.sign", instant);
  if (!maker || !signer) return { ...report, skipped: true, reason: "NO_KPI_ROLES" }; // run db:seed first: it gives the roles their monthly MIS codes

  // The engine of this seed: only the one kind, frozen, so it decides and does not mount.
  const approvals = createApprovals();
  approvals.registerKind(kpiDefinitionKind);
  approvals.module();
  const caller = { userId: quality.id, staffId: quality.staffId, perms: maker.permissions };
  const signedCodes = new Set((await monthlyRepo.signedVersions(prisma)).keys());

  const signOne = async (approvalId) => {
    const head = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId }, select: { payloadHash: true } });
    await approvals.decide({ prisma, actor: signer.actor, id: approvalId, action: "approve", expectedPayloadHash: head.payloadHash, now: instant });
    report.definitions.signed += 1;
  };
  const proposeOne = async (k, over = {}) => {
    const body = proposeKpiRequestFor(k.code).parse(bodyFor(k, over));
    return propose({ prisma, ctx: ctxOf(quality.id), caller, idem: idemOf(PROPOSE_SCOPE, { code: k.code, ...body }), approvals, code: k.code, body }).then((out) => {
      report.definitions.proposed += 1;
      return out.answer.approvalId;
    });
  };

  const seedDefinitions = async () => {
    // 1. A signed definition for every KPI but the two left unsigned (the infection KPIs are signed too: their status is "No data source").
    for (const k of KPIS) {
      if (signedCodes.has(k.code) || DEMO_UNSIGNED_KPIS.includes(k.code)) continue;
      try {
        await signOne(await proposeOne(k));
      } catch (err) {
        if (!(err instanceof HttpProblem)) throw err;
        if (err.code !== "kpi_proposal_pending") throw err; // a proposal someone else made is theirs to sign
      }
    }

    // 2. One more proposal left waiting for the medical superintendent: a reworded OPD visits definition (made only when nothing is waiting for that KPI).
    const k = KPI_BY_CODE[DEMO_WAITING_KPI];
    try {
      if ((await monthlyRepo.signedVersions(prisma)).has(DEMO_WAITING_KPI)) {
        const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM mis_kpi_proposal WHERE code = ${DEMO_WAITING_KPI}`;
        if (n === 1) {
          await proposeOne(k, { meaning: WAITING_MEANING, reason: "The follow-up visits were being counted in two different ways" });
          report.waiting = { code: DEMO_WAITING_KPI };
        }
      }
    } catch (err) {
      if (!(err instanceof HttpProblem)) throw err;
      report.waiting = { skipped: true, reason: err.code };
    }
  };
  if (part !== "pack") await seedDefinitions();
  if (part === "definitions") return report;

  // 3. The audience: the medical superintendent set the monthly MIS to start LIVE from last month (made now, so the pack below is LIVE).
  const [{ n: settings }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM mis_monthly_setting`;
  if (settings === 0) {
    await sys((tx) => monthlyRepo.insertSetting(tx, { liveFromMonth: month, reason: "The president and the heads of department start receiving the monthly MIS; doctors see their scorecard first", setAt: instant, setById: ms.staffId }));
    report.setting = { liveFromMonth: month };
  }

  // 4. The pack of last month, by the real builder, at the seed's clock (the doctors' window is open from now).
  const built = await buildPack({ db: prisma, runTx: sys, monthly: registries.monthly, measures: registries.measures, month, now: instant, logger });
  report.pack = built.built ? { month, audience: built.audience, scorecards: built.scorecards } : { month, existed: true };

  // 5. Two queries by one doctor with a scorecard in a LIVE pack that is not released yet, the first answered by the medical superintendent.
  const [{ n: queried }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM mis_scorecard_query`;
  if (queried === 0) {
    const [card] = await prisma.$queryRaw`
      SELECT s.id::text AS id, s.staff_id::text AS "staffId", u.id::text AS "userId"
        FROM mis_scorecard s JOIN mis_monthly_pack p ON p.id = s.pack_id JOIN app_user u ON u.staff_id = s.staff_id AND u.status = 'ACTIVE'
       WHERE p.month = ${month} AND p.audience = 'LIVE' AND p.release_at > ${instant}::timestamptz
         AND NOT EXISTS (SELECT 1 FROM mis_monthly_release r WHERE r.pack_id = p.id)
       ORDER BY s.created_at, s.id LIMIT 1`;
    if (!card) report.queries = { skipped: true, reason: "NO_SCORECARD_WITH_A_LOGIN" };
    else {
      const doctor = { userId: card.userId, staffId: card.staffId, perms: new Map() };
      for (const [i, text] of QUERY_TEXTS.entries()) {
        const body = { text };
        const raised = await raiseQuery({ prisma, ctx: ctxOf(doctor.userId), caller: doctor, idem: idemOf(QUERY_SCOPE, { id: card.id, ...body }), id: card.id, body, now: () => instant });
        report.queries.raised += 1;
        if (i === 0) {
          const answer = { text: ANSWER_TEXT };
          await answerQuery({ prisma, ctx: ctxOf(ms.id), caller: { userId: ms.id, staffId: ms.staffId, perms: signer.permissions }, idem: idemOf(ANSWER_SCOPE, { id: raised.answer.id, ...answer }), id: raised.answer.id, body: answer, now: () => instant });
          report.queries.answered += 1;
        }
      }
    }
  }
  return report;
}

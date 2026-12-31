// Sample collection (spec L2, L4; workflows Lab 3). The collector confirms the patient's identity first; the
// server requires it (the contract refuses a request without it) and the database stamps who and when. A new
// sample is made per container, numbered from the gap-free counter lab.sample; a recollection (the replacement
// of a rejected sample) is collected whole into its awaiting sample, which only then gets its number.
//
// Lock order: the Idempotency-Key -> the visit FOR UPDATE (payments, cancellations and collections of one visit
// serialise) -> the awaiting samples FOR UPDATE -> the sample counter (last: every collector queues on it).
import { ageInDaysAt, CONTAINER_LABELS } from "@his/shared/lab-rules";
import { financialYearLabel } from "@his/shared/dates";
import { ageText } from "@his/shared/patient-rules";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/index.js";
import { decodeOffset, iso, pageOf, patientBrief, person } from "../../internal/lab-common.js";
import { planCollection, sampleNumber } from "./collection.policy.js";
import * as repo from "./collection.repo.js";

export const COLLECT_SCOPE = "lab.collect";
/** The gap-free counter of sample numbers, one period per financial year. */
export const SAMPLE_SERIES = "lab.sample";
const LOCK_TIMEOUT = "5s";
const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;

/** The samples as the collection answer shows them (the repo's rows and their tests). */
async function samplesView(db, firstId) {
  const rows = await repo.samplesOfCollection(db, firstId);
  const tests = await repo.testsOfSamples(db, rows.map((r) => r.id));
  return rows.map((r) => {
    const who = person(r.collectedByStaffId, r.collectedByName);
    return {
      id: r.id,
      sampleNo: r.sampleNo,
      container: r.container,
      status: r.status,
      collectedAt: iso(r.collectedAt),
      collectedBy: who,
      idConfirmedBy: who,
      idConfirmedAt: iso(r.idCheckedAt),
      tests: tests.filter((t) => t.sampleId === r.id).map((t) => ({ orderItemId: t.orderItemId, name: t.name })),
    };
  });
}

/**
 * POST /lab/collection/search: today's visits with tests to collect, recollect or print a label for, urgent first, as
 * { visits: [{ encounterId, visitNo, serviceDate, patient, doctor, tests }], nextCursor }.
 */
export async function searchCollection({ prisma, today, cursor }) {
  const offset = decodeOffset(cursor);
  const { rows, nextCursor } = pageOf(await repo.visitPage(prisma, { today, offset, limit: 51 }), offset);
  const tests = rows.length === 0 ? [] : await repo.testsOfVisits(prisma, rows.map((r) => r.id));
  return {
    visits: rows.map((v) => ({
      encounterId: v.id,
      visitNo: v.visitNo,
      serviceDate: v.serviceDate,
      patient: patientBrief({ ...v, patientId: v.patientId }, today),
      doctor: { fullName: v.doctorName },
      emergency: v.emergency === true, // slice 14: an emergency case's tests are never held for payment
      inpatient: v.inpatient === true ? { wardName: v.wardName, bedCode: v.bedCode } : null, // slice 19: "Inpatient: ward, bed"; an inpatient's tests are never held either
      tests: tests
        .filter((t) => t.encounterId === v.id)
        .map((t) => ({ orderItemId: t.orderItemId, name: t.name, container: t.container, priority: t.priority, state: t.state, recollectReason: t.recollectReason, payLater: t.payLater === true })),
    })),
    nextCursor,
  };
}

/**
 * POST /lab/visits/:encounterId/collect: { replayed, status, samples }. 404 no visit; 409 invalid_state (cancelled or not seen visit),
 * not_collectable { orderItemIds }, not_paid { orderItemIds }; 422 validation (a test in the wrong container, a recollection split).
 */
export async function collect({ prisma, ctx, idem, encounterId, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      const visit = await repo.lockVisit(tx, encounterId);
      if (!visit) throw problems.notFound();
      if (visit.status === "CANCELLED" || visit.status === "NOT_SEEN") {
        throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This visit was closed without a consultation", { status: visit.status });
      }
      const ids = body.containers.flatMap((c) => c.orderItemIds);
      const items = new Map((await repo.itemsForCollect(tx, visit.id, ids)).map((r) => [r.id, r]));
      const awaitingIds = [...new Set([...items.values()].filter((i) => i.liveStatus === "AWAITING_COLLECTION").map((i) => i.liveSampleId))];
      const awaiting = await repo.lockAwaiting(tx, awaitingIds);
      const plan = planCollection(body.containers, items, new Map([...awaiting].map(([id, a]) => [id, a.itemIds])));
      if (plan.problem) throw new HttpProblem(plan.problem.status, plan.problem.code, plan.problem.title, plan.problem.extra);

      const facts = await repo.patientFacts(tx, visit.patientId);
      const ageDays = ageInDaysAt(facts.birthDate, today) ?? 0;
      const label = financialYearLabel(today);
      const created = [];
      for (const g of plan.groups) {
        const number = sampleNumber(label, await nextInSeries(tx, { series: SAMPLE_SERIES, period: label }));
        if (g.kind === "NEW") {
          const sampleId = await repo.insertSample(tx, { encounterId: visit.id, patientId: visit.patientId, container: g.container, sampleNo: number, ageDays, sex: facts.sex });
          for (const orderItemId of g.itemIds) await repo.insertSampleItem(tx, { sampleId, orderItemId });
          created.push(sampleId);
        } else {
          const changed = await repo.collectAwaiting(tx, { id: g.awaitingSampleId, version: awaiting.get(g.awaitingSampleId).version, sampleNo: number, ageDays, sex: facts.sex });
          if (changed !== 1) throw new Error("collect: the locked recollection did not change");
          for (const orderItemId of g.extraItemIds) await repo.insertSampleItem(tx, { sampleId: g.awaitingSampleId, orderItemId });
          created.push(g.awaitingSampleId);
        }
      }
      return { status: 201, resourceId: created[0] };
    });
    return { replayed: out.replayed, status: out.status, samples: await samplesView(tx, out.resourceId) };
  });
}

/** GET /lab/samples/:id/label: the label's data for a collected or received sample; 404 otherwise. Logged as an access to the sample. */
export async function getLabel({ prisma, ctx, id, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const s = await repo.labelRow(tx, id);
    if (!s || s.status === "AWAITING_COLLECTION" || s.sampleNo === null) throw problems.notFound();
    const tests = await repo.testsOfSamples(tx, [s.id]);
    await recordAccess(tx, "lab_sample", s.id);
    return {
      label: {
        sampleNo: s.sampleNo,
        barcodeValue: s.sampleNo,
        container: s.container,
        containerLabel: CONTAINER_LABELS[s.container],
        patient: { fullName: s.patientName, uhid: s.uhid, ageText: ageText(s.birthDate, today, { estimated: s.birthDateEstimated === true }), sex: s.sex },
        tests: tests.map((t) => t.name),
        collectedAt: iso(s.collectedAt),
        urgent: tests.some((t) => t.priority === "URGENT"),
      },
    };
  });
}


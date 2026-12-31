// Results (spec L5, L6; workflows Lab 5-6): the technician saves values on a received sample (the server decides the
// flags, the delta check and the range), verifies (a test that needs no pathologist is released at that moment, and a
// critical value opens its entry), a pathologist releases (never the person who entered or verified) or amends with
// a reason. A release writes report version 1, an amendment the next: insert-only snapshots.
//
// Lock order: the Idempotency-Key (release, amend) -> the order item FOR SHARE (a cancellation waits for the save)
// -> the result FOR UPDATE -> its values and report rows (the guards hold the result FOR SHARE).
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { PROVISIONAL_RANGES_LINE } from "@his/shared/lab-rules";
import { ageText } from "@his/shared/patient-rules";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { decodeOffset, iso, pageOf, patientBrief } from "../../internal/lab-common.js";
import { loadDefinition } from "../masters/masters.service.js";
import { evaluateValues, firstCritical, missingParameters, toReportView, toTestView, valueRow } from "./results.policy.js";
import { raiseCriticalAlert } from "../critical/critical.alerts.js";
import * as repo from "./results.repo.js";

export const RELEASE_SCOPE = "lab.release";
export const AMEND_SCOPE = "lab.amend";
/** The hospital's name on a printed report (one hospital; set per deployment when there are several). */
export const HOSPITAL_NAME = "GEIMS";
const LOCK_TIMEOUT = "5s";
const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;

/** The item and its definition for a test of this id, or a 404 (not a lab test). */
async function testOf(db, orderItemId) {
  const item = await repo.itemFacts(db, orderItemId);
  if (!item) throw problems.notFound();
  const definition = await loadDefinition(db, { serviceId: item.serviceId });
  if (!definition) throw problems.notFound();
  return { item, definition };
}

/** The test page's data as { test } (inside the caller's transaction); 404 until a sample of the test is collected. */
export async function testView(db, orderItemId, today) {
  const { item, definition: latest } = await testOf(db, orderItemId);
  const sample = await repo.sampleOfItem(db, orderItemId);
  if (!sample || sample.status === "AWAITING_COLLECTION") throw problems.notFound();
  const result = await repo.resultOf(db, orderItemId);
  const definition = result ? await loadDefinition(db, { serviceId: item.serviceId, setId: result.rangeSetId }) : latest;
  const versions = result ? await repo.reportsOf(db, result.id) : [];
  let values = [];
  if (result) {
    const newest = result.status === "RELEASED" ? versions.at(-1) : null;
    values = (newest ? await repo.reportValues(db, newest.id) : await repo.valuesOfResult(db, result.id)).map(valueRow);
  }
  const sampleFacts = { ...sample, ageDays: sample.ageDays, sex: sample.sex };
  return { test: toTestView({ item, definition, sample: sampleFacts, result, values, versions, patient: patientBrief(item, today) }) };
}

/** GET /lab/tests/:orderItemId (logged as an access to the result, or the sample before there is a result). */
export async function getTest({ prisma, ctx, orderItemId, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const view = await testView(tx, orderItemId, today);
    const result = await repo.resultOf(tx, orderItemId);
    await recordAccess(tx, result ? "lab_result" : "lab_sample", result ? result.id : view.test.sample.id);
    return view;
  });
}

const invalidValues = (codes) => new HttpProblem(422, PROBLEM.RESULT_INVALID, "A value does not suit its parameter: a number where a number is expected, within the decimals it takes", { parameters: codes });

/**
 * PUT /lab/tests/:orderItemId/result { version, values }: { test }. 404; 409 sample_not_received, item_cancelled, conflict (stale
 * version), result_frozen (verified already); 422 result_invalid { parameters }.
 */
export async function saveResult({ prisma, ctx, orderItemId, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const { item, definition: latest } = await testOf(tx, orderItemId);
    const status = await repo.lockItem(tx, orderItemId);
    if (status !== "ORDERED") throw new HttpProblem(409, PROBLEM.ITEM_CANCELLED, "This test was cancelled: it takes no result");
    const sample = await repo.sampleOfItem(tx, orderItemId);
    if (!sample || sample.status !== "RECEIVED") throw new HttpProblem(409, PROBLEM.SAMPLE_NOT_RECEIVED, "Results are entered only on a received sample: receive it first");
    const result = await repo.lockResult(tx, orderItemId);
    if (result) {
      if (result.version !== body.version) throw problems.conflict();
      if (result.status !== "RESULTED") throw new HttpProblem(409, PROBLEM.RESULT_FROZEN, "This result is verified and can no longer be edited");
    } else if (body.version !== 0) {
      throw problems.conflict();
    }
    const definition = result ? await loadDefinition(tx, { serviceId: item.serviceId, setId: result.rangeSetId }) : latest;
    const numericIds = definition.parameters.filter((p) => p.kind === "NUMERIC" && body.values.some((v) => v.parameter === p.code)).map((p) => p.id);
    const previous = await repo.previousReleased(tx, { patientId: item.patientId, parameterIds: numericIds, excludeOrderItemId: orderItemId, sampleId: sample.id });
    const { invalid, rows } = evaluateValues({ definition, entered: body.values, sex: sample.sex, ageDays: sample.ageDays, previous, today });
    if (invalid.length > 0) throw invalidValues(invalid);
    let resultId = result?.id;
    if (!result) {
      resultId = await repo.insertResult(tx, { orderItemId, encounterId: item.encounterId, patientId: item.patientId, sampleId: sample.id, rangeSetId: definition.set.id, userId: ctx.userId });
    } else if ((await repo.bumpResult(tx, { id: result.id, version: result.version })) !== 1) {
      throw new Error("saveResult: the locked result did not change");
    }
    for (const row of rows) await repo.upsertValue(tx, { resultId, row });
    return testView(tx, orderItemId, today);
  });
}

/** Releases a VERIFIED result: the status change, report version 1 and its values (inside the caller's transaction). */
async function writeRelease(tx, ctx, result) {
  if ((await repo.markReleased(tx, { id: result.id, version: result.version })) !== 1) throw new Error("release: the locked result did not change");
  const reportId = await repo.insertReport(tx, {
    resultId: result.id,
    versionNo: 1,
    reason: null,
    rangeSetId: result.rangeSetId,
    enteredById: result.enteredById,
    verifiedById: result.verifiedById,
    userId: ctx.userId,
  });
  await repo.copyValuesToReport(tx, { reportId, resultId: result.id });
  return reportId;
}

/** Opens the critical entry for the first critical value of these value rows, unless one is open; its id or null. */
async function openCritical(tx, { item, definition, result, rows, now }) {
  const critical = firstCritical(definition, rows);
  if (!critical || (await repo.hasOpenCritical(tx, result.id))) return null;
  const id = await repo.insertCritical(tx, {
    resultId: result.id,
    encounterId: item.encounterId,
    patientId: item.patientId,
    orderingDoctorStaffId: item.doctorStaffId,
    verifiedById: result.verifiedById,
    parameterCode: critical.code,
    flag: critical.flag,
    valueText: critical.valueText,
  });
  await raiseCriticalAlert(tx, id, now); // E4: in the same transaction, so a rolled-back verification leaves no alert
  return id;
}

/**
 * POST /lab/tests/:orderItemId/verify { version }: { test, released, critical: { id } | null }. 404; 409 conflict, item_cancelled,
 * result_incomplete { parameters }, already_released, invalid_state (verified already).
 */
export async function verify({ prisma, ctx, orderItemId, body, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const { item, definition: latest } = await testOf(tx, orderItemId);
    const status = await repo.lockItem(tx, orderItemId);
    if (status !== "ORDERED") throw new HttpProblem(409, PROBLEM.ITEM_CANCELLED, "This test was cancelled: it takes no result");
    const result = await repo.lockResult(tx, orderItemId);
    if (!result) throw new HttpProblem(409, PROBLEM.RESULT_INCOMPLETE, "Enter and save the values before verifying", { parameters: latest.parameters.map((p) => p.code) });
    if (result.version !== body.version) throw problems.conflict();
    if (result.status === "RELEASED") throw new HttpProblem(409, PROBLEM.ALREADY_RELEASED, "This test is already released");
    if (result.status !== "RESULTED") throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This result is already verified", { status: result.status });
    const definition = await loadDefinition(tx, { serviceId: item.serviceId, setId: result.rangeSetId });
    const rows = (await repo.valuesOfResult(tx, result.id)).map(valueRow);
    const missing = missingParameters(definition, rows);
    if (missing.length > 0) throw new HttpProblem(409, PROBLEM.RESULT_INCOMPLETE, "Every parameter needs a value before verifying", { parameters: missing });
    if ((await repo.markVerified(tx, { id: result.id, version: result.version })) !== 1) throw new Error("verify: the locked result did not change");
    const verified = { ...result, version: result.version + 1, verifiedById: ctx.userId };
    const criticalId = await openCritical(tx, { item, definition, result: verified, rows, now });
    let released = false;
    if (!definition.needsPathologist) {
      await writeRelease(tx, ctx, verified);
      released = true;
    }
    const { test } = await testView(tx, orderItemId, today);
    return { test, released, critical: criticalId ? { id: criticalId } : null };
  });
}

/** The release's answer from the report version `reportId`. */
async function reportSummary(db, orderItemId, reportId) {
  const result = await repo.resultOf(db, orderItemId);
  const report = (await repo.reportsOf(db, result.id)).find((r) => r.id === reportId);
  return { versionNo: report.versionNo, releasedAt: iso(report.releasedAt) };
}

/** The result the report version `reportId` belongs to: the order item id. */
async function orderItemOfReport(db, reportId) {
  const [row] = await db.$queryRaw`SELECT r.order_item_id::text AS id FROM lab_report_version v JOIN lab_result r ON r.id = v.result_id WHERE v.id = ${reportId}::uuid`;
  return row.id;
}

/**
 * POST /lab/tests/:orderItemId/release { version }: { replayed, status, test, report }. 404; 409 conflict, not_verified, already_released,
 * same_person (the person who entered or verified it, or typed one of its values), item_cancelled, invalid_state (the test needs no pathologist).
 */
export async function release({ prisma, ctx, idem, orderItemId, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const { definition } = await testOf(tx, orderItemId);
      const status = await repo.lockItem(tx, orderItemId);
      const result = await repo.lockResult(tx, orderItemId);
      if (!result) throw new HttpProblem(409, PROBLEM.NOT_VERIFIED, "Only a verified result is released");
      if (result.status === "RELEASED") throw new HttpProblem(409, PROBLEM.ALREADY_RELEASED, "This test is already released: amend it instead");
      if (result.status !== "VERIFIED") throw new HttpProblem(409, PROBLEM.NOT_VERIFIED, "Only a verified result is released");
      if (result.version !== body.version) throw problems.conflict();
      if (status !== "ORDERED") throw new HttpProblem(409, PROBLEM.ITEM_CANCELLED, "This test was cancelled");
      if (!definition.needsPathologist) throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This test needs no pathologist: it was released when it was verified", { status: result.status });
      if ([result.enteredById, result.verifiedById].includes(ctx.userId) || (await repo.valuesTouchedBy(tx, result.id, ctx.userId))) {
        throw new HttpProblem(409, PROBLEM.SAME_PERSON, "The person who entered or verified a result cannot release it");
      }
      const reportId = await writeRelease(tx, ctx, result);
      return { status: 201, resourceId: reportId };
    });
    const id = out.replayed ? await orderItemOfReport(tx, out.resourceId) : orderItemId;
    const { test } = await testView(tx, id, today);
    return { replayed: out.replayed, status: out.status, test, report: await reportSummary(tx, id, out.resourceId) };
  });
}

/**
 * POST /lab/tests/:orderItemId/amend { version, reason, values }: { replayed, status, test, report }. 404; 409 conflict, not_verified (not released
 * yet), item_cancelled, result_incomplete { parameters } (every value as amended); 422 result_invalid.
 */
export async function amend({ prisma, ctx, idem, orderItemId, body, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const { item } = await testOf(tx, orderItemId);
      const status = await repo.lockItem(tx, orderItemId);
      const result = await repo.lockResult(tx, orderItemId);
      if (!result || result.status !== "RELEASED") throw new HttpProblem(409, PROBLEM.NOT_VERIFIED, "Only a released report is amended");
      if (result.version !== body.version) throw problems.conflict();
      if (status !== "ORDERED") throw new HttpProblem(409, PROBLEM.ITEM_CANCELLED, "This test was cancelled");
      const definition = await loadDefinition(tx, { serviceId: item.serviceId, setId: result.rangeSetId });
      const sample = await repo.sampleById(tx, result.sampleId);
      const numericIds = definition.parameters.filter((p) => p.kind === "NUMERIC" && body.values.some((v) => v.parameter === p.code)).map((p) => p.id);
      const previous = await repo.previousReleased(tx, { patientId: item.patientId, parameterIds: numericIds, excludeOrderItemId: orderItemId, sampleId: sample.id });
      const { invalid, rows } = evaluateValues({ definition, entered: body.values, sex: sample.sex, ageDays: sample.ageDays, previous, today: hospitalDate(sample.collectedAt) });
      if (invalid.length > 0) throw invalidValues(invalid);
      const missing = missingParameters(definition, rows);
      if (missing.length > 0) throw new HttpProblem(409, PROBLEM.RESULT_INCOMPLETE, "Give every value as amended", { parameters: missing });
      const versionNo = result.reportVersion + 1;
      if ((await repo.markAmended(tx, { id: result.id, version: result.version, reportVersion: versionNo })) !== 1) throw new Error("amend: the locked result did not change");
      const reportId = await repo.insertReport(tx, {
        resultId: result.id,
        versionNo,
        reason: body.reason,
        rangeSetId: result.rangeSetId,
        enteredById: result.enteredById,
        verifiedById: result.verifiedById,
        userId: ctx.userId,
      });
      for (const row of rows) await repo.insertReportValue(tx, { reportId, row });
      await openCritical(tx, { item, definition, result, rows, now });
      return { status: 201, resourceId: reportId };
    });
    const id = out.replayed ? await orderItemOfReport(tx, out.resourceId) : orderItemId;
    const { test } = await testView(tx, id, today);
    return { replayed: out.replayed, status: out.status, test, report: await reportSummary(tx, id, out.resourceId) };
  });
}

/** POST /lab/worklist/search { tab, cursor }: { tests, nextCursor }. */
export async function searchWorklist({ prisma, tab, cursor, today }) {
  const offset = decodeOffset(cursor);
  const { rows, nextCursor } = pageOf(await repo.worklistRows(prisma, { tab, today, offset, limit: 51 }), offset);
  return {
    tests: rows.map((r) => ({
      orderItemId: r.orderItemId,
      version: r.version,
      name: r.name,
      priority: r.priority,
      sampleNo: r.sampleNo,
      container: r.container,
      patient: patientBrief(r, today),
      doctor: { fullName: r.doctorName },
      status: r.status,
      hasCritical: r.hasCritical === true,
      receivedAt: iso(r.receivedAt),
      resultedAt: iso(r.resultedAt),
      verifiedAt: iso(r.verifiedAt),
      releasedAt: iso(r.releasedAt),
    })),
    nextCursor,
  };
}

/** The report of one released version: { report } (inside the caller's transaction); 404 until released or for a version that does not exist. */
export async function reportView(db, orderItemId, versionNo, today) {
  const { item } = await testOf(db, orderItemId);
  const result = await repo.resultOf(db, orderItemId);
  if (!result || result.status !== "RELEASED") throw problems.notFound();
  const versions = await repo.reportsOf(db, result.id);
  const version = versionNo ? versions.find((v) => v.versionNo === versionNo) : versions.at(-1);
  if (!version) throw problems.notFound();
  const definition = await loadDefinition(db, { serviceId: item.serviceId, setId: version.rangeSetId });
  const sample = await repo.sampleById(db, result.sampleId);
  const values = (await repo.reportValues(db, version.id)).map(valueRow);
  return {
    reportId: version.id,
    report: toReportView({
      item,
      definition,
      sample,
      patient: { ...patientBrief(item, today), ageText: ageText(item.birthDate, today, { estimated: item.birthDateEstimated === true }) },
      version,
      values,
      latestVersionNo: versions.at(-1).versionNo,
      versions,
      hospitalName: HOSPITAL_NAME,
      provisionalLine: PROVISIONAL_RANGES_LINE,
    }),
  };
}

/** GET /lab/tests/:orderItemId/report?version=: { report }, logged as an access to the report version. */
export async function getReport({ prisma, ctx, orderItemId, versionNo, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const { reportId, report } = await reportView(tx, orderItemId, versionNo, today);
    await recordAccess(tx, "lab_report_version", reportId);
    return { report };
  });
}

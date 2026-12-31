// Medico-legal cases (spec slice 14, E3, E5.7). Only the case's current doctor, holding ed.mlc.write, marks a case and writes
// new versions, and only while the case is not handed over; readers hold ed.mlc.read for the unit. The service checks first
// (a problem code); the database stands behind it: row-level security (his_mlc_can_read / his_mlc_can_write) and the guards.
// A record outside the caller's scope is not found (404): the database returns no row, the answer never says it exists.
import { caseState } from "@his/shared/emergency-rules";
import { financialYearLabel } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess, recordLookup } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/index.js";
import { closedProblem, ED_LOCK_TIMEOUT, lockCase } from "../../internal/case-write.js";
import { iso, person, requireInScope } from "../../internal/ed-common.js";
import * as repo from "./mlc.repo.js";

export const MARK_MLC_SCOPE = "ed.mlc_mark";
export const MLC_VERSION_SCOPE = "ed.mlc_version";
export const MLC_SERIES = "ed.mlc";

const notYours = (why) => problems.forbidden(PROBLEM.MLC_NOT_OPEN_FOR_YOU, why);
const notYourCase = () => notYours("Medico-legal details are written only by the doctor who has the case, while the case is open");

/** MlcDetail (see shared/src/contracts/emergency.js) of a record the caller can see; null when there is none for them. */
async function loadDetail(tx, mlcId) {
  const h = await repo.recordHeader(tx, mlcId);
  if (!h) return null;
  const versions = await repo.versionsOf(tx, mlcId);
  return {
    id: h.id,
    mlcNo: h.mlcNo,
    encounterId: h.encounterId,
    patient: { id: h.patientId, uhid: h.uhid, fullName: h.patientName },
    caseState: caseState(h),
    caseOpen: h.departedAt === null,
    canWrite: h.canWrite === true,
    registeredAt: iso(h.registeredAt),
    unitName: h.unitName,
    latestVersionNo: h.latestVersionNo,
    versions: versions.map((v) => ({
      versionNo: v.versionNo,
      nature: v.nature,
      historyAsTold: v.historyAsTold,
      injuriesNoted: v.injuriesNoted,
      policeStation: v.policeStation,
      intimatedAt: iso(v.intimatedAt),
      intimationMode: v.intimationMode,
      officerName: v.officerName,
      gdEntryNo: v.gdEntryNo,
      broughtByPolice: v.broughtByPolice,
      recordedBy: person(v.staffId, v.recordedByName),
      recordedAt: iso(v.recordedAt),
    })),
  };
}

/** The details as stored (optional fields null); the police are not told in the future (the app's clock; the database stands behind it). */
function details(d, now) {
  if (new Date(d.intimatedAt).getTime() > now.getTime() + 5 * 60_000) {
    throw problems.validation([{ field: "details.intimatedAt", message: "The time the police were told cannot be in the future" }]);
  }
  return { ...d, officerName: d.officerName ?? null, gdEntryNo: d.gdEntryNo ?? null };
}

/** POST /ed/cases/:id/mlc -> { replayed, status: 201, mlc }. Marks the case (never undone) and writes the record and its first version. */
export async function markMlc({ prisma, ctx, idem, encounterId, body, scope, now, today, staffId }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${ED_LOCK_TIMEOUT}, true)`;
      const locked = await lockCase(tx, encounterId);
      if (!locked) throw problems.notFound();
      requireInScope(scope, locked.unitId);
      if (locked.departedAt !== null) throw closedProblem();
      if (!staffId || locked.doctorStaffId !== staffId) throw notYourCase();
      if (locked.isMlc) throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This case is already marked as medico-legal: update its details instead");
      const n = await tx.$executeRaw`UPDATE ed_case SET is_mlc = true, version = version + 1 WHERE id = ${locked.id}::uuid AND version = ${locked.version}`;
      if (n !== 1) throw problems.conflict();
      // The counter last (its row lock is held to commit): a gap-free MLC number per financial year.
      const label = financialYearLabel(today);
      const mlcNo = `MLC-${label}-${String(await nextInSeries(tx, { series: MLC_SERIES, period: label })).padStart(6, "0")}`;
      const id = await repo.insertRecord(tx, { edCaseId: locked.id, unitId: locked.unitId, mlcNo });
      await repo.insertVersion(tx, { mlcRecordId: id, versionNo: 1, details: details(body.details, now) });
      return { status: 201, resourceId: id };
    });
    const mlc = await loadDetail(tx, out.resourceId);
    if (!mlc) throw problems.notFound();
    if (out.replayed) await recordAccess(tx, "mlc_record", out.resourceId);
    return { replayed: out.replayed, status: out.status, mlc };
  });
}

/** POST /ed/mlc/:mlcId/versions -> { replayed, status: 201, mlc }. `basedOnVersionNo` must be the latest (409 otherwise). */
export async function addVersion({ prisma, ctx, idem, mlcId, body, scope, now, staffId }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${ED_LOCK_TIMEOUT}, true)`;
      const header = await repo.recordHeader(tx, mlcId); // empty outside the caller's scope
      if (!header) throw problems.notFound();
      requireInScope(scope, header.unitId);
      const locked = await lockCase(tx, header.encounterId); // the case first, as every write does
      if (locked.departedAt !== null) throw closedProblem();
      if (!staffId || locked.doctorStaffId !== staffId) throw notYourCase();
      const latest = await repo.latestVersionNo(tx, mlcId);
      if (latest !== body.basedOnVersionNo) throw problems.conflict();
      await repo.insertVersion(tx, { mlcRecordId: mlcId, versionNo: latest + 1, details: details(body.details, now) });
      return { status: 201, resourceId: mlcId };
    });
    const mlc = await loadDetail(tx, mlcId);
    if (!mlc) throw problems.notFound();
    await recordAccess(tx, "mlc_record", mlcId); // the answer lists every version, including an earlier doctor's
    return { replayed: out.replayed, status: out.status, mlc };
  });
}

/** GET /ed/mlc/:mlcId -> { mlc }, logged as opened (who, which record, when); 404 for anyone the database shows nothing to. */
export async function getMlc({ prisma, ctx, mlcId }) {
  return withTx(prisma, ctx, async (tx) => {
    const mlc = await loadDetail(tx, mlcId);
    if (!mlc) throw problems.notFound();
    await recordAccess(tx, "mlc_record", mlcId);
    return { mlc };
  });
}

/** POST /ed/mlc/search -> { entries, nextCursor }, newest first, only the units the caller reads. */
export async function searchMlc({ prisma, ctx, body, scope }) {
  if (body.cursor !== undefined && repo.decodeCursor(body.cursor) === null) {
    throw problems.validation([{ field: "cursor", message: "That page is not valid: search again" }]);
  }
  return withTx(prisma, ctx, async (tx) => {
    const { rows, nextCursor } = await repo.searchRecords(tx, {
      from: body.from ?? null,
      to: body.to ?? null,
      nature: body.nature ?? null,
      caseOpen: body.caseOpen ?? null,
      cursor: body.cursor ?? null,
      unitIds: scope.all ? null : [...scope.units],
    });
    await recordLookup(tx, ctx, { subject: "mlc_record", mode: "mlc_register", ids: rows.map((r) => r.id) });
    return {
      entries: rows.map((r) => ({
        id: r.id,
        mlcNo: r.mlcNo,
        encounterId: r.encounterId,
        registeredAt: iso(r.registeredAt),
        patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
        nature: r.nature,
        policeStation: r.policeStation,
        caseState: caseState(r),
        unitName: r.unitName,
      })),
      nextCursor,
    };
  });
}

/** The MLC id a case page carries: set only when the caller may read or write this case's record (the database decides). */
export const mlcIdForCase = (db, edCaseId) => repo.mlcIdOfCase(db, edCaseId);

// The emergency desk's side: registering an arrival, the case page, the board and today's numbers (spec slice 14, E4-E6).
//
// Registering is one transaction: the Idempotency-Key, the patient (found, created, or an unknown one built by the server),
// the patient's lock (two desks cannot start two cases for one patient; the partial unique index ed_case_one_open_per_patient is
// the backstop), the price (billing's priceFee on the hospital date: CONS-EMERG, never typed in), the emergency encounter, its
// case and the consultation charge (or a charge exception when no price is in force). Payment is never asked.
import { BOARD_HANDED_OVER_EXTENDED_HOURS, BOARD_HANDED_OVER_HOURS, BOARD_REFRESH_SECONDS, conversionRate, DISPOSITION_KINDS, unknownPatientName } from "@his/shared/emergency-rules";
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { resolveBirth } from "@his/shared/patient-rules";
import { postFee, priceFee } from "#modules/billing/index.js";
import { departmentOptions, listDepartments, createEmergencyEncounter } from "#modules/opd/index.js";
import { assertNotDeceased, createEmergencyPatient, mergedPatientProblem, toPatientDraft } from "#modules/patients/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { boardCaseRows, currentScale, loadCaseDetail, sortBoard, toBoardRow } from "../../internal/case-view.js";
import { ED_LOCK_TIMEOUT } from "../../internal/case-write.js";
import { requireInScope } from "../../internal/ed-common.js";
import * as repo from "./cases.repo.js";
import { inScope } from "#platform/authz/permissions.js";

/** The Idempotency-Key scope of POST /ed/cases. */
export const REGISTER_CASE_SCOPE = "ed.case_register";
export const MAX_WITNESSES = 500;

const notSet = () => new HttpProblem(409, PROBLEM.INVALID_STATE, "The emergency department is not set up: ask IT to add its unit and the CONS-EMERG consultation");

/** The patient of a new arrival: { id, wasNew } inside the transaction. */
async function resolvePatient(tx, patient, today) {
  if (patient.kind === "EXISTING") {
    const p = await repo.patientStatus(tx, patient.patientId);
    if (!p) throw problems.notFound();
    if (p.status !== "ACTIVE") throw await mergedPatientProblem(tx, p.id);
    return p.id;
  }
  if (patient.kind === "NEW") {
    const draft = toPatientDraft({ fullName: patient.fullName, sex: patient.sex, birth: patient.birth, mobile: patient.mobile ?? null }, today);
    if (draft.birthDate > today) throw problems.validation([{ field: "patient.birth", message: "Date of birth cannot be in the future" }]);
    const created = await createEmergencyPatient(tx, draft);
    return created.id;
  }
  // UNKNOWN: the server builds the name; the age is an estimate.
  const { birthDate } = resolveBirth({ kind: "AGE", years: patient.ageYears, months: 0, days: 0 }, today);
  const created = await createEmergencyPatient(tx, {
    fullName: unknownPatientName({ sex: patient.sex, ageYears: patient.ageYears }),
    sex: patient.sex,
    birthDate,
    birthDateEstimated: true,
    isUnknown: true,
    mobile: null,
    relative: null,
    relativePhone: null,
    email: null,
    addressLine: null,
    cityOrVillage: null,
    pinCode: null,
    legacyMrn: null,
  });
  return created.id;
}

/** POST /ed/cases -> { replayed, status, case: { encounterId, visitNo, version, patient, state } }. */
export async function registerCase({ prisma, ctx, idem, body, scope, now, today, arrivedAt = null }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${ED_LOCK_TIMEOUT}, true)`;
      const unit = await repo.emergencyUnit(tx);
      if (!unit) throw notSet();
      if (!inScope(scope, unit.id)) throw problems.forbidden();
      const serviceId = await repo.emergencyConsultationId(tx, unit.departmentId);
      if (!serviceId) throw notSet();
      let priceListId;
      if (body.payer.kind === "PANEL") {
        priceListId = await repo.activePanelId(tx, body.payer.priceListId);
        if (!priceListId) throw problems.validation([{ field: "payer.priceListId", message: "Choose an active panel" }]);
      } else {
        priceListId = await repo.cashListId(tx);
      }
      if (body.patient.kind === "EXISTING") await lockByName(tx, `ed.case:${body.patient.patientId}`);
      const patientId = await resolvePatient(tx, body.patient, today);
      await assertNotDeceased(tx, patientId); // slice 25 (E10): a deceased patient has no new emergency case
      const open = await repo.openCaseOf(tx, patientId);
      if (open) throw new HttpProblem(409, PROBLEM.ED_CASE_OPEN_EXISTS, "This patient already has an open emergency case: open it", { encounterId: open });
      const serviceDate = arrivedAt ? hospitalDate(arrivedAt) : today; // a late entry (the seed) is priced and dated as of its arrival
      const fee = await priceFee(tx, { priceListId, on: serviceDate, serviceId, doctorStaffId: null });
      const enc = await createEmergencyEncounter(tx, {
        patientId,
        departmentId: unit.departmentId,
        serviceId,
        payerKind: body.payer.kind,
        priceListId,
        panelReference: body.payer.kind === "PANEL" ? body.payer.reference : null,
        serviceDate,
      });
      await repo.insertCase(tx, { encounterId: enc.id, patientId, unitId: unit.id, arrivalMode: body.arrivalMode, broughtBy: body.broughtBy, chiefComplaint: body.chiefComplaint, arrivedAt });
      await postFee(tx, { fee, encounterId: enc.id, patientId, sourceType: "OPD_CONSULTATION", sourceId: enc.id });
      return { status: 201, resourceId: enc.id };
    });
    const detail = await loadCaseDetail(tx, out.resourceId, { now, today, caller: null });
    if (!detail) throw problems.notFound();
    requireInScope(scope, detail.unitId);
    if (out.replayed) await recordAccess(tx, "encounter", out.resourceId);
    return {
      replayed: out.replayed,
      status: out.status,
      case: { encounterId: detail.encounterId, visitNo: detail.visitNo, version: detail.version, patient: detail.patient, state: detail.state },
    };
  });
}

/** GET /ed/cases/:id: { case: CaseDetail }, logged as opened; 404 outside the caller's scope. */
export async function getCase({ prisma, ctx, encounterId, scope, now, today, staffId }) {
  return withTx(prisma, ctx, async (tx) => {
    const detail = await loadCaseDetail(tx, encounterId, { now, today, caller: { staffId } });
    if (!detail) throw problems.notFound();
    requireInScope(scope, detail.unitId);
    await recordAccess(tx, "encounter", encounterId);
    return { case: detail };
  });
}

/** POST /ed/board: { now, refreshSeconds, cases } sorted RED, YELLOW, GREEN, untriaged, then by arrival. */
export async function board({ prisma, scope, body, now, today }) {
  const instant = now;
  const hours = body.includeHandedOver ? BOARD_HANDED_OVER_EXTENDED_HOURS : BOARD_HANDED_OVER_HOURS;
  const since = new Date(instant.getTime() - hours * 3_600_000).toISOString();
  const scale = await currentScale(prisma);
  const rows = (await boardCaseRows(prisma, { includeHandedOverSince: since })).filter((r) => inScope(scope, r.unitId));
  const cases = sortBoard(rows.map((r) => toBoardRow(r, instant, scale, today)), scale);
  return { now: instant.toISOString(), refreshSeconds: BOARD_REFRESH_SECONDS, cases };
}

/** GET /ed/today: { today, arrivals, open, byDisposition, conversionRatePercent }. */
export async function todayCounts({ prisma, scope, today }) {
  const rows = (await repo.dayRows(prisma, today)).filter((r) => inScope(scope, r.unitId));
  const byDisposition = Object.fromEntries(DISPOSITION_KINDS.map((k) => [k, 0]));
  let arrivals = 0;
  let open = 0;
  for (const r of rows) {
    if (r.open) open += 1;
    if (!r.arrivedToday) continue;
    arrivals += 1;
    if (r.dispositionKind) byDisposition[r.dispositionKind] += 1;
  }
  return { today, arrivals, open, byDisposition, conversionRatePercent: conversionRate({ arrivals, byDisposition }) };
}

/** GET /ed/triage-scale: { scale }. */
export async function triageScale(prisma) {
  const scale = await currentScale(prisma);
  if (!scale) throw notSet();
  return { scale };
}

/** GET /ed/options: what the arrival and disposition forms need: the emergency department's panels, and every department that takes OPD visits. */
export async function edOptions({ prisma, now }) {
  const unit = await repo.emergencyUnit(prisma);
  if (!unit) throw notSet();
  const [{ panels }, { departments }] = await Promise.all([departmentOptions(prisma, unit.departmentId, now), listDepartments(prisma)]);
  return { panels, departments };
}

/** GET /ed/departments/:id/doctors: the doctors a referral or admission can be to. */
export async function departmentDoctors({ prisma, departmentId, now }) {
  const { doctors } = await departmentOptions(prisma, departmentId, now);
  return { doctors };
}

/** GET /ed/witnesses: serving staff, for the LAMA witness. */
export async function witnesses(prisma) {
  return { staff: await repo.servingStaff(prisma, MAX_WITNESSES) };
}

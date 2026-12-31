// Disposition (spec slice 14, E4.3, E5.5): the case's current doctor, with the consultation note signed, records the one
// disposition: ADMIT (raises the admission request of the inpatient module), HOME, OPD (raises the OPD referral), LAMA (signer and a
// witness who is staff), DEATH (not before the arrival, not in the future) or REFERRED_OUT. The dues and the patient's age are
// computed by the server (billing's duesOfVisit, the birth date) and kept with the disposition; nobody types them.
// Order inside the transaction: the admission request or referral first (while the case is still with the doctor), then the
// disposition, then the case and its encounter move to COMPLETED.
import { ageOn } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { REVIEW_KIND_OF_DISPOSITION } from "@his/shared/stay-end-rules";
import { duesOfVisit } from "#modules/billing/index.js";
import { createAdmissionRequest } from "#modules/inpatient/index.js";
import { cancelFutureAppointmentsOf, createReferral, departmentOptions } from "#modules/opd/index.js";
import { markPatientDeceased } from "#modules/patients/index.js";
import { openReviewCase } from "#modules/quality/index.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { caseWrite } from "../../internal/case-write.js";
import { requireVersion } from "../../internal/ed-common.js";

export const DISPOSITION_SCOPE = "ed.disposition";

/** The eligible doctors of an active department (opd's own rule), or a 422 on this field when the department is not one. */
async function doctorsOf(tx, departmentId, now, field) {
  try {
    return (await departmentOptions(tx, departmentId, now)).doctors;
  } catch (e) {
    if (e instanceof HttpProblem && e.status === 404) throw problems.validation([{ field, message: "Choose a department that takes patients" }]);
    throw e;
  }
}

async function activeIcdCode(tx, code) {
  const [row] = await tx.$queryRaw`SELECT EXISTS (SELECT 1 FROM icd10_code WHERE code = ${code} AND active) AS ok`;
  return row.ok === true;
}

async function servingStaff(tx, staffId) {
  const [row] = await tx.$queryRaw`SELECT EXISTS (SELECT 1 FROM staff WHERE id = ${staffId}::uuid AND status IN ('ACTIVE', 'NOTICE')) AS ok`;
  return row.ok === true;
}

/** POST /ed/cases/:id/disposition -> { replayed, status, case }. */
export function recordDisposition({ prisma, ctx, idem, encounterId, body, scope, now, today, staffId }) {
  return caseWrite({
    prisma,
    ctx,
    idem,
    encounterId,
    scope,
    now,
    today,
    staffId,
    apply: async (tx, locked) => {
      if (locked.disposedAt !== null) throw new HttpProblem(409, PROBLEM.ED_DISPOSITION_EXISTS, "This case already has its disposition");
      if (locked.doctorStaffId === null) throw new HttpProblem(409, PROBLEM.ED_NOT_TAKEN, "No doctor has taken this case yet");
      if (!staffId || locked.doctorStaffId !== staffId) throw problems.forbidden();
      requireVersion(locked, body.version);
      const [{ signed }] = await tx.$queryRaw`SELECT EXISTS (SELECT 1 FROM consultation_note n WHERE n.encounter_id = ${locked.encounterId}::uuid AND n.current_version >= 1) AS signed`;
      if (!signed) throw new HttpProblem(409, PROBLEM.ED_NOTE_NOT_SIGNED, "Sign the consultation note before the disposition");

      let admissionRequestId = null;
      let opdReferralId = null;
      if (body.kind === "ADMIT") {
        const a = body.admission;
        const doctors = await doctorsOf(tx, a.departmentId, now, "admission.departmentId");
        if (!doctors.some((d) => d.staffId === a.consultantStaffId)) throw problems.validation([{ field: "admission.consultantStaffId", message: "Choose a consultant of this department" }]);
        if (a.diagnosisCode !== null && !(await activeIcdCode(tx, a.diagnosisCode))) {
          throw problems.validation([{ field: "admission.diagnosisCode", message: "Choose a diagnosis from the hospital's ICD-10 list" }]);
        }
        admissionRequestId = await createAdmissionRequest(tx, {
          patientId: locked.patientId,
          encounterId: locked.encounterId,
          departmentId: a.departmentId,
          consultantStaffId: a.consultantStaffId,
          wardType: a.wardType,
          urgency: a.urgency,
          diagnosisCode: a.diagnosisCode,
          diagnosisText: a.diagnosisText,
          note: a.note,
        });
      } else if (body.kind === "OPD") {
        const r = body.referral;
        if (r.departmentId === locked.departmentId) throw problems.validation([{ field: "referral.departmentId", message: "Choose another department than the emergency department" }]);
        const doctors = await doctorsOf(tx, r.departmentId, now, "referral.departmentId");
        if (r.doctorStaffId !== null && !doctors.some((d) => d.staffId === r.doctorStaffId)) throw problems.validation([{ field: "referral.doctorStaffId", message: "Choose a doctor of this department" }]);
        opdReferralId = await createReferral(tx, { patientId: locked.patientId, fromEncounterId: locked.encounterId, toDepartmentId: r.departmentId, toDoctorStaffId: r.doctorStaffId, reason: body.reason });
      } else if (body.kind === "LAMA") {
        if (!(await servingStaff(tx, body.witnessStaffId))) throw problems.validation([{ field: "witnessStaffId", message: "Choose a witness from the staff list" }]);
      } else if (body.kind === "DEATH") {
        const at = new Date(body.deathAt).getTime();
        if (at > now.getTime()) throw problems.validation([{ field: "deathAt", message: "The time of death cannot be in the future" }]);
        const arrived = new Date(locked.arrivedAt).getTime();
        // A patient who was alive on arrival cannot have died before; one brought dead may have, by up to a day.
        if (body.broughtDead === true ? at < arrived - 86_400_000 : at < arrived) {
          throw problems.validation([{ field: "deathAt", message: body.broughtDead === true ? "The time of death cannot be more than a day before the patient arrived" : "The time of death cannot be before the patient arrived" }]);
        }
      }

      const [patient] = await tx.$queryRaw`SELECT birth_date::text AS "birthDate" FROM patient WHERE id = ${locked.patientId}::uuid`;
      const ageYears = ageOn(patient.birthDate, today).years;
      const dues = await duesOfVisit(tx, locked.encounterId);
      const duesPaise = dues?.duesPaise ?? 0;
      const duesStatus = dues?.status ?? "SETTLED";
      const lama = body.kind === "LAMA" ? body : null;
      const death = body.kind === "DEATH" ? body : null;
      const out = body.kind === "REFERRED_OUT" ? body : null;
      const [{ id: dispositionId, disposedAt }] = await tx.$queryRaw`
        INSERT INTO ed_disposition (ed_case_id, patient_id, kind, reason, disposed_by_staff_id, age_years_at_disposition, dues_paise_at_disposition, dues_status,
                                    admission_request_id, opd_referral_id, lama_signed_by_name, lama_signed_by_relation, lama_witness_staff_id,
                                    death_at, death_cause, brought_dead, referred_to, transport)
        VALUES (${locked.id}::uuid, ${locked.patientId}::uuid, ${body.kind}::ed_disposition_kind, ${body.reason}, ${staffId}::uuid, ${ageYears}::smallint,
                ${BigInt(duesPaise)}, ${duesStatus}::ed_dues_status,
                ${admissionRequestId}::uuid, ${opdReferralId}::uuid, ${lama?.signedByName ?? null}, ${lama?.signedByRelation ?? null}, ${lama?.witnessStaffId ?? null}::uuid,
                ${death?.deathAt ?? null}::timestamptz, ${death?.deathCause ?? null}, ${death?.broughtDead ?? null}, ${out?.referredTo ?? null}, ${out?.transport ?? null})
        RETURNING id::text AS id, disposed_at::text AS "disposedAt"`;
      // Slice 25 (E9, E10): a LAMA, a death (brought dead included, SE18) or a referral out opens its review case in this transaction, carrying the medico-legal FLAG only
      // (ed_case.is_mlc, never the MLC record); a death marks the patient deceased and cancels the patient's future appointments.
      if (REVIEW_KIND_OF_DISPOSITION[body.kind]) {
        await openReviewCase(tx, {
          kind: REVIEW_KIND_OF_DISPOSITION[body.kind],
          source: { edDispositionId: dispositionId },
          patientId: locked.patientId,
          departmentId: locked.departmentId,
          eventAt: death ? death.deathAt : disposedAt,
          medicoLegal: locked.isMlc === true,
          broughtDead: death ? death.broughtDead : null,
        });
      }
      if (death) {
        await markPatientDeceased(tx, { patientId: locked.patientId, at: death.deathAt, source: "ED_DEATH", sourceId: dispositionId });
        await cancelFutureAppointmentsOf(tx, { patientId: locked.patientId, today });
      }
      const moved = await tx.encounter.updateMany({ where: { id: locked.encounterId, version: locked.encounterVersion }, data: { status: "COMPLETED", version: { increment: 1 } } });
      if (moved.count !== 1) throw problems.conflict();
      const n = await tx.$executeRaw`
        UPDATE ed_case SET version = version + 1,
               disposed_at = (SELECT d.disposed_at FROM ed_disposition d WHERE d.ed_case_id = ed_case.id)
         WHERE id = ${locked.id}::uuid AND version = ${locked.version}`;
      if (n !== 1) throw problems.conflict();
    },
  });
}

// The ward nurse's return of unused medicines (slice 20, M9; Pharmacy 9). A nurse of the ward the patient is in (inpatient.medication.administer, ward
// scope) picks or scans a label and returns units of it, up to the units left on it. The return waits for the pharmacist's check (pharmacy module:
// back on the shelf or discarded; every unit is credited to the account). The line, its units and the insert are pharmacy's (createWardReturn); this
// feature holds the ward scope, the lock order (Idempotency-Key, admission FOR UPDATE, encounter FOR UPDATE) and the replay. No price in any answer.
import { createWardReturn, wardReturnViews } from "#modules/pharmacy/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { lockTimeout } from "../../internal/common.js";
import { CARE, lockedCare, notInWard } from "../../internal/ward-care.js";
import { lockAdmission } from "../../internal/write.js";

export const MEDICATION_RETURN_SCOPE = "inpatient.medication_return";

/**
 * Slice 25 (E7): the care lock for a return. IN_WARD is the usual rule; an admission ENDED by LAMA, referral or absconding still takes returns for 72 hours,
 * from a nurse of the last ward the patient was in (the database's ip_return_window_open and ip_return_nurse_may decide, and the guard repeats them).
 * A discharge or a death that has ended the stay takes none (409 admission_not_in_ward).
 */
async function lockedReturnCare(tx, id, caller) {
  const [a] = await tx.$queryRaw`SELECT status::text AS status FROM admission WHERE id = ${id}::uuid`;
  if (a?.status !== "ENDED") return lockedCare(tx, id, { caller, code: CARE.ADMINISTER, allowDeceased: true }); // a death recorded and the body still on the bed: unused medicines may still go back (E7)
  const [ok] = await tx.$queryRaw`SELECT ip_return_window_open(${id}::uuid) AS "open", ip_return_nurse_may(${id}::uuid, ${caller.userId}::uuid) AS "may"`;
  if (!ok?.open) throw notInWard("ENDED");
  if (!ok.may) throw problems.notFound();
  const locked = await lockAdmission(tx, id);
  await tx.$queryRaw`SELECT 1 FROM encounter WHERE id = ${locked.encounterId}::uuid FOR UPDATE`;
  return { locked };
}

/**
 * POST /admissions/:id/medication-returns (IK) { lineId | labelCode, units, reason, note }: { replayed, status, return: MedicationReturn }.
 * 404 outside the nurse's ward; 409 admission_not_in_ward, wrong_medicine (unknown label code), wrong_patient (a label of another admission),
 * line_cancelled, return_exceeds_units { unitsLeft }, invalid_state { reason: PHARMACY_CLEARED } (the discharge pharmacy clearance stands).
 */
export async function returnMedicines({ prisma, ctx, idem, caller, id, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const { locked } = await lockedReturnCare(tx, id, caller);
      const [cleared] = await tx.$queryRaw`SELECT 1 AS x FROM ip_discharge_clearance WHERE admission_id = ${id}::uuid AND kind = 'PHARMACY' AND undone_at IS NULL`;
      if (cleared) {
        throw new HttpProblem(409, PROBLEM.INVALID_STATE, "The pharmacy clearance is recorded: the pharmacy must undo it before medicines are sent back", { reason: "PHARMACY_CLEARED" });
      }
      const returnId = await createWardReturn(tx, { admission: { id, encounterId: locked.encounterId, patientId: locked.patientId }, body });
      return { status: 201, resourceId: returnId };
    });
    if (out.replayed) await recordAccess(tx, "admission", id);
    const [view] = await wardReturnViews(tx, [out.resourceId]);
    return { replayed: out.replayed, status: out.status, return: view };
  });
}

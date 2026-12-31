// The alert of a critical finding (slice 34, E4): raised in the transaction that opens the entry, settled in every transaction that closes it
// (the radiologist's communication and the doctor's acknowledgement are the only two paths that set closed_at). No patient name in the title.
import { raiseAlert, settleAlerts } from "#platform/alerts/index.js";
import * as repo from "./critical.repo.js";

const KIND = "radiology.critical_finding";

/** Raises the alert of the entry `id` (inside the caller's transaction); an entry opened before the slice has none, so a settle later is a no-op. */
export async function raiseCriticalAlert(tx, id, now) {
  const f = await repo.alertFacts(tx, id);
  if (!f) throw new Error("raiseCriticalAlert: the entry was not found");
  return raiseAlert(tx, {
    kind: KIND,
    sourceKind: "rad_critical_entry",
    sourceId: id,
    title: `Critical finding: ${f.studyName}`.slice(0, 200),
    patientId: f.patientId,
    unitId: f.unitId,
    departmentId: f.departmentId,
    namedStaffId: f.doctorStaffId,
    now,
  });
}

/** Settles the alert of the entry `id` because the entry closed (a no-op when it has none). */
export function settleCriticalAlert(tx, id, now) {
  return settleAlerts(tx, { kind: KIND, sourceId: id, reason: "SOURCE_CLOSED", now });
}

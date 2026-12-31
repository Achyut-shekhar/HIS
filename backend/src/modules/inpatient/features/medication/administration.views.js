// An administration record as the screens show it (shared/contracts/medication.js header, AdministrationRecord).
import { isLateEntry } from "@his/shared/ews-rules";
import { iso, person } from "../../internal/common.js";

export function toRecord(r) {
  return {
    id: r.id,
    version: r.version,
    orderId: r.orderId,
    scheduledFor: iso(r.scheduledFor),
    outcome: r.outcome,
    administeredAt: iso(r.administeredAt),
    recordedAt: iso(r.recordedAt),
    recordedBy: person(r.recordedById, r.recordedByName),
    late: isLateEntry(r.administeredAt, r.recordedAt),
    labelCode: r.lineLabelCode ?? null,
    scan: {
      wristbandCode: r.wristbandCode,
      labelCode: r.labelCode,
      wristbandMatched: r.wristbandMatched,
      labelMatched: r.labelMatched,
      overrideReason: r.scanOverrideReason,
      overrideNote: r.scanOverrideNote,
    },
    timingReason: r.timingReason,
    timingNote: r.timingNote,
    heldReason: r.heldReason,
    note: r.note,
    status: r.status,
    enteredInError: r.status === "ENTERED_IN_ERROR" ? { at: iso(r.errorAt), by: person(r.errorById, r.errorByName), reason: r.errorReason } : null,
  };
}

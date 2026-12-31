// The answers of the ICU chart, built in one place so a write answers what the flowsheet gives (shared/contracts/icu.js).
import { gcsTotal } from "@his/shared/icu-rules";
import { toFluid, toObservation } from "../nursing/nursing.views.js";

/** IcuEntry from an entry row (observation columns plus the ICU columns) and its fluid rows. */
export function toIcuEntry(r, fluids) {
  const base = toObservation(r, { flagged: new Set(), mayReview: false });
  const gcsVerbal = r.gcsVerbalT ? "T" : r.gcsVerbal;
  const g = r.gcsEye === null ? null : gcsTotal({ gcsEye: r.gcsEye, gcsVerbal, gcsMotor: r.gcsMotor });
  const anyPupil = [r.pupilLeftMm, r.pupilLeftReaction, r.pupilRightMm, r.pupilRightReaction].some((v) => v !== null);
  const anyVent = [r.ventMode, r.fio2, r.peep, r.setRate, r.tidalVolumeMl, r.peakPressure].some((v) => v !== null);
  return {
    id: base.id,
    version: base.version,
    observedAt: base.observedAt,
    recordedAt: base.recordedAt,
    recordedBy: base.recordedBy,
    late: base.late,
    status: base.status,
    enteredInError: base.enteredInError,
    respiratoryRate: base.respiratoryRate,
    spo2: base.spo2,
    onOxygen: base.onOxygen,
    systolicBp: base.systolicBp,
    diastolicBp: base.diastolicBp,
    pulse: base.pulse,
    temperatureTenths: base.temperatureTenths,
    consciousness: base.consciousness,
    painScore: base.painScore,
    meanArterialPressure: r.meanArterialPressure,
    cvpCmH2o: r.cvpCmH2o,
    gcs: g === null ? null : { eye: r.gcsEye, verbal: gcsVerbal, motor: r.gcsMotor, total: g.total, intubated: g.intubated, text: g.text },
    pupils: anyPupil ? { leftMm: r.pupilLeftMm, leftReaction: r.pupilLeftReaction, rightMm: r.pupilRightMm, rightReaction: r.pupilRightReaction } : null,
    rass: r.rass,
    vent: anyVent ? { mode: r.ventMode, fio2: r.fio2, peep: r.peep, setRate: r.setRate, tidalVolumeMl: r.tidalVolumeMl, peakPressure: r.peakPressure } : null,
    glucoseMgDl: r.glucoseMgDl,
    infusions: Array.isArray(r.infusions) ? r.infusions : [],
    note: base.note,
    fluids: fluids.map(toFluid),
    score: base.score,
  };
}


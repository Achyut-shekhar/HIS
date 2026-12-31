// The typed text of the hourly ICU entry as a request, and the live MAP and GCS total (pure). A box is typed as text; an empty box is
// "not taken". The temperature is typed in degrees and sent in tenths. MAP and the GCS total are shown from the shared rules and never sent.
import { gcsTotal, meanArterialPressure } from "@his/shared/contracts/icu";
import { observationMeasures, wholeOrNull } from "../chart/nursing-forms.js";

const SIGNED = /^-?\d{1,3}$/;

/** A whole number that may be negative (CVP, RASS) from typed text: null when empty, NaN when it is not one. */
export function signedOrNull(text) {
  const t = String(text ?? "").trim();
  if (t === "") return null;
  return SIGNED.test(t) ? Number(t) : Number.NaN;
}

export const EMPTY_FLUID_LINE = Object.freeze({ direction: "IN", route: "ORAL", volume: "", note: "" });

export const EMPTY_ICU_ENTRY = Object.freeze({
  observedAtText: "",
  respiratoryRate: "",
  spo2: "",
  oxygen: "",
  systolicBp: "",
  diastolicBp: "",
  pulse: "",
  temperature: "",
  consciousness: "",
  painScore: "",
  cvp: "",
  gcsEye: "",
  gcsVerbal: "",
  gcsMotor: "",
  pupilLeftMm: "",
  pupilLeftReaction: "",
  pupilRightMm: "",
  pupilRightReaction: "",
  rass: "",
  ventMode: "",
  fio2: "",
  peep: "",
  setRate: "",
  tidalVolume: "",
  peakPressure: "",
  glucose: "",
  infusions: Object.freeze([]),
  fluids: Object.freeze([]),
  note: "",
});

const verbal = (text) => (text === "T" ? "T" : wholeOrNull(text));

/** The request body for the fields (NaN marks a box that is not a valid number; the schema then refuses it). */
export function icuBody(f, observedAt) {
  const vitals = observationMeasures(f);
  const body = {
    observedAt,
    ...vitals,
    cvpCmH2o: signedOrNull(f.cvp),
    gcsEye: wholeOrNull(f.gcsEye),
    gcsVerbal: verbal(f.gcsVerbal),
    gcsMotor: wholeOrNull(f.gcsMotor),
    pupilLeftMm: wholeOrNull(f.pupilLeftMm),
    pupilLeftReaction: f.pupilLeftReaction || null,
    pupilRightMm: wholeOrNull(f.pupilRightMm),
    pupilRightReaction: f.pupilRightReaction || null,
    rass: signedOrNull(f.rass),
    ventMode: f.ventMode || null,
    fio2: wholeOrNull(f.fio2),
    peep: wholeOrNull(f.peep),
    setRate: wholeOrNull(f.setRate),
    tidalVolumeMl: wholeOrNull(f.tidalVolume),
    peakPressure: wholeOrNull(f.peakPressure),
    glucoseMgDl: wholeOrNull(f.glucose),
    infusions: f.infusions.map((s) => s.trim()).filter(Boolean),
    fluids: f.fluids.map((l) => {
      const line = { direction: l.direction, route: l.route, volumeMl: wholeOrNull(l.volume) ?? Number.NaN };
      if (l.note.trim()) line.note = l.note.trim();
      return line;
    }),
  };
  if (f.note.trim()) body.note = f.note.trim();
  return body;
}


/** The MAP the server will store, from the typed pressures; null until both are valid and the diastolic is below the systolic. */
export function liveMap(f) {
  const s = wholeOrNull(f.systolicBp);
  const d = wholeOrNull(f.diastolicBp);
  if (s === null || d === null || Number.isNaN(s) || Number.isNaN(d)) return null;
  return meanArterialPressure(s, d);
}

/** The GCS total the server will store ({ total, intubated, text }); null until all three are given. */
export function liveGcs(f) {
  return gcsTotal({ gcsEye: wholeOrNull(f.gcsEye), gcsVerbal: verbal(f.gcsVerbal), gcsMotor: wholeOrNull(f.gcsMotor) });
}

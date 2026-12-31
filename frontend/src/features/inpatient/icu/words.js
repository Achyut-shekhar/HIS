// What the ICU tab and the Devices tab say, in plain words: the refusals of their reads and writes, the computed measures and the
// ventilator rule. A code without words here falls back to the ward-care words, never a raw code.
import { PROBLEM } from "@his/shared/problems";
import { DEVICE_TIME_TEXT, PUPIL_REACTION_LABELS, VENT_MODE_LABELS, VENT_MODES_NEEDING_EPISODE } from "@his/shared/contracts/icu";
import { formatTime } from "../../../shared/when.js";
import { wardCareRefusalText } from "../words.js";

export const ICU_WORDS = Object.freeze({
  [PROBLEM.ICU_CHART_NOT_ICU_BED]: "The patient's bed is not in an ICU unit now, so no hourly ICU entry can be added. The earlier entries stay on the chart.",
  [PROBLEM.NO_VENTILATOR_EPISODE]: "Not saved: a ventilation mode needs a ventilator recorded as in place. Record it on the Devices tab first, or choose Not ventilated or a non-invasive mode.",
  [PROBLEM.DEVICE_ALREADY_ACTIVE]: "This device is already in place, or its time overlaps another one of the same kind (one ventilator and one urinary catheter at a time). Remove the other first, or put the time after its removal. The list has been read again.",
  [PROBLEM.DEVICE_LATE_NOTE_REQUIRED]: "This was put in more than 48 hours ago. Add a note saying why it is recorded late.",
  [PROBLEM.DEVICE_FROZEN]: "This device was already removed or marked as entered in error, so it cannot change. The list has been read again.",
  [PROBLEM.ENTRY_IN_ERROR]: "This entry was already marked as entered in error, or was changed on another screen. It has been read again.",
});

/** The words for a refused ICU or device read or write, else the ward-care words. */
export function icuRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.DEVICE_TIME_INVALID) return DEVICE_TIME_TEXT[err.reason] ?? "That time is not allowed for this device.";
  return ICU_WORDS[err.code] ?? wardCareRefusalText(err);
}

export const VENTILATOR_RULE_WORDS = `A ventilation mode of ${VENT_MODES_NEEDING_EPISODE.map((m) => VENT_MODE_LABELS[m].match(/\(([^)]+)\)/)?.[1] ?? VENT_MODE_LABELS[m]).join(", ")} needs a ventilator recorded as in place on the Devices tab. The settings (PEEP, set rate, tidal volume, peak pressure) need a mode; FiO2 alone is allowed.`;
export const MAP_WORDS = "Mean arterial pressure is worked out from the two pressures; you do not type it.";
export const GCS_WORDS = "The total is worked out from the three scores. T means the verbal score cannot be tested because the patient is intubated; it counts as 1.";
export const HOURLY_RULE_WORDS = "An hourly entry is due every hour. It is marked overdue 15 minutes after that.";
export const NOT_IN_ICU_WORDS = "The patient is not in an ICU bed now, so no new hourly entry can be added. The earlier entries stay here.";

export const overdueWords = (overdueSince) => `Hourly chart overdue since ${formatTime(overdueSince)}`;
export const nextDueWords = (dueAt) => `Next hourly entry due at ${formatTime(dueAt)}`;

/** "VC, FiO2 40%, PEEP 5, rate 14, tidal 450 mL, peak 24" for the ventilation of an entry. */
export function ventWords(v) {
  if (!v) return "";
  const parts = [];
  if (v.mode) parts.push(VENT_MODE_LABELS[v.mode] ?? v.mode);
  if (v.fio2 !== null && v.fio2 !== undefined) parts.push(`FiO2 ${v.fio2}%`);
  if (v.peep !== null && v.peep !== undefined) parts.push(`PEEP ${v.peep}`);
  if (v.setRate !== null && v.setRate !== undefined) parts.push(`rate ${v.setRate}`);
  if (v.tidalVolumeMl !== null && v.tidalVolumeMl !== undefined) parts.push(`tidal ${v.tidalVolumeMl} mL`);
  if (v.peakPressure !== null && v.peakPressure !== undefined) parts.push(`peak ${v.peakPressure}`);
  return parts.join(", ");
}

/** "L 3 mm brisk, R 3 mm brisk" for the pupils of an entry. */
export function pupilWords(p) {
  if (!p) return "";
  const side = (letter, mm, reaction) => {
    const bits = [mm !== null && mm !== undefined ? `${mm} mm` : null, reaction ? PUPIL_REACTION_LABELS[reaction].toLowerCase() : null].filter(Boolean);
    return bits.length ? `${letter} ${bits.join(" ")}` : null;
  };
  return [side("L", p.leftMm, p.leftReaction), side("R", p.rightMm, p.rightReaction)].filter(Boolean).join(", ");
}

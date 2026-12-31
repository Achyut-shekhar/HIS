// The machine and downtime forms' rules. Pure.
//
// - A machine has a code (2 to 12 letters, digits or dashes, starting with a letter,
//   made upper case; it cannot change later), a name (2 to 60) and a modality.
// - Downtime is a period of at most 30 days with a reason (3 to 200). The start and
//   end are a hospital date and time each; the request carries instants.
import { MACHINE_CODE_PATTERN, MAX_DOWNTIME_DAYS, MODALITIES } from "@his/shared/contracts/radiology";
import { startsAtFrom } from "../calendar/booking-form.js";

const tidy = (s) => String(s ?? "").trim().replace(/\s+/g, " ");

/** What is wrong with the add-machine form, as { field: words }; {} when it can be sent. */
export function machineProblems({ code, name, modality }) {
  const out = {};
  if (!MACHINE_CODE_PATTERN.test(String(code ?? "").trim().toUpperCase())) out.code = "Use 2 to 12 letters, digits or dashes, starting with a letter, like CT-1";
  const n = tidy(name);
  if (n.length < 2 || n.length > 60) out.name = "Enter the machine's name (2 to 60 characters)";
  if (!MODALITIES.includes(modality)) out.modality = "Choose the kind of machine";
  return out;
}
export const machineBody = ({ code, name, modality }) => ({ code: String(code).trim().toUpperCase(), name: tidy(name), modality });

/** The edit form: only the name and the active flag change. */
export function machineEditProblems({ name }) {
  const n = tidy(name);
  return n.length < 2 || n.length > 60 ? { name: "Enter the machine's name (2 to 60 characters)" } : {};
}
export const machineEditBody = ({ version, name, active }) => ({ version, name: tidy(name), active: Boolean(active) });

/** What is wrong with the downtime form ({ fromDate, fromTime, toDate, toTime, reason }); {} when it can be sent. */
export function downtimeProblems({ fromDate, fromTime, toDate, toTime, reason }) {
  const out = {};
  const from = startsAtFrom(fromDate, fromTime);
  const to = startsAtFrom(toDate, toTime);
  if (!from) out.from = "Enter the start date and time";
  if (!to) out.to = "Enter the end date and time";
  if (from && to) {
    const span = Date.parse(to) - Date.parse(from);
    if (!(span > 0)) out.to = "The end must be after the start";
    else if (span > MAX_DOWNTIME_DAYS * 86_400_000) out.to = `Downtime is at most ${MAX_DOWNTIME_DAYS} days`;
  }
  const r = tidy(reason);
  if (r.length < 3) out.reason = "Write the reason (at least 3 characters)";
  else if (r.length > 200) out.reason = "Use at most 200 characters";
  return out;
}
export const downtimeBody = ({ fromDate, fromTime, toDate, toTime, reason }) => ({ from: startsAtFrom(fromDate, fromTime), to: startsAtFrom(toDate, toTime), reason: tidy(reason) });

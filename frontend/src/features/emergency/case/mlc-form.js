// The medico-legal form (Mark as MLC and Update MLC details), without rendering. Pure. Times are hospital times typed
// in a datetime-local box and sent as instants (times.js). The server checks the police intimation time is not in the
// future, who may write, and that the case is open.
import { mlcDetails } from "@his/shared/contracts/emergency";
import { hospitalTimeText, instantFromText } from "../times.js";

export const emptyMlcForm = (now = new Date()) => ({
  nature: "",
  historyAsTold: "",
  injuriesNoted: "",
  policeStation: "",
  intimatedAtText: hospitalTimeText(now),
  intimationMode: "",
  officerName: "",
  gdEntryNo: "",
  broughtByPolice: "", // "yes" | "no": no default, the doctor says
});

/** The form filled from a version of the record (an update starts from the latest version). */
export function mlcFormFrom(version) {
  return {
    nature: version.nature,
    historyAsTold: version.historyAsTold,
    injuriesNoted: version.injuriesNoted,
    policeStation: version.policeStation,
    intimatedAtText: hospitalTimeText(new Date(version.intimatedAt)),
    intimationMode: version.intimationMode,
    officerName: version.officerName ?? "",
    gdEntryNo: version.gdEntryNo ?? "",
    broughtByPolice: version.broughtByPolice ? "yes" : "no",
  };
}

const FIELD = Object.freeze({ intimatedAt: "intimatedAtText" });

/** { details } for the request, or { errors: { field: message } }. */
export function checkMlcForm(values, now = new Date()) {
  const errors = {};
  const intimatedAt = instantFromText(values.intimatedAtText);
  if (intimatedAt === null) errors.intimatedAtText = "Enter the date and time the police were told";
  else if (Date.parse(intimatedAt) > now.getTime()) errors.intimatedAtText = "The police cannot have been told in the future";
  if (values.broughtByPolice !== "yes" && values.broughtByPolice !== "no") errors.broughtByPolice = "Say whether the police brought the patient";
  const parsed = mlcDetails.safeParse({
    nature: values.nature || undefined,
    historyAsTold: values.historyAsTold,
    injuriesNoted: values.injuriesNoted,
    policeStation: values.policeStation,
    intimatedAt: intimatedAt ?? undefined,
    intimationMode: values.intimationMode || undefined,
    officerName: values.officerName,
    gdEntryNo: values.gdEntryNo,
    broughtByPolice: values.broughtByPolice === "" ? undefined : values.broughtByPolice === "yes",
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      const f = FIELD[key] ?? key;
      if (!(f in errors)) errors[f] = issue.message;
    }
  }
  return Object.keys(errors).length > 0 ? { errors } : { details: parsed.data };
}

/** A 422's errors ([{ field, message }]) as { form field: message }, for details.* fields. */
export function serverMlcErrors(list = []) {
  const out = {};
  for (const e of list) {
    const key = String(e?.field ?? "").replace(/^details\./, "");
    const f = FIELD[key] ?? key;
    if (f && out[f] === undefined) out[f] = e.message;
  }
  return out;
}

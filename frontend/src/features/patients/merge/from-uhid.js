// The tag history rows carry when they come from a record that was merged into this patient's: "from UHID X".
// `uhid` is the source record's UHID; null (or the page's own UHID) means no tag. `own` is the UHID of the record shown.
import { formatUhid } from "@his/shared/uhid";

/** "from UHID 1234-5678" for a row of another (merged) record, else "". */
export function fromUhidText(uhid, own = null) {
  if (typeof uhid !== "string" || uhid === "" || uhid === own) return "";
  return `from UHID ${formatUhid(uhid)}`;
}

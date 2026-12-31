// The Implant register's filters from what was typed. Pure.
import { isDateOnly } from "@his/shared/dates";
import { serialNumber } from "@his/shared/contracts/ot";

/** The request's filters from the typed form, or { errors }. Pure. Empty fields are left out. */
export function implantFilters(f) {
  const errors = {};
  const out = {};
  const serial = f.serial.trim();
  if (serial !== "") {
    const parsed = serialNumber.safeParse(serial);
    if (parsed.success) out.serialNo = parsed.data;
    else errors.serial = "Use letters, digits and . / _ - only, without spaces";
  }
  if (f.from !== "") {
    if (isDateOnly(f.from)) out.from = f.from;
    else errors.from = "Choose a date";
  }
  if (f.to !== "") {
    if (isDateOnly(f.to)) out.to = f.to;
    else errors.to = "Choose a date";
  }
  if (out.from && out.to && out.from > out.to) errors.to = "Not before the From date";
  return Object.keys(errors).length > 0 ? { errors } : { filters: out };
}

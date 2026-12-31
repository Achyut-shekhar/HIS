// What the API shows of tariff rows and proposed lines, built in one place so
// every route shows the same shapes (spec section 4, Shapes):
// - TariffRow   = { id, doctor, amountPaise, validFrom, validTo, state, approvalRequestId }
// - LinePreview = { line, row, priceList, service, doctor, action, amountPaise, oldAmountPaise, flags }
// Money arrives from raw SQL as text (col::text) and leaves as a safe-integer
// number of paise (fromDbPaise); dates are YYYY-MM-DD text.
import { fromDbPaise } from "#platform/db/money.js";
import { classifyTariff } from "../features/tariffs/tariffs.policy.js";

/** A Doctor ({ id, employeeNo, fullName }) from a row's doctorId/doctorEmployeeNo/doctorFullName, or null. */
export function doctorOf(row) {
  return row.doctorId ? { id: row.doctorId, employeeNo: row.doctorEmployeeNo, fullName: row.doctorFullName } : null;
}

/**
 * A tariff row read as { id, doctorId, doctorEmployeeNo, doctorFullName,
 * amountPaise (text), validFrom, validTo, approvalRequestId } -> TariffRow on `today`.
 */
export function toTariffRow(row, today) {
  return {
    id: row.id,
    doctor: doctorOf(row),
    amountPaise: fromDbPaise(row.amountPaise),
    validFrom: row.validFrom,
    validTo: row.validTo ?? null,
    state: classifyTariff({ validFrom: row.validFrom, validTo: row.validTo ?? null }, today),
    approvalRequestId: row.approvalRequestId ?? null,
  };
}

/**
 * A LinePreview. `priceList` and `service` are { id, code, name }; `doctor` a
 * Doctor or null; `row` the CSV row (null for form lines); money already in paise.
 */
export function toLinePreview({ line, row = null, priceList, service, doctor, action, amountPaise, oldAmountPaise, flags }) {
  return {
    line,
    row,
    priceList: { id: priceList.id, code: priceList.code, name: priceList.name },
    service: { id: service.id, code: service.code, name: service.name },
    doctor: doctor ?? null,
    action,
    amountPaise: amountPaise ?? null,
    oldAmountPaise: oldAmountPaise ?? null,
    flags: [...flags],
  };
}

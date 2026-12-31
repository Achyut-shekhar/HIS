// What the Not billed screen says in plain words.
import { NOT_BILLED_TAB_LABELS } from "@his/shared/billing-control-rules";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";

export const tabWords = (tab) => NOT_BILLED_TAB_LABELS[tab] ?? "Other";

/** The kind of work a row is about (charge source types: the shared list and the names the ledger stores). */
const SOURCE_WORDS = Object.freeze({
  OPD_CONSULTATION: "Consultation",
  OPD_ORDER_ITEM: "Test or procedure",
  PHARMACY_DISPENSE_OPD: "Medicine, outpatient",
  PHARMACY_DISPENSE_LINE: "Medicine, outpatient",
  PHARMACY_DISPENSE_WARD: "Medicine, ward",
  PHARMACY_IP_DISPENSE_LINE: "Medicine, ward",
  BED_DAY: "Bed-day",
  IPD_BED_DAY: "Bed-day",
  OT_PROCEDURE: "Operation",
  OT_ANAESTHESIA: "Anaesthesia",
  OT_TIME: "Theatre time",
  OT_ITEM: "Item used in theatre",
  OT_ITEM_USE: "Item used in theatre",
});
export const sourceWords = (s) => SOURCE_WORDS[s] ?? "Other";

export const NOT_BILLED_TAB_HELP = Object.freeze({
  DONE_NO_CHARGE: "The work was done but no charge was made and no charge exception is waiting. Post the charge or find out why none was made.",
  DONE_AFTER_REVERSAL: "A test or procedure was reported after its charge was cancelled (a refund or a cancellation). Decide whether the patient should be charged again.",
  EXCEPTION_WAITING: "A charge could not be priced and has waited more than 2 days. Price it from Charge exceptions.",
});

/** Where a row's link goes. The address carries an id only (a random UUID), never a name. */
export function linkFor(link) {
  if (link.kind === "VISIT") return { to: `/opd/visits/${encodeURIComponent(link.id)}/bill`, label: "Open the visit's bill" };
  if (link.kind === "ADMISSION") return { to: `/billing/inpatient-bills/${encodeURIComponent(link.id)}`, label: "Open the inpatient bill" };
  return { to: "/billing/charge-exceptions", label: "Open Charge exceptions" };
}

/** The words for a refused read of Not billed. */
export function notBilledRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.FORBIDDEN) return "You do not have access to Not billed. Ask IT if you need it.";
  return describeError(err).message;
}

// What the Ward dispensing form sends, from what the screen holds. Pure. The server checks everything again; nothing here
// guesses a price, a batch or a status. A line is { orderId, quantity (whole units), batchId (null: earliest expiry that has enough) }.
import { MAX_DISPENSE_QUANTITY } from "@his/shared/pharmacy-rules";

let counter = 0;
/** A form line for an order, with a local key. */
export const newLine = (orderId, quantity = "", batchId = "") => ({ key: `l${(counter += 1)}`, orderId, quantity: quantity === null ? "" : String(quantity), batchId });

/** The starting lines: one per verified order, the quantity pre-filled (or empty where the pharmacist enters it). */
export function initialLines(orders) {
  return orders.filter((o) => o.order?.status === "VERIFIED").map((o) => newLine(o.order.id, o.prefillQuantity));
}

/** The whole number a quantity text holds, or null. */
export function quantityOf(text) {
  const t = String(text ?? "").trim();
  return /^[0-9]+$/.test(t) ? Number(t) : null;
}

/** Problems by line key: a typed quantity must be a whole number from 1 to the most one dispense takes. Empty lines are skipped. */
export function lineProblems(lines) {
  const out = {};
  for (const l of lines) {
    if (String(l.quantity).trim() === "") continue;
    const q = quantityOf(l.quantity);
    if (q === null || q < 1) out[l.key] = "Enter a whole number of units (1 or more)";
    else if (q > MAX_DISPENSE_QUANTITY) out[l.key] = `Enter at most ${MAX_DISPENSE_QUANTITY} units`;
  }
  return out;
}

/** The request body, or null when there is no line to send or a line is wrong. */
export function dispenseBody(admissionId, lines) {
  if (Object.keys(lineProblems(lines)).length > 0) return null;
  const sent = lines.filter((l) => String(l.quantity).trim() !== "").map((l) => ({ orderId: l.orderId, quantity: quantityOf(l.quantity), batchId: l.batchId === "" ? null : l.batchId }));
  return sent.length === 0 ? null : { admissionId, lines: sent };
}

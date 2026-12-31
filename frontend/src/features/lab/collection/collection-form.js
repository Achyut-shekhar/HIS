// The sample collection form of one visit. Pure.
//
// - A test can be ticked when it is READY or RECOLLECT; WAITING_FOR_PAYMENT
//   (unpaid cash) is greyed and COLLECTED is done. The server refuses an
//   unpaid one too (not_paid).
// - One sample per container: the ticked tests are grouped by their container.
// - The request carries the identity confirmation as literally true, never a
//   default: the box starts unticked on every visit.
import { MAX_COLLECT_CONTAINERS, MAX_ITEMS_PER_CONTAINER, SAMPLE_CONTAINERS } from "@his/shared/lab-rules";

// An emergency test is never held for payment (slice 14): while it is unpaid the server flags it payLater, and it is
// collectable even if its state still says it is waiting for payment.
export const isPayLater = (test) => test.payLater === true && test.state !== "COLLECTED";
export const isCollectable = (test) => test.state === "READY" || test.state === "RECOLLECT" || (isPayLater(test) && test.state === "WAITING_FOR_PAYMENT");

/** The tests ticked at the start: every collectable one. */
export const initialTicked = (tests) => new Set(tests.filter(isCollectable).map((t) => t.orderItemId));

/** The tests grouped by container, in the order of SAMPLE_CONTAINERS: [{ container, tests }]. */
export function byContainer(tests) {
  return SAMPLE_CONTAINERS.map((container) => ({ container, tests: tests.filter((t) => t.container === container) })).filter((g) => g.tests.length > 0);
}

/** The collect request's containers for the ticked collectable tests, or [] when none. */
export function collectContainers(tests, ticked) {
  return byContainer(tests.filter((t) => isCollectable(t) && ticked.has(t.orderItemId))).map((g) => ({
    container: g.container,
    orderItemIds: g.tests.map((t) => t.orderItemId),
  }));
}

/** Why Collect cannot be pressed yet, in words; null when it can. */
export function collectBlocker(tests, ticked, idChecked) {
  const containers = collectContainers(tests, ticked);
  if (containers.length === 0) return "Tick at least one test to collect";
  if (containers.length > MAX_COLLECT_CONTAINERS || containers.some((c) => c.orderItemIds.length > MAX_ITEMS_PER_CONTAINER)) return "Too many tests at once: collect in two goes";
  if (!idChecked) return "Confirm the patient's name and UHID with the patient first";
  return null;
}

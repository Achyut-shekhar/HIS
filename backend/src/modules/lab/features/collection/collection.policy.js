// Sample collection rules that need no database (pure; collection.policy.test.js beside).
import { PROBLEM } from "@his/shared/problems";

/**
 * What a visit's ordered item is to the collection desk, from the repo's row
 * { status, isLab, ready, liveStatus }: liveStatus is the status of the item's newest sample that is not REJECTED.
 *   CANCELLED   cancelled (a cancelled test is not collected, or reported)
 *   NOT_LAB     not a lab test with a definition
 *   COLLECTED   already on a collected or received sample
 *   RECOLLECT   waits on a recollection (the rejected sample's replacement)
 *   READY       can be collected now (paid, or owes nothing)
 *   WAITING_FOR_PAYMENT  an unpaid cash test
 */
export function collectionState(item) {
  if (item.status !== "ORDERED") return "CANCELLED";
  if (!item.isLab) return "NOT_LAB";
  if (item.liveStatus === "COLLECTED" || item.liveStatus === "RECEIVED") return "COLLECTED";
  if (!item.ready) return "WAITING_FOR_PAYMENT";
  return item.liveStatus === "AWAITING_COLLECTION" ? "RECOLLECT" : "READY";
}

/**
 * Checks a collect request against the visit's items and plans the samples.
 * `requested`: [{ container, orderItemIds }]; `items`: Map orderItemId -> the repo row
 * { id, name, container, status, isLab, ready, liveStatus, liveSampleId }; `awaiting`: Map awaiting sample id -> Set of its item ids.
 * Returns { problem: null, groups: [{ container, kind: "NEW" | "RECOLLECT", itemIds, extraItemIds, awaitingSampleId }] (extraItemIds: new tests added to a recollection's tube) } or
 * { problem: { status, code, title, extra } } (the first thing wrong, in this order: not collectable, not paid, wrong container,
 * a recollection split: its still-ordered tests are collected together, and new tests of the same container may join them).
 */
export function planCollection(requested, items, awaiting) {
  const states = new Map();
  for (const g of requested) for (const id of g.orderItemIds) states.set(id, items.has(id) ? collectionState(items.get(id)) : "UNKNOWN");
  const notCollectable = [...states].filter(([, s]) => ["UNKNOWN", "CANCELLED", "NOT_LAB", "COLLECTED"].includes(s)).map(([id]) => id);
  if (notCollectable.length > 0) {
    return { problem: { status: 409, code: PROBLEM.NOT_COLLECTABLE, title: "A test you chose cannot be collected: reload the list", extra: { orderItemIds: notCollectable } } };
  }
  const unpaid = [...states].filter(([, s]) => s === "WAITING_FOR_PAYMENT").map(([id]) => id);
  if (unpaid.length > 0) {
    return { problem: { status: 409, code: PROBLEM.NOT_PAID, title: "An unpaid test cannot be collected: the patient pays at the cashier first", extra: { orderItemIds: unpaid } } };
  }
  const groups = [];
  for (const g of requested) {
    const wrong = g.orderItemIds.filter((id) => items.get(id).container !== g.container);
    if (wrong.length > 0) {
      return { problem: { status: 422, code: PROBLEM.VALIDATION_FAILED, title: "Some fields need attention", extra: { errors: [{ field: "containers", message: "A test goes in the container its definition names" }] } } };
    }
    const recollectIds = g.orderItemIds.filter((id) => states.get(id) === "RECOLLECT");
    if (recollectIds.length > 0) {
      // A recollection is collected whole (all its still-ordered tests); new tests of the same container may join its tube.
      const extraItemIds = g.orderItemIds.filter((id) => states.get(id) !== "RECOLLECT");
      const sampleIds = new Set(recollectIds.map((id) => items.get(id).liveSampleId));
      const [sampleId] = [...sampleIds];
      const all = awaiting.get(sampleId) ?? new Set();
      const same = sampleIds.size === 1 && all.size === recollectIds.length && recollectIds.every((id) => all.has(id));
      if (!same) {
        return { problem: { status: 422, code: PROBLEM.VALIDATION_FAILED, title: "Some fields need attention", extra: { errors: [{ field: "containers", message: "Collect all the tests of a recollection together" }] } } };
      }
      groups.push({ container: g.container, kind: "RECOLLECT", itemIds: recollectIds, extraItemIds, awaitingSampleId: sampleId });
    } else {
      groups.push({ container: g.container, kind: "NEW", itemIds: g.orderItemIds, extraItemIds: [], awaitingSampleId: null });
    }
  }
  return { problem: null, groups };
}

/** The sample number SM-<financial year label>-<n padded to 6>. */
export const sampleNumber = (label, n) => `SM-${label}-${String(n).padStart(6, "0")}`;

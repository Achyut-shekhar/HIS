// The doctor's order draft: services picked but not yet placed. Pure.
//
// - Each picked service has a priority (Routine by default) and an optional
//   note; a service can be picked once, and not again while it is already
//   ordered (not cancelled) in this visit. The server checks the same.
// - What is sent carries no price: { serviceId, priority, note? }.

import { formatUhid } from "@his/shared/uhid";

export const MAX_ORDER_ITEMS = 20; // as the API: 1 to 20 items
export const ORDER_NOTE_MAX = 500;
export const PRIORITIES = Object.freeze(["ROUTINE", "URGENT"]);

/** Whether a service can be ordered now: a lab or imaging service the lab or radiology has not set up has `ready: false`. */
export const isReady = (service) => service?.ready !== false;

/** A picked service gets `priority` (Routine; the emergency case page passes Urgent, E4.3). */
export function addDraftItem(draft, service, priority = "ROUTINE") {
  if (!isReady(service) || draft.length >= MAX_ORDER_ITEMS || draft.some((d) => d.service.id === service.id)) return draft;
  return [...draft, { service, priority, note: "" }];
}
export const removeDraftItem = (draft, serviceId) => draft.filter((d) => d.service.id !== serviceId);
export const setDraftPriority = (draft, serviceId, priority) => draft.map((d) => (d.service.id === serviceId ? { ...d, priority } : d));
export const setDraftNote = (draft, serviceId, note) => draft.map((d) => (d.service.id === serviceId ? { ...d, note } : d));

/** The request items: a tidied note is sent only when there is one. */
export function draftItems(draft) {
  return draft.map((d) => {
    const note = d.note.trim().replace(/\s+/g, " ");
    return note ? { serviceId: d.service.id, priority: d.priority, note } : { serviceId: d.service.id, priority: d.priority };
  });
}

/** Whether an item still counts as ordered in the visit (not cancelled). */
export const isActiveItem = (item) => item.status !== "CANCELLED" && item.payment?.status !== "CANCELLED";

/** An item the doctor may still cancel: ordered and not paid. */
export const isCancellable = (item) => isActiveItem(item) && item.payment?.status !== "PAID";

/**
 * L9's warning line: "Ordered on 12 Dec (5 days ago)" (the year is left out: the window is a week).
 * `recent` is { orderedOn: YYYY-MM-DD, daysAgo }; `formatDay` turns the date into "12 Dec 2026". A warning only.
 */
export function duplicateTestWords(recent, formatDay) {
  const day = String(formatDay(recent.orderedOn)).replace(/ \d{4}$/, "");
  const ago = recent.daysAgo === 0 ? "today" : `${recent.daysAgo} day${recent.daysAgo === 1 ? "" : "s"} ago`;
  const from = recent.fromUhid ? ` (from UHID ${formatUhid(recent.fromUhid)}, a merged record)` : "";
  return `Ordered on ${day} (${ago})${from}. Ordering it again is allowed: check that it is needed.`;
}

// ---- Imaging (slice 12, R3)
export const CLINICAL_QUESTION_MIN = 5;

/**
 * Whether a picked service is an imaging study: the orderable search names it (imaging: true) or it
 * belongs to the Radiology department (the backend's own rule), else carries a radiology code (RAD-...). Imaging needs a clinical question in the note.
 */
export const isImagingService = (service) => service?.imaging === true || /^radiology$/i.test(String(service?.departmentName ?? "")) || /^RAD-/i.test(String(service?.code ?? ""));

/** Whether an imaging study uses contrast: the orderable says so (usesContrast: true) or its name does. */
export const isContrastService = (service) => isImagingService(service) && (service?.usesContrast === true || (service?.usesContrast === undefined && /contrast/i.test(String(service?.name ?? "")) && !/(without|non|no)[ -]contrast|plain/i.test(String(service?.name ?? ""))));

const tidyNote = (s) => String(s ?? "").trim().replace(/\s+/g, " ");

/** The imaging items still lacking a clinical question (5 to 500 characters), as { serviceId: words }; {} when none. */
export function imagingProblems(draft) {
  const out = {};
  for (const d of draft) {
    if (!isImagingService(d.service)) continue;
    const n = tidyNote(d.note).length;
    if (n < CLINICAL_QUESTION_MIN) out[d.service.id] = `Write the clinical question for ${d.service.name} (at least ${CLINICAL_QUESTION_MIN} characters)`;
  }
  return out;
}

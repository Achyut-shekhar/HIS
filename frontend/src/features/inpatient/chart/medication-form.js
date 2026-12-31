// The Order medicine form's drafts and requests (slice 20). Pure: a draft is what the doctor typed (strings); the bodies
// are what the API takes, and the shared schemas have the last word before anything is sent. The server computes every
// check, match and status: nothing here decides a check, only what the doctor must still write.
import {
  MAX_ORDER_DAYS,
  MIN_ORDER_DAYS,
  changeMedicationOrderRequest,
  checkMedicationOrderRequest,
  orderOverrideProblems,
  placeMedicationOrderRequest,
  startAtProblem,
} from "@his/shared/contracts/medication";
import { localToInstant } from "../times.js";

export const REASON_MIN = 3;
const tidy = (s) => String(s ?? "").trim();
export const reasonOk = (s) => tidy(s).length >= REASON_MIN;

/** A blank draft for a formulary item (the item's own route is the first choice). */
export function newDraft(item) {
  return {
    item,
    dose: "",
    route: item?.defaultRoute ?? "ORAL",
    frequency: "OD",
    startAt: "",
    days: "3",
    firstDoseNow: false,
    indication: "",
    minIntervalHours: "",
    instructions: "",
    allergyReason: "",
    doseReason: "",
    interactionReasons: {},
  };
}

/** A draft that repeats an existing order, for Change (the same medicine; the doctor edits what differs). */
export function draftFromOrder(order) {
  return {
    ...newDraft({ ...order.item, defaultRoute: order.route }),
    dose: String(order.dose),
    route: order.route,
    frequency: order.frequency,
    days: order.days === null || order.days === undefined ? "" : String(order.days),
    firstDoseNow: false,
    indication: order.indication ?? "",
    minIntervalHours: order.minIntervalHours === null || order.minIntervalHours === undefined ? "" : String(order.minIntervalHours),
    instructions: order.instructions ?? "",
  };
}

export const takesDays = (frequency) => frequency !== "STAT";
export const takesFirstDose = (frequency) => frequency !== "STAT" && frequency !== "SOS";
export const isSos = (frequency) => frequency === "SOS";

/** The order fields the draft stands for, in the shape of the check request (strict: nothing else). */
export function orderFields(d) {
  const sos = isSos(d.frequency);
  const dose = tidy(d.dose) === "" ? NaN : Number(tidy(d.dose));
  const days = takesDays(d.frequency) ? (tidy(d.days) === "" ? null : Number(tidy(d.days))) : null;
  return {
    itemId: d.item?.id,
    dose,
    route: d.route,
    frequency: d.frequency,
    startAt: tidy(d.startAt) === "" ? null : localToInstant(tidy(d.startAt)) || "invalid",
    days,
    firstDoseNow: takesFirstDose(d.frequency) ? d.firstDoseNow === true : false,
    indication: sos && tidy(d.indication) !== "" ? tidy(d.indication) : null,
    minIntervalHours: sos && tidy(d.minIntervalHours) !== "" ? Number(tidy(d.minIntervalHours)) : null,
    instructions: tidy(d.instructions) === "" ? null : tidy(d.instructions),
  };
}

const FIELD_WORDS = Object.freeze({
  dose: "Enter the dose as a number above 0",
  days: `Enter the number of days (${MIN_ORDER_DAYS} to ${MAX_ORDER_DAYS})`,
  startAt: "Enter when the order starts",
});

/** { fieldName: words } for what is wrong with the draft as typed; {} when the check can be asked. `now` is the clock. */
export function draftErrors(d, now = new Date()) {
  const errors = {};
  if (!d.item) return { item: "Choose the medicine" };
  const fields = orderFields(d);
  const parsed = checkMedicationOrderRequest.safeParse(fields);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      if (!errors[key]) errors[key] = FIELD_WORDS[key] && (key === "dose" || key === "startAt") ? FIELD_WORDS[key] : issue.message;
    }
  }
  if (!errors.startAt && fields.startAt && fields.startAt !== "invalid") {
    const problem = startAtProblem(fields.startAt, now);
    if (problem === "in_past") errors.startAt = "The start cannot be more than 15 minutes ago";
    if (problem === "too_far_ahead") errors.startAt = "The start cannot be more than 24 hours ahead";
  }
  return errors;
}

/** The body of POST .../medication-orders/check. Only after draftErrors is empty. */
export const checkBody = (d) => checkMedicationOrderRequest.parse(orderFields(d));

/** The MAJOR findings of a check answer (each needs a reason); the order being changed is not its own interaction. */
export const majorFindings = (check) => (check?.interactions ?? []).filter((f) => f.severity === "MAJOR");

/** The duplicate that counts: a duplicate naming the order being changed is that order itself (Change stops it first). */
export function realDuplicate(check, changingOrderId = null) {
  const dup = check?.duplicate ?? null;
  return dup && dup.orderId !== changingOrderId ? dup : null;
}

/** The override reasons the answer asked for, from the draft's typed reasons: the fields of the place request. */
export function overrides(d, check) {
  const out = { allergyOverrideReason: null, doseOverrideReason: null, interactionOverrides: [] };
  if (check?.allergy?.result === "MATCH" && reasonOk(d.allergyReason)) out.allergyOverrideReason = tidy(d.allergyReason);
  if (check?.dose?.result === "OUT_OF_RANGE" && reasonOk(d.doseReason)) out.doseOverrideReason = tidy(d.doseReason);
  for (const f of majorFindings(check)) {
    const reason = d.interactionReasons?.[f.otherOrderId];
    if (reasonOk(reason)) out.interactionOverrides.push({ otherOrderId: f.otherOrderId, reason: tidy(reason) });
  }
  return out;
}

/** What the order still needs before it can be saved: the shared rule on the answer and the typed reasons. */
export function stillNeeds(d, check) {
  if (!check) return [{ field: "check", code: "check_required" }];
  return orderOverrideProblems(
    { allergyCheck: check.allergy?.result, doseCheck: check.dose?.result, interactions: check.interactions ?? [] },
    overrides(d, check),
  );
}

/** The body of POST .../medication-orders (or, with `version`, of .../change). Throws a ZodError when it is not valid. */
export function saveBody(d, check, version = null) {
  const body = { ...orderFields(d), ...overrides(d, check) };
  return version === null ? placeMedicationOrderRequest.parse(body) : changeMedicationOrderRequest.parse({ version, ...body });
}

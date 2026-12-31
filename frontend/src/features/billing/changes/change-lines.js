// The propose-a-price-change form (POST /billing/tariff-changes) as a pure
// reducer, and the request it sends.
//
// - The header: the effective date (tomorrow by default; today is allowed),
//   the reason, and a note (required for Other).
// - Lines: a price list, a service chosen from the catalogue search, a
//   doctor's employee number (only for a service that takes doctor-specific
//   prices: choosing any other service clears it), SET or END, and the
//   amount as typed in rupees. The amount is read by rupeesToPaise (string
//   and integer maths only, never a float) and sent as integer paise.
// - The check: a server check of exactly the current inputs. Any edit clears
//   it, so Submit is only ever offered for what was checked.
import { MAX_FORM_LINES } from "@his/shared/billing-limits";
import { TARIFF_ACTIONS, tariffChangeRequest } from "@his/shared/contracts/billing";
import { addDays } from "@his/shared/dates";
import { rupeesToPaise } from "@his/shared/money";
import { formatRupees } from "../../../shared/rupees.js";

export const HEADER_FIELDS = Object.freeze(["effectiveFrom", "reason", "note"]);
/** A line's fields, in screen order; the names the server's LineErrors use. */
export const LINE_FIELDS = Object.freeze(["priceListCode", "serviceCode", "doctorEmployeeNo", "action", "amountPaise"]);
const EDITABLE = new Set(["priceListCode", "doctorEmployeeNo", "action", "amountText"]);

const freeze = Object.freeze;

function line(id, values = {}) {
  const service = values.service ?? null;
  return freeze({
    id,
    priceListCode: values.priceListCode ?? "",
    service,
    doctorEmployeeNo: service?.doctorPricing ? (values.doctorEmployeeNo ?? "") : "",
    action: TARIFF_ACTIONS.includes(values.action) ? values.action : "SET",
    amountText: values.action === "END" ? "" : (values.amountText ?? ""),
    amountLeft: false, // the amount box has been left: its reading shows
  });
}

/** Lines from prefilled values (one blank line when there are none), and the next line id. */
function linesFrom(values) {
  const list = (values.length > 0 ? values : [{}]).slice(0, MAX_FORM_LINES).map((v, i) => line(i + 1, v));
  return { lines: freeze(list), nextId: list.length + 1 };
}

/** A new form for hospital date `today`, with `lines` (prefilled values) or one blank line. */
export function initChange({ today, lines = [] }) {
  return freeze({
    header: freeze({ effectiveFrom: addDays(today, 1), reason: "", note: "" }),
    ...linesFrom(lines),
    check: null,
    serverFields: freeze([]),
  });
}

/** The state after an edit: the last check and the server's field errors no longer apply. */
function edited(state, patch) {
  return freeze({ ...state, ...patch, check: null, serverFields: freeze([]) });
}

function editLine(state, id, fn) {
  return edited(state, { lines: freeze(state.lines.map((l) => (l.id === id ? freeze({ ...l, ...fn(l) }) : l))) });
}

/**
 * Actions: { type: "header", field, value }, { type: "add" },
 * { type: "remove", id }, { type: "edit", id, field, value },
 * { type: "service", id, service }, { type: "amountLeft", id },
 * { type: "prefill", lines }, { type: "checked", key, result },
 * { type: "serverFields", errors } (a 422 validation_failed's, as
 * { line, field, message }).
 * Every edit clears the check and the server's field errors; "checked" is
 * kept only when `key` is the current request's (requestKey).
 */
export function changeReducer(state, action) {
  switch (action.type) {
    case "header":
      if (!HEADER_FIELDS.includes(action.field)) return state;
      return edited(state, { header: freeze({ ...state.header, [action.field]: String(action.value ?? "") }) });
    case "add": {
      if (state.lines.length >= MAX_FORM_LINES) return state;
      const last = state.lines.at(-1);
      // The next line is usually for the same list: start it there.
      const added = line(state.nextId, { priceListCode: last?.priceListCode ?? "" });
      return edited(state, { lines: freeze([...state.lines, added]), nextId: state.nextId + 1 });
    }
    case "remove":
      if (state.lines.length <= 1) return state;
      return edited(state, { lines: freeze(state.lines.filter((l) => l.id !== action.id)) });
    case "edit": {
      if (!EDITABLE.has(action.field)) return state;
      const value = String(action.value ?? "");
      return editLine(state, action.id, (l) => {
        if (action.field === "doctorEmployeeNo") return l.service?.doctorPricing ? { doctorEmployeeNo: value } : {};
        if (action.field === "action") return TARIFF_ACTIONS.includes(value) ? { action: value, amountText: value === "END" ? "" : l.amountText, amountLeft: false } : {};
        if (action.field === "amountText") return l.action === "SET" ? { amountText: value } : {};
        return { [action.field]: value };
      });
    }
    case "service": {
      const s = action.service ?? null;
      const service = s ? freeze({ id: s.id, code: s.code, name: s.name, doctorPricing: s.doctorPricing === true }) : null;
      return editLine(state, action.id, (l) => ({ service, doctorEmployeeNo: service?.doctorPricing ? l.doctorEmployeeNo : "" }));
    }
    case "amountLeft":
      return freeze({ ...state, lines: freeze(state.lines.map((l) => (l.id === action.id ? freeze({ ...l, amountLeft: true }) : l))) });
    case "prefill":
      return edited(state, linesFrom(action.lines ?? []));
    case "checked":
      return action.key === requestKey(state) ? freeze({ ...state, check: freeze({ key: action.key, result: action.result }) }) : state;
    case "serverFields":
      return freeze({ ...state, serverFields: freeze([...(action.errors ?? [])]) });
    default:
      return state;
  }
}

/**
 * What the amount box reads as: null for an END line; else { ok: true,
 * paise, text: "<rupee>1,250.50" } or { ok: false, message }.
 */
export function amountReading(l) {
  if (l.action !== "SET") return null;
  const typed = l.amountText.trim();
  if (typed === "") return { ok: false, message: "Enter the new price in rupees" };
  const read = rupeesToPaise(typed);
  return read.ok ? { ok: true, paise: read.paise, text: formatRupees(read.paise) } : { ok: false, message: read.message };
}

function issueOf(issue) {
  const [first, index, field] = issue.path;
  if (first === "lines" && Number.isInteger(index)) return { line: index + 1, field: LINE_FIELDS.includes(field) ? field : "serviceCode", message: issue.message };
  if (first === "lines") return { line: 1, field: "priceListCode", message: issue.message };
  return { line: null, field: HEADER_FIELDS.includes(first) ? first : "effectiveFrom", message: issue.message };
}

/**
 * The request body (tariffChangeRequest, parsed as the API parses it) and
 * the form's own errors: { ok, body, errors: [{ line (1-based) | null, field, message }] },
 * at most one error per field.
 */
export function buildRequest(state) {
  const errors = [];
  const lines = state.lines.map((l, i) => {
    const n = i + 1;
    if (l.priceListCode === "") errors.push({ line: n, field: "priceListCode", message: "Choose the price list" });
    if (!l.service) errors.push({ line: n, field: "serviceCode", message: "Choose a service from the list" });
    let amountPaise = null;
    const reading = amountReading(l);
    if (reading?.ok) amountPaise = reading.paise;
    else if (reading) errors.push({ line: n, field: "amountPaise", message: reading.message });
    const doctor = l.service?.doctorPricing ? l.doctorEmployeeNo.trim() : "";
    return { priceListCode: l.priceListCode, serviceCode: l.service?.code ?? "", doctorEmployeeNo: doctor === "" ? null : doctor, action: l.action, amountPaise };
  });
  const note = state.header.note.trim() === "" ? null : state.header.note;
  const draft = { effectiveFrom: state.header.effectiveFrom.trim(), reason: state.header.reason, note, lines };
  const parsed = tariffChangeRequest.safeParse(draft);
  if (!parsed.success) for (const issue of parsed.error.issues) errors.push(issueOf(issue));
  const seen = new Set();
  const unique = errors.filter((e) => {
    const k = `${e.line}:${e.field}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { ok: unique.length === 0, body: parsed.success ? parsed.data : draft, errors: unique };
}

/** The current request as text (the check's key), or null while the form has errors. */
export function requestKey(state) {
  const built = buildRequest(state);
  return built.ok ? JSON.stringify(built.body) : null;
}

/** Submit is allowed: the last check was of exactly these inputs and found nothing wrong. */
export function isCleanCheck(state) {
  return state.check !== null && state.check.result?.ok === true && state.check.key === requestKey(state);
}

/** The form field name of an error, for focus: "effectiveFrom", or "lines.<index>.<field>". */
export function fieldName(error) {
  return error.line === null ? error.field : `lines.${error.line - 1}.${error.field}`;
}

/** The first error in screen order (the header, then each line's fields), or null. */
export function firstError(errors) {
  const rank = (e) => (e.line === null ? HEADER_FIELDS.indexOf(e.field) : 10 + e.line * 10 + LINE_FIELDS.indexOf(e.field));
  return [...errors].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/**
 * END lines for every price (list and doctor) of a service that is current
 * or scheduled, from GET /billing/services/:id/tariffs: the catalogue form's
 * "End its prices first" opens the form with these.
 */
export function endLinesFor(tariffs, service) {
  const out = [];
  for (const group of tariffs?.lists ?? []) {
    const seen = new Set();
    for (const row of [...group.current, ...group.future]) {
      const doctor = row.doctor?.employeeNo ?? "";
      if (seen.has(doctor)) continue;
      seen.add(doctor);
      out.push({ priceListCode: group.priceList.code, service, doctorEmployeeNo: doctor, action: "END" });
    }
  }
  return out;
}

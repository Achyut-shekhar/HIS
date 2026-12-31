// The catalogue edit form (POST /billing/catalogue-changes) as a pure reducer,
// and the request it sends.
//
// Each line is one op, and shows only that op's fields:
// - SERVICE_CREATE: code, name, category, department, doctor pricing;
// - SERVICE_UPDATE: the service (chosen from the catalogue, its code is then
//   fixed) and the same fields, filled in from the service when it is chosen;
// - SERVICE_DEACTIVATE: the service only;
// - PRICE_LIST_CREATE: code, name, payer type (a panel type: Cash already
//   exists) and "use cash prices when this panel has none";
// - PRICE_LIST_DEACTIVATE: the panel only.
// Changing a line's op keeps only the values the new op also takes. As in the
// propose form, any edit clears the server's check, so Submit is only ever
// offered for exactly what was checked.
import { MAX_FORM_LINES } from "@his/shared/billing-limits";
import { CATALOGUE_OPS, catalogueChangeRequest } from "@his/shared/contracts/billing";

export const HEADER_FIELDS = Object.freeze(["note"]);
/** A line's fields, in screen order; the names the server's LineErrors use. */
export const LINE_FIELDS = Object.freeze(["op", "code", "name", "category", "departmentCode", "doctorPricing", "payerType", "fallbackToCash"]);

/** The values each op takes. "service" is the chosen service, "priceListCode" the chosen panel; both are sent as code. */
export const OP_FIELDS = Object.freeze({
  SERVICE_CREATE: Object.freeze(["code", "name", "category", "departmentCode", "doctorPricing"]),
  SERVICE_UPDATE: Object.freeze(["service", "name", "category", "departmentCode", "doctorPricing"]),
  SERVICE_DEACTIVATE: Object.freeze(["service"]),
  PRICE_LIST_CREATE: Object.freeze(["code", "name", "payerType", "fallbackToCash"]),
  PRICE_LIST_DEACTIVATE: Object.freeze(["priceListCode"]),
});

const BLANK = Object.freeze({
  code: "",
  service: null,
  priceListCode: "",
  name: "",
  category: "",
  departmentCode: "",
  doctorPricing: false,
  payerType: "",
  fallbackToCash: false,
});
const TEXT = new Set(["code", "name", "category", "departmentCode", "payerType", "priceListCode"]);
const FLAGS = new Set(["doctorPricing", "fallbackToCash"]);

const freeze = Object.freeze;
const opOf = (op) => (CATALOGUE_OPS.includes(op) ? op : "SERVICE_CREATE");

/** A service as the form keeps it ({ id, code, name, category, department, doctorPricing, active }). */
function serviceOf(s) {
  if (!s) return null;
  return freeze({
    id: s.id,
    code: s.code,
    name: s.name,
    category: s.category ?? "",
    department: s.department ? freeze({ id: s.department.id, code: s.department.code, name: s.department.name }) : null,
    doctorPricing: s.doctorPricing === true,
    active: s.active !== false,
  });
}

/** The editable values of a service, as an update line starts with them. */
function valuesOfService(s) {
  return { name: s.name, category: s.category, departmentCode: s.department?.code ?? "", doctorPricing: s.doctorPricing };
}

/** Line `id` doing `op`, with the given values for the fields `op` takes (others blank). */
function line(id, op, values = {}) {
  const o = opOf(op);
  const out = { id, op: o, ...BLANK };
  for (const f of OP_FIELDS[o]) if (values[f] !== undefined) out[f] = values[f];
  if (out.service) out.service = serviceOf(out.service);
  return freeze(out);
}

function linesFrom(values) {
  const list = (values.length > 0 ? values : [{}]).slice(0, MAX_FORM_LINES).map((v, i) => {
    // An update line opened for a service starts with the service's values.
    const filled = v.op === "SERVICE_UPDATE" && v.service ? { ...valuesOfService(serviceOf(v.service)), ...v } : v;
    return line(i + 1, v.op, filled);
  });
  return { lines: freeze(list), nextId: list.length + 1 };
}

/** A new form with `lines` (prefilled values: { op, service?, priceListCode?, ... }) or one blank line doing `op`. */
export function initCatalogue({ op = "SERVICE_CREATE", lines = [] } = {}) {
  return freeze({
    header: freeze({ note: "" }),
    ...linesFrom(lines.length > 0 ? lines : [{ op }]),
    check: null,
    serverFields: freeze([]),
  });
}

function edited(state, patch) {
  return freeze({ ...state, ...patch, check: null, serverFields: freeze([]) });
}

function editLine(state, id, fn) {
  return edited(state, { lines: freeze(state.lines.map((l) => (l.id === id ? freeze({ ...l, ...fn(l) }) : l))) });
}

/**
 * Actions: { type: "note", value }, { type: "add" }, { type: "remove", id },
 * { type: "op", id, op }, { type: "edit", id, field, value },
 * { type: "service", id, service }, { type: "prefill", lines },
 * { type: "checked", key, result }, { type: "serverFields", errors }.
 * Every edit clears the check and the server's field errors; "checked" is
 * kept only when `key` is the current request's (requestKey).
 */
export function catalogueReducer(state, action) {
  switch (action.type) {
    case "note":
      return edited(state, { header: freeze({ note: String(action.value ?? "") }) });
    case "add": {
      if (state.lines.length >= MAX_FORM_LINES) return state;
      // The next line usually does the same thing: start it with the same op.
      const added = line(state.nextId, state.lines.at(-1)?.op ?? "SERVICE_CREATE");
      return edited(state, { lines: freeze([...state.lines, added]), nextId: state.nextId + 1 });
    }
    case "remove":
      if (state.lines.length <= 1) return state;
      return edited(state, { lines: freeze(state.lines.filter((l) => l.id !== action.id)) });
    case "op": {
      if (!CATALOGUE_OPS.includes(action.op)) return state;
      return editLine(state, action.id, (l) => {
        if (l.op === action.op) return {};
        const kept = Object.fromEntries(OP_FIELDS[action.op].filter((f) => OP_FIELDS[l.op].includes(f)).map((f) => [f, l[f]]));
        return line(l.id, action.op, kept);
      });
    }
    case "edit":
      return editLine(state, action.id, (l) => {
        if (!OP_FIELDS[l.op].includes(action.field)) return {};
        if (FLAGS.has(action.field)) return { [action.field]: action.value === true };
        if (TEXT.has(action.field)) return { [action.field]: String(action.value ?? "") };
        return {};
      });
    case "service":
      return editLine(state, action.id, (l) => {
        if (!OP_FIELDS[l.op].includes("service")) return {};
        const service = serviceOf(action.service);
        if (!service) return { service: null };
        // An update starts from the service as it is.
        return l.op === "SERVICE_UPDATE" ? { service, ...valuesOfService(service) } : { service };
      });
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

/** The line as the API takes it (catalogueLineInput), before parsing. */
function lineBody(l) {
  switch (l.op) {
    case "SERVICE_CREATE":
    case "SERVICE_UPDATE":
      return {
        op: l.op,
        code: l.op === "SERVICE_UPDATE" ? (l.service?.code ?? "") : l.code,
        name: l.name,
        category: l.category,
        departmentCode: l.departmentCode === "" ? null : l.departmentCode,
        doctorPricing: l.doctorPricing,
      };
    case "SERVICE_DEACTIVATE":
      return { op: l.op, code: l.service?.code ?? "" };
    case "PRICE_LIST_CREATE":
      return { op: l.op, code: l.code, name: l.name, payerType: l.payerType, fallbackToCash: l.fallbackToCash };
    default:
      return { op: l.op, code: l.priceListCode };
  }
}

function issueOf(issue) {
  const [first, index, field] = issue.path;
  if (first === "lines" && Number.isInteger(index)) return { line: index + 1, field: LINE_FIELDS.includes(field) ? field : "code", message: issue.message };
  if (first === "lines") return { line: 1, field: "op", message: issue.message };
  return { line: null, field: "note", message: issue.message };
}

/**
 * The request body (catalogueChangeRequest, parsed as the API parses it) and
 * the form's own errors: { ok, body, errors: [{ line | null, field, message }] },
 * at most one error per field.
 */
export function buildCatalogueRequest(state) {
  const errors = [];
  state.lines.forEach((l, i) => {
    if (OP_FIELDS[l.op].includes("service") && !l.service) errors.push({ line: i + 1, field: "code", message: "Choose a service from the list" });
    if (l.op === "PRICE_LIST_DEACTIVATE" && l.priceListCode === "") errors.push({ line: i + 1, field: "code", message: "Choose the panel" });
  });
  const note = state.header.note.trim() === "" ? null : state.header.note;
  const draft = { note, lines: state.lines.map(lineBody) };
  const parsed = catalogueChangeRequest.safeParse(draft);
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
  const built = buildCatalogueRequest(state);
  return built.ok ? JSON.stringify(built.body) : null;
}

/** Submit is allowed: the last check was of exactly these inputs and found nothing wrong. */
export function isCleanCheck(state) {
  return state.check !== null && state.check.result?.ok === true && state.check.key === requestKey(state);
}

/** The form field name of an error, for focus: "note", or "lines.<index>.<field>". */
export function fieldName(error) {
  return error.line === null ? error.field : `lines.${error.line - 1}.${error.field}`;
}

/** The first error in screen order (the note, then each line's fields), or null. */
export function firstError(errors) {
  const line = (e) => (e.line === null ? 0 : e.line);
  const field = (e) => Math.max(0, LINE_FIELDS.indexOf(e.field));
  return [...errors].sort((a, b) => line(a) - line(b) || field(a) - field(b))[0] ?? null;
}

/** The ids of the services the lines name (their prices are read again after a submit). */
export function serviceIdsOf(state) {
  return state.lines.map((l) => l.service?.id).filter(Boolean);
}

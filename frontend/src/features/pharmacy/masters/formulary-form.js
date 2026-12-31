// What the formulary's forms send, built from what the screen holds. Pure. The server checks every
// field again (and a refusal names the field), so nothing here guesses a price, a status or an id:
// only what the person typed or chose goes into the change.
import { DOSE_UNITS, DRUG_FORMS, DRUG_SCHEDULES, ROUTES } from "@his/shared/prescription-rules";

export { DOSE_UNITS, DRUG_FORMS, DRUG_SCHEDULES, ROUTES };

const title = (v) => v.charAt(0) + v.slice(1).toLowerCase();
const UNIT_WORDS = Object.freeze({ MG: "mg", MCG: "mcg", G: "g", ML: "ml" });
export const optionsOf = (list, words = {}) => list.map((v) => ({ value: v, label: words[v] ?? title(v) }));
export const FORM_OPTIONS = optionsOf(DRUG_FORMS);
export const ROUTE_OPTIONS = optionsOf(ROUTES, { IV: "IV", IM: "IM", SC: "SC" });
export const UNIT_OPTIONS = optionsOf(DOSE_UNITS, UNIT_WORDS);
export const SCHEDULE_OPTIONS = DRUG_SCHEDULES.map((v) => ({ value: v, label: v === "NONE" ? "None" : v === "NDPS" ? "NDPS" : `Schedule ${v}` }));
export const routeWords = (v) => ROUTE_OPTIONS.find((o) => o.value === v)?.label ?? "Unknown";
export const unitWords = (v) => UNIT_OPTIONS.find((o) => o.value === v)?.label ?? "Unknown";
export const formWords = (v) => FORM_OPTIONS.find((o) => o.value === v)?.label ?? "Unknown";
export const scheduleLabel = (v) => SCHEDULE_OPTIONS.find((o) => o.value === v)?.label ?? "Unknown";

// Item kinds (slice 22): the stock item master also holds consumables and implants (no generic, no dose fields).
export const ITEM_KINDS = Object.freeze(["DRUG", "CONSUMABLE", "IMPLANT"]);
export const KIND_WORDS = Object.freeze({ DRUG: "Drug", CONSUMABLE: "Consumable", IMPLANT: "Implant" });
export const KIND_OPTIONS = ITEM_KINDS.map((v) => ({ value: v, label: KIND_WORDS[v] }));
export const kindWords = (v) => KIND_WORDS[v] ?? KIND_WORDS.DRUG;
/** A consumable or an implant (an item without a kind is a drug). */
export const isStockOnly = (item) => item?.kind === "CONSUMABLE" || item?.kind === "IMPLANT";
/** The name a list or heading shows: a drug is "<generic> <strength>"; a consumable or implant is its own name. */
export function itemTitle(item) {
  if (!item) return "";
  if (isStockOnly(item)) return String(item.name ?? item.brandName ?? item.code ?? "");
  return `${item.genericName} ${item.strength}`;
}

/** Allergy terms typed as words separated by commas or new lines: tidied, lower case, each once. */
export function parseTerms(text) {
  const seen = new Set();
  const out = [];
  for (const raw of String(text ?? "").split(/[,\n]+/)) {
    const t = raw.trim().replace(/\s+/g, " ").toLowerCase();
    if (t !== "" && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}
export const termsText = (terms) => (terms ?? []).join(", ");

const orNull = (s) => {
  const t = String(s ?? "").trim();
  return t === "" ? null : t;
};

export const genericCreate = (f) => ({
  op: "GENERIC_CREATE",
  name: f.name.trim(),
  allergyTerms: parseTerms(f.terms),
  ...(f.highAlert === true ? { highAlert: true } : {}),
  // Slice 29: essential goes only when it is turned on (false is what a request without it means).
  ...(f.essential === true ? { essential: true } : {}),
});
// highAlert goes only when it is turned on (a create) or changed (an update); left out, a request means the setting is as it is (false for a new generic).
export const genericUpdate = (generic, f) => ({
  op: "GENERIC_UPDATE",
  genericId: generic.id,
  allergyTerms: parseTerms(f.terms),
  active: f.active,
  ...((f.highAlert === true) !== (generic.highAlert === true) ? { highAlert: f.highAlert === true } : {}),
  // essential goes only when it is changed (left out, the setting is as it is).
  ...((f.essential === true) !== (generic.essential === true) ? { essential: f.essential === true } : {}),
});

/**
 * ITEM_CREATE: an existing generic (f.generic) or a new one (f.newName and f.terms), never both. A consumable or an implant
 * is STOCK_ITEM_CREATE { kind, code, name, unitWord }: no generic, no dose fields; the server derives serial tracking from the kind.
 */
export function itemCreate(f) {
  if (isStockOnly(f)) return { op: "STOCK_ITEM_CREATE", kind: f.kind, code: f.code.trim(), name: String(f.brandName ?? "").trim(), unitWord: String(f.unitWord ?? "").trim() };
  return {
    op: "ITEM_CREATE",
    code: f.code.trim(),
    genericId: f.mode === "existing" ? (f.generic?.id ?? null) : null,
    newGeneric: f.mode === "new" ? { name: f.newName.trim(), allergyTerms: parseTerms(f.terms), ...(f.highAlert === true ? { highAlert: true } : {}) } : null,
    form: f.form,
    strength: f.strength.trim(),
    doseUnit: f.doseUnit,
    brandName: orNull(f.brandName),
    defaultRoute: f.defaultRoute,
    schedule: f.schedule,
    inFormulary: f.inFormulary,
  };
}
export const itemUpdate = (item, f) =>
  isStockOnly(item)
    ? { op: "STOCK_ITEM_UPDATE", itemId: item.id, name: String(f.brandName ?? "").trim(), active: f.active }
    : {
        op: "ITEM_UPDATE",
        itemId: item.id,
        brandName: orNull(f.brandName),
        defaultRoute: f.defaultRoute,
        schedule: f.schedule,
        inFormulary: f.inFormulary,
        active: f.active,
      };
export const vendorCreate = (f) => ({ op: "VENDOR_CREATE", name: f.name.trim(), gstin: orNull(f.gstin) });
export const vendorUpdate = (vendor, active) => ({ op: "VENDOR_UPDATE", vendorId: vendor.id, active });

// ---- Dose rules: the form holds the whole current set; what is sent is what differs from it.
/** A form row from a rule of the current set. */
export const ruleRow = (r) => ({ ...r, removed: false, isNew: false });
/** An empty row for a new rule. */
export const newRuleRow = (generic) => ({ genericId: generic.id, genericName: generic.name, route: "ORAL", doseUnit: "MG", minSingle: "", maxSingle: "", maxDaily: "", removed: false, isNew: true });
export const ruleKey = (r) => `${r.genericId}|${r.route}|${r.doseUnit}`;

const same = (a, b) => a.minSingle.trim() === b.minSingle && a.maxSingle.trim() === b.maxSingle && a.maxDaily.trim() === b.maxDaily;

/**
 * The request's `changes`: SET for a new or edited rule, REMOVE for a rule taken out, nothing for a rule left
 * alone. `current` is the current set's rules. A new row whose key is already in the set replaces it (SET).
 */
export function doseChanges(current, rows) {
  const had = new Map(current.map((r) => [ruleKey(r), r]));
  const out = [];
  const kept = new Set();
  for (const r of rows) {
    const key = ruleKey(r);
    if (r.isNew && r.removed) continue;
    kept.add(key);
    const old = had.get(key);
    if (r.removed) {
      if (old) out.push({ op: "REMOVE", genericId: r.genericId, route: r.route, doseUnit: r.doseUnit });
    } else if (!old || !same(r, old)) {
      out.push({ op: "SET", genericId: r.genericId, route: r.route, doseUnit: r.doseUnit, minSingle: r.minSingle.trim(), maxSingle: r.maxSingle.trim(), maxDaily: r.maxDaily.trim() });
    }
  }
  // A rule edited into another key leaves its old key behind: that one is removed.
  for (const [key, old] of had) {
    if (!kept.has(key) && !out.some((c) => c.op === "REMOVE" && ruleKey(c) === key)) out.push({ op: "REMOVE", genericId: old.genericId, route: old.route, doseUnit: old.doseUnit });
  }
  return out;
}

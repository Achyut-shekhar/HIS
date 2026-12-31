// The pharmacy.formulary_change approval kind (slice 13, M1, M3, M5). One request is one op on the formulary: a generic, an
// item, the dose rules or a vendor. The subject is a master_change row holding { note, change } as the contract validated it.
//   propose: prepareFormularyChange checks the change against the formulary as it is now (422 rule_violated, 404, 409);
//   describe: the change with the current "before" values and whether it went stale (shown in the Review screen);
//   apply: runs in the approver's transaction holding the pharmacy.master lock; a stale or taken-meanwhile change is 409
//          master_changed, code_in_use or generic_has_active_items and the decision rolls back with it.
// Dose rules are one global versioned set: approval writes the next version (APPROVED, naming the request, HIS20) from the
// base version's rules and the changes (mergeDoseRules, the same merge the Review screen shows).
import {
  ERROR_TEXT,
  PHARMACY_FORMULARY_CHANGE,
  doseRuleKey,
  mergeDoseRules,
  validateDoseRules,
} from "@his/shared/contracts/masters";
import { PROBLEM } from "@his/shared/problems";
import { conflictOf, findMasterChange, masterChanged, pendingExists, ruleViolated, safeSummary } from "#platform/masters/master-change.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import * as repo from "./masters.repo.js";

export const FORMULARY_LOCK = "pharmacy.master";
export { PHARMACY_FORMULARY_CHANGE };

const violation = (path, code, message = ERROR_TEXT[code] ?? code) => ({ path, code, message });
const codeInUse = (what) => new HttpProblem(409, PROBLEM.CODE_IN_USE, `${what} is already taken`);
// An update carries every changeable field, so a second waiting one would silently undo the first once both are approved.
const alreadyWaiting = () => conflictOf(PROBLEM.MASTER_CHANGED, "A change to this is already waiting for approval");
const NO_CHANGE = "Nothing is different from what is there now";

const sameTerms = (a, b) => a.length === b.length && a.every((t, i) => t === b[i]);

// ---- Propose and check

/** Checks `body` ({ note, change }) against the formulary as it is now. Returns { op, targetId, summary }; throws the problem. */
export async function prepareFormularyChange(tx, body) {
  const c = body.change;
  switch (c.op) {
    case "GENERIC_CREATE": {
      if (await repo.genericByName(tx, c.name)) throw codeInUse("This generic name");
      if (await pendingGenericName(tx, c.name)) throw codeInUse("This generic name (a request for it is waiting)");
      return { op: c.op, summary: safeSummary(`New generic ${c.name}`) };
    }
    case "GENERIC_UPDATE": {
      const g = await repo.genericById(tx, c.genericId);
      if (!g) throw problems.notFound();
      if (await pendingExists(tx, PHARMACY_FORMULARY_CHANGE, { op: c.op, targetId: g.id })) throw alreadyWaiting();
      if (sameTerms(g.allergyTerms, c.allergyTerms) && g.active === c.active && (c.highAlert ?? g.highAlert) === g.highAlert && (c.essential ?? g.essential) === g.essential) throw ruleViolated([violation("change", "no_change", NO_CHANGE)]);
      if (!c.active && g.active && g.activeItemCount > 0) {
        throw new HttpProblem(409, PROBLEM.GENERIC_HAS_ACTIVE_ITEMS, "This generic still has active items; deactivate them first", { activeItemCount: g.activeItemCount });
      }
      return { op: c.op, targetId: g.id, summary: safeSummary(`Change generic ${g.name}`) };
    }
    case "ITEM_CREATE": {
      if (await repo.itemByCode(tx, c.code)) throw codeInUse("This item code");
      if (await pendingItemCode(tx, c.code)) throw codeInUse("This item code (a request for it is waiting)");
      let genericName;
      if (c.genericId !== null) {
        const g = await repo.genericById(tx, c.genericId);
        if (!g) throw ruleViolated([violation("change.genericId", "unknown_generic", "Choose a generic from the list")]);
        if (!g.active) throw ruleViolated([violation("change.genericId", "generic_inactive", "This generic is inactive")]);
        genericName = g.name;
      } else {
        if (await repo.genericByName(tx, c.newGeneric.name)) throw ruleViolated([violation("change.newGeneric.name", "code_in_use", "A generic with this name exists: choose it instead")]);
        genericName = c.newGeneric.name;
      }
      return { op: c.op, summary: safeSummary(`New medicine ${genericName} ${c.strength} ${c.form.toLowerCase()} (${c.code})`) };
    }
    case "STOCK_ITEM_CREATE": {
      if (await repo.itemByCode(tx, c.code)) throw codeInUse("This item code");
      if (await pendingItemCode(tx, c.code)) throw codeInUse("This item code (a request for it is waiting)");
      return { op: c.op, summary: safeSummary(`New ${c.kind.toLowerCase()} ${c.name} (${c.code})`) };
    }
    case "STOCK_ITEM_UPDATE": {
      const i = await repo.itemById(tx, c.itemId);
      if (!i || i.kind === "DRUG") throw problems.notFound(); // a drug changes through ITEM_UPDATE
      if (i.brandName === c.name && i.active === c.active) throw ruleViolated([violation("change", "no_change", NO_CHANGE)]);
      if (await pendingExists(tx, PHARMACY_FORMULARY_CHANGE, { op: c.op, targetId: i.id })) throw alreadyWaiting();
      return { op: c.op, targetId: i.id, summary: safeSummary(`Change ${i.kind.toLowerCase()} ${i.code}`) };
    }
    case "ITEM_UPDATE": {
      const i = await repo.itemById(tx, c.itemId);
      if (!i || i.kind !== "DRUG") throw problems.notFound(); // a consumable or an implant changes through STOCK_ITEM_UPDATE
      if (i.brandName === c.brandName && i.defaultRoute === c.defaultRoute && i.schedule === c.schedule && i.inFormulary === c.inFormulary && i.active === c.active) {
        throw ruleViolated([violation("change", "no_change", NO_CHANGE)]);
      }
      if (await pendingExists(tx, PHARMACY_FORMULARY_CHANGE, { op: c.op, targetId: i.id })) throw alreadyWaiting();
      if (c.active && !i.active && !(await repo.genericById(tx, i.genericId)).active) {
        throw ruleViolated([violation("change.active", "generic_inactive", "This generic is inactive")]);
      }
      return { op: c.op, targetId: i.id, summary: safeSummary(`Change medicine ${i.code}`) };
    }
    case "DOSE_RULES": {
      const newest = await repo.newestRuleSet(tx);
      if (!newest || newest.version !== c.baseVersion) throw masterChanged("The dose rules have a newer version; reload them and propose again");
      const { errors } = await mergeAgainst(tx, newest, c.changes);
      if (errors.length > 0) throw ruleViolated(errors);
      return {
        op: c.op,
        summary: safeSummary(c.changes.length === 0 ? `Dose rules: approve version ${newest.version} as it is` : `Dose rules: ${c.changes.length} change${c.changes.length === 1 ? "" : "s"} to version ${newest.version}`),
      };
    }
    case "VENDOR_CREATE": {
      if (await repo.vendorByName(tx, c.name)) throw codeInUse("This vendor name");
      if (await pendingVendorName(tx, c.name)) throw codeInUse("This vendor name (a request for it is waiting)");
      return { op: c.op, summary: safeSummary(`New vendor ${c.name}`) };
    }
    case "VENDOR_UPDATE": {
      const v = await repo.vendorById(tx, c.vendorId);
      if (!v) throw problems.notFound();
      if (v.active === c.active) throw ruleViolated([violation("change", "no_change", NO_CHANGE)]);
      if (await pendingExists(tx, PHARMACY_FORMULARY_CHANGE, { op: c.op, targetId: v.id })) throw alreadyWaiting();
      return { op: c.op, targetId: v.id, summary: safeSummary(`${c.active ? "Reactivate" : "Deactivate"} vendor ${v.name}`) };
    }
    default:
      throw new Error("pharmacy.formulary_change: unknown op"); // the contract refuses it first
  }
}

const pendingGenericName = async (db, name) => {
  const [row] = await db.$queryRaw`
    SELECT 1 AS ok FROM approval_request r JOIN master_change c ON c.id = r.subject_id
     WHERE r.kind = ${PHARMACY_FORMULARY_CHANGE} AND r.status = 'PENDING' AND c.op = 'GENERIC_CREATE' AND lower(c.payload->'change'->>'name') = lower(${name}) LIMIT 1`;
  return row !== undefined;
};
const pendingItemCode = async (db, code) => {
  const [row] = await db.$queryRaw`
    SELECT 1 AS ok FROM approval_request r JOIN master_change c ON c.id = r.subject_id
     WHERE r.kind = ${PHARMACY_FORMULARY_CHANGE} AND r.status = 'PENDING' AND c.op IN ('ITEM_CREATE', 'STOCK_ITEM_CREATE') AND c.payload->'change'->>'code' = ${code} LIMIT 1`;
  return row !== undefined;
};
const pendingVendorName = async (db, name) => {
  const [row] = await db.$queryRaw`
    SELECT 1 AS ok FROM approval_request r JOIN master_change c ON c.id = r.subject_id
     WHERE r.kind = ${PHARMACY_FORMULARY_CHANGE} AND r.status = 'PENDING' AND c.op = 'VENDOR_CREATE' AND lower(c.payload->'change'->>'name') = lower(${name}) LIMIT 1`;
  return row !== undefined;
};

/**
 * Merges `changes` into the rules of `set` and checks the result: { rules, errors: [{ path, code, message }] }. A SET of an
 * unknown or inactive generic is `changes[i].genericId` / unknown_generic. Violations of the merged set are mapped back to the
 * change that wrote the rule (`changes[i].field`) when there is one.
 */
async function mergeAgainst(db, set, changes) {
  const base = await repo.rulesOfSet(db, set.id);
  const { rules, errors: raw } = mergeDoseRules(base, changes);
  const errors = [];
  const setIds = [...new Set(changes.filter((x) => x.op === "SET").map((x) => x.genericId))];
  const known = await repo.activeGenericIds(db, setIds);
  changes.forEach((x, i) => {
    if (x.op === "SET" && !known.has(x.genericId)) errors.push(violation(`changes[${i}].genericId`, "unknown_generic"));
  });
  const writtenBy = new Map();
  changes.forEach((x, i) => {
    if (x.op === "SET") writtenBy.set(doseRuleKey(x), i);
  });
  for (const e of raw) {
    const m = /^rules\[(\d+)\]\.(\w+)$/.exec(e.path);
    const i = m ? writtenBy.get(doseRuleKey(rules[Number(m[1])])) : undefined;
    errors.push(violation(i === undefined ? e.path : `changes[${i}].${m[2]}`, e.code));
  }
  return { rules, errors };
}

// ---- The request as the approver sees it

/** The current values behind a request: { subject: { label, code }, stale, existsNow, before }. */
export async function assessFormularyChange(db, change) {
  const c = change.payload.change;
  switch (c.op) {
    case "GENERIC_CREATE":
      return { subject: { label: c.name, code: null }, stale: false, existsNow: (await repo.genericByName(db, c.name)) !== null, before: null };
    case "GENERIC_UPDATE": {
      const g = await repo.genericById(db, c.genericId);
      return {
        subject: { label: g.name, code: null },
        stale: !c.active && g.active && g.activeItemCount > 0,
        existsNow: false,
        before: { name: g.name, allergyTerms: g.allergyTerms, active: g.active, highAlert: g.highAlert, essential: g.essential },
      };
    }
    case "ITEM_CREATE": {
      let label = c.newGeneric?.name ?? null;
      let genericGone = false;
      if (c.genericId !== null) {
        const g = await repo.genericById(db, c.genericId);
        label = g.name;
        genericGone = !g.active;
      }
      const taken = (await repo.itemByCode(db, c.code)) !== null || (c.newGeneric !== null && (await repo.genericByName(db, c.newGeneric.name)) !== null);
      return { subject: { label: `${label} ${c.strength} ${c.form.toLowerCase()}`, code: c.code }, stale: genericGone, existsNow: taken, before: null, genericName: label };
    }
    case "STOCK_ITEM_CREATE": {
      const taken = (await repo.itemByCode(db, c.code)) !== null;
      return { subject: { label: c.name, code: c.code }, stale: false, existsNow: taken, before: null };
    }
    case "STOCK_ITEM_UPDATE": {
      const i = await repo.itemById(db, c.itemId);
      return {
        subject: { label: i.brandName, code: i.code },
        stale: false,
        existsNow: false,
        before: { code: i.code, kind: i.kind, name: i.brandName, unitWord: i.unitWord, active: i.active },
      };
    }
    case "ITEM_UPDATE": {
      const i = await repo.itemById(db, c.itemId);
      return {
        subject: { label: `${i.genericName} ${i.strength} ${i.form.toLowerCase()}`, code: i.code },
        stale: false,
        existsNow: false,
        before: { code: i.code, genericName: i.genericName, brandName: i.brandName, defaultRoute: i.defaultRoute, schedule: i.schedule, inFormulary: i.inFormulary, active: i.active },
      };
    }
    case "DOSE_RULES": {
      const newest = await repo.newestRuleSet(db);
      const base = newest && newest.version === c.baseVersion ? newest : await repo.ruleSetByVersion(db, c.baseVersion);
      return {
        subject: { label: "Dose rules", code: null },
        stale: !newest || newest.version !== c.baseVersion,
        existsNow: false,
        before: base ? { version: base.version, status: base.status, rules: await repo.rulesOfSet(db, base.id) } : null,
      };
    }
    case "VENDOR_CREATE":
      return { subject: { label: c.name, code: null }, stale: false, existsNow: (await repo.vendorByName(db, c.name)) !== null, before: null };
    case "VENDOR_UPDATE": {
      const v = await repo.vendorById(db, c.vendorId);
      return { subject: { label: v.name, code: null }, stale: false, existsNow: false, before: { name: v.name, active: v.active } };
    }
    default:
      throw new Error("pharmacy.formulary_change: unknown op");
  }
}

async function loadChange(db, id) {
  const change = await findMasterChange(db, id);
  if (!change || change.kind !== PHARMACY_FORMULARY_CHANGE) throw new Error("pharmacy.formulary_change: no such change"); // rows are never deleted: a bug
  return change;
}

const payload = async (db, id) => (await loadChange(db, id)).payload;

async function describe(db, request) {
  const change = await loadChange(db, request.subjectId);
  const view = await assessFormularyChange(db, change);
  // Once decided, the values are those after the change: nothing is stale then.
  const pending = request.status === "PENDING";
  return { op: change.op, note: change.payload.note ?? null, change: change.payload.change, ...view, stale: pending && view.stale, existsNow: pending && view.existsNow };
}

async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) {
    const view = await assessFormularyChange(db, await loadChange(db, r.subjectId));
    out.set(r.id, { blockedBy: view.stale || view.existsNow ? PROBLEM.MASTER_CHANGED : null });
  }
  return out;
}

// ---- Apply (the approver's transaction, holding the pharmacy.master lock)
async function apply(tx, request, { today }) {
  const change = await loadChange(tx, request.subjectId);
  const c = change.payload.change;
  const note = change.payload.note ?? null;
  switch (c.op) {
    case "GENERIC_CREATE": {
      if (await repo.genericByName(tx, c.name)) throw codeInUse("This generic name");
      return { op: c.op, genericId: await repo.insertGeneric(tx, c) };
    }
    case "GENERIC_UPDATE": {
      const g = await repo.lockGeneric(tx, c.genericId);
      if (!g) throw new Error("pharmacy.formulary_change: a generic cannot be read"); // never deleted: a bug
      if (!c.active && g.active && (await repo.activeItemCount(tx, g.id)) > 0) {
        throw new HttpProblem(409, PROBLEM.GENERIC_HAS_ACTIVE_ITEMS, "This generic still has active items; reject this request and deactivate them first");
      }
      await repo.updateGeneric(tx, { id: g.id, allergyTerms: c.allergyTerms, active: c.active, highAlert: c.highAlert ?? null, essential: c.essential ?? null }); // a request from before slice 20 or 29 has no highAlert or essential: unchanged
      return { op: c.op, genericId: g.id };
    }
    case "ITEM_CREATE": {
      if (await repo.itemByCode(tx, c.code)) throw codeInUse("This item code");
      let genericId = c.genericId;
      if (c.newGeneric) {
        if (await repo.genericByName(tx, c.newGeneric.name)) throw codeInUse("This generic name");
        genericId = await repo.insertGeneric(tx, c.newGeneric);
      } else {
        const g = await repo.lockGeneric(tx, genericId);
        if (!g || !g.active) throw masterChanged("The generic of this medicine is inactive now; reject this request and propose it again");
      }
      return { op: c.op, itemId: await repo.insertItem(tx, { ...c, genericId }), genericId };
    }
    case "STOCK_ITEM_CREATE": {
      if (await repo.itemByCode(tx, c.code)) throw codeInUse("This item code");
      return { op: c.op, itemId: await repo.insertStockItem(tx, c) };
    }
    case "STOCK_ITEM_UPDATE": {
      const item = await repo.lockItem(tx, c.itemId);
      if (!item || item.kind === "DRUG") throw new Error("pharmacy.formulary_change: a consumable or implant cannot be read"); // never deleted, kind never changes: a bug
      await repo.updateStockItem(tx, c);
      return { op: c.op, itemId: c.itemId };
    }
    case "ITEM_UPDATE": {
      const item = await repo.lockItem(tx, c.itemId);
      if (!item || item.kind !== "DRUG") throw new Error("pharmacy.formulary_change: an item cannot be read"); // never deleted, kind never changes: a bug
      if (c.active && !item.active) {
        const g = await repo.lockGeneric(tx, item.genericId);
        if (!g.active) throw masterChanged("The generic of this medicine is inactive now; reject this request and propose it again");
      }
      await repo.updateItem(tx, c);
      return { op: c.op, itemId: c.itemId };
    }
    case "DOSE_RULES": {
      const newest = await repo.newestRuleSet(tx);
      if (!newest || newest.version !== c.baseVersion) throw masterChanged("The dose rules have a newer version than the one this was proposed against; reject this request and propose again");
      const { rules, errors } = await mergeAgainst(tx, newest, c.changes);
      if (errors.length > 0) throw ruleViolated(errors);
      // The merged set is checked once more as a whole (the database cannot see inside a set).
      if (validateDoseRules(rules).length > 0) throw new Error("pharmacy.formulary_change: the merged dose rules are invalid"); // checked just above: a bug
      const setId = await repo.insertApprovedRuleSet(tx, {
        version: newest.version + 1,
        effectiveFrom: today,
        note: note === null ? "Approved" : note.slice(0, 500),
        approvalRequestId: request.id,
        rules,
      });
      return { op: c.op, ruleSetId: setId, version: newest.version + 1, rules: rules.length };
    }
    case "VENDOR_CREATE": {
      if (await repo.vendorByName(tx, c.name)) throw codeInUse("This vendor name");
      return { op: c.op, vendorId: await repo.insertVendor(tx, c) };
    }
    case "VENDOR_UPDATE": {
      if (!(await repo.lockVendor(tx, c.vendorId))) throw new Error("pharmacy.formulary_change: a vendor cannot be read"); // never deleted: a bug
      await repo.updateVendor(tx, { id: c.vendorId, active: c.active });
      return { op: c.op, vendorId: c.vendorId };
    }
    default:
      throw new Error("pharmacy.formulary_change: unknown op");
  }
}

/** The kind createPharmacyModule registers. */
export const formularyChangeKind = Object.freeze({
  kind: PHARMACY_FORMULARY_CHANGE,
  title: "Formulary change",
  approvePermission: "pharmacy.master.approve",
  readPermission: "pharmacy.master.read",
  lockName: FORMULARY_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
});


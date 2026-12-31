// Evaluating the signals (slice 36, E1, E6): every enabled signal with the rule version in force, once, read only. A code with no definition is skipped and logged as "not registered"; a signal's items are
// checked (at most 50, ref and label bounded, a known link, no patient field passes through: only ref, label, owner id, since, link) and a signal whose output fails is skipped and logged (its code only),
// never written. An error a signal throws is NOT swallowed here: the caller decides (the digest job fails and is tried again; the "now" page logs it and shows the rest).
import { RED_FLAG_CODES, RED_FLAG_SIGNALS, RED_FLAG_LINK_KEYS, RED_FLAG_ITEM_LIMITS, compareSeverity, itemsProblem } from "@his/shared/red-flag-rules";
import { isDateOnly } from "@his/shared/dates";
import * as repo from "./rules.repo.js";
import { ownerOf } from "./owners.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isLinkKey = (k) => RED_FLAG_LINK_KEYS.includes(k);

/** Why a signal's output is refused, or null: { count, items } with a whole count and items that pass itemsProblem and carry a known link. */
export function outputProblem(out) {
  if (out === null || typeof out !== "object") return "NOT_AN_ANSWER";
  if (!Number.isSafeInteger(out.count) || out.count < 0) return "BAD_COUNT";
  const items = out.items ?? [];
  const p = itemsProblem(items);
  if (p !== null) return p;
  for (const it of items) {
    if (!isLinkKey(it.linkKey)) return "BAD_LINK";
    if (it.linkId !== null && it.linkId !== undefined && (typeof it.linkId !== "string" || !UUID.test(it.linkId))) return "BAD_LINK_ID";
    if (it.ownerStaffId !== null && it.ownerStaffId !== undefined && (typeof it.ownerStaffId !== "string" || !UUID.test(it.ownerStaffId))) return "BAD_OWNER";
    const since = it.since instanceof Date ? it.since.toISOString() : it.since;
    if (typeof since !== "string" || since.length < 10 || (since.length === 10 && !isDateOnly(since)) || since.length > 40) return "BAD_SINCE";
  }
  return null;
}

/** The items as stored and shown: only the seven fields, the item owner's name looked up, `since` as text. */
async function shapeItems(db, items) {
  const ids = [...new Set(items.map((i) => i.ownerStaffId).filter(Boolean))];
  const names = await repo.staffNames(db, ids);
  return items.map((i) => ({
    ref: i.ref,
    label: i.label,
    ownerStaffId: i.ownerStaffId ?? null,
    ownerName: i.ownerStaffId ? (names.get(i.ownerStaffId)?.fullName ?? null) : null,
    since: i.since instanceof Date ? i.since.toISOString() : i.since,
    linkKey: i.linkKey,
    linkId: i.linkId ?? null,
  }));
}

/**
 * Every enabled signal with a rule version in force at `at`: [{ code, label, severity, count, owner, rule: { id, version, validFrom }, items }] for those that fired (count > 0), sorted HIGH, MEDIUM, LOW then
 * by label. `registry` is the signals' Map; `today` the date the evaluation is for; `onError` "throw" (digest) or "skip" (the page). Returns { flags, notRegistered: [codes], refused: [codes], failed: [codes] }.
 */
export async function evaluateSignals({ db, registry, today, now, logger, onError = "throw" }) {
  const inForce = new Map((await repo.versionsInForce(db, now)).map((v) => [v.code, v]));
  const cache = new Map();
  const flags = [];
  const notRegistered = [];
  const refused = [];
  const failed = [];
  for (const code of RED_FLAG_CODES) {
    const rule = inForce.get(code);
    if (!rule || !rule.enabled) continue;
    const def = registry.get(code);
    if (!def) {
      notRegistered.push(code);
      logger?.warn({ signal: code }, "red-flag signal not registered: skipped");
      continue;
    }
    let out;
    try {
      out = await def.evaluate(db, { today, now, threshold: rule.threshold });
    } catch (err) {
      if (onError === "throw") throw err;
      failed.push(code);
      logger?.error({ signal: code, errorName: err?.name }, "red-flag signal failed: skipped");
      continue;
    }
    const problem = outputProblem(out);
    if (problem !== null) {
      refused.push(code);
      logger?.error({ signal: code, problem }, "red-flag signal output refused: skipped");
      continue;
    }
    if (out.count === 0) continue;
    const items = await shapeItems(db, out.items ?? []);
    flags.push({
      code,
      label: RED_FLAG_SIGNALS[code].label,
      severity: rule.severity,
      count: out.count,
      owner: await ownerOf(db, rule, now, cache),
      rule: { id: rule.id, version: rule.version, validFrom: new Date(rule.validFrom).toISOString() },
      items: items.slice(0, RED_FLAG_ITEM_LIMITS.itemsMax),
    });
  }
  flags.sort((a, b) => compareSeverity(a.severity, b.severity) || a.label.localeCompare(b.label));
  return { flags, notRegistered, refused, failed };
}

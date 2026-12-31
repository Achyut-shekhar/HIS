// The red-flag rules (slice 36, E4, E8): every signal with its current version and history, and a new dated version made by the medical superintendent. Versions are append-only (the database refuses any change,
// HIS44): a change is a new row valid from the moment it is made, and a digest keeps the id of the version it fired under, so an old digest stays reproducible.
import { RED_FLAG_CODES, RED_FLAG_SIGNALS, isRedFlagCode, sameRule, thresholdInRange } from "@his/shared/red-flag-rules";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { ownerOf } from "./owners.js";
import * as repo from "./rules.repo.js";

export const RULE_SCOPE = "mis.rule_version";
export const MANAGE = "mis.redflag.manage";

const iso = (d) => new Date(d).toISOString();
const person = (id, name) => (id ? { staffId: id, fullName: name ?? "Former staff member" } : null);

/** The staff id of the session; 403 no_staff_record when the login has none (a person makes a change, so it names them). */
export function ownStaffId(caller) {
  if (!caller.staffId) throw new HttpProblem(403, PROBLEM.NO_STAFF_RECORD, "This login is not linked to a staff record");
  return caller.staffId;
}

async function toVersion(db, row, at, cache) {
  return {
    id: row.id,
    code: row.code,
    version: row.version,
    threshold: row.threshold,
    severity: row.severity,
    owner: await ownerOf(db, row, at, cache),
    enabled: row.enabled,
    validFrom: iso(row.validFrom),
    reason: row.reason ?? null,
    createdBy: person(row.setById, row.setByName),
  };
}

/** GET /mis/red-flags/rules: one row per signal in catalogue order, with its history (newest first, the current one included). */
export async function listRules({ prisma, caller, now }) {
  const at = now();
  const rows = await repo.allVersions(prisma);
  const cache = new Map();
  const rules = [];
  for (const code of RED_FLAG_CODES) {
    const own = rows.filter((r) => r.code === code);
    if (own.length === 0) continue; // the platform seed makes version 1 of every signal; a database without it shows no row
    const history = [];
    for (const r of own) history.push(await toVersion(prisma, r, at, cache));
    const s = RED_FLAG_SIGNALS[code];
    // The version in force is the newest one valid by now (a version cannot be dated ahead for a person, so it is the first).
    const current = history.find((h) => new Date(h.validFrom).getTime() <= at.getTime()) ?? history[history.length - 1];
    rules.push({ code, label: s.label, module: s.module, thresholdUnit: s.thresholdUnit, min: s.min, max: s.max, defaultThreshold: s.defaultThreshold, linkKey: s.linkKey, current, history });
  }
  return { rules, youCan: { manage: caller.perms.has(MANAGE) } };
}

const refuse = (status, code, title, extra) => new HttpProblem(status, code, title, extra);

/**
 * POST /mis/red-flags/rules/:code/versions: a new version valid now. 404 redflag_signal_unknown; 409 redflag_rule_stale (`basedOnVersion` is no longer the newest: reload and decide again);
 * 422 redflag_threshold_out_of_range { min, max, unit }, redflag_owner_not_found, redflag_rule_unchanged. Two changes at once queue on the signal's lock: the second finds the first's version and is stale.
 */
export async function newVersion({ prisma, ctx, caller, idem, code, body, now }) {
  const staffId = ownStaffId(caller);
  if (!isRedFlagCode(code)) throw refuse(404, PROBLEM.REDFLAG_SIGNAL_UNKNOWN, "This red flag does not exist");
  const s = RED_FLAG_SIGNALS[code];
  const out = await withTx(prisma, ctx, (tx) =>
    idempotent(tx, idem, async () => {
      await repo.lockSignal(tx, code);
      const latest = await repo.latestVersion(tx, code);
      if (!latest) throw refuse(404, PROBLEM.REDFLAG_SIGNAL_UNKNOWN, "This red flag has no rule yet"); // the platform seed has not run
      if (latest.version !== body.basedOnVersion) throw refuse(409, PROBLEM.REDFLAG_RULE_STALE, "Someone changed this rule first: reload it and decide again");
      if (!thresholdInRange(code, body.threshold)) {
        throw refuse(422, PROBLEM.REDFLAG_THRESHOLD_OUT_OF_RANGE, "That number is outside the range this red flag allows", { min: s.min, max: s.max, unit: s.thresholdUnit });
      }
      const ownerFound = body.owner.kind === "ROLE" ? await repo.roleExists(tx, body.owner.roleCode) : await repo.staffIsCurrent(tx, body.owner.staffId);
      if (!ownerFound) throw refuse(422, PROBLEM.REDFLAG_OWNER_NOT_FOUND, "Choose a role that exists, or a member of staff who has not left");
      const was = { threshold: latest.threshold, severity: latest.severity, enabled: latest.enabled, owner: latest.ownerKind === "ROLE" ? { kind: "ROLE", roleCode: latest.ownerRoleCode } : { kind: "STAFF", staffId: latest.ownerStaffId } };
      if (sameRule(was, body)) throw refuse(422, PROBLEM.REDFLAG_RULE_UNCHANGED, "Nothing is different from the rule now in force");
      const id = await repo.insertVersion(tx, { code, version: latest.version + 1, threshold: body.threshold, severity: body.severity, owner: body.owner, enabled: body.enabled, validFrom: now(), reason: body.reason, setById: staffId });
      return { status: 201, resourceId: id };
    }),
  );
  const row = await repo.versionById(prisma, out.resourceId);
  return { replayed: out.replayed, status: out.status, version: await toVersion(prisma, row, now(), new Map()) };
}


/** GET /mis/red-flags/owner-options: the roles and the staff a rule's owner can be. */
export async function ownerOptions({ prisma }) {
  const [roles, staff] = await Promise.all([repo.allRoles(prisma), repo.ownerStaff(prisma)]);
  return { roles, staff };
}

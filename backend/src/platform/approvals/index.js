// Public API of the approvals engine (§3.2): a registry of kinds, the call a
// kind's maker service uses to ask for a decision, and the /approvals module.
//
//   const approvals = createApprovals();
//   approvals.registerKind({ kind: "billing.tariff_change", ... }); // when the app is built
//   ... approvals.module() last: it freezes the registry
//   // in a maker service, inside its own withTx:
//   const { id } = await approvals.requestApproval(tx, { kind, subjectId, summary });
//
// Each app (and each test context) builds its own instance; platform never
// imports a module, so modules register their kinds on the instance they are given.
import { checkKindDef } from "./approvals.policy.js";
import { decide, getSummary, requestApproval } from "./approvals.engine.js";
import { approvalsRoutes } from "./approvals.routes.js";

export function createApprovals() {
  const kinds = new Map();
  let frozen = false;
  const registry = Object.freeze({
    get: (kind) => (typeof kind === "string" ? (kinds.get(kind) ?? null) : null),
    list: () => [...kinds.values()],
  });

  return Object.freeze({
    /** Adds a kind (checked; see checkKindDef). Throws on a bad or duplicate kind, or once module() has been called. */
    registerKind(def) {
      if (frozen) throw new Error("registerKind: the approvals registry is frozen; register kinds before module()");
      const checked = checkKindDef(def);
      if (kinds.has(checked.kind)) throw new Error(`registerKind: ${checked.kind} is already registered`);
      kinds.set(checked.kind, checked);
    },
    /** Inside the maker's withTx: creates a PENDING request. Returns { id, payloadHash }. */
    requestApproval: (tx, args) => requestApproval(registry, tx, args),
    /** One request as an ApprovalSummary, for the requester or a reader (a maker's 201): getSummary(db, actor, id, { today }). */
    getSummary: (db, actor, id, opts) => getSummary(db, registry, actor, id, opts),
    /** Approve, reject or withdraw outside HTTP (the demo seed): decide({ prisma, actor, id, action, ... }). */
    decide: (args) => decide({ ...args, registry }),
    /** The /approvals module for createApp. Freezes the registry. */
    module() {
      frozen = true;
      return { path: "/approvals", router: (deps) => approvalsRoutes({ ...deps, registry }) };
    },
    /** The registered kinds (frozen definitions), for tests. */
    kinds: () => Object.freeze([...kinds.values()]),
  });
}

export { actorFromAuth, summaryText } from "./approvals.policy.js";
export { DECISIONS, payloadHashOf } from "./approvals.engine.js";

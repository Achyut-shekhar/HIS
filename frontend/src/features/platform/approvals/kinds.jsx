// The approval kinds the app knows, handed to the approvals screens by the app
// (app/approval-kinds.js): the platform never imports a hospital module. A
// kind is
//   { title, approvePermission, proposePermission, proposerHome,
//     Review (a lazy component: ({ request, detail }) => the kind's detail),
//     affectedKeys (query keys a decision may change), lineCodeWords,
//     outcomeWords (optional: { [problem code]: (problem) => ({ message,
//       offerReject }) }, a refused decision in the kind's own words),
//     Result and showsResult (optional, together: Result is a lazy
//       ({ result, detail, onDone }) => what an approval's result shows once,
//       such as a one-time password, for a result where showsResult(result)
//       is true; that result lives only in the decision mutation (gcTime 0)
//       and onDone resets it. Every other result is dropped at once.) }
import { createContext, useContext } from "react";
import { Outlet } from "react-router";

const ApprovalKindsContext = createContext(null);

const REQUIRED = ["title", "approvePermission", "proposePermission", "Review"];

/** Throws when `kinds` is not a { [kind]: definition } map the screens can use. */
export function checkKinds(kinds) {
  if (!kinds || typeof kinds !== "object") throw new TypeError("approval kinds: a { kind: definition } map");
  for (const [kind, def] of Object.entries(kinds)) {
    if (!/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/.test(kind)) throw new TypeError(`approval kinds: ${kind} is not a kind name`);
    for (const k of REQUIRED) if (!def?.[k]) throw new TypeError(`approval kinds: ${kind} has no ${k}`);
  }
  return kinds;
}

/** A layout route: the child screens read `kinds` with useApprovalKinds(). */
export function ApprovalKindsOutlet({ kinds }) {
  return (
    <ApprovalKindsContext.Provider value={kinds}>
      <Outlet />
    </ApprovalKindsContext.Provider>
  );
}

export function useApprovalKinds() {
  const kinds = useContext(ApprovalKindsContext);
  if (!kinds) throw new Error("useApprovalKinds must be used under ApprovalKindsOutlet");
  return kinds;
}

/** Whether the user (useAuth().can) may approve any of `kinds` (hospital-wide, as the server checks). */
export function mayApproveAny(can, kinds) {
  return Object.values(kinds).some((def) => can(def.approvePermission, { hospitalWide: true }));
}

/** Whether the user may propose any of `kinds` (hospital-wide). */
export function mayProposeAny(can, kinds) {
  return Object.values(kinds).some((def) => can(def.proposePermission, { hospitalWide: true }));
}

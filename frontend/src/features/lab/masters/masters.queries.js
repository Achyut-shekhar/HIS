// The lab test setup's server state (slice 13): every Laboratory service with its state, one test's
// definition, and the propose and check calls. Searches are POSTs. A change is a request a pathologist
// approves; nothing is written until then. Shapes: shared/src/contracts/masters.js.
import { skipToken, useQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { useCheckMasterChange, useProposeMasterChange } from "../../../shared/masters/masters.queries.js";
import { useSearchList } from "../../../shared/search-list.queries.js";
import { approvalKeys } from "../../platform/approvals/approvals.keys.js";
import { labKeys, labMutationKeys } from "../lab.keys.js";

const BASE = "/lab/masters";
const typed = (q) => {
  const t = String(q ?? "").trim().replace(/\s+/g, " ");
  return t.length >= 2 ? t : "";
};

/** POST /lab/masters/tests/search: pages of { tests, nextCursor }; `state` is "" for every state. */
export function useTestSetupList({ state = "", q = "", enabled = true } = {}) {
  const words = typed(q);
  return useSearchList({
    key: labKeys.testSetupList(state, words),
    path: `${BASE}/tests/search`,
    body: { ...(state ? { state } : {}), ...(words ? { q: words } : {}) },
    enabled,
    pollMs: 60_000,
  });
}

/** GET /lab/masters/tests/:serviceId -> { test, definition }. */
export function useTestSetup(serviceId, { enabled = true } = {}) {
  return useQuery({
    queryKey: labKeys.testSetup(serviceId),
    queryFn: enabled && serviceId ? ({ signal }) => api(`${BASE}/tests/${encodeURIComponent(serviceId)}`, { signal }) : skipToken,
    staleTime: 15_000,
  });
}

export const useCheckLabSetup = () => useCheckMasterChange(BASE, labMutationKeys.checkMasterChange);
/** Propose a lab setup change: mutate({ body, idempotencyKey }) -> { requestId, status }. */
export const useProposeLabSetup = () => useProposeMasterChange(BASE, labMutationKeys.proposeMasterChange, [[...labKeys.all, "masters"], approvalKeys.all]);

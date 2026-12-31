// The imaging study setup's server state (slice 13): every Radiology service with its state, one
// study's definition, and the propose and check calls. Searches are POSTs. A change is a request a
// radiologist approves; nothing is written until then. Shapes: shared/src/contracts/masters.js.
import { skipToken, useQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { useCheckMasterChange, useProposeMasterChange } from "../../../shared/masters/masters.queries.js";
import { useSearchList } from "../../../shared/search-list.queries.js";
import { approvalKeys } from "../../platform/approvals/approvals.keys.js";
import { radiologyKeys, radiologyMutationKeys } from "../radiology.keys.js";

const BASE = "/radiology/masters";
const typed = (q) => {
  const t = String(q ?? "").trim().replace(/\s+/g, " ");
  return t.length >= 2 ? t : "";
};

/** POST /radiology/masters/studies/search: pages of { studies, nextCursor }; `state` and `modality` are "" for all. */
export function useStudySetupList({ state = "", modality = "", q = "", enabled = true } = {}) {
  const words = typed(q);
  return useSearchList({
    key: radiologyKeys.studySetupList(state, modality, words),
    path: `${BASE}/studies/search`,
    body: { ...(state ? { state } : {}), ...(modality ? { modality } : {}), ...(words ? { q: words } : {}) },
    enabled,
    pollMs: 60_000,
  });
}

/** GET /radiology/masters/studies/:serviceId -> { study, definition }. */
export function useStudySetup(serviceId, { enabled = true } = {}) {
  return useQuery({
    queryKey: radiologyKeys.studySetup(serviceId),
    queryFn: enabled && serviceId ? ({ signal }) => api(`${BASE}/studies/${encodeURIComponent(serviceId)}`, { signal }) : skipToken,
    staleTime: 15_000,
  });
}

export const useCheckStudySetup = () => useCheckMasterChange(BASE, radiologyMutationKeys.checkMasterChange);
/** Propose a study setup change: mutate({ body, idempotencyKey }) -> { requestId, status }. */
export const useProposeStudySetup = () => useProposeMasterChange(BASE, radiologyMutationKeys.proposeMasterChange, [[...radiologyKeys.all, "masters"], approvalKeys.all]);

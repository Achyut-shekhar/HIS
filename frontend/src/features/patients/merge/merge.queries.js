// Patient merge (slice 15): the server state, all through TanStack Query. Shapes are in
// shared/src/contracts/patient-merge.js (its header comment).
//
// - The preview (POST /patients/merge-preview) is a search-like POST: ids in the body, never in an address.
// - Propose merge and Propose reversal are creating POSTs: they carry the attempt's Idempotency-Key and refuse to
//   send without one. Both answer { requestId, status: "PENDING" }; the records then read "A merge is waiting".
// - The history is a cursor-paged POST; one merge is GET /patients/merges/:id.
// Nothing here is persisted: the cache is in memory, and is cleared when the session ends.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { approvalKeys } from "../../platform/approvals/index.js";
import { patientKeys, patientMutationKeys } from "../patients.keys.js";

const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });

/** POST /patients/merge-preview: mutate({ survivorId, mergedId }) -> { preview }. */
export function usePreviewMerge() {
  return useMutation({
    mutationKey: patientMutationKeys.previewMerge,
    mutationFn: (body) => post("/patients/merge-preview", body),
  });
}

/** After a proposal: both records (the waiting notice), the history and the approvals lists are read again. */
function useAfterProposal() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: patientKeys.all }),
      queryClient.invalidateQueries({ queryKey: approvalKeys.all }),
    ]);
}

/** POST /patients/merges: mutate({ body, idempotencyKey }) -> { requestId, status: "PENDING" }. */
export function useProposeMerge() {
  const after = useAfterProposal();
  return useMutation({
    mutationKey: patientMutationKeys.proposeMerge,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post("/patients/merges", body, { idempotencyKey });
    },
    onSuccess: after,
  });
}

/** POST /patients/merges/:id/reversal: mutate({ body: { reason }, idempotencyKey }) -> { requestId, status: "PENDING" }. */
export function useProposeReversal(mergeId) {
  const after = useAfterProposal();
  return useMutation({
    mutationKey: patientMutationKeys.proposeReversal(mergeId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`/patients/merges/${encodeURIComponent(mergeId)}/reversal`, body, { idempotencyKey });
    },
    onSuccess: after,
  });
}

/** POST /patients/merges/search { status?, cursor? } -> { merges, nextCursor }, newest first. */
export function useMerges(filters, { enabled = true } = {}) {
  return useInfiniteQuery({
    queryKey: patientKeys.merges(filters),
    initialPageParam: null,
    queryFn: enabled ? ({ pageParam, signal }) => post("/patients/merges/search", pageParam ? { ...filters, cursor: pageParam } : filters, { signal }) : skipToken,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    refetchOnWindowFocus: false,
  });
}

/** GET /patients/merges/:id -> MergeDetail. */
export function useMerge(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: patientKeys.merge(id),
    queryFn: enabled ? ({ signal }) => api(`/patients/merges/${encodeURIComponent(id)}`, { signal }).then((r) => r.merge) : skipToken,
    refetchOnWindowFocus: false,
  });
}

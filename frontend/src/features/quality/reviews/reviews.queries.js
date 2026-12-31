// The Reviews page's server state (slice 25, E9), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/reviews.js. The addendum is a creating POST: it carries the attempt's Idempotency-Key. Every write reads the
// quality tree again. Opening a case writes an access record on the server, so a case is not read again on its own.
import { keepPreviousData, skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { qualityKeys } from "./reviews.keys.js";

const enc = encodeURIComponent;

function withQuery(path, params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") q.set(k, v);
  const text = q.toString();
  return text ? `${path}?${text}` : path;
}

function usePagedList(key, path, params) {
  return useInfiniteQuery({
    queryKey: key,
    initialPageParam: null,
    queryFn: ({ pageParam, signal }) => api(withQuery(path, { ...params, cursor: pageParam }), { signal }),
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });
}

/** GET /quality/reviews: pages of { now, today, tab, filter, departments, rows, nextCursor }. */
export function useReviews({ tab, filter, departmentId = null }) {
  return usePagedList(qualityKeys.list({ tab, filter, departmentId }), "/quality/reviews", { tab, filter, departmentId });
}

/** GET /quality/review-actions: pages of { now, today, rows, nextCursor }. */
export function useReviewActions({ filter, departmentId = null }) {
  return usePagedList(qualityKeys.actions({ filter, departmentId }), "/quality/review-actions", { filter, departmentId });
}

/** One case ({ review }). `id` must be a UUID. */
export function useReview(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: qualityKeys.review(id),
    queryFn: enabled ? ({ signal }) => api(`/quality/reviews/${enc(id)}`, { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/** GET /quality/review-owners: { staff: [{ staffId, fullName }] }, the staff an action can be given to. A failure leaves the form with the people already known. */
export function useReviewOwners() {
  return useQuery({
    queryKey: qualityKeys.owners,
    queryFn: ({ signal }) => api("/quality/review-owners", { signal }),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

function useWrite(mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => queryClient.invalidateQueries({ queryKey: qualityKeys.all }) });
}

/** mutate({ body: saveReviewDraftRequest }) -> { review }. A save replaces the whole draft. */
export const useSaveReviewDraft = (id) => useWrite(({ body }) => api(`/quality/reviews/${enc(id)}/draft`, { method: "PUT", body }));
/** mutate({ body: closeReviewRequest }) -> { review }. */
export const useCloseReview = (id) => useWrite(({ body }) => api(`/quality/reviews/${enc(id)}/close`, { method: "POST", body }));
/** mutate({ body: { version, text }, idempotencyKey }) -> 201 { review }. */
export const useAddReviewAddendum = (id) =>
  useWrite(({ body, idempotencyKey }) => {
    needsAttemptKey(idempotencyKey);
    return api(`/quality/reviews/${enc(id)}/addendum`, { method: "POST", body, idempotencyKey });
  });
/** mutate({ body: { version, note } }) -> { action }. For the action's owner. */
export const useActionDone = (actionId) => useWrite(({ body }) => api(`/quality/review-actions/${enc(actionId)}/done`, { method: "POST", body }));

// The approvals feature's server state, all through TanStack Query. Screens
// use these hooks and never call api() themselves.
//
// - Reads are useQuery (the inbox, one request) or useInfiniteQuery (my
//   requests, 50 a page).
// - A decision (approve, reject, withdraw) is a useMutation. It is never
//   retried on its own (the query client's default for every write): a repeat
//   is the user's choice, and the server answers it with a 409 that carries
//   the outcome. The one exception is withReauth: on reauth_required (kinds
//   that need a fresh password, such as platform.privileged_access) the
//   re-authentication dialog asks, and the same decision is sent once more.
// - A decision's result is kept only by its mutation (gcTime 0: gone once
//   the page resets it or unmounts): the approver of a privileged password
//   reset gets the one-time password there, and nowhere else.
// - One request is read once and kept as it was loaded (no refetch on window
//   focus): the approver approves the payload hash of what is on the screen,
//   and Reload is how they read it again.
//
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { FORGET_AT_ONCE, useConfirmIdentity, withReauth } from "../auth/index.js";
import { approvalKeys, approvalMutationKeys } from "./approvals.keys.js";

export const DECISION_ACTIONS = Object.freeze(["approve", "reject", "withdraw"]);

/** The inbox ({ data: ApprovalSummary[], total }), for users who may approve something. */
export function useInbox({ enabled = true } = {}) {
  return useQuery({
    queryKey: approvalKeys.inbox,
    queryFn: enabled ? ({ signal }) => api("/approvals/inbox", { signal }) : skipToken,
    staleTime: 30_000,
  });
}

/** The user's own requests, PENDING or DECIDED, newest first, page by page. enabled: false asks nothing. */
export function useMyRequests(status, { enabled = true } = {}) {
  return useInfiniteQuery({
    queryKey: approvalKeys.mine(status),
    enabled,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ status });
      if (pageParam) params.set("cursor", pageParam);
      return api(`/approvals/mine?${params}`, { signal });
    },
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** One request (ApprovalSummary & { payloadHash, detail }). `id` must be a UUID; pass enabled: false for anything else. */
export function useApproval(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: approvalKeys.detail(id),
    queryFn: enabled ? ({ signal }) => api(`/approvals/${encodeURIComponent(id)}`, { signal }).then((r) => r.request) : skipToken,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
}

/**
 * A decision on request `id`: mutate({ action, body }) with action approve,
 * reject or withdraw. On success every approvals list and request is read
 * again, with `alsoInvalidate` (the keys the kind's apply may have changed,
 * from the app's kind list). On a refusal only the lists are read again: the
 * screen shows the outcome, and the user reloads the request.
 */
export function useDecision(id, { alsoInvalidate = [] } = {}) {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationKey: approvalMutationKeys.decide(id),
    gcTime: FORGET_AT_ONCE,
    mutationFn: ({ action, body }) => {
      if (!DECISION_ACTIONS.includes(action)) throw new TypeError("a decision is approve, reject or withdraw");
      return withReauth(() => api(`/approvals/${encodeURIComponent(id)}/${action}`, { method: "POST", body }), confirmIdentity);
    },
    onSuccess: () => Promise.all([approvalKeys.all, ...alsoInvalidate].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
    onError: () =>
      Promise.all([approvalKeys.inbox, approvalKeys.mine()].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
}

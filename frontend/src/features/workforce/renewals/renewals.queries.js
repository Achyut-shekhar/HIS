// Renewals and expired-registration reports as server state (slice 31, renewals builder), all through TanStack Query. Paths are exactly those of the header
// of shared/src/contracts/hr-lifecycle.js. Searches over people are POSTs (a filter or a note is in a body only, never in a path or a key).
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { workforceKeys } from "../workforce.keys.js";

const clean = (filters, cursor) => Object.fromEntries(Object.entries({ ...filters, cursor }).filter(([, v]) => v !== undefined && v !== null && v !== ""));

/** POST /hr/renewals/search (paged by nextCursor in the body). filters: { kind, state, withinDays }. */
export function useRenewalsSearch(filters = {}) {
  return useInfiniteQuery({
    queryKey: workforceKeys.renewals(filters),
    queryFn: ({ pageParam, signal }) => api("/hr/renewals/search", { method: "POST", body: clean(filters, pageParam), signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
  });
}

/** POST /hr/renewals/alerts/search. filters: { kind, threshold, acknowledgement, openOnly }. */
export function useRenewalAlerts(filters = {}) {
  return useInfiniteQuery({
    queryKey: workforceKeys.renewalAlerts(filters),
    queryFn: ({ pageParam, signal }) => api("/hr/renewals/alerts/search", { method: "POST", body: clean(filters, pageParam), signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
  });
}

/** GET /hr/renewals/expired-count -> { waiting }, for the menu place's count (a read of its own; off when the user has no such place). */
export function useExpiredCount({ enabled = true } = {}) {
  return useQuery({
    queryKey: workforceKeys.expiredCount,
    queryFn: enabled ? ({ signal }) => api("/hr/renewals/expired-count", { signal }).then((r) => r.waiting) : skipToken,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

/** POST /hr/renewals/alerts/:id/acknowledge: mutate({ id, body: { note } }) -> { alert }. */
export function useAcknowledgeAlert() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }) => api(`/hr/renewals/alerts/${encodeURIComponent(id)}/acknowledge`, { method: "POST", body }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: workforceKeys.all }),
  });
}

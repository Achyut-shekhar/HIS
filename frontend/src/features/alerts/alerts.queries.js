// The alert screens and the bell as server state (slice 34, alerts builder), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/alerts.js. Searches are POSTs (filters go in the body, never in a path or a key). The bell is polled every 30 seconds and passively: it
// must not keep an idle session alive. Acknowledging and changing a setting take the attempt's Idempotency-Key.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BELL_POLL_MS } from "@his/shared/alert-rules";
import { api } from "../../shared/api.js";
import { needsAttemptKey } from "../../shared/attempt-key.js";
import { alertKeys } from "./alerts.keys.js";

const at = (id) => encodeURIComponent(id);
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== false));

/** GET /alerts/mine/count -> { open }: the bell. Waits for `enabled` (a login with a staff record). */
export const useAlertCount = ({ enabled = true } = {}) =>
  useQuery({
    queryKey: alertKeys.count,
    queryFn: enabled ? ({ signal }) => api("/alerts/mine/count", { signal, passive: true }) : skipToken,
    refetchInterval: BELL_POLL_MS,
    staleTime: 10_000,
    retry: false,
  });

function useSearch(path, queryKey, body) {
  return useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) => api(path, { method: "POST", body: clean({ ...body, cursor: pageParam }), signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
  });
}

/** POST /alerts/mine/search { tab }. */
export const useMyAlerts = (tab) => useSearch("/alerts/mine/search", alertKeys.mine(tab), { tab });
/** POST /alerts/search { kind, status, level, overdue, from, to }. */
export const useAlertsSearch = (filters) => useSearch("/alerts/search", alertKeys.list(filters), { ...filters, overdue: filters.overdue || undefined });

/** GET /alerts/lookups -> { kinds }. */
export const useAlertLookups = () => useQuery({ queryKey: alertKeys.lookups, queryFn: ({ signal }) => api("/alerts/lookups", { signal }), staleTime: 5 * 60_000 });

/** GET /alerts/:id -> { alert }. */
export const useAlert = (id) => useQuery({ queryKey: alertKeys.one(id), queryFn: ({ signal }) => api(`/alerts/${at(id)}`, { signal }), staleTime: 5_000 });

/** POST /alerts/report/ack-times { from, to } -> the report; waits for a valid range (null). */
export const useAckTimes = (range) =>
  useQuery({
    queryKey: alertKeys.ackTimes(range ?? {}),
    queryFn: range ? ({ signal }) => api("/alerts/report/ack-times", { method: "POST", body: range, signal }) : skipToken,
    staleTime: 10_000,
  });

/** GET /alerts/settings -> { settings, youCan }. */
export const useAlertSettings = () => useQuery({ queryKey: alertKeys.settings, queryFn: ({ signal }) => api("/alerts/settings", { signal }), staleTime: 10_000 });

function useWrite(call) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: alertKeys.all });
  return useMutation({
    mutationFn: call,
    onSuccess: (data) => {
      if (data?.alert?.id) queryClient.setQueryData(alertKeys.one(data.alert.id), { alert: data.alert });
      return refresh();
    },
    onError: refresh,
  });
}

/** POST /alerts/:id/acknowledge (IK) -> { alert }: mutate({ id, body: { note }, idempotencyKey }). */
export const useAcknowledge = () =>
  useWrite(({ id, body, idempotencyKey }) => {
    needsAttemptKey(idempotencyKey);
    return api(`/alerts/${at(id)}/acknowledge`, { method: "POST", body, idempotencyKey });
  });

/** POST /alerts/settings (IK) -> 201 settingsAnswer: mutate({ body, idempotencyKey }). */
export const useChangeSetting = () =>
  useWrite(({ body, idempotencyKey }) => {
    needsAttemptKey(idempotencyKey);
    return api("/alerts/settings", { method: "POST", body, idempotencyKey });
  });

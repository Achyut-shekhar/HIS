// Biomedical waste as server state (slice 33, waste builder), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/facilities-compliance.js. A creating POST takes the attempt's Idempotency-Key (needsAttemptKey refuses to send without one). Searches and
// reports are POSTs: filters go in the body, never in a path or a key. Weights are sent as kilograms in text and read as integer grams (only through the shared
// helpers, in the screens). A change to waste changes the waiting list, the counts and the handover log, so every write refreshes all of facilities.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { facilitiesKeys } from "../facilities.keys.js";

const at = (id) => encodeURIComponent(id);
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== false));

function usePaged(key, path, filters, listKey, { enabled = true } = {}) {
  return useInfiniteQuery({
    queryKey: key,
    queryFn: enabled ? ({ pageParam, signal }) => api(path, { method: "POST", body: clean({ ...filters, cursor: pageParam }), signal }) : skipToken,
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
    select: (data) => ({ ...data, items: data.pages.flatMap((p) => p[listKey] ?? []) }),
  });
}

/** GET /facilities/waste/lookups -> { units: [{ id, name, mayRecord }], operators }. */
export const useWasteLookups = () => useQuery({ queryKey: facilitiesKeys.wasteLookups, queryFn: ({ signal }) => api("/facilities/waste/lookups", { signal }), staleTime: 30_000 });
/** POST /facilities/waste/entries/search -> { entries, nextCursor }. filters: { unitId, category, status, over48Only, from, to }. */
export const useWasteEntries = (filters = {}) => usePaged(facilitiesKeys.wasteEntries(filters), "/facilities/waste/entries/search", filters, "entries");
/** GET /facilities/waste/waiting -> { rows }. */
export const useWasteWaiting = () => useQuery({ queryKey: facilitiesKeys.wasteWaiting, queryFn: ({ signal }) => api("/facilities/waste/waiting", { signal }), staleTime: 10_000 });
/** GET /facilities/waste/operators?includeInactive=true|false -> { operators } (a fixed word in the address only). */
export const useWasteOperators = (includeInactive = false, { enabled = true } = {}) =>
  useQuery({
    queryKey: facilitiesKeys.wasteOperators(includeInactive),
    queryFn: enabled ? ({ signal }) => api(`/facilities/waste/operators?includeInactive=${includeInactive ? "true" : "false"}`, { signal }) : skipToken,
    staleTime: 10_000,
  });
/** POST /facilities/waste/handovers/search -> { handovers, nextCursor }. filters: { from, to, operatorId, differenceOnly }. */
export const useWasteHandovers = (filters = {}, options) => usePaged(facilitiesKeys.wasteHandovers(filters), "/facilities/waste/handovers/search", filters, "handovers", options);
/** GET /facilities/waste/handovers/:id -> { handover }. */
export const useWasteHandover = (id) => useQuery({ queryKey: facilitiesKeys.wasteHandover(id), queryFn: ({ signal }) => api(`/facilities/waste/handovers/${at(id)}`, { signal }), staleTime: 5_000 });
/** POST /facilities/waste/report/daily { from, to, unitId? } -> { from, to, rows, totals }. */
export const useWasteDailyReport = (filters) =>
  useQuery({
    queryKey: facilitiesKeys.wasteDailyReport(filters),
    queryFn: filters ? ({ signal }) => api("/facilities/waste/report/daily", { method: "POST", body: clean(filters), signal }) : skipToken,
    staleTime: 30_000,
  });
/** POST /facilities/waste/report/monthly { year, unitId? } -> { year, rows, totals }. */
export const useWasteMonthlyReport = (year, unitId = "") =>
  useQuery({
    queryKey: facilitiesKeys.wasteMonthlyReport(year, unitId),
    queryFn: year ? ({ signal }) => api("/facilities/waste/report/monthly", { method: "POST", body: clean({ year, unitId }), signal }) : skipToken,
    staleTime: 30_000,
  });
/** GET /facilities/waste/counts -> { over48, waiting }; polled every 60 seconds and passively (it must not keep an idle session alive). */
export const useWasteCounts = ({ enabled = true } = {}) =>
  useQuery({ queryKey: facilitiesKeys.wasteCounts, queryFn: enabled ? ({ signal }) => api("/facilities/waste/counts", { signal, passive: true }) : skipToken, staleTime: 30_000, refetchInterval: 60_000 });

function useWrite(call, { creating = false } = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body, idempotencyKey }) => {
      if (creating) needsAttemptKey(idempotencyKey);
      const [path, options] = call(id);
      return api(path, { ...options, body, idempotencyKey });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: facilitiesKeys.all }),
    onError: () => queryClient.invalidateQueries({ queryKey: facilitiesKeys.all }),
  });
}

/** POST /facilities/waste/entries (IK): mutate({ body, idempotencyKey }) -> 201 { entry }. */
export const useRecordWaste = () => useWrite(() => ["/facilities/waste/entries", { method: "POST" }], { creating: true });
/** POST /facilities/waste/entries/:id/correct (IK): mutate({ id, body, idempotencyKey }) -> 201 { voided, entry }. */
export const useCorrectWaste = () => useWrite((id) => [`/facilities/waste/entries/${at(id)}/correct`, { method: "POST" }], { creating: true });
/** POST /facilities/waste/operators (IK) -> 201 { operator }. */
export const useCreateOperator = () => useWrite(() => ["/facilities/waste/operators", { method: "POST" }], { creating: true });
/** PATCH /facilities/waste/operators/:id: mutate({ id, body }) -> { operator }. */
export const useUpdateOperator = () => useWrite((id) => [`/facilities/waste/operators/${at(id)}`, { method: "PATCH" }]);
/** POST /facilities/waste/handovers (IK) -> 201 { handover }. */
export const useCreateHandover = () => useWrite(() => ["/facilities/waste/handovers", { method: "POST" }], { creating: true });
/** POST /facilities/waste/handovers/:id/operator-weight: mutate({ id, body: { weightKg } }) -> { handover }. */
export const useAddOperatorWeight = () => useWrite((id) => [`/facilities/waste/handovers/${at(id)}/operator-weight`, { method: "POST" }]);

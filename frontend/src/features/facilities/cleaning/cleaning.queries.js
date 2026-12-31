// Cleaning rounds and area schedules as server state (slice 33, cleaning builder), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/facilities-compliance.js. A creating POST takes the attempt's Idempotency-Key (needsAttemptKey refuses to send without one). Searches and
// reports are POSTs: filters go in the body, never in a path or a key. A change to a round or an area also changes the counts and the report, so every mutation
// refreshes all of the cleaning reads.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { facilitiesKeys } from "../facilities.keys.js";

const at = (id) => encodeURIComponent(id);
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""));

/** GET /facilities/cleaning/lookups -> { units, areas }. */
export const useCleaningLookups = () => useQuery({ queryKey: facilitiesKeys.cleaningLookups, queryFn: ({ signal }) => api("/facilities/cleaning/lookups", { signal }), staleTime: 60_000 });

/** GET /facilities/cleaning/areas?unitId=&includeInactive= -> { areas }. Only a real unit id and the word true or false go in the address. */
export function useCleaningAreas({ unitId = "", includeInactive = false } = {}, { enabled = true } = {}) {
  const query = new URLSearchParams();
  if (unitId) query.set("unitId", unitId);
  if (includeInactive) query.set("includeInactive", "true");
  const text = query.toString();
  return useQuery({
    queryKey: facilitiesKeys.cleaningAreas({ unitId, includeInactive }),
    queryFn: enabled ? ({ signal }) => api(`/facilities/cleaning/areas${text ? `?${text}` : ""}`, { signal }) : skipToken,
    staleTime: 10_000,
  });
}

/** POST /facilities/cleaning/rounds/search -> { rounds, nextCursor }. filters: { day, unitId, areaId, state, kind, queue }. */
export function useCleaningRounds(filters = {}) {
  return useInfiniteQuery({
    queryKey: facilitiesKeys.cleaningRounds(filters),
    queryFn: ({ pageParam, signal }) => api("/facilities/cleaning/rounds/search", { method: "POST", body: clean({ ...filters, cursor: pageParam }), signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
    select: (data) => ({ ...data, items: data.pages.flatMap((p) => p.rounds ?? []) }),
  });
}

/** POST /facilities/cleaning/compliance/report { unitId?, from, to, groupBy } -> { report }. */
export const useComplianceReport = (filters, { enabled = true } = {}) =>
  useQuery({
    queryKey: facilitiesKeys.cleaningReport(filters),
    queryFn: enabled ? ({ signal }) => api("/facilities/cleaning/compliance/report", { method: "POST", body: clean(filters), signal }) : skipToken,
    staleTime: 30_000,
  });

/** GET /facilities/cleaning/counts -> { lateRounds, toInspect }; polled every 60 seconds and passively. */
export const useCleaningCounts = ({ enabled = true } = {}) =>
  useQuery({ queryKey: facilitiesKeys.cleaningCounts, queryFn: enabled ? ({ signal }) => api("/facilities/cleaning/counts", { signal, passive: true }) : skipToken, staleTime: 30_000, refetchInterval: 60_000 });

function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [...facilitiesKeys.all, "cleaning"] });
}

function useAction(path, { creating = false } = {}) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, body, idempotencyKey }) => {
      if (creating) needsAttemptKey(idempotencyKey);
      return api(`/facilities/cleaning/${id ? `${path.replace(":id", at(id))}` : path}`, { method: "POST", body, ...(creating ? { idempotencyKey } : {}) });
    },
    onSettled: refresh,
  });
}

/** POST /facilities/cleaning/rounds/:id/done { note } -> { round }. variables: { id, body }. */
export const useDoneRound = () => useAction("rounds/:id/done");
/** POST /facilities/cleaning/rounds/:id/inspect { result, reason } -> { round, redo }. */
export const useInspectRound = () => useAction("rounds/:id/inspect");
/** POST /facilities/cleaning/rounds/:id/cancel { reason } -> { round }. */
export const useCancelRound = () => useAction("rounds/:id/cancel");
/** POST /facilities/cleaning/extra { unitId, areaId, urgency, reason } (Idempotency-Key) -> 201 { round }. variables: { body, idempotencyKey }. */
export const useAskForCleaning = () => useAction("extra", { creating: true });
/** POST /facilities/cleaning/areas { unitId, name, riskLevel } (Idempotency-Key) -> 201 { area }. */
export const useAddArea = () => useAction("areas", { creating: true });
/** POST /facilities/cleaning/areas/:id/slots (Idempotency-Key) -> 201 { slot, area }. variables: { id: areaId, body, idempotencyKey }. */
export const useAddSlot = () => useAction("areas/:id/slots", { creating: true });

function usePatch(path) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, body }) => api(`/facilities/cleaning/${path}/${at(id)}`, { method: "PATCH", body }),
    onSettled: refresh,
  });
}
/** PATCH /facilities/cleaning/areas/:id { version, name?, riskLevel?, active? } -> { area }. */
export const useUpdateArea = () => usePatch("areas");
/** PATCH /facilities/cleaning/slots/:id { version, ... } -> { slot, area }. */
export const useUpdateSlot = () => usePatch("slots");

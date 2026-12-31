// Upkeep and breakdowns as server state (slice 32, upkeep builder), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/facilities.js. A creating POST takes the attempt's Idempotency-Key (needsAttemptKey refuses to send without one). Searches over people
// or assets are POSTs: filters go in the body, never in a path or a key. A change to a breakdown also changes its asset, the asset's requests, the counts and,
// for an imaging machine, the radiology calendar, so every mutation refreshes all of facilities and the radiology reads.
import { useRef } from "react";
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { radiologyKeys } from "../../radiology/index.js";
import { facilitiesKeys } from "../facilities.keys.js";

const at = (id) => encodeURIComponent(id);
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""));

function usePaged(key, path, filters, listKey) {
  return useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam, signal }) => api(path, { method: "POST", body: clean({ ...filters, cursor: pageParam }), signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
    select: (data) => ({ ...data, items: data.pages.flatMap((p) => p[listKey] ?? []) }),
  });
}

/** POST /facilities/upkeep/due/search -> { rows, nextCursor }. filters: { kind, unitId, category, flag }. */
export const useUpkeepDue = (filters = {}) => usePaged(facilitiesKeys.upkeepDue(filters), "/facilities/upkeep/due/search", filters, "rows");
/** POST /facilities/contracts/ending/search -> { rows, nextCursor }. filters: { kind, unitId, includeEnded }. includeEnded false is sent (it is a real filter). */
export function useContractsEnding(filters = {}) {
  return useInfiniteQuery({
    queryKey: facilitiesKeys.contractsEnding(filters),
    queryFn: ({ pageParam, signal }) => api("/facilities/contracts/ending/search", { method: "POST", body: { ...clean({ ...filters, cursor: pageParam }), includeEnded: filters.includeEnded !== false }, signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
    select: (data) => ({ ...data, items: data.pages.flatMap((p) => p.rows ?? []) }),
  });
}
/** POST /facilities/breakdowns/search -> { breakdowns, nextCursor }. filters: { status, kind, unitId, category, assetId }. */
export const useBreakdowns = (filters = {}) => usePaged(facilitiesKeys.breakdowns(filters), "/facilities/breakdowns/search", filters, "breakdowns");
/** GET /facilities/breakdowns/:id -> { breakdown, bookings }. */
export const useBreakdown = (id) => useQuery({ queryKey: facilitiesKeys.breakdown(id), queryFn: ({ signal }) => api(`/facilities/breakdowns/${at(id)}`, { signal }), staleTime: 5_000 });
/** GET /facilities/upkeep/counts -> { pmDue, calibrationDue, contractsEnding, openBreakdowns }; polled every 60 seconds. */
export const useUpkeepCounts = ({ enabled = true } = {}) =>
  useQuery({ queryKey: facilitiesKeys.upkeepCounts, queryFn: enabled ? ({ signal }) => api("/facilities/upkeep/counts", { signal, passive: true }) : skipToken, staleTime: 30_000, refetchInterval: 60_000 });
/** GET /facilities/downtime/report?month=YYYY-MM&kind= (a month and a fixed kind only in the path). */
export function useDowntimeReport(month, kind = "") {
  const query = new URLSearchParams({ month });
  if (kind) query.set("kind", kind);
  return useQuery({ queryKey: facilitiesKeys.downtimeReport(month, kind), queryFn: ({ signal }) => api(`/facilities/downtime/report?${query}`, { signal }), staleTime: 30_000 });
}
/** POST /facilities/lookups/staff { q } -> { staff }: for "done by" (internal). Off until at least 2 characters are typed. */
export function useStaffPicker(q) {
  const text = q.trim();
  // The typed name is never in the key: only its length and a counter that goes up each time the text changes.
  const seen = useRef({ text: "", n: 0 });
  if (seen.current.text !== text) seen.current = { text, n: seen.current.n + 1 };
  return useQuery({
    queryKey: [...facilitiesKeys.staffPicker(), text.length, seen.current.n],
    queryFn: text.length >= 2 ? ({ signal }) => api("/facilities/lookups/staff", { method: "POST", body: { q: text }, signal }) : skipToken,
    staleTime: 0,
    gcTime: 0,
  });
}

function useRefreshAll() {
  const queryClient = useQueryClient();
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: facilitiesKeys.all }), queryClient.invalidateQueries({ queryKey: radiologyKeys.machines }), queryClient.invalidateQueries({ queryKey: radiologyKeys.calendarAll })]);
}

function useCreate(path) {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: ({ assetId, body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`/facilities/assets/${at(assetId)}/${path}`, { method: "POST", body, idempotencyKey });
    },
    onSettled: refresh,
  });
}
/** POST /facilities/assets/:id/pm: mutate({ assetId, body, idempotencyKey }) -> { pm, asset }. */
export const useRecordPm = () => useCreate("pm");
/** POST /facilities/assets/:id/calibrations -> { calibration, breakdown, asset }. */
export const useRecordCalibration = () => useCreate("calibrations");
/** POST /facilities/assets/:id/breakdowns -> { breakdown, asset }. */
export const useLogBreakdown = () => useCreate("breakdowns");
/** POST /facilities/breakdowns/:id/back-in-service: mutate({ id, body }) -> { breakdown, asset }. */
export function useBackInService() {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: ({ id, body }) => api(`/facilities/breakdowns/${at(id)}/back-in-service`, { method: "POST", body }), onSettled: refresh });
}
/** PATCH /facilities/breakdowns/:id: mutate({ id, body: { version, expectedBackAt?, description? } }) -> { breakdown }. */
export function useUpdateBreakdown() {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: ({ id, body }) => api(`/facilities/breakdowns/${at(id)}`, { method: "PATCH", body }), onSettled: refresh });
}

/** GET /facilities/lookups -> { units, technicians }: the units for a filter. */
export const useLookups = () => useQuery({ queryKey: facilitiesKeys.lookups, queryFn: ({ signal }) => api("/facilities/lookups", { signal }), staleTime: 60_000 });

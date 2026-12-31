// Attendance, manual punches, the punch import and the Staff this shift card as server state (slice 30), all through TanStack Query. Paths are exactly
// those of the header of shared/src/contracts/workforce.js. A creating POST takes the attempt's Idempotency-Key. Query keys carry only fixed words, ids,
// dates and filters: never a name or anything typed.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { workforceKeys } from "../workforce.keys.js";

/** GET /hr/roster-scopes -> { scopes } (the scopes the caller may see). Not asked when `enabled` is false (a 403 for a caller without the permission). */
export function useRosterScopes({ enabled = true } = {}) {
  return useQuery({
    queryKey: workforceKeys.scopes,
    queryFn: enabled ? ({ signal }) => api("/hr/roster-scopes", { signal }) : skipToken,
    staleTime: 60_000,
  });
}

/** POST /hr/attendance/search (a search over people, so a POST): filters { unitId?, departmentId?, from, to, filter } -> pages of { rows, nextCursor }. */
export function useAttendance(filters, { enabled = true } = {}) {
  return useInfiniteQuery({
    queryKey: workforceKeys.attendance(filters),
    queryFn: enabled ? ({ pageParam, signal }) => api("/hr/attendance/search", { method: "POST", body: { ...filters, ...(pageParam ? { cursor: pageParam } : {}) }, signal }) : skipToken,
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 15_000,
  });
}

/** POST /hr/attendance/punches (IK): mutate({ body: { staffId, punchedAt, reason }, idempotencyKey }) -> 201 { punch }. Attendance is read again. */
export function useMarkPunch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/hr/attendance/punches", { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workforceKeys.all }),
  });
}

/** GET /hr/attendance/imports -> { imports } (the last 50: file name, counts, who, when). */
export function useImports({ enabled = true } = {}) {
  return useQuery({
    queryKey: workforceKeys.imports,
    queryFn: enabled ? ({ signal }) => api("/hr/attendance/imports", { signal }) : skipToken,
    staleTime: 10_000,
  });
}

/** POST /hr/attendance/imports (IK): mutate({ body: { fileName, csv }, idempotencyKey }) -> 201 { import }. */
export function useImportPunches() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/hr/attendance/imports", { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workforceKeys.all }),
  });
}

/** GET /hr/units/:unitId/shift-staff -> { card }, read again every 60 seconds with the passive header (a board refreshes quietly). */
export function useShiftStaff(unitId, { enabled = true } = {}) {
  return useQuery({
    queryKey: workforceKeys.shiftStaff(unitId ?? ""),
    queryFn: enabled && unitId ? ({ signal }) => api(`/hr/units/${encodeURIComponent(unitId)}/shift-staff`, { signal, passive: true }) : skipToken,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

// Roster and staffing-norm server state (slice 30), through TanStack Query. Paths are exactly those of the header of shared/src/contracts/workforce.js.
// Every roster-changing request carries the roster's `version`; the answer is the whole roster, which replaces the cached one, and everything under
// workforceKeys.all is refreshed (a roster change moves coverage, attendance and My shifts too). The URLs carry ids and dates only.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { workforceKeys } from "../workforce.keys.js";

const qs = (params) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, v);
  const text = p.toString();
  return text ? `?${text}` : "";
};

/** GET /hr/roster-scopes -> { scopes: [{ kind, id, code, name, unitKind, activeBeds, canWrite, canSetNorms }] }. */
export function useRosterScopes() {
  return useQuery({ queryKey: workforceKeys.scopes, queryFn: ({ signal }) => api("/hr/roster-scopes", { signal }), staleTime: 30_000 });
}

/** GET /hr/rosters?unitId=|departmentId=&from=&to=&status= -> { rosters, nextCursor }; waits for a scope. */
export function useRosters(filters) {
  return useQuery({
    queryKey: workforceKeys.rosters(filters ?? {}),
    queryFn: filters ? ({ signal }) => api(`/hr/rosters${qs(filters)}`, { signal }) : skipToken,
    staleTime: 10_000,
  });
}

/** GET /hr/rosters/:id -> { roster }. */
export function useRoster(id) {
  return useQuery({ queryKey: workforceKeys.roster(id), queryFn: ({ signal }) => api(`/hr/rosters/${id}`, { signal }), staleTime: 5_000 });
}

/** GET /hr/rosters/:id/candidates -> { staff }; only when the dialog needs it. */
export function useCandidates(id, enabled) {
  return useQuery({
    queryKey: workforceKeys.candidates(id),
    queryFn: enabled ? ({ signal }) => api(`/hr/rosters/${id}/candidates`, { signal }) : skipToken,
    staleTime: 15_000,
  });
}

/** GET /hr/staffing-norms?unitId=|departmentId=&asOf= -> { scope, activeBeds, asOf, norms, history, youCan }. scope = { kind, id }. */
export function useStaffingNorms(scope, asOf) {
  return useQuery({
    queryKey: workforceKeys.norms(scope ?? {}, asOf ?? ""),
    queryFn: scope ? ({ signal }) => api(`/hr/staffing-norms${qs({ [scope.kind === "UNIT" ? "unitId" : "departmentId"]: scope.id, asOf })}`, { signal }) : skipToken,
    staleTime: 10_000,
  });
}

function useRosterWrite(pathOf, { creating = false } = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ rosterId, body, idempotencyKey }) => {
      if (creating) needsAttemptKey(idempotencyKey);
      return api(pathOf(rosterId), { method: "POST", body, ...(creating ? { idempotencyKey } : {}) });
    },
    onSuccess: (answer, { rosterId }) => {
      if (answer?.roster && rosterId) queryClient.setQueryData(workforceKeys.roster(rosterId), { roster: answer.roster });
      return queryClient.invalidateQueries({ queryKey: workforceKeys.all });
    },
    // A stale version or a refused change: read the roster again so the screen shows what the server has.
    onError: (_err, { rosterId }) => (rosterId ? queryClient.invalidateQueries({ queryKey: workforceKeys.roster(rosterId) }) : undefined),
  });
}

/** mutate({ body: { unitId | departmentId, weekStart }, idempotencyKey }) -> 201 { roster }. */
export function useCreateRoster() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/hr/rosters", { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workforceKeys.all }),
  });
}
/** mutate({ rosterId, body: { version, entries: [{ staffId, date, shift }] }, idempotencyKey }) -> { roster }. */
export const useAddEntries = () => useRosterWrite((id) => `/hr/rosters/${id}/entries`, { creating: true });
/** mutate({ rosterId, body: { version, entryIds } }) -> { roster }. */
export const useRemoveEntries = () => useRosterWrite((id) => `/hr/rosters/${id}/entries/remove`);
/** mutate({ rosterId, body: { version }, idempotencyKey }) -> { roster, copied, skipped }. */
export const useCopyFromPrevious = () => useRosterWrite((id) => `/hr/rosters/${id}/copy-from-previous`, { creating: true });
/** mutate({ rosterId, body: { version, acknowledgements: [{ date, shift, note }] } }) -> { roster }. */
export const usePublishRoster = () => useRosterWrite((id) => `/hr/rosters/${id}/publish`);
/** mutate({ rosterId, body: { version, reason, add, remove, acknowledgements }, idempotencyKey }) -> { roster }. */
export const useAmendRoster = () => useRosterWrite((id) => `/hr/rosters/${id}/amend`, { creating: true });

/** mutate({ body: { unitId | departmentId, shift, patientsPerStaff, minimumStaff, validFrom }, idempotencyKey }) -> 201 { norm }. */
export function useSetStaffingNorm() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/hr/staffing-norms", { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workforceKeys.all }),
  });
}

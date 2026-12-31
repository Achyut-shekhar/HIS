// Leave, swaps, My shifts and the leave lists as server state (slice 30, leave builder), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/workforce.js (plus the existing GET /hr/staff for the staff picker and POST /approvals/:id/withdraw for a leave still waiting). A
// creating POST takes the attempt's Idempotency-Key (needsAttemptKey refuses to send without one). Query keys carry only fixed words, ids and dates; a leave
// reason is in a request body only, never in a path or a key.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { approvalKeys } from "../../platform/approvals/approvals.keys.js";
import { FORGET_AT_ONCE, notConfirmed, useConfirmIdentity, withReauth } from "../../platform/auth/index.js";
import { workforceKeys } from "../workforce.keys.js";

const get = (path, enabled = true) => (enabled ? ({ signal }) => api(path, { signal }) : skipToken);
const at = (id) => encodeURIComponent(id);

// ---- Reads
/** GET /hr/me/leave -> { leave }. */
export const useMyLeave = () => useQuery({ queryKey: workforceKeys.myLeave, queryFn: get("/hr/me/leave"), staleTime: 10_000 });
/** GET /hr/me/shifts?from=&to= -> MyShiftsAnswer (dates only in the path). */
export const useMyShifts = ({ from, to }) =>
  useQuery({ queryKey: workforceKeys.myShifts({ from, to }), queryFn: get(`/hr/me/shifts?from=${at(from)}&to=${at(to)}`), staleTime: 10_000 });
/** GET /hr/me/swaps -> { swaps }. */
export const useMySwaps = () => useQuery({ queryKey: workforceKeys.mySwaps, queryFn: get("/hr/me/swaps"), staleTime: 10_000 });
/** GET /hr/leave/:id -> { leave }. */
export const useLeave = (id) => useQuery({ queryKey: workforceKeys.leave(id), queryFn: get(`/hr/leave/${at(id)}`), staleTime: 10_000 });

/** POST /hr/leave/search (paged by the answer's nextCursor, sent in the body). filters: { status, staffId, from, to }. */
export function useLeaveSearch(filters = {}) {
  return useInfiniteQuery({
    queryKey: workforceKeys.leaveList(filters),
    queryFn: ({ pageParam, signal }) => {
      const body = Object.fromEntries(Object.entries({ ...filters, cursor: pageParam }).filter(([, v]) => v !== undefined && v !== null && v !== ""));
      return api("/hr/leave/search", { method: "POST", body, signal });
    },
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
  });
}

/**
 * The rostered shifts inside the dates with the people who could cover each. staffId null: my own (POST /hr/me/leave/cover-options); an id: that staff
 * member's (POST /hr/leave/cover-options, HR). Waits until `range` ({ from, to }) is given.
 */
export function useCoverOptions({ staffId = null, range = null }) {
  const enabled = range !== null && (staffId === null || staffId !== "");
  return useQuery({
    queryKey: workforceKeys.coverOptions(staffId ?? "me", range?.from ?? "", range?.to ?? ""),
    queryFn: enabled
      ? ({ signal }) =>
          staffId === null
            ? api("/hr/me/leave/cover-options", { method: "POST", body: { from: range.from, to: range.to }, signal })
            : api("/hr/leave/cover-options", { method: "POST", body: { staffId, from: range.from, to: range.to }, signal })
      : skipToken,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

/** POST /hr/swaps/options -> { entry, partners } for one of my shifts. */
export const useSwapOptions = (entryId) =>
  useQuery({
    queryKey: workforceKeys.swapOptions(entryId ?? ""),
    queryFn: entryId ? ({ signal }) => api("/hr/swaps/options", { method: "POST", body: { entryId }, signal }) : skipToken,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });

/** GET /hr/staff?q= -> pages of { data: [{ id, employeeNo, fullName, ... }] }: the picker of Record leave (HR reads staff). Waits for a typed search. */
export const useStaffPicker = (q) =>
  useQuery({
    queryKey: [...workforceKeys.all, "staff-picker", q],
    queryFn: q.trim().length >= 2 ? ({ signal }) => api(`/hr/staff?q=${at(q.trim())}`, { signal }) : skipToken,
    staleTime: 30_000,
  });

// ---- Writes
/** Everything a leave or a swap changes is read again: rosters, the lists and the user's own approval requests. */
function useWrite(path, { creating = false, method = "POST" } = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body, idempotencyKey }) => {
      if (creating) needsAttemptKey(idempotencyKey);
      return api(path(id), { method, body, idempotencyKey });
    },
    onSuccess: () => Promise.all([workforceKeys.all, approvalKeys.mine()].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
    onError: () => queryClient.invalidateQueries({ queryKey: workforceKeys.all }),
  });
}

/** POST /hr/me/leave (IK): mutate({ body, idempotencyKey }) -> 201 { leave, approvalRequest }. */
export const useRequestLeave = () => useWrite(() => "/hr/me/leave", { creating: true });
/** POST /hr/leave (IK) -> 201 { leave, approvalRequest }. */
export const useRecordLeave = () => useWrite(() => "/hr/leave", { creating: true });
/** POST /hr/leave/:id/cancel: mutate({ id, body: { reason } }) -> { leave }. */
export const useCancelLeave = () => useWrite((id) => `/hr/leave/${at(id)}/cancel`);
/** POST /hr/swaps (IK) -> 201 { swap }. */
export const useProposeSwap = () => useWrite(() => "/hr/swaps", { creating: true });
/** POST /hr/swaps/:id/agree: mutate({ id, body: {} }) -> { swap, approvalRequest }. */
export const useAgreeSwap = () => useWrite((id) => `/hr/swaps/${at(id)}/agree`);
/** POST /hr/swaps/:id/decline: mutate({ id, body: { note } }) -> { swap }. */
export const useDeclineSwap = () => useWrite((id) => `/hr/swaps/${at(id)}/decline`);
/** POST /hr/swaps/:id/withdraw (a swap still PROPOSED): mutate({ id, body: {} }) -> { swap }. */
export const useWithdrawSwap = () => useWrite((id) => `/hr/swaps/${at(id)}/withdraw`);

/**
 * Withdrawing something that waits in the approvals engine (a leave WAITING, a swap AGREED): POST /approvals/:id/withdraw by its maker, after a fresh
 * password if the server asks. mutate({ requestId }); the leave or swap follows in the server's transaction.
 */
export function useWithdrawRequest() {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    gcTime: FORGET_AT_ONCE,
    mutationFn: ({ requestId }) => withReauth(() => api(`/approvals/${at(requestId)}/withdraw`, { method: "POST", body: {} }), confirmIdentity),
    onSuccess: () => Promise.all([workforceKeys.all, approvalKeys.all].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
    onError: (error) => (notConfirmed(error) ? undefined : queryClient.invalidateQueries({ queryKey: workforceKeys.all })),
  });
}

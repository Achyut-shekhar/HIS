// Exits and clearance as server state (slice 31, exits builder), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/hr-lifecycle.js. Searches over people are POSTs (the cursor goes in the body). Recording an exit is a creating POST (the attempt's
// Idempotency-Key) and, with End access now, needs a fresh password (withReauth). Query keys carry only ids and filters, never a note or a reason.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { FORGET_AT_ONCE, notConfirmed, useConfirmIdentity, withReauth } from "../../platform/auth/index.js";
import { workforceKeys } from "../workforce.keys.js";

const at = (id) => encodeURIComponent(id);
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""));

/** POST /hr/exits/search -> pages of { exits, nextCursor }. filters: { status, kind, departmentId }. */
export function useExitsSearch(filters = {}) {
  return useInfiniteQuery({
    queryKey: workforceKeys.exits(filters),
    queryFn: ({ pageParam, signal }) => api("/hr/exits/search", { method: "POST", body: clean({ ...filters, cursor: pageParam }), signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
  });
}

/** POST /hr/clearance/search -> pages of { items, nextCursor }. filters: { state, item }. */
export function useClearanceSearch(filters = {}) {
  return useInfiniteQuery({
    queryKey: workforceKeys.clearance(filters),
    queryFn: ({ pageParam, signal }) => api("/hr/clearance/search", { method: "POST", body: clean({ ...filters, cursor: pageParam }), signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
  });
}

/** GET /hr/staff/:id/exit -> { exit | null, history, youCan: { record } }: the Exit card. Waits while `enabled` is false. */
export const useStaffExit = (staffId, { enabled = true } = {}) =>
  useQuery({
    queryKey: workforceKeys.staffExit(staffId ?? ""),
    queryFn: enabled && staffId ? ({ signal }) => api(`/hr/staff/${at(staffId)}/exit`, { signal }) : skipToken,
    staleTime: 10_000,
  });

/** An exit changes the person's access, the lists and the card: read them all again (and the staff record, whose status and access follow). */
function useExitWrite(send, { creating = false, reauth = false } = {}) {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    gcTime: FORGET_AT_ONCE, // a note or a reason typed here is not kept in memory
    mutationFn: ({ idempotencyKey, ...rest }) => {
      if (creating) needsAttemptKey(idempotencyKey);
      const call = () => send({ idempotencyKey, ...rest });
      return reauth ? withReauth(call, confirmIdentity) : call();
    },
    onSuccess: () => Promise.all([workforceKeys.all, ["admin"]].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
    onError: (error) => (notConfirmed(error) ? undefined : queryClient.invalidateQueries({ queryKey: workforceKeys.all })),
  });
}

/** POST /hr/exits (IK, RA): mutate({ body, idempotencyKey }) -> 201 { exit }. */
export const useRecordExit = () => useExitWrite(({ body, idempotencyKey }) => api("/hr/exits", { method: "POST", body, idempotencyKey }), { creating: true, reauth: true });
/** POST /hr/exits/:id/last-working-date: mutate({ id, body: { version, lastWorkingDate, reason } }) -> { exit }. */
export const useChangeLastWorkingDate = () => useExitWrite(({ id, body }) => api(`/hr/exits/${at(id)}/last-working-date`, { method: "POST", body }));
/** POST /hr/exits/:id/withdraw: mutate({ id, body: { version, reason } }) -> { exit }. */
export const useWithdrawExit = () => useExitWrite(({ id, body }) => api(`/hr/exits/${at(id)}/withdraw`, { method: "POST", body }));
/** POST /hr/exits/:id/end-access (RA): mutate({ id, body: { version, reason } }) -> { exit }. */
export const useEndAccess = () => useExitWrite(({ id, body }) => api(`/hr/exits/${at(id)}/end-access`, { method: "POST", body }), { reauth: true });
/** POST /hr/exits/:id/clearance/:itemId/clear: mutate({ id, itemId, body: { outcome, note } }) -> { item }. */
export const useClearItem = () => useExitWrite(({ id, itemId, body }) => api(`/hr/exits/${at(id)}/clearance/${at(itemId)}/clear`, { method: "POST", body }));
/** POST /hr/exits/:id/clearance/:itemId/reopen: mutate({ id, itemId, body: { reason } }) -> { exit }. */
export const useReopenItem = () => useExitWrite(({ id, itemId, body }) => api(`/hr/exits/${at(id)}/clearance/${at(itemId)}/reopen`, { method: "POST", body }));

/** GET /hr/exits/:id -> { exit } (hr.exit.read hospital-wide); the key holds the id only. */
export const useExit = (exitId) =>
  useQuery({ queryKey: workforceKeys.exit(exitId ?? ""), queryFn: exitId ? ({ signal }) => api(`/hr/exits/${at(exitId)}`, { signal }) : skipToken, staleTime: 10_000, retry: false });

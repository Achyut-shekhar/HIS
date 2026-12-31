// Maintenance requests as server state (slice 32, requests builder), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/facilities.js. Searches are POSTs (the typed or chosen filters go in the body, never in a path or a key). The raise takes the attempt's
// Idempotency-Key. The photo travels as a raw body (PUT) and is read back as a Blob from the authenticated GET; no photo, place or description goes in a key.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { facilitiesKeys } from "../facilities.keys.js";

const at = (id) => encodeURIComponent(id);
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== false));

// ---- Reads
/** GET /facilities/lookups -> { units, technicians } (technicians only for a caller who may assign). */
export const useLookups = () => useQuery({ queryKey: facilitiesKeys.lookups, queryFn: ({ signal }) => api("/facilities/lookups", { signal }), staleTime: 60_000 });

/** POST /facilities/lookups/assets { unitId } -> { assets } (the raise form's picker; waits for a unit). */
export const useLookupAssets = (unitId) =>
  useQuery({
    queryKey: facilitiesKeys.lookupAssets(unitId || "none"),
    queryFn: unitId ? ({ signal }) => api("/facilities/lookups/assets", { method: "POST", body: { unitId }, signal }) : skipToken,
    staleTime: 30_000,
  });

/** A paged POST search: the answer's nextCursor goes back in the body. */
function useSearch(path, queryKey, filters) {
  return useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) => api(path, { method: "POST", body: clean({ ...filters, cursor: pageParam }), signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
  });
}
/** POST /facilities/requests/search (tab, unit, category, priority, assignee, repeat fault, overdue). */
export const useRequestsSearch = (filters) => useSearch("/facilities/requests/search", facilitiesKeys.requests(filters), { ...filters, repeatFault: filters.repeatFault || undefined, overdue: filters.overdue || undefined });
/** POST /facilities/requests/mine/search { state }. */
export const useMyRequests = (filters) => useSearch("/facilities/requests/mine/search", facilitiesKeys.myRequests(filters), filters);
/** POST /facilities/requests/work/search { state }. */
export const useMyWork = (filters) => useSearch("/facilities/requests/work/search", facilitiesKeys.myWork(filters), filters);
/** POST /facilities/requests/sign-off/search { unitId }. */
export const useToSignOff = (filters) => useSearch("/facilities/requests/sign-off/search", facilitiesKeys.toSignOff(filters), filters);
/** POST /facilities/escalations/search { priority, kind, openOnly }. */
export const useEscalations = (filters) => useSearch("/facilities/escalations/search", facilitiesKeys.escalations(filters), { ...filters, openOnly: filters.openOnly });

/** GET /facilities/requests/:id -> { request }. */
export const useRequest = (id) => useQuery({ queryKey: facilitiesKeys.request(id), queryFn: ({ signal }) => api(`/facilities/requests/${at(id)}`, { signal }), staleTime: 5_000 });

/** GET /facilities/requests/:id/photo as a Blob (the page makes an object URL from it and revokes it). Waits until the request says it has a photo. */
export const useRequestPhoto = (id, { enabled = true } = {}) =>
  useQuery({
    queryKey: facilitiesKeys.requestPhoto(id),
    queryFn: enabled ? ({ signal }) => api(`/facilities/requests/${at(id)}/photo`, { signal, as: "blob" }) : skipToken,
    staleTime: 60_000,
    retry: false,
  });

/** GET /facilities/requests/counts -> the menu and tab counts, polled every minute (passive: it must not keep an idle session alive). */
export const useCounts = ({ enabled = true } = {}) =>
  useQuery({
    queryKey: facilitiesKeys.counts,
    queryFn: enabled ? ({ signal }) => api("/facilities/requests/counts", { signal, passive: true }) : skipToken,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

/** GET /facilities/limits -> { limits }. */
export const useLimits = () => useQuery({ queryKey: facilitiesKeys.limits, queryFn: ({ signal }) => api("/facilities/limits", { signal }), staleTime: 10_000 });

// ---- Writes: what a request changes is read again (lists, the request, the counts)
function useWrite(call) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: facilitiesKeys.all });
  return useMutation({
    mutationFn: call,
    onSuccess: (data) => {
      // A state action answers the changed request: show it at once, then read everything again.
      if (data?.request?.id) queryClient.setQueryData(facilitiesKeys.request(data.request.id), { request: data.request });
      return refresh();
    },
    onError: refresh,
  });
}

/** POST /facilities/requests (IK) -> 201 { request }: mutate({ body, idempotencyKey }). */
export const useRaiseRequest = () =>
  useWrite(({ body, idempotencyKey }) => {
    needsAttemptKey(idempotencyKey);
    return api("/facilities/requests", { method: "POST", body, idempotencyKey });
  });

/** PUT /facilities/requests/:id/photo (the RAW image is the body) -> { mediaType, byteSize }: mutate({ id, file }). */
export const useUploadPhoto = () => useWrite(({ id, file }) => api(`/facilities/requests/${at(id)}/photo`, { method: "PUT", rawBody: file }));

/** The state actions: mutate({ id, body }) -> { request }. */
const action = (suffix) => ({ id, body }) => api(`/facilities/requests/${at(id)}/${suffix}`, { method: "POST", body });
export const useAssign = () => useWrite(action("assign"));
export const useReassign = () => useWrite(action("reassign"));
export const useStart = () => useWrite(action("start"));
export const useWaitingParts = () => useWrite(action("waiting-parts"));
export const useWorkDone = () => useWrite(action("done"));
export const useSignOff = () => useWrite(action("sign-off"));
export const useCloseWithoutSignOff = () => useWrite(action("close"));
export const useCancel = () => useWrite(action("cancel"));

/** PUT /facilities/limits/:priority -> { limit }: mutate({ priority, body }). */
export const useUpdateLimit = () => useWrite(({ priority, body }) => api(`/facilities/limits/${at(priority)}`, { method: "PUT", body }));

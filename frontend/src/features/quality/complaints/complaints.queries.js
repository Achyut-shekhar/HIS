// The complaint screens' server state (slice 35), all through TanStack Query. Paths are exactly those of the header of shared/src/contracts/complaints.js.
// Searches are POSTs (filters go in the body, never in an address or a key). The creating POST (add a note; recording is ./record/) carry the attempt's Idempotency-Key.
// Every write reads the complaint tree again (a complaint moves between tabs and the counts change); a step that answers the changed complaint shows it at once.
import { keepPreviousData, skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { complaintKeys } from "./complaints.keys.js";

const at = (id) => encodeURIComponent(id);
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""));

/** GET /quality/complaints/lookups: categories, sources, ways received, reply methods, outcomes, departments, limits. */
export const useComplaintLookups = ({ enabled = true } = {}) =>
  useQuery({ queryKey: complaintKeys.lookups, queryFn: enabled ? ({ signal }) => api("/quality/complaints/lookups", { signal }) : skipToken, staleTime: 5 * 60_000, refetchOnWindowFocus: false });

/** POST /quality/complaints/search { tab, filters }: a paged list, the answer's nextCursor goes back in the body. */
export const useComplaints = (filters) =>
  useInfiniteQuery({
    queryKey: complaintKeys.list(filters),
    queryFn: ({ pageParam, signal }) => api("/quality/complaints/search", { method: "POST", body: clean({ ...filters, cursor: pageParam }), signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  });

/** GET /quality/complaints/:id -> { complaint } for the signed-in person. */
export const useComplaint = (id) =>
  useQuery({ queryKey: complaintKeys.one(id), queryFn: ({ signal }) => api(`/quality/complaints/${at(id)}`, { signal }), staleTime: 5_000, refetchOnWindowFocus: false });

/** GET /quality/complaints/counts, polled every minute and passively (it must not keep an idle session alive). */
export const useComplaintCounts = ({ enabled = true } = {}) =>
  useQuery({
    queryKey: complaintKeys.counts,
    queryFn: enabled ? ({ signal }) => api("/quality/complaints/counts", { signal, passive: true }) : skipToken,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

// ---- Writes
function useWrite(call) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: complaintKeys.all });
  return useMutation({
    mutationFn: call,
    onSuccess: (data) => {
      if (data?.complaint?.id && data.complaint.timeline) queryClient.setQueryData(complaintKeys.one(data.complaint.id), { complaint: data.complaint });
      return refresh();
    },
    onError: refresh,
  });
}
const post = (path, body, idempotencyKey) => api(path, { method: "POST", body, ...(idempotencyKey ? { idempotencyKey } : {}) });
const creating = ({ body, idempotencyKey }, path) => {
  needsAttemptKey(idempotencyKey);
  return post(path, body, idempotencyKey);
};

/** mutate({ body: replyRequest }) -> { complaint }. */
export const useReply = (id) => useWrite(({ body }) => post(`/quality/complaints/${at(id)}/reply`, body));
/** mutate({ body: closeRequest }) -> { complaint }. */
export const useClose = (id) => useWrite(({ body }) => post(`/quality/complaints/${at(id)}/close`, body));
/** mutate({ body: reassignRequest }) -> { complaint }. */
export const useReassign = (id) => useWrite(({ body }) => post(`/quality/complaints/${at(id)}/reassign`, body));
/** mutate({ body: dueDateRequest }) -> { complaint }. */
export const useChangeDueDate = (id) => useWrite(({ body }) => post(`/quality/complaints/${at(id)}/due-date`, body));
/** mutate({ body: withdrawRequest }) -> { complaint }. */
export const useWithdraw = (id) => useWrite(({ body }) => post(`/quality/complaints/${at(id)}/withdraw`, body));
/** mutate({ body: noteRequest, idempotencyKey }) -> 201 { complaint }. */
export const useAddNote = (id) => useWrite((v) => creating(v, `/quality/complaints/${at(id)}/notes`));

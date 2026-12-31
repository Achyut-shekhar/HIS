// The incident screens' server state (slice 34), all through TanStack Query. Paths are exactly those of the header of shared/src/contracts/incidents.js.
// Searches are POSTs (the filters go in the body, never in an address or a key). The creating POSTs (report, add an action, add a note) carry the attempt's
// Idempotency-Key. The person picker's text goes in the query string (a staff name, never patient data) and never in a key. Every write reads the incident
// tree again (an incident moves between tabs, and the counts change); an action that answers the changed incident shows it at once.
import { keepPreviousData, skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { incidentKeys } from "./incidents.keys.js";

const at = (id) => encodeURIComponent(id);
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== false));

// ---- Reads
/** GET /quality/incidents/lookups: categories, harm levels, factors, units, due defaults. */
export const useLookups = () => useQuery({ queryKey: incidentKeys.lookups, queryFn: ({ signal }) => api("/quality/incidents/lookups", { signal }), staleTime: 5 * 60_000, refetchOnWindowFocus: false });

/** A paged POST search: the answer's nextCursor goes back in the body. */
function useSearch(path, queryKey, body, enabled = true) {
  return useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) => api(path, { method: "POST", body: clean({ ...body, cursor: pageParam }), signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
    placeholderData: keepPreviousData,
    enabled,
  });
}
/** POST /quality/incidents/mine/search { status? }. */
export const useMyReports = (filters = {}) => useSearch("/quality/incidents/mine/search", incidentKeys.mine(filters), filters);
/** POST /quality/incidents/work/search { tab } with TO_INVESTIGATE or MY_ACTIONS. */
export const useMyWork = (tab) => useSearch("/quality/incidents/work/search", incidentKeys.work(tab), { tab });
/** POST /quality/incidents/search (status, category, unitId, serious, overdue, from, to). */
export const useIncidents = (filters, { enabled = true } = {}) => useSearch("/quality/incidents/search", incidentKeys.list(filters), filters, enabled);
/** POST /quality/incident-actions/search { filter } with OVERDUE, OPEN or DONE. */
export const useActionsList = (filter) => useSearch("/quality/incident-actions/search", incidentKeys.actions(filter), { filter });

/** GET /quality/incidents/:id -> { incident } for the signed-in person. */
export const useIncident = (id) => useQuery({ queryKey: incidentKeys.one(id), queryFn: ({ signal }) => api(`/quality/incidents/${at(id)}`, { signal }), staleTime: 5_000, refetchOnWindowFocus: false });

/** GET /quality/incidents/counts, polled every minute and passively (it must not keep an idle session alive). */
export const useIncidentCounts = ({ enabled = true } = {}) =>
  useQuery({
    queryKey: incidentKeys.counts,
    queryFn: enabled ? ({ signal }) => api("/quality/incidents/counts", { signal, passive: true }) : skipToken,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

/**
 * GET /quality/incident-people -> { staff: [{ staffId, fullName, designation, department }] }. No `q`: the first 500 by name. `q` of 2 or more characters:
 * names starting with it, at most 50. `n` tells apart the answers of different texts of the same length (the text itself never goes in a key).
 */
export const usePeople = ({ q = "", n = 0, enabled = true } = {}) =>
  useQuery({
    queryKey: incidentKeys.people(q.length, n),
    queryFn: enabled ? ({ signal }) => api(q.length >= 2 ? `/quality/incident-people?q=${encodeURIComponent(q)}` : "/quality/incident-people", { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });

// ---- Writes
function useWrite(call) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: incidentKeys.all });
  return useMutation({
    mutationFn: call,
    onSuccess: (data) => {
      // A step answers the changed incident for the caller: show it at once, then read everything again.
      if (data?.incident?.id) queryClient.setQueryData(incidentKeys.one(data.incident.id), { incident: data.incident });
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

/** mutate({ body: reportIncidentRequest, idempotencyKey }) -> 201 { incident } (the reporter's view). */
export const useReportIncident = () => useWrite((v) => creating(v, "/quality/incidents"));
/** mutate({ body: gradeRequest }) -> { incident }. */
export const useGrade = (id) => useWrite(({ body }) => post(`/quality/incidents/${at(id)}/grade`, body));
/** mutate({ body: investigatorRequest }) -> { incident }. */
export const useChangeInvestigator = (id) => useWrite(({ body }) => post(`/quality/incidents/${at(id)}/investigator`, body));
/** mutate({ body: dueDateRequest }) -> { incident }. */
export const useChangeDueDate = (id) => useWrite(({ body }) => post(`/quality/incidents/${at(id)}/due-date`, body));
/** mutate({ body: findingsRequest }) -> { incident }. */
export const useRecordFindings = (id) => useWrite(({ body }) => post(`/quality/incidents/${at(id)}/findings`, body));
/** mutate({ body: addActionRequest, idempotencyKey }) -> 201 { incident }. */
export const useAddAction = (id) => useWrite((v) => creating(v, `/quality/incidents/${at(id)}/actions`));
/** mutate({ body: noteRequest, idempotencyKey }) -> 201 { incident }. */
export const useAddNote = (id) => useWrite((v) => creating(v, `/quality/incidents/${at(id)}/notes`));
/** mutate({ body: closeRequest }) -> { incident }. */
export const useClose = (id) => useWrite(({ body }) => post(`/quality/incidents/${at(id)}/close`, body));
/** mutate({ body: declineRequest }) -> { incident }. */
export const useDecline = (id) => useWrite(({ body }) => post(`/quality/incidents/${at(id)}/decline`, body));
/** mutate({ body: actionDoneRequest }) -> { incident }: for the action's owner. */
export const useActionDone = (actionId) => useWrite(({ body }) => post(`/quality/incident-actions/${at(actionId)}/done`, body));
/** mutate({ body: actionDropRequest }) -> { incident }. */
export const useActionDrop = (actionId) => useWrite(({ body }) => post(`/quality/incident-actions/${at(actionId)}/drop`, body));

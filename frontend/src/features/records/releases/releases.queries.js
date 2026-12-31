// The Releases page's server state, all through TanStack Query. Paths are exactly those of the header of shared/src/contracts/records.js.
// The log is a cursor-paged POST search read again every 30 seconds; the patient search is a POST; New request is a creating POST that carries
// the attempt's Idempotency-Key. Every write reads the whole releases tree again.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { postJson, useSearchList } from "../../../shared/search-list.queries.js";
import { RECORDS_ROOT, releaseKeys } from "./releases.keys.js";

const enc = encodeURIComponent;

export const TAB_STATUSES = Object.freeze({
  REQUESTED: ["REQUESTED"],
  TO_RELEASE: ["APPROVED"],
  RELEASED: ["RELEASED"],
  CLOSED: ["REFUSED", "CANCELLED"],
});

/** The release log of one tab: pages of { now, rows, nextCursor }. `filters`: { requesterKind, patientText, requestedFrom, requestedTo, search }. */
export function useReleaseLog(tab, filters) {
  const { requesterKind = null, patientText = "", requestedFrom = null, requestedTo = null, search = 0 } = filters;
  const body = { statuses: TAB_STATUSES[tab] };
  if (requesterKind) body.requesterKind = requesterKind;
  if (patientText) body.patientText = patientText;
  if (requestedFrom) body.requestedFrom = requestedFrom;
  if (requestedTo) body.requestedTo = requestedTo;
  return useSearchList({ key: releaseKeys.list({ tab, requesterKind, requestedFrom, requestedTo, search }), path: "/records/releases/search", body, enabled: true });
}

/** mutate({ request: { text, cursor? } }) -> { rows: [ReleasePatientRow], nextCursor }. A search is not kept. */
export function useReleasePatientSearch() {
  return useMutation({ mutationFn: ({ request }) => postJson("/records/releases/patients/search", request) });
}

function useWrite(mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => queryClient.invalidateQueries({ queryKey: RECORDS_ROOT }) });
}

/** mutate({ body: createReleaseRequest, idempotencyKey }) -> 201 { release }. */
export const useCreateRelease = () =>
  useWrite(({ body, idempotencyKey }) => {
    needsAttemptKey(idempotencyKey);
    return api("/records/releases", { method: "POST", body, idempotencyKey });
  });
/** mutate({ body: cancelReleaseRequest }) -> { release }. */
export const useCancelRelease = (id) => useWrite(({ body }) => api(`/records/releases/${enc(id)}/cancel`, { method: "POST", body }));
/** mutate({ body: recordReleaseRequest }) -> { release }. Writes an access record per stay on the server. */
export const useRecordRelease = (id) => useWrite(({ body }) => api(`/records/releases/${enc(id)}/release`, { method: "POST", body }));
/** mutate() -> ReleaseSlip. Read when Print is pressed (each print is an access record on the server), never on its own. */
export function usePrintSlipData() {
  return useMutation({ mutationFn: ({ id }) => api(`/records/releases/${enc(id)}/slip`) });
}

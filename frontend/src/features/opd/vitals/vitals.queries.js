// Vitals, all through TanStack Query (screens never call api()).
//
// - The worklist (GET /opd/vitals/worklist) reads again every 15 seconds,
//   the repeats as passive reads, as the queues do.
// - A visit's vitals (GET /opd/visits/:id/vitals) is read once per screen.
// - Recording a set carries the attempt's Idempotency-Key, so a retry never
//   records it twice; entered in error carries the set's version (a stale
//   one is a 409 conflict).
// - After a write the visit's vitals, the worklist and the doctor's queue
//   (its out-of-range flag) are read again.
//
// The answers (shared/src/contracts/clinical.js):
//   Worklist: { serviceDate, rangeSet, doctors: [{ doctor, department, visits:
//     [{ id, version, status, token, visitType, patient, vitals: { count, lastRecordedAt, outOfRange, noRange } }] }] }
//   A visit's vitals: { visit, ageYears, rangeSet, ranges: { MEASURE: { low, high } }, sets: [VitalsSet] }
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { opdKeys, opdMutationKeys } from "../opd.keys.js";
import { usePolled } from "../opd.queries.js";

const visitPath = (visitId) => `/opd/visits/${encodeURIComponent(visitId)}`;

/** Today's visits waiting for or with a doctor, for vitals; read again every 15 s. */
export function useVitalsWorklist() {
  return usePolled(opdKeys.vitalsWorklist, "/opd/vitals/worklist");
}

/** One visit's vitals sets and the ranges in force. `visitId` must be a UUID; pass enabled: false for anything else. */
export function useVisitVitals(visitId, { enabled = true } = {}) {
  return useQuery({
    queryKey: opdKeys.visitVitals(visitId),
    queryFn: enabled ? ({ signal }) => api(`${visitPath(visitId)}/vitals`, { signal }) : skipToken,
    staleTime: 15_000,
    refetchOnWindowFocus: false, // a clinical read is logged; focus changes are not a reason to read again
  });
}

function afterVitalsWrite(queryClient, visitId) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: opdKeys.visitVitals(visitId) }),
    queryClient.invalidateQueries({ queryKey: opdKeys.vitalsWorklist }),
    queryClient.invalidateQueries({ queryKey: opdKeys.myQueue }),
  ]);
}

/** POST /opd/visits/:id/vitals: mutate({ body, idempotencyKey }). */
export function useRecordVitals(visitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: opdMutationKeys.recordVitals(visitId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${visitPath(visitId)}/vitals`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => afterVitalsWrite(queryClient, visitId),
  });
}

/** POST /opd/vitals/:id/entered-in-error: mutate({ vitalsId, reason, version }). */
export function useVitalsInError(visitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: opdMutationKeys.vitalsInError(visitId),
    mutationFn: ({ vitalsId, reason, version }) =>
      api(`/opd/vitals/${encodeURIComponent(vitalsId)}/entered-in-error`, { method: "POST", body: { reason, version } }),
    onSuccess: () => afterVitalsWrite(queryClient, visitId),
  });
}

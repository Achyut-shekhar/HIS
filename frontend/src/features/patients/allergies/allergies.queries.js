// A patient's allergies, all through TanStack Query (screens never call api()).
//
// - GET /patients/:id/allergies is logged by the server as an access to the
//   patient's allergy list, so it is read once per screen: no reading again
//   on window focus, and the banner and the consultation's Allergies panel
//   share one read (the same key). With a visitId the answer also carries
//   that visit's latest allergy review.
// - Adding one carries the attempt's Idempotency-Key; entered in error and
//   "No known allergies" carry the version they were based on (a stale one
//   is a 409 conflict), so a repeat fails safely.
// - After any change every read of the patient's allergies is read again
//   (the banner's and the consultation's).
//
// The answer (AllergyView): { state: UNKNOWN | NONE_KNOWN | HAS_ALLERGIES,
//   version (of the patient's allergy state), listDigest (the list as sent,
//   for the visit's review), allergies: [{ id, substance, reaction, severity,
//   status: ACTIVE | ENTERED_IN_ERROR, errorReason, version, recordedAt,
//   recordedBy: { displayName } }], review: null | { reviewedAt,
//   reviewedBy: { displayName }, listDigest } (only with a visitId) }.
//
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { patientKeys, patientMutationKeys } from "../patients.keys.js";

const base = (patientId) => `/patients/${encodeURIComponent(patientId)}/allergies`;

/**
 * One patient's allergies (AllergyView), with `visitId`'s review when given.
 * `patientId` (and `visitId`) must be UUIDs; pass enabled: false for anything
 * else, and for users who may not read allergies (nothing is asked).
 */
export function usePatientAllergies(patientId, { visitId = null, enabled = true } = {}) {
  return useQuery({
    queryKey: patientKeys.allergies(patientId, visitId),
    queryFn: enabled
      ? ({ signal }) => api(visitId ? `${base(patientId)}?visitId=${encodeURIComponent(visitId)}` : base(patientId), { signal })
      : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false, // every read is logged as an access
  });
}

const readAgain = (queryClient, patientId) => queryClient.invalidateQueries({ queryKey: patientKeys.allergiesOf(patientId) });

/** POST /patients/:id/allergies: mutate({ body: { substance, reaction, severity }, idempotencyKey }). */
export function useAddAllergy(patientId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: patientMutationKeys.addAllergy(patientId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(base(patientId), { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => readAgain(queryClient, patientId),
  });
}

/** POST /patients/:id/allergies/:allergyId/entered-in-error: mutate({ allergyId, reason, version }). */
export function useAllergyInError(patientId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: patientMutationKeys.allergyInError(patientId),
    mutationFn: ({ allergyId, reason, version }) =>
      api(`${base(patientId)}/${encodeURIComponent(allergyId)}/entered-in-error`, { method: "POST", body: { reason, version } }),
    onSuccess: () => readAgain(queryClient, patientId),
  });
}

/** POST /patients/:id/allergies/none-known: mutate({ version }) (the allergy state's version). */
export function useNoKnownAllergies(patientId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: patientMutationKeys.noneKnown(patientId),
    mutationFn: ({ version }) => api(`${base(patientId)}/none-known`, { method: "POST", body: { version } }),
    onSuccess: () => readAgain(queryClient, patientId),
  });
}

/** Reads every allergy list of the patient again (after a review made by another feature). */
export function useReadAllergiesAgain() {
  const queryClient = useQueryClient();
  return (patientId) => readAgain(queryClient, patientId);
}

// The visit outcome's server state (slice 7), all through TanStack Query.
//
// - A visit's outcome (GET /opd/visits/:id/outcome -> { visitId, outcome }) is
//   logged by the server as an access, so it is read once per screen (no
//   reading again on window focus). Saving (PUT, with the outcome's version:
//   0 when none is saved yet; a stale one is a 409) answers with the outcome,
//   which replaces the one in the cache.
// - Follow-ups (GET /opd/follow-ups?date= -> { date, followUps }) and
//   referrals (GET /opd/referrals?status=OPEN -> { referrals }) are the front
//   office's lists. Both read again when a screen is opened.
//
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { opdKeys, opdMutationKeys } from "../opd.keys.js";

const visitPath = (visitId) => `/opd/visits/${encodeURIComponent(visitId)}`;

/** The visit's outcome ({ visitId, outcome: null | {...} }). `visitId` must be a UUID; pass enabled: false for anything else. */
export function useVisitOutcome(visitId, { enabled = true } = {}) {
  return useQuery({
    queryKey: opdKeys.visitOutcome(visitId),
    queryFn: enabled ? ({ signal }) => api(`${visitPath(visitId)}/outcome`, { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false, // every read is logged as an access
  });
}

/** PUT /opd/visits/:id/outcome: mutate({ body: { version, kind, ... } }) -> { visitId, outcome }. */
export function useSaveOutcome(visitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: opdMutationKeys.saveOutcome(visitId),
    mutationFn: ({ body }) => api(`${visitPath(visitId)}/outcome`, { method: "PUT", body }),
    onSuccess: (answer) => {
      if (answer && "outcome" in answer) queryClient.setQueryData(opdKeys.visitOutcome(visitId), answer);
      else queryClient.invalidateQueries({ queryKey: opdKeys.visitOutcome(visitId) });
      // A changed outcome can cancel a referral or an admission request.
      return Promise.all([queryClient.invalidateQueries({ queryKey: opdKeys.referrals }), queryClient.invalidateQueries({ queryKey: ["inpatient"] })]);
    },
  });
}

/** The follow-ups due on `date` (YYYY-MM-DD): { date, followUps }. */
export function useFollowUps(date) {
  return useQuery({
    queryKey: opdKeys.followUps(date),
    queryFn: date ? ({ signal }) => api(`/opd/follow-ups?date=${encodeURIComponent(date)}`, { signal }) : skipToken,
    staleTime: 0,
  });
}

/** The open referrals: { referrals }. */
export function useReferrals() {
  return useQuery({
    queryKey: opdKeys.referrals,
    queryFn: ({ signal }) => api("/opd/referrals?status=OPEN", { signal }),
    staleTime: 0,
  });
}

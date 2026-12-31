// The midnight census screens' server state (slice 17, W6), all through TanStack Query.
//
// - The list (GET /inpatient/census -> { firstDate, today, entries }) and one day (GET /inpatient/census/:date ->
//   { census }) are read when the screen opens. Nothing polls: the census is taken once a night.
// - Run again (POST /inpatient/census/:date/rerun, creating, Idempotency-Key) needs recent authentication, so it runs
//   inside withReauth: on reauth_required the re-authentication dialog asks, then the same request goes once more with
//   the same key. It answers { census, changes }; every census and inpatient read is then read again.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { useConfirmIdentity, withReauth } from "../../platform/auth/index.js";
import { inpatientKeys } from "../inpatient.keys.js";
import { censusKeys, censusMutationKeys } from "./census.keys.js";

const enc = encodeURIComponent;

/** The days list. `range`: { from?, to? } as YYYY-MM-DD; none asks for the server's default window (the last 31 days). */
export function useCensusList(range = {}) {
  const query = new URLSearchParams(Object.entries(range).filter(([, v]) => v)).toString();
  return useQuery({
    queryKey: censusKeys.list(range),
    queryFn: ({ signal }) => api(`/inpatient/census${query ? `?${query}` : ""}`, { signal }),
    staleTime: 30_000,
  });
}

/** One day ({ census }). `date` must be YYYY-MM-DD; `version` a whole number or null for the latest. */
export function useCensusDay(date, version = null, { enabled = true } = {}) {
  return useQuery({
    queryKey: censusKeys.day(date, version),
    queryFn: enabled ? ({ signal }) => api(`/inpatient/census/${enc(date)}${version ? `?version=${version}` : ""}`, { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

/** POST /inpatient/census/:date/rerun (IK, recent authentication): mutate({ body: { reason }, idempotencyKey }) -> { census, changes }. */
export function useCensusRerun(date) {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationKey: censusMutationKeys.rerun(date),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return withReauth(() => api(`/inpatient/census/${enc(date)}/rerun`, { method: "POST", body, idempotencyKey }), confirmIdentity);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: inpatientKeys.all }),
    // A refusal (a run in progress, a date not allowed) may mean the page is out of date.
    onError: () => queryClient.invalidateQueries({ queryKey: censusKeys.all }),
  });
}

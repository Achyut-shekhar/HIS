// The feedback actions' server state (slice 35), through TanStack Query. Paths are exactly those of the header of shared/src/contracts/feedback.js. The creating
// POSTs (a slip, a paper form) carry the attempt's Idempotency-Key. The status of a visit or stay is a POST (the source goes in the body); its key holds the kind and
// a random id only. A slip's link (with its token) is never put in the query cache: it lives in the component that prints it, and is dropped after printing.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { feedbackKeys } from "./feedback.keys.js";

const sourceId = (source) => (source.kind === "OPD_VISIT" ? source.encounterId : source.admissionId);

/** POST /quality/feedback/sources/status { source } -> { kind, state, canPrint, canEnterPaper, openLinkExpiresOn, response, refusal, lastSlipDay }. */
export const useSourceStatus = (source, { enabled = true } = {}) =>
  useQuery({
    queryKey: feedbackKeys.source(source.kind, sourceId(source)),
    queryFn: enabled ? ({ signal }) => api("/quality/feedback/sources/status", { method: "POST", body: { source }, signal }) : skipToken,
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });

function useWrite(path, source) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: feedbackKeys.source(source.kind, sourceId(source)) });
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(path, { method: "POST", body, idempotencyKey });
    },
    onSuccess: refresh,
    onError: refresh,
  });
}
/** mutate({ body: linkRequest, idempotencyKey }) -> 201 { linkId, url|null, expiresOn, departmentName, serviceDate, kind }. */
export const useMakeSlip = (source) => useWrite("/quality/feedback/links", source);
/** mutate({ body: paperRequest, idempotencyKey }) -> 201 { responseId, complaintNumber|null }. */
export const useEnterPaper = (source) => useWrite("/quality/feedback/paper", source);

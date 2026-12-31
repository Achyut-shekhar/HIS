// The Retention page's server state. Paths are exactly those of the header of shared/src/contracts/records.js. Propose change is a creating POST that
// carries the attempt's Idempotency-Key. Nothing changes until the medical superintendent approves, so a proposal reads the page again and nothing more.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { retentionKeys } from "./retention.keys.js";

/** GET /records/retention-rules -> { rules, inForce }. */
export function useRetentionRules({ enabled = true } = {}) {
  return useQuery({
    queryKey: retentionKeys.rules,
    queryFn: enabled ? ({ signal }) => api("/records/retention-rules", { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/** mutate({ body: retentionProposalRequest, idempotencyKey }) -> 201 { approvalRequest }. */
export function useProposeRetention() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/records/retention-rules/proposals", { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: retentionKeys.all }),
  });
}

// The purchase approval limits server state (slice 29, E10), through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/stores.js. A limit change is a PROPOSAL (201 with the approval request): nothing changes until the medical superintendent
// approves, and the write asks for a recent re-authentication (the dialog asks for the password and the same request is sent once more).
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { approvalKeys } from "../../platform/approvals/approvals.keys.js";
import { useConfirmIdentity, withReauth } from "../../platform/auth/index.js";
import { storesKeys } from "../stores.keys.js";

/** GET /pharmacy/approval-limits -> { limits, pendingChanges, youCan: { propose } }. */
export function usePurchaseLimits({ enabled = true } = {}) {
  return useQuery({
    queryKey: storesKeys.approvalLimits,
    queryFn: enabled ? ({ signal }) => api("/pharmacy/approval-limits", { signal }) : skipToken,
    staleTime: 15_000,
  });
}

/** mutate({ body: { roleCode, scope, maxPaise, validFrom, reason }, idempotencyKey }) -> 201 { approvalRequest }. */
export function useProposePurchaseLimitChange() {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return withReauth(() => api("/pharmacy/approval-limit-changes", { method: "POST", body, idempotencyKey }), confirmIdentity);
    },
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: storesKeys.approvalLimits }), queryClient.invalidateQueries({ queryKey: approvalKeys.mine() })]),
    // A change already waiting for the role and kind: read the list again so it shows.
    onError: () => queryClient.invalidateQueries({ queryKey: storesKeys.approvalLimits }),
  });
}

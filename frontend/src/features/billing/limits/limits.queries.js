// The approval limits and billing settings server state (slice 28, E2), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/billing-controls.js. A limit change is a PROPOSAL (201 with the approval request): nothing changes until the medical
// superintendent approves. Both writes ask for a recent re-authentication: the dialog asks for the password and the same request (same body, same
// Idempotency-Key) is sent once more.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { approvalKeys } from "../../platform/approvals/approvals.keys.js";
import { useConfirmIdentity, withReauth } from "../../platform/auth/index.js";
import { billingKeys } from "../billing.keys.js";
import { limitKeys } from "./limits.keys.js";

/** GET /billing/approval-limits -> { limits, pendingChanges, youCan: { propose, changeSettings } }. */
export function useApprovalLimits({ enabled = true } = {}) {
  return useQuery({
    queryKey: limitKeys.list,
    queryFn: enabled ? ({ signal }) => api("/billing/approval-limits", { signal }) : skipToken,
    staleTime: 15_000,
  });
}

/** GET /billing/settings -> { settings: { interimEveryDays, version, changedAt, changedBy } }. */
export function useBillingSettings({ enabled = true } = {}) {
  return useQuery({
    queryKey: limitKeys.settings,
    queryFn: enabled ? ({ signal }) => api("/billing/settings", { signal }) : skipToken,
    staleTime: 15_000,
  });
}

/** mutate({ body: { roleCode, scope, maxPaise, reason }, idempotencyKey }) -> 201 { approvalRequest }. */
export function useProposeLimitChange() {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return withReauth(() => api("/billing/approval-limit-changes", { method: "POST", body, idempotencyKey }), confirmIdentity);
    },
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: limitKeys.all }), queryClient.invalidateQueries({ queryKey: approvalKeys.mine() })]),
    // A change already waiting for the role and scope: read the list again so it shows.
    onError: () => queryClient.invalidateQueries({ queryKey: limitKeys.all }),
  });
}

/** mutate({ interimEveryDays, version }) -> { settings }; 409 conflict when the version is stale. */
export function useUpdateSettings() {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationFn: (body) => withReauth(() => api("/billing/settings", { method: "PUT", body }), confirmIdentity),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: billingKeys.all }),
    onError: () => queryClient.invalidateQueries({ queryKey: limitKeys.settings }),
  });
}

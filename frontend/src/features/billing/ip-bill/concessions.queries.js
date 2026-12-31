// The inpatient concessions' server state (slice 28, E3), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/billing-controls.js. A proposal creates a concession and its approval request (201): nothing changes on the bill until the approver
// decides, so a write reads the billing and inpatient screens and the user's own requests again. Proposing asks for a recent re-authentication (the
// dialog asks for the password; the same request and Idempotency-Key are sent once more).
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { inpatientKeys } from "../../inpatient/index.js";
import { approvalKeys } from "../../platform/approvals/approvals.keys.js";
import { useConfirmIdentity, withReauth } from "../../platform/auth/index.js";
import { billingKeys } from "../billing.keys.js";

const enc = encodeURIComponent;
/** Under ["billing"], so every billing write refreshes it. */
export const concessionKeys = Object.freeze({ one: (admissionId) => Object.freeze([...billingKeys.all, "concessions", admissionId]) });

function useReadAgain() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: billingKeys.all }),
      queryClient.invalidateQueries({ queryKey: inpatientKeys.all }),
      queryClient.invalidateQueries({ queryKey: approvalKeys.mine() }),
    ]);
}

/** GET /billing/admissions/:id/concessions -> { admissionId, concessions, position, youCan: { propose, withdrawIds } }. */
export function useConcessions(admissionId, { enabled = true } = {}) {
  return useQuery({
    queryKey: concessionKeys.one(admissionId),
    queryFn: enabled ? ({ signal }) => api(`/billing/admissions/${enc(admissionId)}/concessions`, { signal }) : skipToken,
    staleTime: 10_000,
  });
}

/** mutate({ body: { amountPaise, reasonCode, note }, idempotencyKey }) -> 201 { concession, approvalRequest }. */
export function useProposeConcession(admissionId) {
  const readAgain = useReadAgain();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return withReauth(() => api(`/billing/admissions/${enc(admissionId)}/concessions`, { method: "POST", body, idempotencyKey }), confirmIdentity);
    },
    onSuccess: readAgain,
    // A refusal means the position changed (a concession is waiting, a credit appeared): read it again.
    onError: readAgain,
  });
}

/** mutate({ id, version }) -> { concession } (withdraw your own pending proposal). */
export function useWithdrawConcession() {
  const readAgain = useReadAgain();
  return useMutation({
    mutationFn: ({ id, version }) => api(`/billing/concessions/${enc(id)}/withdraw`, { method: "POST", body: { version } }),
    onSuccess: readAgain,
    onError: readAgain,
  });
}

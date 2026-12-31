// Bed setup and room classes and deposits: server state (slice 17, W12), all through TanStack Query.
// - GET /inpatient/setup/wards -> { departments, classes, wards, pending } and GET /inpatient/setup/money ->
//   { classes, services, pending, reviewNote } are read when the screen opens.
// - POST /inpatient/setup/bed-proposals and /money-proposals (creating, Idempotency-Key) send a proposal: nothing
//   changes until another person approves it. Both answer { approvalId, pending }. A proposal also changes what the
//   approvals screens list, so those are read again.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { approvalKeys } from "../../platform/approvals/approvals.keys.js";
import { setupKeys, setupMutationKeys } from "./setup.keys.js";

export function useSetupWards() {
  return useQuery({ queryKey: setupKeys.wards, queryFn: ({ signal }) => api("/inpatient/setup/wards", { signal }), staleTime: 15_000 });
}

export function useSetupMoney() {
  return useQuery({ queryKey: setupKeys.money, queryFn: ({ signal }) => api("/inpatient/setup/money", { signal }), staleTime: 15_000 });
}

function useProposal(path, mutationKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(path, { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: setupKeys.all });
      queryClient.invalidateQueries({ queryKey: approvalKeys.all });
    },
    // A refusal (a proposal already waits, a bed no longer vacant, a stale version) means the list is out of date.
    onError: () => queryClient.invalidateQueries({ queryKey: setupKeys.all }),
  });
}

/** mutate({ body: bedSetupRequest, idempotencyKey }) -> { approvalId, pending }. */
export const useProposeBedChange = () => useProposal("/inpatient/setup/bed-proposals", setupMutationKeys.proposeBed);
/** mutate({ body: moneySetupRequest, idempotencyKey }) -> { approvalId, pending }. */
export const useProposeMoneyChange = () => useProposal("/inpatient/setup/money-proposals", setupMutationKeys.proposeMoney);

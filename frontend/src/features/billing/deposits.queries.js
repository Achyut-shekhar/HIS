// Advance deposits of admitted patients (slice 16, Billing step 3), all through TanStack Query.
//
// - The list is a POST search (rows name patients), cursor-paged, read again every 30 s while open (the repeats
//   passive). The typed text goes in the body only, never in a query key.
// - Taking a deposit is a creating POST: it carries the attempt's Idempotency-Key and refuses to send without one,
//   so a retry never takes a second deposit. It answers { receipt, balance }; the receipt goes in the cache.
//
// Answer shapes: shared/src/contracts/billing-deposits.js (header comment).
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DEPOSITS_REFRESH_SECONDS } from "@his/shared/contracts/inpatient";
import { api } from "../../shared/api.js";
import { needsAttemptKey } from "../../shared/attempt-key.js";
import { useSearchList } from "../../shared/search-list.queries.js";
import { inpatientKeys } from "../inpatient/index.js";
import { billingKeys, billingMutationKeys } from "./billing.keys.js";

export const DEPOSITS_POLL_MS = DEPOSITS_REFRESH_SECONDS * 1000;

/**
 * POST /billing/deposits/search { text?, lowOnly }: pages of { now, refreshSeconds, entries, nextCursor }. `searchNo` counts the
 * searches (it, not the typed text, is in the query key).
 */
export function useDepositSearch({ text, lowOnly, searchNo }) {
  return useSearchList({
    key: billingKeys.deposits({ lowOnly, searchNo }),
    path: "/billing/deposits/search",
    body: { ...(text ? { text } : {}), lowOnly },
    enabled: true,
    pollMs: DEPOSITS_POLL_MS,
  });
}

/** GET /billing/admissions/:id/deposits -> { admissionId, admissionNo, status, deposit, balance, receipts }. */
export function useAdmissionDeposits(admissionId, { enabled = true } = {}) {
  return useQuery({
    queryKey: billingKeys.admissionDeposits(admissionId),
    queryFn: enabled ? ({ signal }) => api(`/billing/admissions/${encodeURIComponent(admissionId)}/deposits`, { signal }) : skipToken,
    staleTime: 10_000,
  });
}

/** POST /billing/deposits: mutate({ body: { admissionId, amountPaise, mode, reference }, idempotencyKey }) -> { receipt, balance }. */
export function useTakeDeposit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: billingMutationKeys.takeDeposit,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/billing/deposits", { method: "POST", body, idempotencyKey });
    },
    onSuccess: ({ receipt }) => {
      if (receipt?.id) queryClient.setQueryData(billingKeys.receipt(receipt.id), receipt);
      // The deposits lists, my session's totals (a cash deposit is cash in the drawer) and the admission's own deposit status.
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: [...billingKeys.all, "deposits"] }),
        queryClient.invalidateQueries({ queryKey: [...billingKeys.all, "admission-deposits"] }),
        queryClient.invalidateQueries({ queryKey: billingKeys.cashierSession }),
        queryClient.invalidateQueries({ queryKey: inpatientKeys.all }),
      ]);
    },
  });
}

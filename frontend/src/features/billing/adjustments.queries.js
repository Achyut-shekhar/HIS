// Discounts and refunds (slice 10a), all through TanStack Query.
//
// - Proposing a discount or refund and paying a refund are creating POSTs:
//   they carry the attempt's Idempotency-Key and refuse to send without one.
//   Withdrawing sends the row's version (stale -> 409).
// - The two searches are POSTs (the rows carry patient names, which never go
//   in an address); they are reads, so they are read again only when asked.
// - A proposal also changes the user's own requests (approvals), and anything
//   that changes a charge's state is read again under ["billing"] (the bill,
//   fees due, orders due, my session's totals).
//
// Response shapes (spec section 4): { discount }, { refund }, { discounts,
// totals, nextCursor }, { refunds, nextCursor }.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QUEUE_REFRESH_SECONDS } from "@his/shared/contracts/opd";
import { api } from "../../shared/api.js";
import { needsAttemptKey } from "../../shared/attempt-key.js";
import { approvalKeys } from "../platform/approvals/approvals.keys.js";
import { billingKeys, billingMutationKeys } from "./billing.keys.js";

const at = (path, id) => `${path}/${encodeURIComponent(id)}`;
const POLL_MS = QUEUE_REFRESH_SECONDS * 1000;

function useReadAgain() {
  const queryClient = useQueryClient();
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: billingKeys.all }), queryClient.invalidateQueries({ queryKey: approvalKeys.mine() })]);
}

/** POST /billing/discounts: mutate({ body: { chargeId, amountPaise, reasonCode, note }, idempotencyKey }) -> { discount }. */
export function useProposeDiscount() {
  const readAgain = useReadAgain();
  return useMutation({
    mutationKey: billingMutationKeys.proposeDiscount,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/billing/discounts", { method: "POST", body, idempotencyKey });
    },
    onSuccess: readAgain,
  });
}

/** POST /billing/discounts/:id/withdraw: mutate({ id, version }). */
export function useWithdrawDiscount() {
  const readAgain = useReadAgain();
  return useMutation({
    mutationKey: billingMutationKeys.withdrawDiscount,
    mutationFn: ({ id, version }) => api(`${at("/billing/discounts", id)}/withdraw`, { method: "POST", body: { version } }),
    onSuccess: readAgain,
    onError: readAgain,
  });
}

/** POST /billing/refunds: mutate({ body: { chargeId, reasonCode, note }, idempotencyKey }) -> { refund }. */
export function useProposeRefund() {
  const readAgain = useReadAgain();
  return useMutation({
    mutationKey: billingMutationKeys.proposeRefund,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/billing/refunds", { method: "POST", body, idempotencyKey });
    },
    onSuccess: readAgain,
  });
}

/** POST /billing/refunds/:id/withdraw: mutate({ id, version }). */
export function useWithdrawRefund() {
  const readAgain = useReadAgain();
  return useMutation({
    mutationKey: billingMutationKeys.withdrawRefund,
    mutationFn: ({ id, version }) => api(`${at("/billing/refunds", id)}/withdraw`, { method: "POST", body: { version } }),
    onSuccess: readAgain,
    onError: readAgain,
  });
}

/** Discounts of a date range ({ discounts, totals: { byReason, amountPaise }, nextCursor }), page by page. */
export function useDiscounts({ from, to, enabled = true }) {
  return useInfiniteQuery({
    queryKey: billingKeys.discounts(from, to),
    queryFn: enabled ? ({ pageParam, signal }) => api("/billing/discounts/search", { method: "POST", body: { from, to, ...(pageParam ? { cursor: pageParam } : {}) }, signal }) : skipToken,
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Refunds of a date range and status ("" = any status), page by page. */
export function useRefunds({ from, to, status, enabled = true }) {
  return useInfiniteQuery({
    queryKey: billingKeys.refunds(from, to, status),
    queryFn: enabled
      ? ({ pageParam, signal }) => api("/billing/refunds/search", { method: "POST", body: { from, to, ...(status ? { status } : {}), ...(pageParam ? { cursor: pageParam } : {}) }, signal })
      : skipToken,
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Approved refunds waiting to be paid ({ refunds, nextCursor }), read again every 15 s while open, the repeats passive. */
export function useRefundsToPay({ enabled = true } = {}) {
  const queryClient = useQueryClient();
  return useInfiniteQuery({
    queryKey: billingKeys.refundsToPay,
    queryFn: enabled
      ? ({ pageParam, signal }) =>
          api(`/billing/refunds/to-pay${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`, {
            signal,
            passive: (queryClient.getQueryState(billingKeys.refundsToPay)?.dataUpdateCount ?? 0) > 0,
          })
      : skipToken,
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: enabled ? POLL_MS : false,
    refetchIntervalInBackground: false,
  });
}

/** One refund (the voucher). `id` must be a UUID; pass enabled: false for anything else. */
export function useRefund(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: billingKeys.refund(id),
    queryFn: enabled ? ({ signal }) => api(at("/billing/refunds", id), { signal }).then((r) => r.refund) : skipToken,
    staleTime: 10_000,
  });
}

/**
 * POST /billing/refunds/:id/pay: mutate({ id, body: { version, mode, reference }, idempotencyKey }) -> { refund }
 * (now with its number). My session's totals (cash refunds lower the expected cash) are read again.
 */
export function usePayRefund() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: billingMutationKeys.payRefund,
    mutationFn: ({ id, body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${at("/billing/refunds", id)}/pay`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: ({ refund }) => {
      if (refund?.id) queryClient.setQueryData(billingKeys.refund(refund.id), refund);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: billingKeys.refundsToPay }),
        queryClient.invalidateQueries({ queryKey: billingKeys.cashierSession }),
      ]);
    },
  });
}

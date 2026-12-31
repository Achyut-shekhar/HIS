// Day close and pricing a charge exception (slice 10b), all through TanStack Query.
//
// - The closed days and one date's preview are reads (GET; a date carries no
//   patient data). Closing a day and pricing an exception are creating POSTs:
//   they carry the attempt's Idempotency-Key and refuse to send without one.
// - The accounts export is a GET that answers text/csv: the mutation hands the
//   text back and the screen saves it (nothing is kept in the browser).
// - Closing a day changes the days list and the preview; pricing posts a charge,
//   so everything under ["billing"] (the bill, fees due, orders due) is read again.
//
// Response shapes (spec section 4): { dayCloses, nextCursor }, a preview,
// { dayClose }, { charge }.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../shared/api.js";
import { needsAttemptKey } from "../../shared/attempt-key.js";
import { billingKeys, billingMutationKeys } from "./billing.keys.js";

const at = (path, id) => `${path}/${encodeURIComponent(id)}`;

/** The closed days, newest first, page by page: { dayCloses, nextCursor }. */
export function useDayCloses() {
  return useInfiniteQuery({
    queryKey: billingKeys.dayCloses,
    queryFn: ({ pageParam, signal }) => api(pageParam ? `/billing/day-closes?cursor=${encodeURIComponent(pageParam)}` : "/billing/day-closes", { signal }),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 30_000,
  });
}

/** One earlier business date's totals, its sessions and whether it can be closed. `date` must be a YYYY-MM-DD string. */
export function useDayClosePreview(date, { enabled = true } = {}) {
  return useQuery({
    queryKey: billingKeys.dayClosePreview(date),
    queryFn: ({ signal }) => api(at("/billing/day-closes/preview", date), { signal }),
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

/** POST /billing/day-closes: mutate({ body: { businessDate, cardSettledPaise, upiSettledPaise, reason }, idempotencyKey }) -> the closed day. */
export function useCloseDay() {
  const queryClient = useQueryClient();
  const readAgain = () => Promise.all([queryClient.invalidateQueries({ queryKey: billingKeys.dayCloses }), queryClient.invalidateQueries({ queryKey: [...billingKeys.all, "day-close-preview"] })]);
  return useMutation({
    mutationKey: billingMutationKeys.closeDay,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/billing/day-closes", { method: "POST", body, idempotencyKey }).then((r) => r.dayClose);
    },
    onSuccess: readAgain,
    // A refusal means the date changed under the screen (a session opened, the day closed elsewhere): read it again.
    onError: readAgain,
  });
}

/** GET /billing/day-closes/:date/export: mutate(date) -> the CSV text for the accounts team. */
export function useDayCloseExport() {
  return useMutation({
    mutationKey: billingMutationKeys.exportDay,
    mutationFn: (date) => api(`${at("/billing/day-closes", date)}/export`, { as: "text" }),
  });
}

/** POST /billing/charge-exceptions/:id/price (no body; the price is the tariff's): mutate({ id, idempotencyKey }) -> the posted charge. */
export function usePriceException() {
  const queryClient = useQueryClient();
  const readAgain = () => queryClient.invalidateQueries({ queryKey: billingKeys.all });
  return useMutation({
    mutationKey: billingMutationKeys.priceException,
    mutationFn: ({ id, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${at("/billing/charge-exceptions", id)}/price`, { method: "POST", idempotencyKey }).then((r) => r.charge);
    },
    onSuccess: readAgain,
    onError: readAgain,
  });
}

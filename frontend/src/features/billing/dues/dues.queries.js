// The Dues page's server state (slice 25, E8): GET /billing/dues?endKind=&state=&cursor= (the header of shared/src/contracts/stay-ends.js),
// cursor-paged. The rows name patients, so nothing typed is in the address: only the fixed state word.
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { billingKeys } from "../billing.keys.js";

/** pages of { now, rows, nextCursor }. state: ALL, AMOUNT_DUE or FINAL_BILL_NOT_MADE. */
export function useDues({ state }) {
  return useInfiniteQuery({
    queryKey: billingKeys.ipDues({ state }),
    initialPageParam: null,
    queryFn: ({ pageParam, signal }) => {
      const q = new URLSearchParams({ state });
      if (pageParam) q.set("cursor", pageParam);
      return api(`/billing/dues?${q.toString()}`, { signal });
    },
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });
}

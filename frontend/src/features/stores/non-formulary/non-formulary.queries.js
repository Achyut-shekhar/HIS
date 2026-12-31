// Non-formulary medicine requests (slice 29, E2, ST4), through TanStack Query. Paths are exactly those of the header of shared/src/contracts/stores.js.
// A request is a PROPOSAL (201 with the use and the approval request): the medical superintendent decides it. The search carries only the words typed
// for a medicine name; the patient is the encounter's (an id), never sent as a name or number.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { approvalKeys } from "../../platform/approvals/approvals.keys.js";
import { storesKeys } from "../stores.keys.js";

/** GET /pharmacy/non-formulary/items?q= -> { items: [StoreItem] }: active drugs in the item master that are not in the formulary. Waits for two characters. */
export function useNonFormularyItemSearch(q) {
  const words = q.trim();
  return useQuery({
    queryKey: storesKeys.nonFormularyItems(words),
    queryFn: words.length >= 2 ? ({ signal }) => api(`/pharmacy/non-formulary/items?q=${encodeURIComponent(words)}`, { signal }) : skipToken,
    staleTime: 30_000,
  });
}

/** mutate({ body: { itemId, encounter: { kind, id }, reason }, idempotencyKey }) -> 201 { use, approvalRequest }. */
export function useRequestNonFormulary() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/pharmacy/non-formulary", { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: storesKeys.all }), queryClient.invalidateQueries({ queryKey: approvalKeys.mine() })]),
    onError: () => queryClient.invalidateQueries({ queryKey: storesKeys.nonFormulary() }),
  });
}

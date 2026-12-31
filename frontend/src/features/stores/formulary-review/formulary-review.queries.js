// GET /pharmacy/formulary-review (slice 29, E9) through TanStack Query: the last 90 days of bounces and non-formulary uses, and formulary items not
// used for 180 days. Read-only.
import { useQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { storesKeys } from "../stores.keys.js";

/** -> { from, to, notInFormulary, outOfStock, nonFormularyUses, noUse180 } (see formularyReviewAnswer in shared/src/contracts/stores.js). */
export function useFormularyReview() {
  return useQuery({ queryKey: storesKeys.formularyReview, queryFn: ({ signal }) => api("/pharmacy/formulary-review", { signal }), staleTime: 30_000 });
}

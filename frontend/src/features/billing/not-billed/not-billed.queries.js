// Not billed (slice 28, E5): GET /billing/not-billed?from=YYYY-MM-DD&to=YYYY-MM-DD -> NotBilledAnswer (shared/contracts/billing-controls.js).
// The address carries dates only; rows name no patient. Opening it writes an access event on the server, so it is read when asked (and again
// when the dates change), not on a timer.
import { skipToken, useQuery } from "@tanstack/react-query";
import { notBilledAnswer } from "@his/shared/contracts/billing-controls";
import { api } from "../../../shared/api.js";
import { notBilledKeys } from "./not-billed.keys.js";

export function useNotBilled({ from, to, enabled = true }) {
  return useQuery({
    queryKey: notBilledKeys.range(from, to),
    queryFn: enabled ? ({ signal }) => api(`/billing/not-billed?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { signal }).then((body) => notBilledAnswer.parse(body)) : skipToken,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

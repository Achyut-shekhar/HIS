// The diet and kitchen list's server state (slice 21, Inpatient care 7), all through TanStack Query.
//
// - A patient's diet page (GET /inpatient/admissions/:id/diet), the dietician's list (GET /inpatient/diet-orders) and the
//   kitchen list (GET /inpatient/kitchen-list) repeat passively: the diet page and list every 60 seconds, the kitchen
//   list every KITCHEN_REFRESH_SECONDS (30). An open screen never keeps an idle session alive.
// - Change diet is a creating POST with the attempt's Idempotency-Key and the order it replaces; Mark changes seen is a
//   creating POST with an empty body. Both read the whole inpatient tree again (banner, My ward, kitchen list).
// - No price is ever sent or received here.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { KITCHEN_REFRESH_SECONDS } from "@his/shared/contracts/handover-diet";
import { PROBLEM } from "@his/shared/problems";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { inpatientKeys, inpatientMutationKeys } from "../inpatient.keys.js";
import { usePolledRead } from "../inpatient.queries.js";

export const DIET_POLL_MS = 60 * 1000;
export const KITCHEN_POLL_MS = KITCHEN_REFRESH_SECONDS * 1000;
const enc = encodeURIComponent;
const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });
const afterWrite = (queryClient) => queryClient.invalidateQueries({ queryKey: inpatientKeys.all });

/** GET /inpatient/admissions/:id/diet -> { admission, current, history, youCan }. */
export function useDiet(admissionId, { enabled = true } = {}) {
  return usePolledRead(inpatientKeys.diet(admissionId), (extra) => api(`/inpatient/admissions/${enc(admissionId)}/diet`, extra), DIET_POLL_MS, enabled);
}

/** GET /inpatient/diet-orders -> { asOf, rows } (every patient in a bed; the screen filters by ward and flag). */
export function useDietList() {
  return usePolledRead(inpatientKeys.dietList, (extra) => api("/inpatient/diet-orders", extra), DIET_POLL_MS);
}

/** GET /inpatient/kitchen-list[?date=&meal=]: the next meal until a meal is picked. */
export function useKitchenList(pick) {
  const path = pick ? `/inpatient/kitchen-list?date=${enc(pick.date)}&meal=${enc(pick.meal)}` : "/inpatient/kitchen-list";
  return usePolledRead(inpatientKeys.kitchen(pick?.date, pick?.meal), (extra) => api(path, extra), KITCHEN_POLL_MS);
}

/** POST /inpatient/admissions/:id/diet-orders (IK): mutate({ body, idempotencyKey }) -> 201 { order, replaced }. */
export function useOrderDiet(admissionId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: inpatientMutationKeys.orderDiet(admissionId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`/inpatient/admissions/${enc(admissionId)}/diet-orders`, body, { idempotencyKey });
    },
    onSuccess: () => afterWrite(queryClient),
    // The screen showed an old order or a patient who has left: read it again.
    onError: (err) => (err?.code === PROBLEM.DIET_ORDER_CHANGED || err?.code === PROBLEM.NOT_IN_WARD || err?.code === PROBLEM.ADMISSION_NOT_IN_WARD ? afterWrite(queryClient) : undefined),
  });
}

/** POST /inpatient/kitchen-list/seen (IK): mutate({ seenUpTo, idempotencyKey }) -> 201 { seenAt, seenUpTo, seenBy }. seenUpTo is the asOf of the list on screen. */
export function useMarkChangesSeen() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: inpatientMutationKeys.markChangesSeen,
    mutationFn: ({ seenUpTo, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post("/inpatient/kitchen-list/seen", { seenUpTo }, { idempotencyKey });
    },
    onSuccess: () => afterWrite(queryClient),
  });
}

// The OT day's server state (slice 22, Inpatient care 9): the nurse's day list, one case, check-in and every write on a case.
//
// - The day list and the case repeat passively every OT_POLL_MS. Opening a case is logged by the server as an access.
// - Check-in, recording an item used, adding an addendum and closing are creating POSTs and carry the attempt's Idempotency-Key;
//   the others (times, checklist, saving or signing a record, cancelling a line) are not.
// - Every write answers { case } (or { item, case }); the cached case is replaced by it and the OT tree is read again.
// - The store search is a mutation: the typed words never become a query key.
// - No price is ever sent or received here.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PROBLEM } from "@his/shared/problems";
import { api } from "../../shared/api.js";
import { needsAttemptKey } from "../../shared/attempt-key.js";
import { usePolledRead } from "../inpatient/inpatient.queries.js";
import { OT_POLL_MS } from "./ot.queries.js";
import { otKeys, otMutationKeys } from "./ot.keys.js";

const enc = encodeURIComponent;
const afterWrite = (queryClient) => queryClient.invalidateQueries({ queryKey: otKeys.all });

/** GET /ot/day?date= -> { date, asOf, rows } (the OT nurse's cases of the day). */
export function useDayList(date) {
  return usePolledRead(otKeys.day(date), (extra) => api(`/ot/day?date=${enc(date)}`, extra), OT_POLL_MS, Boolean(date));
}

/** GET /ot/cases/:id -> { case }. `id` must be a UUID; pass enabled: false for anything else. */
export function useCase(id, { enabled = true } = {}) {
  return usePolledRead(otKeys.case(id), (extra) => api(`/ot/cases/${enc(id)}`, extra), OT_POLL_MS, enabled);
}

/** POST /ot/bookings/:id/check-in (IK): mutate({ body: { wristbandCode }, idempotencyKey }) -> 201 { case }. */
export function useCheckIn(bookingId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: otMutationKeys.checkIn(bookingId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`/ot/bookings/${enc(bookingId)}/check-in`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: (answer) => {
      if (answer?.case) queryClient.setQueryData(otKeys.case(answer.case.id), { case: answer.case });
      return afterWrite(queryClient);
    },
  });
}

/**
 * A write on a case: mutate({ method, path, body, idempotencyKey? }) with `path` relative to the case
 * ("times", "checklist", "anaesthesia-record", "anaesthesia-record/sign", "anaesthesia-record/addenda", "operation-note",
 * "operation-note/sign", "operation-note/addenda", "items", "items/:itemUseId/cancel", "close"). A creating POST carries the key.
 */
export function useCaseWrite(caseId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: otMutationKeys.caseWrite(caseId),
    mutationFn: ({ method = "POST", path, body, idempotencyKey }) => {
      if (idempotencyKey !== undefined) needsAttemptKey(idempotencyKey);
      return api(`/ot/cases/${enc(caseId)}/${path}`, { method, body, ...(idempotencyKey ? { idempotencyKey } : {}) });
    },
    onSuccess: (answer) => {
      if (answer?.case) queryClient.setQueryData(otKeys.case(caseId), { case: answer.case });
      return afterWrite(queryClient);
    },
    // A refusal that means the screen showed old state: read it again.
    onError: (err) => (err?.status === 409 || err?.code === PROBLEM.ITEM_INACTIVE ? afterWrite(queryClient) : undefined),
  });
}

/** POST /ot/store-items/search { q }: mutate(q) -> { rows: [StoreItem] }, the OT store's items with stock. */
export function useStoreItemSearch() {
  return useMutation({
    mutationKey: otMutationKeys.storeSearch,
    mutationFn: (q) => api("/ot/store-items/search", { method: "POST", body: { q } }),
    gcTime: 0,
  });
}


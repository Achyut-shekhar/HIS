// The nurse's medicine charting: server state (slice 20, Inpatient care 5), all through TanStack Query.
//
// - Charting a dose, a return and marking a record entered in error are writes. Charting and returning are creating POSTs
//   and carry the attempt's Idempotency-Key. Every write reads the whole inpatient tree again (the grid, My ward).
// - A refusal that says the order or dose changed on another screen also reads the tab again.
// - The ward lists (Medicines due, Missed doses) repeat every WARD_REFRESH_SECONDS, passively.
// - No price is sent or received on these screens.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PROBLEM } from "@his/shared/problems";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { inpatientKeys } from "../inpatient.keys.js";
import { usePolledRead } from "../inpatient.queries.js";
import { WARD_POLL_MS } from "./chart.queries.js";
import { chartMutationKeys } from "./chart.keys.js";

const enc = encodeURIComponent;
const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });
const afterWrite = (queryClient) => queryClient.invalidateQueries({ queryKey: inpatientKeys.all });
const STATE_CODES = new Set([PROBLEM.SLOT_ALREADY_CHARTED, PROBLEM.ORDER_NOT_VERIFIED, PROBLEM.ORDER_STATE_CHANGED, PROBLEM.NO_UNITS_LEFT, PROBLEM.ENTRY_IN_ERROR, PROBLEM.RETURN_EXCEEDS_UNITS]);

/** POST /inpatient/medication-orders/:id/administrations (IK): mutate({ body, idempotencyKey }) -> 201 { administration, order }. */
export function useAdministerMedication(orderId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.administer(orderId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`/inpatient/medication-orders/${enc(orderId)}/administrations`, body, { idempotencyKey });
    },
    onSuccess: () => afterWrite(queryClient),
    onError: (err) => (STATE_CODES.has(err?.code) ? afterWrite(queryClient) : undefined),
  });
}

/** POST /inpatient/medication-administrations/:id/entered-in-error: mutate({ version, reason }). Read again on any outcome. */
export function useMedicationEnteredInError(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.medicationInError(id),
    mutationFn: (body) => post(`/inpatient/medication-administrations/${enc(id)}/entered-in-error`, body),
    onSettled: () => afterWrite(queryClient),
  });
}

/** POST /inpatient/admissions/:id/medication-returns (IK): mutate({ body, idempotencyKey }) -> 201 { return }. */
export function useReturnMedicines(admissionId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.returnMedicines(admissionId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`/inpatient/admissions/${enc(admissionId)}/medication-returns`, body, { idempotencyKey });
    },
    onSuccess: () => afterWrite(queryClient),
    onError: (err) => (STATE_CODES.has(err?.code) ? afterWrite(queryClient) : undefined),
  });
}

/** GET /inpatient/wards/:unitId/medicines-due -> { unitId, asOf, rows } (soonest first); nothing is asked without a unit. */
export function useMedicinesDue(unitId) {
  return usePolledRead(inpatientKeys.medicinesDue(unitId), (extra) => api(`/inpatient/wards/${enc(unitId)}/medicines-due`, extra), WARD_POLL_MS, Boolean(unitId));
}

/** GET /inpatient/wards/:unitId/missed-doses -> { unitId, asOf, shifts, rows } (this shift and the previous one, not yet closed). */
export function useMissedDoses(unitId) {
  return usePolledRead(inpatientKeys.missedDoses(unitId), (extra) => api(`/inpatient/wards/${enc(unitId)}/missed-doses`, extra), WARD_POLL_MS, Boolean(unitId));
}

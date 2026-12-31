// Record a complaint's server state (slice 35). Paths are exactly those of the header of shared/src/contracts/complaints.js. The creating POST carries the
// attempt's Idempotency-Key. Nothing typed (a UHID, the complainant's words) goes in a key; the answer never carries the patient.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../../shared/api.js";
import { needsAttemptKey } from "../../../../shared/attempt-key.js";
import { complaintKeys } from "../complaints.keys.js";

/** GET /quality/complaints/lookups -> { categories, receivedVia, departments, limits, ... } (for quality.complaint.record). */
export const useRecordLookups = () =>
  useQuery({ queryKey: complaintKeys.lookups, queryFn: ({ signal }) => api("/quality/complaints/lookups", { signal }), staleTime: 5 * 60_000, refetchOnWindowFocus: false });

/** mutate({ body: recordRequest, idempotencyKey }) -> 201 { complaint: { id, number, status, receivedOn, replyDueOn, department } }. */
export function useRecordComplaint() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/quality/complaints", { method: "POST", body, idempotencyKey });
    },
    // The lists and the menu counts change for the readers; nothing here shows them, so only mark them old.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: complaintKeys.all, refetchType: "none" }),
  });
}

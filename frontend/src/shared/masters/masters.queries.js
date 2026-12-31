// The two server calls every masters form makes, whatever the department: Check (validates a change
// without saving) and Propose (creates the approval request). Both are POSTs of { note, change };
// Propose is a creating POST, so it carries the attempt's Idempotency-Key and refuses to send
// without one. A department's *.queries.js wraps these with its base path and the keys to read again.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api.js";
import { needsAttemptKey } from "../attempt-key.js";

/** POST `${base}/changes/check`: mutate(body) -> { ok: true }, or a 422 with the fields at fault. */
export function useCheckMasterChange(base, mutationKey) {
  return useMutation({ mutationKey, mutationFn: (body) => api(`${base}/changes/check`, { method: "POST", body }), gcTime: 0 });
}

/** POST `${base}/changes`: mutate({ body, idempotencyKey }) -> { requestId, status: "PENDING" }; `keys` are read again after. */
export function useProposeMasterChange(base, mutationKey, keys) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${base}/changes`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
}

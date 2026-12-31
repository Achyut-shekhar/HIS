// The doctor schedules screens' server state, all through TanStack Query.
//
// - GET /opd/schedules gives { sessions, unavailable } (shapes in
//   shared/src/contracts/appointments.js). It is read as a whole; the page
//   filters by department and doctor on screen.
// - Adding a session and adding unavailability carry the attempt's
//   Idempotency-Key. Ending a session and withdrawing carry the row's version.
// - The impact check (POST /opd/schedules/impact) is a dry run: it changes
//   nothing and is asked before the change is sent.
// - After a write the schedules and the day grids are read again.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { appointmentKeys } from "../appointments/appointments.keys.js";
import { readAgainOnStale } from "../appointments/stale.js";
import { scheduleKeys, scheduleMutationKeys } from "./schedules.keys.js";

const at = (path, id) => `${path}/${encodeURIComponent(id)}`;

/** GET /opd/schedules -> { sessions, unavailable }. */
export function useSchedules() {
  return useQuery({
    queryKey: scheduleKeys.list,
    queryFn: ({ signal }) => api("/opd/schedules", { signal }),
    staleTime: 15_000,
  });
}

function afterScheduleWrite(queryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: scheduleKeys.all }),
    queryClient.invalidateQueries({ queryKey: [...appointmentKeys.all, "day"] }),
    queryClient.invalidateQueries({ queryKey: appointmentKeys.toRebook }),
  ]);
}

/** POST /opd/schedules/sessions: mutate({ body, idempotencyKey }) -> { session }. */
export function useAddSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: scheduleMutationKeys.addSession,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/opd/schedules/sessions", { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => afterScheduleWrite(queryClient),
    onError: (error) => readAgainOnStale(queryClient, error, [scheduleKeys.all]),
  });
}

/** POST /opd/schedules/sessions/:id/end: mutate({ lastDate, version }) -> { session, affected }. */
export function useEndSession(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: scheduleMutationKeys.endSession(id),
    mutationFn: (body) => api(`${at("/opd/schedules/sessions", id)}/end`, { method: "POST", body }),
    onSuccess: () => afterScheduleWrite(queryClient),
    onError: (error) => readAgainOnStale(queryClient, error, [scheduleKeys.all]),
  });
}

/** POST /opd/schedules/unavailable: mutate({ body, idempotencyKey }) -> { unavailable, affected }. */
export function useAddUnavailable() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: scheduleMutationKeys.addUnavailable,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/opd/schedules/unavailable", { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => afterScheduleWrite(queryClient),
    onError: (error) => readAgainOnStale(queryClient, error, [scheduleKeys.all]),
  });
}

/** POST /opd/schedules/unavailable/:id/withdraw: mutate({ version }) -> { unavailable }. */
export function useWithdrawUnavailable(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: scheduleMutationKeys.withdraw(id),
    mutationFn: (body) => api(`${at("/opd/schedules/unavailable", id)}/withdraw`, { method: "POST", body }),
    onSuccess: () => afterScheduleWrite(queryClient),
    onError: (error) => readAgainOnStale(queryClient, error, [scheduleKeys.all]),
  });
}

/** POST /opd/schedules/impact: mutate(body) -> { affected }. A dry run; nothing is saved. */
export function useScheduleImpact() {
  return useMutation({
    mutationKey: scheduleMutationKeys.impact,
    mutationFn: (body) => api("/opd/schedules/impact", { method: "POST", body }),
  });
}

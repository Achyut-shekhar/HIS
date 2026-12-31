// The OPD feature's server state, all through TanStack Query. Screens use
// these hooks and never call api() themselves.
//
// - Reads are useQuery. The two queue screens (the doctor's own queue, and
//   every doctor's queue for the front office) read again every 15 seconds.
//   Only the first read of a screen counts as activity: the repeats are sent
//   as passive (X-HIS-Passive), so a screen left open never keeps an idle
//   session alive.
// - Every POST is a useMutation, never retried on its own. Creating a visit
//   carries the attempt's Idempotency-Key; cancel, call in and finish carry
//   the visit's version (a stale one is a 409 conflict), so a repeat fails
//   safely.
// - A visit the server sends back (after any write) is put in the cache, and
//   the lists it appears in are read again.
//
// Response shapes: shared/src/contracts/opd.js documents each answer (the
// visit view; { visits, lastVisits } for a patient; { serviceDate, visits }
// for the doctor's queue; { serviceDate, doctors } for every queue). The hooks
// hand the screens the parts they show. fee.amountPaise comes only to users
// who may see amounts: the screens show it when it is there and never work
// one out.
//
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QUEUE_REFRESH_SECONDS } from "@his/shared/contracts/opd";
import { api } from "../../shared/api.js";
import { needsAttemptKey } from "../../shared/attempt-key.js";
import { opdKeys, opdMutationKeys } from "./opd.keys.js";

/** How often the queue screens read again. */
export const QUEUE_POLL_MS = QUEUE_REFRESH_SECONDS * 1000;

const at = (path, id) => `${path}/${encodeURIComponent(id)}`;

/**
 * A read that repeats every QUEUE_POLL_MS: the first read of the screen is the
 * user's, every later one (a poll, a window focus) is passive.
 */
export function usePolled(queryKey, path, { enabled = true } = {}) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey,
    queryFn: enabled
      ? ({ signal }) => api(path, { signal, passive: (queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0) > 0 })
      : skipToken,
    refetchInterval: QUEUE_POLL_MS,
    refetchIntervalInBackground: false,
  });
}

/** Departments a visit can be made in ([{ id, code, name }]). */
export function useOpdDepartments({ enabled = true } = {}) {
  return useQuery({
    queryKey: opdKeys.departments,
    queryFn: enabled ? ({ signal }) => api("/opd/departments", { signal }).then((r) => r.departments) : skipToken,
    staleTime: 60_000,
  });
}

/** One department's eligible doctors, consultations and panels ({ doctors, services, panels }); nothing is asked without an id. */
export function useDepartmentOptions(departmentId) {
  return useQuery({
    queryKey: opdKeys.options(departmentId),
    queryFn: departmentId ? ({ signal }) => api(`${at("/opd/departments", departmentId)}/options`, { signal }) : skipToken,
    staleTime: 30_000,
  });
}

/** One patient's visits of the last 90 days and the last visit per department ({ visits, lastVisits }). `patientId` must be a UUID; pass enabled: false for anything else. */
export function usePatientVisits(patientId, { enabled = true } = {}) {
  return useQuery({
    queryKey: opdKeys.patientVisits(patientId),
    queryFn: enabled ? ({ signal }) => api(`${at("/opd/patients", patientId)}/visits`, { signal }) : skipToken,
    staleTime: 15_000,
    // Opening the patient's page again always reads the visits again: a doctor may have finished one meanwhile.
    refetchOnMount: "always",
    refetchOnWindowFocus: false, // the record is read as an access; focus changes are not a reason to read again
  });
}

/** One visit (VisitView). `id` must be a UUID; pass enabled: false for anything else. */
export function useVisit(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: opdKeys.visit(id),
    queryFn: enabled ? ({ signal }) => api(at("/opd/visits", id), { signal }).then((r) => r.visit) : skipToken,
    staleTime: 10_000,
  });
}

/** The signed-in doctor's queue today ({ serviceDate, visits }), read again every 15 s. */
export function useMyQueue() {
  return usePolled(opdKeys.myQueue, "/opd/queue/mine");
}

/** Every doctor's queue today ({ serviceDate, doctors: [{ doctor, department, waiting, inConsultation, completed, longestWaitMinutes }] }), read again every 15 s. */
export function useOpdQueues() {
  return usePolled(opdKeys.queues, "/opd/queues");
}

/** After a write: the visit as the server sent it, and the lists it is in read again. */
export function afterVisitWrite(queryClient, visit) {
  queryClient.setQueryData(opdKeys.visit(visit.id), visit);
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: opdKeys.patientVisits(visit.patient?.id) }),
    queryClient.invalidateQueries({ queryKey: opdKeys.myQueue }),
    queryClient.invalidateQueries({ queryKey: opdKeys.queues }),
    queryClient.invalidateQueries({ queryKey: opdKeys.leftOpen }),
  ]);
}

/** POST /opd/patients/:id/visits: mutate({ body, idempotencyKey }) -> VisitView. */
export function useCreateVisit(patientId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: opdMutationKeys.create(patientId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${at("/opd/patients", patientId)}/visits`, { method: "POST", body, idempotencyKey }).then((r) => r.visit);
    },
    onSuccess: (visit) => afterVisitWrite(queryClient, visit),
  });
}

/** POST /opd/visits/:id/cancel: mutate({ reason, version }) -> VisitView. */
export function useCancelVisit(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: opdMutationKeys.cancel(id),
    mutationFn: ({ reason, version }) => api(`${at("/opd/visits", id)}/cancel`, { method: "POST", body: { reason, version } }).then((r) => r.visit),
    onSuccess: (visit) => afterVisitWrite(queryClient, visit),
  });
}

/** GET /opd/visits/left-open?cursor=: pages of { visits, nextCursor }, oldest day first (front office). Only the server's cursor goes in the address, never patient data. */
export function useLeftOpenVisits({ enabled = true } = {}) {
  return useInfiniteQuery({
    queryKey: opdKeys.leftOpen,
    queryFn: ({ pageParam, signal }) => api(pageParam ? `/opd/visits/left-open?cursor=${encodeURIComponent(pageParam)}` : "/opd/visits/left-open", { signal }),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    staleTime: 0,
  });
}

/** POST /opd/visits/:id/not-seen { version, reason }: front office closes an earlier day's unseen visit. */
export function useCloseNotSeen(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: opdMutationKeys.notSeen(id),
    mutationFn: ({ reason, version }) => api(`${at("/opd/visits", id)}/not-seen`, { method: "POST", body: { version, reason } }).then((r) => r.visit),
    onSuccess: (visit) => afterVisitWrite(queryClient, visit),
  });
}

/** POST /opd/visits/:id/call (WAITING -> IN_CONSULTATION): mutate({ id, version }) -> VisitView. */
export function useCallIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: opdMutationKeys.call,
    mutationFn: ({ id, version }) => api(`${at("/opd/visits", id)}/call`, { method: "POST", body: { version } }).then((r) => r.visit),
    onSuccess: (visit) => afterVisitWrite(queryClient, visit),
  });
}

/** POST /opd/visits/:id/finish (IN_CONSULTATION -> COMPLETED): mutate({ id, version }) -> VisitView. */
export function useFinishVisit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: opdMutationKeys.finish,
    mutationFn: ({ id, version }) => api(`${at("/opd/visits", id)}/finish`, { method: "POST", body: { version } }).then((r) => r.visit),
    onSuccess: (visit) => afterVisitWrite(queryClient, visit),
  });
}

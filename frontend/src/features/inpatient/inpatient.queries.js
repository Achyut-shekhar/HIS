// The inpatient feature's server state (slice 7), all through TanStack Query.
//
// - The list (GET /inpatient/admission-requests?status=REQUESTED ->
//   { requests }) is read when the screen opens and again every 30 seconds;
//   the repeats are passive (they do not keep an idle session alive).
// - One request (GET /inpatient/admission-requests/:id -> { request }) is
//   logged by the server as an access, so it is read once per screen.
// - Admitted and Cancel are state changes: they carry the request's version
//   (a stale one is a 409) and read the lists again.
//
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BED_BOARD_REFRESH_SECONDS, OPERATIONS_REFRESH_SECONDS } from "@his/shared/contracts/inpatient";
import { api } from "../../shared/api.js";
import { needsAttemptKey } from "../../shared/attempt-key.js";
import { useSearchList } from "../../shared/search-list.queries.js";
import { inpatientKeys, inpatientMutationKeys } from "./inpatient.keys.js";

export const REQUESTS_POLL_MS = 30_000;
const at = (id) => `/inpatient/admission-requests/${encodeURIComponent(id)}`;

/** The requests waiting for a bed ({ requests }), urgent first, then the oldest. */
export function useAdmissionRequests() {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: inpatientKeys.admissionRequests,
    queryFn: ({ signal }) =>
      api("/inpatient/admission-requests?status=REQUESTED", {
        signal,
        passive: (queryClient.getQueryState(inpatientKeys.admissionRequests)?.dataUpdateCount ?? 0) > 0,
      }),
    refetchInterval: REQUESTS_POLL_MS,
    refetchIntervalInBackground: false,
  });
}

/** One request ({ request }). `id` must be a UUID; pass enabled: false for anything else. */
export function useAdmissionRequest(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: inpatientKeys.admissionRequest(id),
    queryFn: enabled ? ({ signal }) => api(at(id), { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false, // every read is logged as an access
  });
}

function afterHandled(queryClient, id) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: inpatientKeys.admissionRequest(id) }),
    queryClient.invalidateQueries({ queryKey: inpatientKeys.admissionRequests }),
  ]);
}

/** POST /inpatient/admission-requests/:id/admitted: mutate({ version, externalIpNumber? }). */
export function useMarkAdmitted(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: inpatientMutationKeys.admitted(id),
    mutationFn: ({ version, externalIpNumber }) =>
      api(`${at(id)}/admitted`, { method: "POST", body: externalIpNumber ? { version, externalIpNumber } : { version } }),
    onSuccess: () => afterHandled(queryClient, id),
  });
}

/** POST /inpatient/admission-requests/:id/cancel: mutate({ version, reason }). */
export function useCancelAdmission(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: inpatientMutationKeys.cancel(id),
    mutationFn: ({ version, reason }) => api(`${at(id)}/cancel`, { method: "POST", body: { version, reason } }),
    onSuccess: () => afterHandled(queryClient, id),
  });
}

// ---- Slice 16: admissions, beds, wards, transfers, housekeeping and the operations board.
//
// - One admission (GET /inpatient/admissions/:id -> { admission }) is read once per screen and after each write.
//   Every admission write answers { admission } (the wristband answers { print, band }, a transfer write { transfer }),
//   which replaces the cached one; every write then reads the boards and lists again.
// - Creating writes carry the attempt's Idempotency-Key and refuse to send without one.
// - The bed board, a ward's census, the transfers list, beds to clean and the operations board are read when the
//   screen opens and again every few seconds; the repeats are passive (a board left open never keeps an idle session
//   alive). Searches are POSTs: no patient data in an address.
// - Ward and housekeeping answers carry no money; the admission carries a deposit status only for those who may see it.
export const BOARD_POLL_MS = BED_BOARD_REFRESH_SECONDS * 1000;
export const OPERATIONS_POLL_MS = OPERATIONS_REFRESH_SECONDS * 1000;
const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });
const enc = encodeURIComponent;

/** A read that repeats every `ms`: the first read of the screen is the user's, every later one is passive. */
export function usePolledRead(queryKey, read, ms, enabled = true) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey,
    queryFn: enabled ? ({ signal }) => read({ signal, passive: (queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0) > 0 }) : skipToken,
    refetchInterval: enabled ? ms : false,
    refetchIntervalInBackground: false,
  });
}

/** One admission ({ admission }). `id` must be a UUID; pass enabled: false for anything else. */
export function useAdmission(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: inpatientKeys.admission(id),
    queryFn: enabled ? ({ signal }) => api(`/inpatient/admissions/${enc(id)}`, { signal }) : skipToken,
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });
}

/** After any write: what is on every board and list may have changed. */
function afterWrite(queryClient, admissionId, answer) {
  if (admissionId && answer?.admission) queryClient.setQueryData(inpatientKeys.admission(admissionId), { admission: answer.admission });
  return queryClient.invalidateQueries({ queryKey: inpatientKeys.all });
}

/** POST /inpatient/admissions (IK): mutate({ body: { admissionRequestId, payer? }, idempotencyKey }) -> 201 { admission }. */
export function useStartAdmission() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: inpatientMutationKeys.start,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post("/inpatient/admissions", body, { idempotencyKey });
    },
    onSuccess: (answer) => afterWrite(queryClient, answer?.admission?.id, answer),
  });
}

/**
 * POST /inpatient/admissions/:id/<path>: mutate({ path, body, idempotencyKey? }). `path` is one of estimates, consents,
 * consents/:consentId/void, reservations, allotment, allotment/undo, wristband-prints, cancel, receive, deposit-waivers,
 * transfers. The creating ones (estimates, consents, reservations, allotment, wristband-prints, receive, deposit-waivers,
 * transfers) carry an Idempotency-Key. Answers { admission } (wristband { print, band }; transfers { transfer }).
 */
export function useAdmissionPost(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: inpatientMutationKeys.admissionPost(id),
    mutationFn: ({ path, body, idempotencyKey }) => {
      if (idempotencyKey !== undefined) needsAttemptKey(idempotencyKey);
      return post(`/inpatient/admissions/${enc(id)}/${path}`, body, idempotencyKey ? { idempotencyKey } : {});
    },
    onSuccess: (answer) => afterWrite(queryClient, id, answer),
    onError: () => queryClient.invalidateQueries({ queryKey: inpatientKeys.admission(id) }),
  });
}

/** POST /inpatient/reservations/:id/release -> { reservation }. */
export function useReleaseReservation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: inpatientMutationKeys.release,
    mutationFn: ({ reservationId }) => post(`/inpatient/reservations/${enc(reservationId)}/release`, {}),
    onSuccess: () => afterWrite(queryClient, null, null),
  });
}

/** POST /inpatient/admissions/search { statuses?, text?, unitId?, departmentId? } -> pages of { entries, nextCursor }. `keyPart`: fixed words only (never the typed text). */
export function useAdmissionList(body, keyPart, pollMs) {
  return useSearchList({ key: inpatientKeys.admissions(keyPart), path: "/inpatient/admissions/search", body, enabled: true, pollMs });
}

/** GET /inpatient/beds/board -> { now, refreshSeconds, wards }. `filters`: { unitId?, bedClass?, state?, chooseFor? }. */
export function useBedBoard(filters = {}) {
  const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  return usePolledRead(inpatientKeys.board(filters), (extra) => api(`/inpatient/beds/board${query ? `?${query}` : ""}`, extra), BOARD_POLL_MS);
}

/** GET /inpatient/wards/:unitId/census -> { now, unit, beds, arriving, transfersIn, transfersOut }; nothing is asked without a unit. */
export function useCensus(unitId) {
  return usePolledRead(inpatientKeys.census(unitId), (extra) => api(`/inpatient/wards/${enc(unitId)}/census`, extra), BOARD_POLL_MS, Boolean(unitId));
}

/** POST /inpatient/transfers/search (the live ones, urgent first) -> pages of { entries, nextCursor }. */
export function useTransferList({ enabled = true } = {}) {
  return useSearchList({ key: inpatientKeys.transfers, path: "/inpatient/transfers/search", body: {}, enabled, pollMs: BOARD_POLL_MS });
}

/** GET /inpatient/beds/to-clean -> { now, beds }. */
export function useBedsToClean() {
  return usePolledRead(inpatientKeys.toClean, (extra) => api("/inpatient/beds/to-clean", extra), BOARD_POLL_MS);
}

/** GET /inpatient/operations/board -> the board. */
export function useOperationsBoard() {
  return usePolledRead(inpatientKeys.operations, (extra) => api("/inpatient/operations/board", extra), OPERATIONS_POLL_MS);
}

/** POST /inpatient/beds/:id/<block|unblock|cleaning/start|cleaning/done>: mutate({ bedId, action, body: { version, reason? } }). */
export function useBedAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: inpatientMutationKeys.bed("any"),
    mutationFn: ({ bedId, action, body }) => post(`/inpatient/beds/${enc(bedId)}/${action}`, body),
    onSuccess: () => afterWrite(queryClient, null, null),
    onError: () => queryClient.invalidateQueries({ queryKey: inpatientKeys.all }),
  });
}

/** POST /inpatient/transfers/:id/<hold|release|receive|cancel>: mutate({ transferId, action, body, idempotencyKey? }) -> { transfer }. Receive is creating. */
export function useTransferAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: inpatientMutationKeys.transfer("any"),
    mutationFn: ({ transferId, action, body, idempotencyKey }) => {
      if (idempotencyKey !== undefined) needsAttemptKey(idempotencyKey);
      return post(`/inpatient/transfers/${enc(transferId)}/${action}`, body, idempotencyKey ? { idempotencyKey } : {});
    },
    onSuccess: () => afterWrite(queryClient, null, null),
    onError: () => queryClient.invalidateQueries({ queryKey: inpatientKeys.all }),
  });
}

// The inpatient chart's and Ward rounds' server state (slice 19), all through TanStack Query.
//
// - The chart (GET /inpatient/admissions/:id/chart -> { chart }) is logged by the server as an access (once per
//   session, patient and 15 minutes), so it is read when the screen opens and then every WARD_REFRESH_SECONDS, the
//   repeats passive (an open chart never keeps an idle session alive). No reading again on window focus.
// - Round notes (GET .../rounds -> { notes, nextCursor }) come in pages. Writing a note is a creating POST with the
//   attempt's Idempotency-Key; amending carries the note's version (a stale one is a 409).
// - Observations are read here only for the Rounds tab's "in view" panel; the tabs that record observations, intake and
//   output and risks have their own hooks.
// - Orders (GET .../orders -> { admissionId, items }): placing is a creating POST (Idempotency-Key) and cancelling
//   carries the item's version. Both answer { admissionId, items }, which replaces the cached list. No price is ever
//   sent or received on a ward screen.
// - Ward rounds (GET /inpatient/rounds?date=&departmentId=) repeats every WARD_REFRESH_SECONDS, passively.
// Every write reads the whole inpatient tree again (banner flags, lists, orders).
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { WARD_REFRESH_SECONDS } from "@his/shared/contracts/ward-care";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { usePolledRead } from "../inpatient.queries.js";
import { inpatientKeys } from "../inpatient.keys.js";
import { chartKeys, chartMutationKeys } from "./chart.keys.js";

export const WARD_POLL_MS = WARD_REFRESH_SECONDS * 1000;
const enc = encodeURIComponent;
const at = (admissionId) => `/inpatient/admissions/${enc(admissionId)}`;
const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });

/** One admission's chart ({ chart }). `admissionId` must be a UUID; pass enabled: false for anything else. */
export function useChart(admissionId, { enabled = true } = {}) {
  return usePolledRead(chartKeys.chart(admissionId), (extra) => api(`${at(admissionId)}/chart`, extra), WARD_POLL_MS, enabled);
}

/** The round notes, newest first, in pages ({ notes, nextCursor }). */
export function useRoundNotes(admissionId, { enabled = true } = {}) {
  const queryClient = useQueryClient();
  const key = chartKeys.rounds(admissionId);
  return useInfiniteQuery({
    queryKey: key,
    initialPageParam: null,
    queryFn: enabled
      ? ({ pageParam, signal }) =>
          api(`${at(admissionId)}/rounds${pageParam ? `?cursor=${enc(pageParam)}` : ""}`, { signal, passive: (queryClient.getQueryState(key)?.dataUpdateCount ?? 0) > 0 })
      : skipToken,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    refetchOnWindowFocus: false,
  });
}

/** POST /inpatient/admissions/:id/allergy-review (IK): mutate({ listDigest, idempotencyKey }) -> 201 { review }. The OPD path refuses an inpatient encounter. */
export function useInpatientAllergyReview(admissionId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ listDigest, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at(admissionId)}/allergy-review`, { listDigest }, { idempotencyKey });
    },
    onSettled: () => queryClient.invalidateQueries(),
  });
}

/** After any ward write: the chart, its tabs and every ward list may have changed. */
function afterWardWrite(queryClient) {
  return queryClient.invalidateQueries({ queryKey: inpatientKeys.all });
}

/** POST /inpatient/admissions/:id/rounds (IK): mutate({ body: { findings?, assessment, plan }, idempotencyKey }) -> 201 { note }. */
export function useWriteRoundNote(admissionId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.writeRound(admissionId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at(admissionId)}/rounds`, body, { idempotencyKey });
    },
    onSuccess: () => afterWardWrite(queryClient),
  });
}

/** POST /inpatient/round-notes/:id/amend: mutate({ body: { version, findings?, assessment, plan, reason } }) -> { note }. */
export function useAmendRoundNote(noteId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.amendRound(noteId),
    mutationFn: ({ body }) => post(`/inpatient/round-notes/${enc(noteId)}/amend`, body),
    onSuccess: () => afterWardWrite(queryClient),
    onError: () => afterWardWrite(queryClient), // a stale version: read the note again
  });
}

/** GET .../observations over the default window (the last 48 hours) -> the observations answer, for the Rounds tab. */
export function useObservationsInView(admissionId, { enabled = true } = {}) {
  return useQuery({
    queryKey: chartKeys.observations(admissionId, "default"),
    queryFn: enabled ? ({ signal }) => api(`${at(admissionId)}/observations`, { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

/** GET .../orders -> { admissionId, items }. Logged by the server as an access: no reading again on window focus. */
export function useInpatientOrders(admissionId, { enabled = true } = {}) {
  return useQuery({
    queryKey: chartKeys.orders(admissionId),
    queryFn: enabled ? ({ signal }) => api(`${at(admissionId)}/orders`, { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    refetchInterval: enabled ? WARD_POLL_MS : false,
    refetchIntervalInBackground: false,
  });
}

function putOrders(queryClient, admissionId, answer) {
  if (answer && Array.isArray(answer.items)) queryClient.setQueryData(chartKeys.orders(admissionId), answer);
}

/** POST .../orders (IK): mutate({ items: [{ serviceId, priority, note? }], idempotencyKey }) -> 201 { admissionId, items }. */
export function usePlaceInpatientOrders(admissionId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.placeOrders(admissionId),
    mutationFn: ({ items, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at(admissionId)}/orders`, { items }, { idempotencyKey });
    },
    onSuccess: (answer) => {
      putOrders(queryClient, admissionId, answer);
      return afterWardWrite(queryClient);
    },
  });
}

/** POST /inpatient/order-items/:id/cancel: mutate({ reason, version }) -> { admissionId, items }. The list is read again on any outcome. */
export function useCancelInpatientOrder(admissionId, itemId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.cancelOrder(itemId),
    mutationFn: ({ reason, version }) => post(`/inpatient/order-items/${enc(itemId)}/cancel`, { reason, version }),
    onSuccess: (answer) => putOrders(queryClient, admissionId, answer),
    onSettled: () => afterWardWrite(queryClient),
  });
}

/** GET /inpatient/rounds?date=&departmentId= -> Ward rounds. Nothing is asked while `enabled` is false. */
export function useWardRounds({ date, departmentId }, { enabled = true } = {}) {
  const query = new URLSearchParams(Object.entries({ date, departmentId }).filter(([, v]) => v)).toString();
  return usePolledRead(chartKeys.wardRounds(date, departmentId), (extra) => api(`/inpatient/rounds${query ? `?${query}` : ""}`, extra), WARD_POLL_MS, enabled);
}

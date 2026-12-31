// The laboratory's server state (slice 11), all through TanStack Query.
//
// - The lists (collection, worklist, critical values) are POSTs, so nothing
//   typed or about a patient is ever in an address; they are infinite queries
//   (cursor pages).
// - A visit's results card and a report are logged by the server as an
//   access, so they are read once per screen (no reading again on window
//   focus).
// - Collect, Reject, Release, Amend and Record who was told are creating POSTs:
//   they carry the attempt's Idempotency-Key and refuse to send without one.
//   Saving a result, Verify and Reject send the row's `version` (a stale one is
//   a 409). Acknowledge and Receive carry nothing but the sample number.
// - No price, flag or range is ever sent: the server computes them. A result
//   request carries values only, as strings.
//
// Response shapes are in shared/src/contracts/lab.js (its header comment).
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../shared/api.js";
import { needsAttemptKey } from "../../shared/attempt-key.js";
import { LIST_POLL_MS, postJson, useSearchList } from "../../shared/search-list.queries.js";
import { useAuth } from "../platform/auth/index.js";
import { useMayReadRadiologyCritical, useRadiologyOverdueCount } from "../radiology/index.js";
import { labKeys, labMutationKeys } from "./lab.keys.js";
import { LAB_PERMISSIONS } from "./permissions.js";

/** How often the lists that others change (collection, worklist, critical values, the menu count) are read again. */
export const LAB_POLL_MS = LIST_POLL_MS;

const at = (path, id) => `${path}/${encodeURIComponent(id)}`;
const post = postJson;

/** POST /lab/collection/search -> pages of { visits, nextCursor }. */
export function useCollectionList({ enabled = true } = {}) {
  return useSearchList({ key: labKeys.collection, path: "/lab/collection/search", body: {}, enabled });
}

/** POST /lab/visits/:encounterId/collect: mutate({ body: { idChecked: true, containers }, idempotencyKey }) -> { samples }. */
export function useCollect(encounterId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: labMutationKeys.collect(encounterId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/lab/visits", encounterId)}/collect`, body, { idempotencyKey });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: labKeys.collection }),
  });
}

/** GET /lab/samples/:id/label -> { label }. Read once per print. */
export function useSampleLabel(sampleId, { enabled = true } = {}) {
  return useQuery({
    queryKey: labKeys.label(sampleId),
    queryFn: enabled ? ({ signal }) => api(`${at("/lab/samples", sampleId)}/label`, { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/** POST /lab/samples/receive: mutate({ sampleNo }) -> { sample }. */
export function useReceiveSample() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: labMutationKeys.receive,
    mutationFn: ({ sampleNo }) => post("/lab/samples/receive", { sampleNo }),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: labKeys.worklistAll }), queryClient.invalidateQueries({ queryKey: labKeys.collection })]),
  });
}

/** POST /lab/samples/:id/reject: mutate({ version, reason, note?, idempotencyKey }) -> { sample, recollection }. */
export function useRejectSample(sampleId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: labMutationKeys.reject(sampleId),
    mutationFn: ({ idempotencyKey, ...body }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/lab/samples", sampleId)}/reject`, body, { idempotencyKey });
    },
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: labKeys.worklistAll }), queryClient.invalidateQueries({ queryKey: labKeys.collection })]),
  });
}

/** POST /lab/worklist/search for one tab (to_enter, to_verify, to_release, released) -> pages of { tests, nextCursor }. */
export function useWorklist(tab, { enabled = true } = {}) {
  return useSearchList({ key: labKeys.worklist(tab), path: "/lab/worklist/search", body: { tab }, enabled });
}

/** GET /lab/tests/:orderItemId -> { test }. `orderItemId` must be a UUID. */
export function useLabTest(orderItemId, { enabled = true } = {}) {
  return useQuery({
    queryKey: labKeys.test(orderItemId),
    queryFn: enabled ? ({ signal }) => api(at("/lab/tests", orderItemId), { signal }) : skipToken,
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });
}

/** After a change to a test: its page, the worklists, the critical lists and the doctor's cards are read again. */
function testChanged(queryClient, orderItemId, answer) {
  if (answer?.test) queryClient.setQueryData(labKeys.test(orderItemId), { test: answer.test });
  else queryClient.invalidateQueries({ queryKey: labKeys.test(orderItemId) });
  return Promise.all(
    [labKeys.worklistAll, labKeys.criticalAll, labKeys.overdueCount, [...labKeys.all, "visit-results"], [...labKeys.all, "report", orderItemId]].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );
}

/** PUT /lab/tests/:orderItemId/result: mutate({ version, values: [{ parameter, value }] }) -> { test }. */
export function useSaveResult(orderItemId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: labMutationKeys.saveResult(orderItemId),
    mutationFn: (body) => api(`${at("/lab/tests", orderItemId)}/result`, { method: "PUT", body }),
    onSuccess: (answer) => testChanged(queryClient, orderItemId, answer),
  });
}

/** POST /lab/tests/:orderItemId/verify: mutate({ version }) -> { test, released, critical }. */
export function useVerifyTest(orderItemId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: labMutationKeys.verify(orderItemId),
    mutationFn: (body) => post(`${at("/lab/tests", orderItemId)}/verify`, body),
    onSuccess: (answer) => testChanged(queryClient, orderItemId, answer),
  });
}

/** POST /lab/tests/:orderItemId/release: mutate({ version, idempotencyKey }) -> { test, report }. */
export function useReleaseTest(orderItemId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: labMutationKeys.release(orderItemId),
    mutationFn: ({ idempotencyKey, ...body }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/lab/tests", orderItemId)}/release`, body, { idempotencyKey });
    },
    onSuccess: (answer) => testChanged(queryClient, orderItemId, answer),
  });
}

/** POST /lab/tests/:orderItemId/amend: mutate({ version, reason, values, idempotencyKey }) -> { test, report }. */
export function useAmendTest(orderItemId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: labMutationKeys.amend(orderItemId),
    mutationFn: ({ idempotencyKey, ...body }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/lab/tests", orderItemId)}/amend`, body, { idempotencyKey });
    },
    onSuccess: (answer) => testChanged(queryClient, orderItemId, answer),
  });
}

/** GET /lab/tests/:orderItemId/report?version= -> { report }. `version` absent: the latest. Read once per screen (an access is logged). */
export function useLabReport(orderItemId, version, { enabled = true } = {}) {
  return useQuery({
    queryKey: labKeys.report(orderItemId, version ?? "latest"),
    queryFn: enabled ? ({ signal }) => api(`${at("/lab/tests", orderItemId)}/report${version ? `?version=${encodeURIComponent(version)}` : ""}`, { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

/** GET /lab/visits/:encounterId/results -> { visitId, tests }: the doctor's card. Read once per screen (an access is logged). */
export function useVisitLabResults(encounterId, { enabled = true } = {}) {
  return useQuery({
    queryKey: labKeys.visitResults(encounterId),
    queryFn: enabled ? ({ signal }) => api(`${at("/lab/visits", encounterId)}/results`, { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

/** POST /lab/critical/search for one list (open, overdue, closed) -> pages of { entries, overdueCount, nextCursor }. */
export function useCriticalList(status, { enabled = true } = {}) {
  return useSearchList({ key: labKeys.critical(status), path: "/lab/critical/search", body: { status }, enabled, pollMs: 60_000 });
}

/**
 * The overdue count for the menu: the first page of each open list's overdueCount, lab and
 * radiology together (a user asks only the lists they may read). Returns { data }: a number,
 * or undefined while unknown. Read every minute, passively.
 */
export function useCriticalOverdueCount({ enabled = true } = {}) {
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const mayReadLab = can(LAB_PERMISSIONS.criticalRecord, { hospitalWide: true }) || can(LAB_PERMISSIONS.criticalOversee, { hospitalWide: true });
  const mayReadRadiology = useMayReadRadiologyCritical();
  const lab = useQuery({
    queryKey: labKeys.overdueCount,
    queryFn:
      enabled && mayReadLab
        ? ({ signal }) => post("/lab/critical/search", { status: "open" }, { signal, passive: (queryClient.getQueryState(labKeys.overdueCount)?.dataUpdateCount ?? 0) > 0 })
        : skipToken,
    select: (answer) => (typeof answer?.overdueCount === "number" ? answer.overdueCount : undefined),
    refetchInterval: enabled && mayReadLab ? 60_000 : false,
    refetchIntervalInBackground: false,
  });
  const radiology = useRadiologyOverdueCount({ enabled: enabled && mayReadRadiology });
  const counts = [mayReadLab ? lab.data : undefined, mayReadRadiology ? radiology.data : undefined].filter((n) => typeof n === "number");
  return { data: counts.length > 0 ? counts.reduce((a, b) => a + b, 0) : undefined };
}

function criticalChanged(queryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: labKeys.criticalAll }),
    queryClient.invalidateQueries({ queryKey: labKeys.overdueCount }),
    queryClient.invalidateQueries({ queryKey: [...labKeys.all, "visit-results"] }),
  ]);
}

/** POST /lab/critical/:id/communication: mutate({ body: { toName, toRole, how, toldAt?, readBack: true }, idempotencyKey }) -> { entry }. */
export function useRecordCommunication(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: labMutationKeys.communication(id),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/lab/critical", id)}/communication`, body, { idempotencyKey });
    },
    onSuccess: () => criticalChanged(queryClient),
  });
}

/** POST /lab/critical/:id/acknowledge: mutate() -> { entry }. The ordering doctor, on their own screen. */
export function useAcknowledgeCritical(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: labMutationKeys.acknowledge(id),
    mutationFn: () => post(`${at("/lab/critical", id)}/acknowledge`, {}),
    onSuccess: () => criticalChanged(queryClient),
  });
}

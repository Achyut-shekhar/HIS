// The Charts, record page and Records to complete screens' server state (slice 26, E10), all through TanStack Query. Paths are exactly those of the
// header of shared/src/contracts/records.js. The list repeats every CHARTS_REFRESH_SECONDS; the record is read when opened (the server logs the access)
// and replaced by every write's answer. The one creating POST (propose reopen) carries the attempt's Idempotency-Key.
import { keepPreviousData, skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CHARTS_REFRESH_SECONDS } from "@his/shared/contracts/records";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { recordsChartKeys } from "./charts.keys.js";

const enc = encodeURIComponent;
const at = (id) => `/records/charts/${enc(id)}`;

function withQuery(path, params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") q.set(k, v);
  const text = q.toString();
  return text ? `${path}?${text}` : path;
}

/** GET /records/charts: pages of ChartListAnswer, read again every 60 seconds. `filter` is { tab, departmentId, endKind, endedFrom, endedTo, overdue }. */
export function useCharts(filter) {
  return useInfiniteQuery({
    queryKey: recordsChartKeys.list(filter),
    initialPageParam: null,
    queryFn: ({ pageParam, signal }) => api(withQuery("/records/charts", { ...filter, cursor: pageParam }), { signal }),
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    refetchInterval: CHARTS_REFRESH_SECONDS * 1000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });
}

/** GET /records/charts/:admissionId -> { chart: RecordView }. `id` must be a UUID. */
export function useRecord(admissionId, { enabled = true } = {}) {
  return useQuery({
    queryKey: recordsChartKeys.record(admissionId),
    queryFn: enabled ? ({ signal }) => api(at(admissionId), { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/** GET /records/deficiencies: pages of { now, rows, nextCursor }. */
export function useDeficiencies() {
  return useInfiniteQuery({
    queryKey: recordsChartKeys.deficiencies,
    initialPageParam: null,
    queryFn: ({ pageParam, signal }) => api(withQuery("/records/deficiencies", { cursor: pageParam }), { signal }),
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    refetchOnWindowFocus: false,
  });
}

/** GET /records/icd10-codes?q= -> { codes: [{ code, title }] }; waits for 2 typed characters. */
export function useIcd10Search(q) {
  const text = q.trim();
  return useQuery({
    queryKey: recordsChartKeys.icd10(text),
    queryFn: text.length >= 2 ? ({ signal }) => api(withQuery("/records/icd10-codes", { q: text }), { signal }) : skipToken,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

/** GET /records/procedure-codes?q= -> { codes: [{ code, title, system }] }; waits for 2 typed characters. */
export function useProcedureSearch(q) {
  const text = q.trim();
  return useQuery({
    queryKey: recordsChartKeys.procedures(text),
    queryFn: text.length >= 2 ? ({ signal }) => api(withQuery("/records/procedure-codes", { q: text }), { signal }) : skipToken,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

/** A write on one record: the answer { chart } replaces the cached record, and the lists are read again. */
function useChartWrite(admissionId, send) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: (answer) => {
      if (answer?.chart) queryClient.setQueryData(recordsChartKeys.record(admissionId), { chart: answer.chart });
      else queryClient.invalidateQueries({ queryKey: recordsChartKeys.record(admissionId) });
      queryClient.invalidateQueries({ queryKey: [...recordsChartKeys.all, "charts"] });
      queryClient.invalidateQueries({ queryKey: recordsChartKeys.deficiencies });
    },
    // A stale version or a closed record: the record is read again so the next try starts from the truth.
    onError: () => queryClient.invalidateQueries({ queryKey: recordsChartKeys.record(admissionId) }),
  });
}

/** mutate({ body: receiveFileRequest }) -> { chart }. */
export const useReceiveFile = (admissionId) => useChartWrite(admissionId, ({ body }) => api(`${at(admissionId)}/receive`, { method: "POST", body }));
/** mutate({ body: manualItemsRequest }) -> { chart }. */
export const useManualItems = (admissionId) => useChartWrite(admissionId, ({ body }) => api(`${at(admissionId)}/manual-items`, { method: "PUT", body }));
/** mutate({ body: acceptMissingRequest, idempotencyKey }) -> { chart } (IK). */
export const useAcceptMissing = (admissionId) =>
  useChartWrite(admissionId, ({ body, idempotencyKey }) => {
    needsAttemptKey(idempotencyKey);
    return api(`${at(admissionId)}/exceptions`, { method: "POST", body, idempotencyKey });
  });
/** mutate({ body: codingRequest }) -> { chart }. A save replaces the whole coding. */
export const useSaveCoding = (admissionId) => useChartWrite(admissionId, ({ body }) => api(`${at(admissionId)}/coding`, { method: "PUT", body }));
/** mutate({ body: closeChartRequest }) -> { chart }. */
export const useCloseChart = (admissionId) => useChartWrite(admissionId, ({ body }) => api(`${at(admissionId)}/close`, { method: "POST", body }));
/** mutate({ body: reopenProposalRequest, idempotencyKey }) -> 201 { approvalRequest } (IK). */
export const useProposeReopen = (admissionId) =>
  useChartWrite(admissionId, ({ body, idempotencyKey }) => {
    needsAttemptKey(idempotencyKey);
    return api(`${at(admissionId)}/reopen`, { method: "POST", body, idempotencyKey });
  });

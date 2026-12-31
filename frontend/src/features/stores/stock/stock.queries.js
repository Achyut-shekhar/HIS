// The stock side of the Stores feature (indents, issue, transfers, counts, adjustments) as server state, all through TanStack Query. Paths are exactly
// those of the header of shared/src/contracts/stores.js. A creating POST takes the attempt's Idempotency-Key (needsAttemptKey refuses to send without one).
// Writes that raise an approval request also read the user's own requests again. Query keys carry only fixed words, ids, store codes and filters.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { approvalKeys } from "../../platform/approvals/approvals.keys.js";
import { pharmacyKeys } from "../../pharmacy/pharmacy.keys.js";
import { storesKeys } from "../stores.keys.js";

const BASE = "/pharmacy";

/** "?a=1&b=2" from the filters that have a value; "" when none. */
export function queryString(params = {}) {
  const pairs = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return pairs.length === 0 ? "" : `?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
}

const get = (path, enabled = true) => (enabled ? ({ signal }) => api(path, { signal }) : skipToken);

function usePaged(key, path, filters, enabled = true) {
  return useInfiniteQuery({
    queryKey: key,
    queryFn: enabled ? ({ pageParam, signal }) => api(`${path}${queryString({ ...filters, cursor: pageParam })}`, { signal }) : skipToken,
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
  });
}

/** The rows of every page loaded so far, under the answer's list name. */
export const pagedRows = (query, name) => (query.data?.pages ?? []).flatMap((p) => p[name] ?? []);

// ---- Lookups
/** GET /pharmacy/store-directory -> { stores }. */
export const useStoreDirectory = ({ enabled = true } = {}) => useQuery({ queryKey: storesKeys.stores, queryFn: get(`${BASE}/store-directory`, enabled), staleTime: 60_000 });
/** GET /pharmacy/indent-units -> { units }. */
export const useIndentUnits = ({ enabled = true } = {}) => useQuery({ queryKey: storesKeys.indentUnits, queryFn: get(`${BASE}/indent-units`, enabled), staleTime: 60_000 });
/** GET /pharmacy/store-items?q=&kind= -> { items }; waits for a typed search. */
export const useStoreItems = (q, kind = "") =>
  useQuery({ queryKey: storesKeys.items(q, kind), queryFn: get(`${BASE}/store-items${queryString({ q, kind })}`, q.trim() !== ""), staleTime: 30_000 });

// ---- Indents
/** GET /pharmacy/indents?status=&unitId=&cursor= (paged). */
export const useIndents = (filters = {}) => usePaged(storesKeys.indents(filters), `${BASE}/indents`, filters);
/** GET /pharmacy/indents/:id -> { indent }. */
export const useIndent = (id) => useQuery({ queryKey: storesKeys.indent(id), queryFn: get(`${BASE}/indents/${id}`), staleTime: 10_000 });
/** GET /pharmacy/indents/:id/issue-plan -> { indent, toStore, lines }. Never kept long: stock moves. */
export const useIssuePlan = (id) => useQuery({ queryKey: storesKeys.issuePlan(id), queryFn: get(`${BASE}/indents/${id}/issue-plan`), staleTime: 0, refetchOnWindowFocus: false });

/** The writes below send { body, idempotencyKey } (creating POSTs) or { body } and read the document, the lists and the stock again. */
function useWrite(path, { creating = false, approval = false, method = "POST" } = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body, idempotencyKey }) => {
      if (creating) needsAttemptKey(idempotencyKey);
      return api(path(id), { method, body, idempotencyKey });
    },
    onSuccess: () => {
      const keys = [storesKeys.all, [...pharmacyKeys.all, "stock"], pharmacyKeys.nearExpiry, ...(approval ? [approvalKeys.mine()] : [])];
      return Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    },
    // A refusal for a changed document or stock: read it again so the screen shows what is true now.
    onError: () => queryClient.invalidateQueries({ queryKey: storesKeys.all }),
  });
}

/** POST /pharmacy/indents/usual-use: mutate({ body }) -> { lines }. Saves nothing. */
export const useUsualUse = () => useMutation({ mutationFn: ({ body }) => api(`${BASE}/indents/usual-use`, { method: "POST", body }) });
/** POST /pharmacy/indents (IK): mutate({ body, idempotencyKey }) -> 201 { indent }. */
export const useRaiseIndent = () => useWrite(() => `${BASE}/indents`, { creating: true });
/** POST /pharmacy/indents/:id/cancel: mutate({ id, body: { version, reason } }) -> { indent }. */
export const useCancelIndent = () => useWrite((id) => `${BASE}/indents/${id}/cancel`);

// ---- Issues
/** POST /pharmacy/indents/:id/issues (IK): mutate({ id, body, idempotencyKey }) -> 201 { issue, indent }. */
export const useIssue = () => useWrite((id) => `${BASE}/indents/${id}/issues`, { creating: true });
/** GET /pharmacy/issues?status=&toUnitId=&short=&cursor= (paged). */
export const useIssues = (filters = {}, { enabled = true } = {}) => usePaged(storesKeys.issues(filters), `${BASE}/issues`, filters, enabled);
/** GET /pharmacy/issues/:id -> { issue }. */
export const useIssueOf = (id) => useQuery({ queryKey: storesKeys.issue(id), queryFn: get(`${BASE}/issues/${id}`), staleTime: 10_000 });
/** POST /pharmacy/issues/:id/acknowledge: mutate({ id, body }) -> { issue }. */
export const useAcknowledge = () => useWrite((id) => `${BASE}/issues/${id}/acknowledge`);

// ---- Transfers
/** GET /pharmacy/transfers?status=&storeCode= -> { transfers }. */
export const useTransfers = (filters = {}) => useQuery({ queryKey: storesKeys.transfers(filters), queryFn: get(`${BASE}/transfers${queryString(filters)}`), staleTime: 10_000 });
/** GET /pharmacy/transfers/:id -> { transfer }. */
export const useTransfer = (id) => useQuery({ queryKey: storesKeys.transfer(id), queryFn: get(`${BASE}/transfers/${id}`), staleTime: 10_000 });
/** POST /pharmacy/transfers/:id/receive (IK): mutate({ id, body, idempotencyKey }) -> { transfer, adjustment, approvalRequest }. */
export const useReceiveTransfer = () => useWrite((id) => `${BASE}/transfers/${id}/receive`, { creating: true, approval: true });

// ---- Counts
/** GET /pharmacy/counts?storeCode=&status=&cursor= (paged). */
export const useCounts = (filters = {}) => usePaged(storesKeys.counts(filters), `${BASE}/counts`, filters);
/** GET /pharmacy/counts/:id -> { count }. While OPEN no line carries the system quantity. */
export const useCount = (id) => useQuery({ queryKey: storesKeys.count(id), queryFn: get(`${BASE}/counts/${id}`), staleTime: 5_000, refetchOnWindowFocus: false });
/** POST /pharmacy/counts (IK): mutate({ body, idempotencyKey }) -> 201 { count }. */
export const useStartCount = () => useWrite(() => `${BASE}/counts`, { creating: true });
/** PUT /pharmacy/counts/:id/lines: mutate({ id, body: { entries } }) -> { count }. */
export const useRecordCount = () => useWrite((id) => `${BASE}/counts/${id}/lines`, { method: "PUT" });
/** POST /pharmacy/counts/:id/unrecorded-batches (IK): mutate({ id, body, idempotencyKey }) -> 201 { count }. */
export const useNoteUnrecorded = () => useWrite((id) => `${BASE}/counts/${id}/unrecorded-batches`, { creating: true });
/** POST /pharmacy/counts/:id/submit (IK): mutate({ id, body, idempotencyKey }) -> { count, adjustment, approvalRequest }. */
export const useSubmitCount = () => useWrite((id) => `${BASE}/counts/${id}/submit`, { creating: true, approval: true });
/** POST /pharmacy/counts/:id/cancel: mutate({ id, body: { version, reason } }) -> { count }. */
export const useCancelCount = () => useWrite((id) => `${BASE}/counts/${id}/cancel`);

// ---- Adjustments
/** GET /pharmacy/adjustments?source=&status=&storeCode=&cursor= (paged). */
export const useAdjustments = (filters = {}) => usePaged(storesKeys.adjustments(filters), `${BASE}/adjustments`, filters);
/** GET /pharmacy/adjustments/:id -> { adjustment }. */
export const useAdjustment = (id) => useQuery({ queryKey: storesKeys.adjustment(id), queryFn: get(`${BASE}/adjustments/${id}`), staleTime: 10_000 });

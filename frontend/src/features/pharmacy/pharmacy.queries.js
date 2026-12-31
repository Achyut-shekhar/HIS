// The pharmacy's server state (slice 8), all through TanStack Query.
//
// - A dispense plan and a dispense are logged by the server as an access, so
//   they are read once per screen (no reading again on window focus); an open
//   dispense that waits for payment is read again every 15 s, the repeats
//   passive (not activity).
// - Goods receipt and Prepare are creating POSTs: they carry the attempt's
//   Idempotency-Key and refuse to send without one. Hand over and Cancel send
//   the dispense's version (a stale one is a 409).
// - The drug search is a mutation: the typed words never become a query key.
// - Prices are never sent: a goods receipt carries the vendor's MRP and cost
//   (typed in rupees, sent as paise); a dispense is priced by billing.
//
// Response shapes are the spec's section 4: { vendors }, { receipt }, { receipts },
// { items }, { days, batches }, the dispense plan, { dispense }, { dispenses },
// { date, bounces }, { rows }.
//
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../shared/api.js";
import { needsAttemptKey } from "../../shared/attempt-key.js";
import { approvalKeys } from "../platform/approvals/approvals.keys.js";
import { useSearchList } from "../../shared/search-list.queries.js";
import { pharmacyKeys, pharmacyMutationKeys } from "./pharmacy.keys.js";
import { PHARMACY_PROBLEM } from "./words.js";

/** How often a dispense waiting for payment is read again. */
export const DISPENSE_POLL_MS = 15_000;

const at = (path, id) => `${path}/${encodeURIComponent(id)}`;

/** GET /pharmacy/vendors -> { vendors }. */
export function useVendors({ enabled = true } = {}) {
  return useQuery({
    queryKey: pharmacyKeys.vendors,
    queryFn: enabled ? ({ signal }) => api("/pharmacy/vendors", { signal }) : skipToken,
    staleTime: 60_000,
  });
}

/** GET /pharmacy/goods-receipts -> { receipts }, the recent ones. */
export function useGoodsReceipts({ enabled = true } = {}) {
  return useQuery({
    queryKey: pharmacyKeys.receipts,
    queryFn: enabled ? ({ signal }) => api("/pharmacy/goods-receipts", { signal }) : skipToken,
    staleTime: 15_000,
  });
}

/**
 * GET /pharmacy/receipt-items?q=&storeCode=: mutate(words) -> the items a receipt into that store may hold ({ id, kind, code, name,
 * unitWord, serialTracked }): the formulary's drugs, and for the OT store also consumables and implants.
 */
export function useReceiptItemSearch({ storeCode = "OPD_PHARMACY" } = {}) {
  return useMutation({
    mutationKey: pharmacyMutationKeys.itemSearch,
    mutationFn: (q) => api(`/pharmacy/receipt-items?q=${encodeURIComponent(q)}&storeCode=${encodeURIComponent(storeCode)}`).then((r) => r.items ?? []),
    gcTime: 0,
  });
}

/**
 * POST /ot/implants/search: pages of { rows: [ImplantRegisterRow], nextCursor } for the Implant register. The body carries
 * the filters typed (item, serial number, dates), never anything about a patient.
 */
export function useImplantRegister(filters, { enabled = true } = {}) {
  return useSearchList({ key: pharmacyKeys.implants(filters), path: "/ot/implants/search", body: filters, enabled, pollMs: 60_000 });
}

/**
 * POST /pharmacy/goods-receipts: mutate({ body, idempotencyKey }) -> { receipt }.
 * Stock, near expiry and the recent receipts are read again.
 */
export function useCreateGoodsReceipt() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: pharmacyMutationKeys.createReceipt,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/pharmacy/goods-receipts", { method: "POST", body, idempotencyKey });
    },
    onSuccess: () =>
      Promise.all(
        [pharmacyKeys.receipts, [...pharmacyKeys.all, "stock"], pharmacyKeys.nearExpiry].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ),
  });
}

/** GET /pharmacy/stock?q=&storeCode= -> { items }. `q` is a drug-name search ("" lists all); `storeCode` "" is the OPD pharmacy (no parameter sent). */
export function useStock(q, { enabled = true, storeCode = "" } = {}) {
  const params = [q ? `q=${encodeURIComponent(q)}` : null, storeCode ? `storeCode=${encodeURIComponent(storeCode)}` : null].filter(Boolean).join("&");
  return useQuery({
    queryKey: pharmacyKeys.stock(q, storeCode),
    queryFn: enabled ? ({ signal }) => api(`/pharmacy/stock${params ? `?${params}` : ""}`, { signal }) : skipToken,
    staleTime: 15_000,
  });
}

/** GET /pharmacy/near-expiry?storeCode= -> { days, batches }. `storeCode` "" is the OPD pharmacy (no parameter sent). */
export function useNearExpiry({ enabled = true, storeCode = "" } = {}) {
  return useQuery({
    queryKey: pharmacyKeys.nearExpiryOf(storeCode),
    queryFn: enabled ? ({ signal }) => api(`/pharmacy/near-expiry${storeCode ? `?storeCode=${encodeURIComponent(storeCode)}` : ""}`, { signal }) : skipToken,
    staleTime: 15_000,
  });
}

/** GET /pharmacy/store-directory -> { stores: [{ id, code, name, kind, unit, active }] }. */
export function useStoreDirectory({ enabled = true } = {}) {
  return useQuery({
    queryKey: pharmacyKeys.storeDirectory,
    queryFn: enabled ? ({ signal }) => api("/pharmacy/store-directory", { signal }) : skipToken,
    staleTime: 60_000,
  });
}

/** GET /pharmacy/expired?storeCode= -> { rows, totalValuePaise, writeOffWaiting }. `storeCode` "" is every store. */
export function useExpired(storeCode = "", { enabled = true } = {}) {
  return useQuery({
    queryKey: pharmacyKeys.expired(storeCode),
    queryFn: enabled ? ({ signal }) => api(`/pharmacy/expired${storeCode ? `?storeCode=${encodeURIComponent(storeCode)}` : ""}`, { signal }) : skipToken,
    staleTime: 10_000,
  });
}

/** POST /pharmacy/expired/write-off (IK): mutate({ body: { storeCode }, idempotencyKey }) -> 201 { adjustment, approvalRequest }. */
export function useWriteOffExpired() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/pharmacy/expired/write-off", { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => Promise.all([pharmacyKeys.all, approvalKeys.mine()].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
    // A refusal because a write-off already waits or nothing is expired: read the list again.
    onError: () => queryClient.invalidateQueries({ queryKey: [...pharmacyKeys.all, "expired"] }),
  });
}

/** GET /pharmacy/prescriptions/:id/dispense-plan. `id` must be a UUID; pass enabled: false for anything else. */
export function useDispensePlan(prescriptionId, { enabled = true } = {}) {
  return useQuery({
    queryKey: pharmacyKeys.plan(prescriptionId),
    queryFn: enabled ? ({ signal }) => api(`${at("/pharmacy/prescriptions", prescriptionId)}/dispense-plan`, { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false, // every read is logged as an access
  });
}

/**
 * POST /pharmacy/prescriptions/:id/dispenses: mutate({ body: { lines }, idempotencyKey }) -> { dispense }.
 * After a refusal for stock, the plan is read again (the on-hand figures changed).
 */
export function useCreateDispense(prescriptionId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: pharmacyMutationKeys.createDispense(prescriptionId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${at("/pharmacy/prescriptions", prescriptionId)}/dispenses`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: pharmacyKeys.plan(prescriptionId) }),
        queryClient.invalidateQueries({ queryKey: [...pharmacyKeys.all, "dispenses"] }),
        queryClient.invalidateQueries({ queryKey: [...pharmacyKeys.all, "stock"] }),
      ]),
    onError: (err) => {
      if (err?.code === PHARMACY_PROBLEM.INSUFFICIENT_STOCK) queryClient.invalidateQueries({ queryKey: pharmacyKeys.plan(prescriptionId) });
    },
  });
}

/** GET /pharmacy/dispenses?status= -> { dispenses }, e.g. PREPARED (the To hand over list). */
export function useDispenses(status, { enabled = true } = {}) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: pharmacyKeys.dispenses(status),
    queryFn: enabled
      ? ({ signal }) =>
          api(`/pharmacy/dispenses?status=${encodeURIComponent(status)}`, {
            signal,
            passive: (queryClient.getQueryState(pharmacyKeys.dispenses(status))?.dataUpdateCount ?? 0) > 0,
          })
      : skipToken,
    refetchInterval: enabled ? DISPENSE_POLL_MS : false,
    refetchIntervalInBackground: false,
  });
}

/** GET /pharmacy/dispenses/:id -> { dispense }. `id` must be a UUID. Read again while it waits for payment. */
export function useDispense(id, { enabled = true } = {}) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: pharmacyKeys.dispense(id),
    queryFn: enabled
      ? ({ signal }) =>
          api(at("/pharmacy/dispenses", id), { signal, passive: (queryClient.getQueryState(pharmacyKeys.dispense(id))?.dataUpdateCount ?? 0) > 0 })
      : skipToken,
    staleTime: 10_000,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => {
      const d = query.state.data?.dispense;
      return enabled && d?.status === "PREPARED" && d?.payment?.status === "DUE" && d?.emergency !== true ? DISPENSE_POLL_MS : false;
    },
    refetchIntervalInBackground: false,
  });
}

function settleDispense(queryClient, id) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: pharmacyKeys.dispense(id) }),
    queryClient.invalidateQueries({ queryKey: [...pharmacyKeys.all, "dispenses"] }),
    queryClient.invalidateQueries({ queryKey: [...pharmacyKeys.all, "stock"] }),
    queryClient.invalidateQueries({ queryKey: [...pharmacyKeys.all, "register"] }),
  ]);
}

/** POST /pharmacy/dispenses/:id/hand-over: mutate({ id, version }). The dispense is read again, even after a refusal. */
export function useHandOver(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: pharmacyMutationKeys.handOver(id),
    mutationFn: ({ version }) => api(`${at("/pharmacy/dispenses", id)}/hand-over`, { method: "POST", body: { version } }),
    onSettled: () => settleDispense(queryClient, id),
  });
}

/** POST /pharmacy/dispenses/:id/cancel: mutate({ id, version, reason }). Stock goes back: it is read again. */
export function useCancelDispense(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: pharmacyMutationKeys.cancelDispense(id),
    mutationFn: ({ version, reason }) => api(`${at("/pharmacy/dispenses", id)}/cancel`, { method: "POST", body: { version, reason } }),
    onSettled: () => settleDispense(queryClient, id),
  });
}

/** GET /pharmacy/bounces?date= -> { date, bounces }. `date` is YYYY-MM-DD. */
export function useBounces(date, { enabled = true } = {}) {
  return useQuery({
    queryKey: pharmacyKeys.bounces(date),
    queryFn: enabled ? ({ signal }) => api(`/pharmacy/bounces?date=${encodeURIComponent(date)}`, { signal }) : skipToken,
    staleTime: 15_000,
  });
}

/** GET /pharmacy/registers/h1 or /narcotic?from=&to= -> { rows }. kind: "h1" or "narcotic". */
export function useRegister(kind, from, to, { enabled = true } = {}) {
  return useQuery({
    queryKey: pharmacyKeys.register(kind, from, to),
    queryFn: enabled
      ? ({ signal }) => api(`/pharmacy/registers/${kind}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { signal })
      : skipToken,
    staleTime: 15_000,
    refetchOnWindowFocus: false, // a register read is logged as an access
  });
}

// The inpatient bill's server state (slice 24, Billing 4 and 6), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/discharge.js. The search is a POST (nothing typed is in an address); creating POSTs carry the attempt's
// Idempotency-Key. Every write reads the bill account, the deposits and the Discharge tab and board again.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { useSearchList } from "../../../shared/search-list.queries.js";
import { inpatientKeys } from "../../inpatient/index.js";
import { billingKeys } from "../billing.keys.js";

const enc = encodeURIComponent;
const at = (admissionId) => `/billing/admissions/${enc(admissionId)}`;
const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });
export const IP_ACCOUNTS_POLL_MS = 30_000;

/** POST /billing/ip-accounts/search { text?, status }: pages of { entries, nextCursor }. `searchNo` counts the searches (it, not the text, is in the key). */
export function useIpAccountSearch({ text, status, searchNo, interimToday = false }) {
  return useSearchList({
    key: billingKeys.ipAccounts({ status, searchNo, interimToday }),
    path: "/billing/ip-accounts/search",
    body: { ...(text ? { text } : {}), status, ...(interimToday ? { interimToday: true } : {}) },
    enabled: true,
    pollMs: IP_ACCOUNTS_POLL_MS,
  });
}

/** GET /billing/admissions/:id/bill -> { account }. Read again every 30 s while open (passive repeats). */
export function useBillAccount(admissionId, { enabled = true } = {}) {
  const queryClient = useQueryClient();
  const key = billingKeys.ipAccount(admissionId);
  return useQuery({
    queryKey: key,
    queryFn: enabled ? ({ signal }) => api(`${at(admissionId)}/bill`, { signal, passive: (queryClient.getQueryState(key)?.dataUpdateCount ?? 0) > 0 }) : skipToken,
    refetchInterval: enabled ? IP_ACCOUNTS_POLL_MS : false,
    refetchIntervalInBackground: false,
  });
}

/** GET /billing/ip-bills/:id -> { bill } (a frozen snapshot; the read is not repeated). */
export function useIpBill(billId, { enabled = true } = {}) {
  return useQuery({
    queryKey: billingKeys.ipBill(billId),
    queryFn: enabled ? ({ signal }) => api(`/billing/ip-bills/${enc(billId)}`, { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

function refreshAll(queryClient) {
  return Promise.all([queryClient.invalidateQueries({ queryKey: billingKeys.all }), queryClient.invalidateQueries({ queryKey: inpatientKeys.all })]);
}
function useWrite(mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => refreshAll(queryClient) });
}
const keyed = (fn) => ({ body, idempotencyKey, ...rest }) => {
  needsAttemptKey(idempotencyKey);
  return fn({ body, idempotencyKey, ...rest });
};

/** mutate({ body: {}, idempotencyKey }) -> 201 { bill }. */
export const useMakeInterimBill = (admissionId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${at(admissionId)}/bill/interim`, body, { idempotencyKey })));
/** mutate({ body: {}, idempotencyKey }) -> 201 { bill }; 409 final_bill_blocked { reasons }. */
export const useMakeFinalBill = (admissionId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${at(admissionId)}/bill/final`, body, { idempotencyKey })));
/** mutate({ body: { billId, reason }, idempotencyKey }) -> 201 { bill }. */
export const useMakeFinalBillAgain = (admissionId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${at(admissionId)}/bill/final/again`, body, { idempotencyKey })));
/** mutate({ body: { finalBillId, amountPaise, mode, reference }, idempotencyKey }) -> 201 { receipt, account }. */
export const useCollectSettlement = (admissionId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${at(admissionId)}/settlement`, body, { idempotencyKey })));
/** mutate({ body: { finalBillId, note }, idempotencyKey }) -> 201 { refunds, approvalRequests }. */
export const useRequestDepositRefund = (admissionId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${at(admissionId)}/bill/refund-request`, body, { idempotencyKey })));
/** mutate({ body: { finalBillId, reason, payerReference, note }, idempotencyKey }) -> 201 { credit, approvalRequest }. */
export const useProposeDischargeCredit = (admissionId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${at(admissionId)}/bill/discharge-credit`, body, { idempotencyKey })));
/** mutate({ body: { finalBillId }, idempotencyKey }) -> 201 { gatePass }. */
export const useIssueGatePass = (admissionId) => useWrite(keyed(({ body, idempotencyKey }) => post(`/inpatient/admissions/${enc(admissionId)}/gate-pass`, body, { idempotencyKey })));

/** The print data of a bill, fetched when Print is pressed: mutate({ billId }) -> { bill, printedAt, printedBy } (the server logs the access). */
export function usePrintBillData() {
  return useMutation({ mutationFn: ({ billId }) => api(`/billing/ip-bills/${enc(billId)}/print`) });
}
/** The print data of a gate pass: mutate({ gatePassId }) -> { gatePass, printedAt, printedBy, layout }. */
export function usePrintGatePassData() {
  return useMutation({ mutationFn: ({ gatePassId }) => api(`/inpatient/gate-passes/${enc(gatePassId)}/print`) });
}

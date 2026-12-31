// The insurance desk's server state (slice 27), all through TanStack Query. Paths are exactly those of the header of shared/src/contracts/insurance.js.
// The case search is a POST (nothing typed is in an address); creating POSTs carry the attempt's Idempotency-Key. A case write sends the case's
// `version`; every write reads the billing and inpatient screens again (the bill page, the Discharges board).
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { useSearchList } from "../../../shared/search-list.queries.js";
import { inpatientKeys } from "../../inpatient/index.js";
import { billingKeys } from "../billing.keys.js";
import { insuranceKeys } from "./insurance.keys.js";

const enc = encodeURIComponent;
const put = (path, body) => api(path, { method: "PUT", body });
const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });
/** The case list is read again every 60 s while open. */
export const CASES_POLL_MS = 60_000;

/** POST /billing/insurance/cases/search { text?, tab, payerId? }: pages of { now, today, counts, payers, rows, nextCursor }. */
export function useCaseSearch({ text, tab, payerId, searchNo }) {
  return useSearchList({
    key: insuranceKeys.cases({ tab, payerId: payerId || null, searchNo }),
    path: "/billing/insurance/cases/search",
    body: { ...(text ? { text } : {}), tab, ...(payerId ? { payerId } : {}) },
    enabled: true,
    pollMs: CASES_POLL_MS,
  });
}

/** GET /billing/insurance/cases/:id -> { case }. */
export function useInsuranceCase(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: insuranceKeys.case(id),
    queryFn: enabled ? ({ signal }) => api(`/billing/insurance/cases/${enc(id)}`, { signal }) : skipToken,
    refetchOnWindowFocus: false,
  });
}

/** GET /billing/admissions/:id/insurance -> { insurance: InsuranceBillBlock | null }. `enabled` is false for a reader without billing.insurance.read. */
export function useAdmissionInsurance(admissionId, { enabled = true } = {}) {
  return useQuery({
    queryKey: insuranceKeys.admission(admissionId),
    queryFn: enabled ? ({ signal }) => api(`/billing/admissions/${enc(admissionId)}/insurance`, { signal }) : skipToken,
    refetchOnWindowFocus: false,
  });
}

/** GET /billing/insurance/outstanding. */
export function useOutstanding() {
  return useQuery({ queryKey: insuranceKeys.outstanding, queryFn: ({ signal }) => api("/billing/insurance/outstanding", { signal }), refetchOnWindowFocus: false });
}

/** GET /billing/insurance/deductions?month=YYYY-MM. */
export function useDeductions(month) {
  return useQuery({
    queryKey: insuranceKeys.deductions(month),
    queryFn: ({ signal }) => api(`/billing/insurance/deductions?month=${enc(month)}`, { signal }),
    refetchOnWindowFocus: false,
  });
}

/** GET /billing/insurance/payer-rules. */
export function usePayerRules() {
  return useQuery({ queryKey: insuranceKeys.payerRules, queryFn: ({ signal }) => api("/billing/insurance/payer-rules", { signal }), refetchOnWindowFocus: false });
}

/** The print data of the pre-authorisation form, fetched when Print is pressed: mutate({ caseId }) -> { form }. */
export function usePreauthFormData() {
  return useMutation({ mutationFn: ({ caseId }) => api(`/billing/insurance/cases/${enc(caseId)}/preauth-form`) });
}

function refreshAll(queryClient) {
  return Promise.all([queryClient.invalidateQueries({ queryKey: billingKeys.all }), queryClient.invalidateQueries({ queryKey: inpatientKeys.all })]);
}
function useWrite(mutationFn) {
  const queryClient = useQueryClient();
  // A stale screen (409) is read again, so the next try starts from what the server holds.
  return useMutation({ mutationFn, onSuccess: () => refreshAll(queryClient), onError: (e) => (e?.status === 409 ? refreshAll(queryClient) : undefined) });
}
const keyed = (fn) => ({ idempotencyKey, ...rest }) => {
  needsAttemptKey(idempotencyKey);
  return fn({ idempotencyKey, ...rest });
};

/** mutate({ body }) -> { case }. */
export const useSaveEligibility = (caseId) => useWrite(({ body }) => put(`/billing/insurance/cases/${enc(caseId)}/eligibility`, body));
/** mutate({ body (one per step kind), idempotencyKey }) -> 201 { case }. */
export const useRecordStep = (caseId) => useWrite(keyed(({ body, idempotencyKey }) => post(`/billing/insurance/cases/${enc(caseId)}/events`, body, { idempotencyKey })));
/** mutate({ body: { version, writeOff }, idempotencyKey }) -> 200 { case } (closed) or 201 { approvalRequest... } (a proposal). */
export const useCloseClaim = (caseId) => useWrite(keyed(({ body, idempotencyKey }) => post(`/billing/insurance/cases/${enc(caseId)}/close`, body, { idempotencyKey })));
/** mutate({ body: { finalBillId, note }, idempotencyKey }) -> 201 { credit, approvalRequest }. */
export const useProposePayerCredit = (caseId) => useWrite(keyed(({ body, idempotencyKey }) => post(`/billing/insurance/cases/${enc(caseId)}/payer-credit`, body, { idempotencyKey })));
/** mutate({ priceListId, body: { claimUploadDays, note } }) -> { rule }. */
export const useSetPayerRule = () => useWrite(({ priceListId, body }) => put(`/billing/insurance/payer-rules/${enc(priceListId)}`, body));

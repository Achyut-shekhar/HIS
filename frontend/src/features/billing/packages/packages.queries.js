// The packages and payer server state (slice 27, Billing 1 and 4), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/packages.js. Every write is a PROPOSAL (201 with the approval request): nothing changes until a second person
// approves it, so a write only reads the billing and inpatient screens again. Creating POSTs carry the attempt's Idempotency-Key.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { inpatientKeys } from "../../inpatient/index.js";
import { billingKeys } from "../billing.keys.js";
import { packageKeys } from "./packages.keys.js";

const enc = encodeURIComponent;
const at = (admissionId) => `/billing/admissions/${enc(admissionId)}`;

/** GET /billing/payers -> { payers: [{ id, code, name, payerType }] }. */
export function usePayers({ enabled = true } = {}) {
  return useQuery({
    queryKey: packageKeys.payers,
    queryFn: enabled ? ({ signal }) => api("/billing/payers", { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/** GET /billing/packages?status= -> { packages }. */
export function usePackages({ status = null, enabled = true } = {}) {
  return useQuery({
    queryKey: packageKeys.list(status),
    queryFn: enabled ? ({ signal }) => api(`/billing/packages${status ? `?status=${enc(status)}` : ""}`, { signal }) : skipToken,
    staleTime: 15_000,
  });
}

/** GET /billing/packages/:id -> { package }. */
export function usePackage(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: packageKeys.one(id),
    queryFn: enabled ? ({ signal }) => api(`/billing/packages/${enc(id)}`, { signal }) : skipToken,
    staleTime: 15_000,
  });
}

function useProposal(pathOf) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey, ...rest }) => {
      needsAttemptKey(idempotencyKey);
      return api(pathOf(rest), { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: billingKeys.all }), queryClient.invalidateQueries({ queryKey: inpatientKeys.all })]),
  });
}

/** mutate({ body: packageChangeRequest, idempotencyKey }) -> 201 { approvalRequestId, status, approvalRequest }. */
export const useProposePackageChange = () => useProposal(() => "/billing/package-changes");
/** mutate({ body: { packageId, reason }, idempotencyKey }) -> 201 proposal. */
export const useProposeAttachPackage = (admissionId) => useProposal(() => `${at(admissionId)}/package`);
/** mutate({ body: { reason }, idempotencyKey }) -> 201 proposal. */
export const useProposeRemovePackage = (admissionId) => useProposal(() => `${at(admissionId)}/package/remove`);
/** mutate({ body: { priceListId, reason }, idempotencyKey }) -> 201 proposal (kind billing.payer_change). */
export const useProposePayerChange = (admissionId) => useProposal(() => `${at(admissionId)}/payer-change`);

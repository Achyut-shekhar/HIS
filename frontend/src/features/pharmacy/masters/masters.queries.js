// The pharmacy masters' server state (slice 13): the formulary, dose rules and vendors, and the
// propose and check calls. Searches are POSTs (nothing typed is in an address). Every change is a
// request a second person approves; nothing is written until then. Shapes: shared/src/contracts/masters.js.
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { useCheckMasterChange, useProposeMasterChange } from "../../../shared/masters/masters.queries.js";
import { postJson, useSearchList } from "../../../shared/search-list.queries.js";
import { approvalKeys } from "../../platform/approvals/approvals.keys.js";
import { pharmacyKeys, pharmacyMutationKeys } from "../pharmacy.keys.js";

const BASE = "/pharmacy/masters";
const SLOW_MS = 60_000;
const typed = (q) => {
  const t = String(q ?? "").trim().replace(/\s+/g, " ");
  return t.length >= 2 ? t : "";
};

/** POST /pharmacy/masters/formulary/search: pages of { items, generics, nextCursor } for one tab ("ITEMS" or "GENERICS"). */
export function useFormularySearch({ kind, includeInactive, q, enabled = true }) {
  const words = typed(q);
  return useSearchList({
    key: pharmacyKeys.formulary(kind, includeInactive, words),
    path: `${BASE}/formulary/search`,
    body: { kind, includeInactive, ...(words ? { q: words } : {}) },
    enabled,
    pollMs: SLOW_MS,
  });
}

/** POST /pharmacy/masters/vendors/search: pages of { vendors, nextCursor }. */
export function useVendorSearch({ includeInactive, q, enabled = true }) {
  const words = typed(q);
  return useSearchList({
    key: pharmacyKeys.vendorList(includeInactive, words),
    path: `${BASE}/vendors/search`,
    body: { includeInactive, ...(words ? { q: words } : {}) },
    enabled,
    pollMs: SLOW_MS,
  });
}

/** GET /pharmacy/masters/dose-rules -> { doseRules }. */
export function useDoseRules({ enabled = true } = {}) {
  return useQuery({
    queryKey: pharmacyKeys.doseRules,
    queryFn: enabled ? ({ signal }) => api(`${BASE}/dose-rules`, { signal }) : skipToken,
    staleTime: 30_000,
  });
}

/** POST /pharmacy/masters/formulary/search for generics only: mutate(words) -> [FormularyGeneric] (the generic pickers of the forms). */
export function useGenericPicker() {
  return useMutation({
    mutationKey: pharmacyMutationKeys.genericSearch,
    mutationFn: (q) => postJson(`${BASE}/formulary/search`, { kind: "GENERICS", includeInactive: false, ...(typed(q) ? { q: typed(q) } : {}) }).then((r) => r.generics ?? []),
    gcTime: 0,
  });
}

/** Check a formulary change without saving it. */
export const useCheckFormularyChange = () => useCheckMasterChange(BASE, pharmacyMutationKeys.checkMasterChange);
/** Propose a formulary change: mutate({ body, idempotencyKey }) -> { requestId, status }. */
export const useProposeFormularyChange = () => useProposeMasterChange(BASE, pharmacyMutationKeys.proposeMasterChange, [pharmacyKeys.masters, approvalKeys.all]);

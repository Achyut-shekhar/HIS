// Licences, statutory duties, the statutory calendar and alerts as server state (slice 33, licences builder), all through TanStack Query. Paths are exactly those of
// the header of shared/src/contracts/facilities-compliance.js. A creating POST takes the attempt's Idempotency-Key (needsAttemptKey refuses to send without one).
// Searches are POSTs: filters go in the body, never in a path or a key; typed text (a licence name, an asset search) is never in a key.
import { useRef } from "react";
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { facilitiesKeys } from "../facilities.keys.js";

const at = (id) => encodeURIComponent(id);
/** The server refuses a search text under 2 characters (422): send q only once it has 2 or more. */
const searchable = (q) => (typeof q === "string" && q.trim().length >= 2 ? q.trim() : undefined);
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""));

/** POST /facilities/licences/search -> { licences, nextCursor }. filters: { q, kind, ownerId, flag, state }. The typed text q is in the body, not in the key. */
export function useLicences(filters = {}) {
  const { q, ...rest } = filters;
  const seen = useRef({ text: "", n: 0 });
  if (seen.current.text !== (q ?? "")) seen.current = { text: q ?? "", n: seen.current.n + 1 };
  return useInfiniteQuery({
    queryKey: [...facilitiesKeys.licences(rest), (q ?? "").length, seen.current.n],
    queryFn: ({ pageParam, signal }) => api("/facilities/licences/search", { method: "POST", body: clean({ ...filters, q: searchable(q), cursor: pageParam }), signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
    select: (data) => ({ ...data, items: data.pages.flatMap((p) => p.licences ?? []) }),
  });
}
/** GET /facilities/licences/:id -> { licence }. */
export const useLicence = (id) => useQuery({ queryKey: facilitiesKeys.licence(id), queryFn: ({ signal }) => api(`/facilities/licences/${at(id)}`, { signal }), staleTime: 5_000 });
/** GET /facilities/licences/expired -> { licences }. */
export const useExpiredLicences = () => useQuery({ queryKey: facilitiesKeys.expiredLicences, queryFn: ({ signal }) => api("/facilities/licences/expired", { signal }), staleTime: 30_000 });
/** POST /facilities/duties/search -> { duties, nextCursor }. filters: { q, kind, ownerId, unitId, flag, active }. */
export function useDuties(filters = {}) {
  const { q, ...rest } = filters;
  const seen = useRef({ text: "", n: 0 });
  if (seen.current.text !== (q ?? "")) seen.current = { text: q ?? "", n: seen.current.n + 1 };
  return useInfiniteQuery({
    queryKey: [...facilitiesKeys.duties(rest), (q ?? "").length, seen.current.n],
    queryFn: ({ pageParam, signal }) => api("/facilities/duties/search", { method: "POST", body: clean({ ...filters, q: searchable(q), cursor: pageParam }), signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
    select: (data) => ({ ...data, items: data.pages.flatMap((p) => p.duties ?? []) }),
  });
}
/** GET /facilities/duties/:id -> { duty }. */
export const useDuty = (id) => useQuery({ queryKey: facilitiesKeys.duty(id), queryFn: ({ signal }) => api(`/facilities/duties/${at(id)}`, { signal }), staleTime: 5_000 });
/** POST /facilities/compliance/calendar { from, to, ownerId?, kind?, unitId? } -> { from, to, items }. */
export const useCalendar = (filters, { enabled = true } = {}) =>
  useQuery({ queryKey: facilitiesKeys.calendar(filters), queryFn: enabled ? ({ signal }) => api("/facilities/compliance/calendar", { method: "POST", body: clean(filters), signal }) : skipToken, staleTime: 30_000 });
/** POST /facilities/compliance/alerts/search -> { alerts, nextCursor }. filters: { subjectKind, threshold, ownerId, openOnly }. openOnly false is a real filter and is sent. */
export function useAlerts(filters = {}) {
  return useInfiniteQuery({
    queryKey: facilitiesKeys.alerts(filters),
    queryFn: ({ pageParam, signal }) => api("/facilities/compliance/alerts/search", { method: "POST", body: { ...clean({ ...filters, cursor: pageParam }), openOnly: filters.openOnly !== false }, signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
    select: (data) => ({ ...data, items: data.pages.flatMap((p) => p.alerts ?? []) }),
  });
}
/** GET /facilities/compliance/mine -> { items }. */
export const useMyCompliance = () => useQuery({ queryKey: facilitiesKeys.myCompliance, queryFn: ({ signal }) => api("/facilities/compliance/mine", { signal }), staleTime: 10_000 });
/** GET /facilities/compliance/counts -> { openAlerts, mine }; polled every 60 seconds, passively. */
export const useComplianceCounts = ({ enabled = true } = {}) =>
  useQuery({ queryKey: facilitiesKeys.complianceCounts, queryFn: enabled ? ({ signal }) => api("/facilities/compliance/counts", { signal, passive: true }) : skipToken, staleTime: 30_000, refetchInterval: 60_000 });
/** GET /facilities/compliance/lookups -> { owners, units }. Off when `enabled` is false (a login without the licence permissions). */
export const useComplianceLookups = ({ enabled = true } = {}) =>
  useQuery({ queryKey: facilitiesKeys.complianceLookups, queryFn: enabled ? ({ signal }) => api("/facilities/compliance/lookups", { signal }) : skipToken, staleTime: 60_000 });
/** POST /facilities/compliance/lookups/assets { q } -> { assets }. Off until 2 characters are typed; the text is never in the key (only its length and a counter). */
export function useAssetPicker(q) {
  const text = q.trim();
  const seen = useRef({ text: "", n: 0 });
  if (seen.current.text !== text) seen.current = { text, n: seen.current.n + 1 };
  return useQuery({
    queryKey: [...facilitiesKeys.complianceAssetPicker(), text.length, seen.current.n],
    queryFn: text.length >= 2 ? ({ signal }) => api("/facilities/compliance/lookups/assets", { method: "POST", body: { q: text }, signal }) : skipToken,
    staleTime: 0,
    gcTime: 0,
  });
}

/** Any change to a licence or duty changes the lists, the calendar, the alerts and the counts: refresh all of the compliance reads. */
function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [...facilitiesKeys.all, "compliance"] });
}
function useSend(build) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (vars) => {
      const call = build(vars);
      if (call.creating) needsAttemptKey(vars.idempotencyKey);
      return api(call.path, { method: call.method ?? "POST", body: vars.body, idempotencyKey: call.creating ? vars.idempotencyKey : undefined });
    },
    onSettled: refresh,
  });
}

/** POST /facilities/licences: mutate({ body, idempotencyKey }) -> { licence }. */
export const useAddLicence = () => useSend(() => ({ path: "/facilities/licences", creating: true }));
/** PATCH /facilities/licences/:id: mutate({ id, body }) -> { licence }. */
export const useEditLicence = () => useSend(({ id }) => ({ path: `/facilities/licences/${at(id)}`, method: "PATCH" }));
/** POST /facilities/licences/:id/owner: mutate({ id, body }) -> { licence }. */
export const useChangeLicenceOwner = () => useSend(({ id }) => ({ path: `/facilities/licences/${at(id)}/owner` }));
/** POST /facilities/licences/:id/renewals: mutate({ id, body, idempotencyKey }) -> { licence }. */
export const useStartRenewal = () => useSend(({ id }) => ({ path: `/facilities/licences/${at(id)}/renewals`, creating: true }));
/** POST /facilities/licences/:id/terms: mutate({ id, body, idempotencyKey }) -> { licence }. */
export const useRecordTerm = () => useSend(({ id }) => ({ path: `/facilities/licences/${at(id)}/terms`, creating: true }));
/** POST /facilities/licences/renewals/:id/abandon: mutate({ id: renewalId, body }) -> { licence }. */
export const useAbandonRenewal = () => useSend(({ id }) => ({ path: `/facilities/licences/renewals/${at(id)}/abandon` }));
/** POST /facilities/licences/:id/surrender: mutate({ id, body }) -> { licence }. */
export const useSurrenderLicence = () => useSend(({ id }) => ({ path: `/facilities/licences/${at(id)}/surrender` }));
/** POST /facilities/duties: mutate({ body, idempotencyKey }) -> { duty }. */
export const useAddDuty = () => useSend(() => ({ path: "/facilities/duties", creating: true }));
/** PATCH /facilities/duties/:id: mutate({ id, body }) -> { duty }. */
export const useEditDuty = () => useSend(({ id }) => ({ path: `/facilities/duties/${at(id)}`, method: "PATCH" }));
/** POST /facilities/duties/:id/owner: mutate({ id, body }) -> { duty }. */
export const useChangeDutyOwner = () => useSend(({ id }) => ({ path: `/facilities/duties/${at(id)}/owner` }));
/** POST /facilities/duties/:id/done: mutate({ id, body, idempotencyKey }) -> { duty }. */
export const useRecordDutyDone = () => useSend(({ id }) => ({ path: `/facilities/duties/${at(id)}/done`, creating: true }));
/** POST /facilities/duties/:id/deactivate: mutate({ id, body }) -> { duty }. */
export const useDeactivateDuty = () => useSend(({ id }) => ({ path: `/facilities/duties/${at(id)}/deactivate` }));

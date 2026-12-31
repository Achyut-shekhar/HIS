// The asset register as server state (slice 32, assets builder), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/facilities.js. A creating POST takes the attempt's Idempotency-Key (needsAttemptKey refuses to send without one). Typed search text goes
// in the body, never in a path or a key (the key holds its length and a counter).
import { useRef } from "react";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { useSearchList } from "../../../shared/search-list.queries.js";
import { facilitiesKeys } from "../facilities.keys.js";

const at = (id) => encodeURIComponent(id);
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""));

/** GET /facilities/lookups -> { units, technicians } (units for the filters and the forms). */
export const useFacilityLookups = () =>
  useQuery({ queryKey: facilitiesKeys.lookups, queryFn: ({ signal }) => api("/facilities/lookups", { signal }), staleTime: 60_000 });

/** POST /facilities/assets/search: filters { q, kind, unitId, category, status, flag }; pages through nextCursor. */
export function useAssets(filters) {
  const { q = "", ...rest } = filters;
  const text = q.trim();
  const seen = useRef({ text: "", n: 0 });
  if (seen.current.text !== text) seen.current = { text, n: seen.current.n + 1 };
  const body = clean({ ...rest, q: text.length >= 2 ? text : undefined });
  return useSearchList({
    key: facilitiesKeys.assets({ ...body, q: undefined, qLength: text.length >= 2 ? text.length : 0, qn: seen.current.n }),
    path: "/facilities/assets/search",
    body,
    enabled: true,
  });
}

/** GET /facilities/assets/:id -> { asset }. */
export const useAsset = (id) =>
  useQuery({ queryKey: facilitiesKeys.asset(id), queryFn: ({ signal }) => api(`/facilities/assets/${at(id)}`, { signal }), staleTime: 5_000 });

/** GET /facilities/assets/:id/machine-options -> { machines } (only asked for while the Link dialog is open). */
export const useMachineOptions = (id, enabled) =>
  useQuery({ queryKey: facilitiesKeys.machineOptions(id), queryFn: enabled ? ({ signal }) => api(`/facilities/assets/${at(id)}/machine-options`, { signal }) : skipToken, staleTime: 0, gcTime: 0 });

/** POST /facilities/lookups/vendors -> { vendors } (the stores vendor master; waits for 2 typed characters). */
export function useVendorSearch(q, enabled = true) {
  const text = q.trim();
  const seen = useRef({ text: "", n: 0 });
  if (seen.current.text !== text) seen.current = { text, n: seen.current.n + 1 };
  return useQuery({
    queryKey: [...facilitiesKeys.vendorPicker(""), text.length, seen.current.n],
    queryFn: enabled && text.length >= 2 ? ({ signal }) => api("/facilities/lookups/vendors", { method: "POST", body: { q: text }, signal }) : skipToken,
    staleTime: 0,
    gcTime: 0,
  });
}

/** Everything an asset change touches (the register, the asset, the requests lists, the counts) is read again. */
function useWrite(call, { creating = false } = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body, idempotencyKey }) => {
      if (creating) needsAttemptKey(idempotencyKey);
      const [path, options] = call(id);
      return api(path, { ...options, body, idempotencyKey });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: facilitiesKeys.all }),
    onError: () => queryClient.invalidateQueries({ queryKey: facilitiesKeys.all }),
  });
}

/** POST /facilities/assets (IK) -> 201 { asset }. */
export const useCreateAsset = () => useWrite(() => ["/facilities/assets", { method: "POST" }], { creating: true });
/** PATCH /facilities/assets/:id: mutate({ id, body }) -> { asset }. */
export const useUpdateAsset = () => useWrite((id) => [`/facilities/assets/${at(id)}`, { method: "PATCH" }]);
/** POST /facilities/assets/:id/retire: mutate({ id, body: { version, reason } }) -> { asset }. */
export const useRetireAsset = () => useWrite((id) => [`/facilities/assets/${at(id)}/retire`, { method: "POST" }]);
/** PUT /facilities/assets/:id/radiology-machine: mutate({ id, body: { machineId|null } }) -> { asset }. */
export const useLinkMachine = () => useWrite((id) => [`/facilities/assets/${at(id)}/radiology-machine`, { method: "PUT" }]);
/** POST /facilities/assets/:id/contracts (IK) -> 201 { contract }. */
export const useCreateContract = () => useWrite((id) => [`/facilities/assets/${at(id)}/contracts`, { method: "POST" }], { creating: true });
/** PATCH /facilities/contracts/:id: mutate({ id, body }) -> { contract }. */
export const useUpdateContract = () => useWrite((id) => [`/facilities/contracts/${at(id)}`, { method: "PATCH" }]);

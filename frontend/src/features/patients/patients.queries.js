// The patients feature's server state, all through TanStack Query. Screens use
// these hooks and never call api() themselves.
//
// - Reads are useQuery: one opened record.
// - Every POST and PATCH is a useMutation. Search is a POST (names and phone
//   numbers never go in a URL), so it is a mutation too: one Enter is one
//   logged lookup, never repeated on its own. Its result is kept with
//   setQueryData as the last search, so coming back to the screen shows it
//   again without a second lookup.
// - After a successful write the saved record is put in the cache and the
//   last search is invalidated (it may now show old details).
//
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../shared/api.js";
import { patientKeys, patientMutationKeys } from "./patients.keys.js";

/** An opened record is fresh for a minute: no second GET (and access-log check) when it was just saved or opened. */
export const DETAIL_STALE_MS = 60_000;

/** One patient's record (PatientDetail). `id` must be a UUID; pass enabled: false for anything else. */
export function usePatient(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: patientKeys.detail(id),
    queryFn: enabled ? ({ signal }) => api(`/patients/${encodeURIComponent(id)}`, { signal }).then((r) => r.patient) : skipToken,
    staleTime: DETAIL_STALE_MS,
    refetchOnWindowFocus: false, // every GET is logged as an access; focus changes are not a reason to read again
  });
}

/** The last search ({ text, request, result } or null), read from the cache only: it never fetches. */
export function useLastSearch() {
  return useQuery({ queryKey: patientKeys.lastSearch, queryFn: skipToken, staleTime: Infinity });
}

/** POST /patients/search: mutate({ text, request }). The result becomes the last search. */
export function useSearchPatients() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: patientMutationKeys.search,
    mutationFn: ({ request }) => api("/patients/search", { method: "POST", body: request }),
    // The old results go as soon as a new search starts, so a refused or
    // failed search never shows the previous list under the new words.
    onMutate: () => {
      queryClient.setQueryData(patientKeys.lastSearch, null);
    },
    onSuccess: (result, { text, request }) => {
      queryClient.setQueryData(patientKeys.lastSearch, { text, request, result });
    },
  });
}

/**
 * POST /patients/search for a screen that only needs to choose a patient (the emergency arrival, identify): mutate({ request })
 * -> { data, truncated }. Unlike useSearchPatients it keeps nothing as the last search.
 */
export function useLookupPatients() {
  return useMutation({
    mutationKey: patientMutationKeys.lookup,
    mutationFn: ({ request }) => api("/patients/search", { method: "POST", body: request }),
  });
}

/**
 * What was typed in the header's patient search, on its way to the search
 * screen: in the query cache only (never the URL, history.state or browser
 * storage). give(text) before navigating there; the screen peek()s it for its
 * box and take()s it (read and forget) to run the search once. An unclaimed
 * handoff is dropped after CACHE_GC_MS, and with everything else at logout.
 */
export function useSearchHandoff() {
  const queryClient = useQueryClient();
  const peek = () => queryClient.getQueryData(patientKeys.searchHandoff)?.text ?? null;
  return {
    give: (text) => queryClient.setQueryData(patientKeys.searchHandoff, { text }),
    peek,
    take: () => {
      const text = peek();
      queryClient.removeQueries({ queryKey: patientKeys.searchHandoff, exact: true });
      return text;
    },
  };
}

/** Forgets the last search (Esc on the search screen). */
export function useClearLastSearch() {
  const queryClient = useQueryClient();
  return () => queryClient.setQueryData(patientKeys.lastSearch, null);
}

function afterSave(queryClient, patient) {
  queryClient.setQueryData(patientKeys.detail(patient.id), patient);
  return queryClient.invalidateQueries({ queryKey: patientKeys.lastSearch });
}

/**
 * POST /patients: mutate({ body, idempotencyKey }). The key belongs to the
 * registration attempt (attempt.js); api() re-sends it on its own CSRF and
 * refresh retries, and the screen's Retry sends the same variables again.
 */
export function useRegisterPatient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: patientMutationKeys.register,
    mutationFn: ({ body, idempotencyKey }) => api("/patients", { method: "POST", body, idempotencyKey }),
    onSuccess: ({ patient }) => {
      queryClient.removeQueries({ queryKey: patientKeys.draft, exact: true });
      return afterSave(queryClient, patient);
    },
  });
}

/** PATCH /patients/:id: mutate({ body }). The body's version makes a repeat fail safely (409), so there is no key. */
export function useUpdatePatient(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: patientMutationKeys.update(id),
    mutationFn: ({ body }) => api(`/patients/${encodeURIComponent(id)}`, { method: "PATCH", body }),
    onSuccess: ({ patient }) => afterSave(queryClient, patient),
  });
}

/**
 * The registration draft in the query cache (never in the URL or browser
 * storage): read() at mount, save(values) when leaving with Esc or Alt+N from
 * search, clear() once used. Unused drafts are dropped after CACHE_GC_MS.
 */
export function useDraft() {
  const queryClient = useQueryClient();
  return {
    read: () => queryClient.getQueryData(patientKeys.draft) ?? null,
    save: (values) => queryClient.setQueryData(patientKeys.draft, values),
    clear: () => queryClient.removeQueries({ queryKey: patientKeys.draft, exact: true }),
  };
}

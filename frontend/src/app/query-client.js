// The one TanStack QueryClient of the app (main.jsx), also built by the
// component tests, so they run with the real defaults.
//
// Server data lives only in this client's memory: there is no persister, and
// the auth provider calls queryClient.clear() when a session ends, which
// empties every query and every mutation (patient data included).
import { QueryClient } from "@tanstack/react-query";
import { RETRYABLE } from "@his/shared/problems";

/** How long unused cached data (a patient, the last search, a draft) stays in memory. */
export const CACHE_GC_MS = 5 * 60_000;

export function createQueryClient() {
  // Queries retry only what can succeed on a second try (network trouble, a busy
  // or unreachable server); a 403 or 422 will not change by asking again.
  // Writes never retry by themselves: repeating a POST is the user's decision.
  // networkMode "always": a write is sent (or fails with network_error) when
  // the user asks, never paused while the browser says it is offline and then
  // sent later on its own.
  return new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: true,
        retry: (count, err) => count < 3 && RETRYABLE.includes(err?.code),
        retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
        gcTime: CACHE_GC_MS,
      },
      mutations: { retry: false, networkMode: "always", gcTime: CACHE_GC_MS },
    },
  });
}

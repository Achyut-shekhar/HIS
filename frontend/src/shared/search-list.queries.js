// A list read as a cursor-paged POST search (nothing typed or about a patient is
// ever in an address), shared by the laboratory and radiology lists. Its repeats
// are passive (a background refresh is not user activity).
import { skipToken, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api.js";

/** How often the lists that others change are read again. */
export const LIST_POLL_MS = 30_000;

export const postJson = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });

/** Infinite query over POST `path` with `body` (+ cursor); pages carry `nextCursor`. */
export function useSearchList({ key, path, body, enabled, pollMs = LIST_POLL_MS }) {
  const queryClient = useQueryClient();
  return useInfiniteQuery({
    queryKey: key,
    initialPageParam: null,
    queryFn: enabled
      ? ({ pageParam, signal }) =>
          postJson(path, pageParam ? { ...body, cursor: pageParam } : body, { signal, passive: (queryClient.getQueryState(key)?.dataUpdateCount ?? 0) > 0 })
      : skipToken,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    refetchInterval: enabled ? pollMs : false,
    refetchIntervalInBackground: false,
  });
}

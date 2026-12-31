// The Background jobs screen's server state (slice 17, W11): GET /platform/jobs -> { now, refreshSeconds, jobs }.
// Read when the screen opens and again every refreshSeconds (60); the repeats are passive (a screen left open never
// keeps an idle session alive). There are no writes.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { JOBS_REFRESH_SECONDS } from "@his/shared/contracts/census";
import { api } from "../../../shared/api.js";
import { jobsKeys } from "./jobs.keys.js";

export const JOBS_POLL_MS = JOBS_REFRESH_SECONDS * 1000;

export function useJobs() {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: jobsKeys.all,
    queryFn: ({ signal }) => api("/platform/jobs", { signal, passive: (queryClient.getQueryState(jobsKeys.all)?.dataUpdateCount ?? 0) > 0 }),
    refetchInterval: JOBS_POLL_MS,
    refetchIntervalInBackground: false,
  });
}

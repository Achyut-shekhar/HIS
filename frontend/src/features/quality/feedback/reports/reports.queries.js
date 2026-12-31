// The report screens' server state (slice 35): feedback scores, feedback comments and complaint times, all POST searches whose filters go in the body (dates, a
// department id and a score: never a name) and never in an address or a key. Paths are exactly those of the header of shared/src/contracts/feedback.js.
import { keepPreviousData, skipToken, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "../../../../shared/api.js";
import { feedbackKeys } from "../feedback.keys.js";

const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""));
const post = (path, body, signal) => api(path, { method: "POST", body: clean(body), signal });

/** GET /quality/feedback/lookups: the departments the caller may filter by (every one, or the head's own). */
export const useFeedbackLookups = () =>
  useQuery({ queryKey: feedbackKeys.lookups, queryFn: ({ signal }) => api("/quality/feedback/lookups", { signal }), staleTime: 5 * 60_000, refetchOnWindowFocus: false });

const useReport = (key, path, filters, enabled) =>
  useQuery({
    queryKey: key,
    queryFn: enabled ? ({ signal }) => post(path, filters, signal) : skipToken,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

/** POST /quality/feedback/scores { from, to, departmentId? }. `filters` is null while the range is not valid. */
export const useScores = (filters) => useReport(feedbackKeys.scores(filters ?? {}), "/quality/feedback/scores", filters, filters !== null);
/** POST /quality/feedback/complaints-report { from, to }. */
export const useComplaintTimes = (filters) => useReport(feedbackKeys.complaintTimes(filters ?? {}), "/quality/feedback/complaints-report", filters, filters !== null);

/** POST /quality/feedback/comments { from, to, departmentId?, maxOverall?, cursor? }: a paged list. */
export const useComments = (filters) =>
  useInfiniteQuery({
    queryKey: feedbackKeys.comments(filters ?? {}),
    queryFn: filters === null ? skipToken : ({ pageParam, signal }) => post("/quality/feedback/comments", { ...filters, cursor: pageParam }, signal),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

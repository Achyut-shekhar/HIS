// The governance screens as server state (slice 36), all through TanStack Query. Paths are exactly those of the header of shared/src/contracts/mis.js.
// Searches are POSTs. A rule change and the audience date ask for a recent re-login: the re-authentication dialog asks for the password and the same request
// (same body, same Idempotency-Key) is sent once more. Red flags now is evaluated again on every visit and on Check again.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PROBLEM } from "@his/shared/problems";
import { api } from "../../shared/api.js";
import { needsAttemptKey } from "../../shared/attempt-key.js";
import { useConfirmIdentity, withReauth } from "../platform/auth/index.js";
import { misKeys } from "./mis.keys.js";

const at = (id) => encodeURIComponent(id);

/** GET /mis/red-flags/rules -> { rules, youCan: { manage } }. */
export const useRules = ({ enabled = true } = {}) =>
  useQuery({ queryKey: misKeys.rules, queryFn: enabled ? ({ signal }) => api("/mis/red-flags/rules", { signal }) : skipToken, staleTime: 10_000 });

/** GET /mis/red-flags/owner-options -> { roles, staff } (mis.redflag.manage; fetched only while the Change form is open). */
export const useOwnerOptions = () => useQuery({ queryKey: misKeys.ownerOptions, queryFn: ({ signal }) => api("/mis/red-flags/owner-options", { signal }), staleTime: 30_000 });

/** POST /mis/red-flags/now -> { checkedAt, today, flags }. Always read again when the screen opens. */
export const useRedFlagsNow = () =>
  useQuery({ queryKey: misKeys.now, queryFn: ({ signal }) => api("/mis/red-flags/now", { method: "POST", body: {}, signal }), staleTime: 0, gcTime: 0 });

/** POST /mis/digests/search {} (page 1) -> the newest digest row (or none), for Today's digest. */
export const useLatestDigest = () =>
  useQuery({
    queryKey: misKeys.latest,
    queryFn: ({ signal }) => api("/mis/digests/search", { method: "POST", body: {}, signal }),
    staleTime: 30_000,
  });

/** POST /mis/digests/search { cursor } -> pages of { digests, nextCursor }. */
export const useDigests = () =>
  useInfiniteQuery({
    queryKey: misKeys.digests,
    queryFn: ({ pageParam, signal }) => api("/mis/digests/search", { method: "POST", body: pageParam ? { cursor: pageParam } : {}, signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 30_000,
  });

/** GET /mis/digests/:id -> the digest. Waits for an id (null). */
export const useDigest = (id) =>
  useQuery({
    queryKey: misKeys.digest(id ?? ""),
    queryFn: id ? ({ signal }) => api(`/mis/digests/${at(id)}`, { signal }) : skipToken,
    staleTime: 60_000,
  });

/** GET /mis/digest-setting -> { current, history, audienceToday }. */
export const useDigestSetting = () => useQuery({ queryKey: misKeys.setting, queryFn: ({ signal }) => api("/mis/digest-setting", { signal }), staleTime: 10_000 });

/** POST /mis/numbers/search { from, to }; waits for a valid range (null). */
export const useNumbers = (range) =>
  useQuery({
    queryKey: misKeys.numbers(range ?? {}),
    queryFn: range ? ({ signal }) => api("/mis/numbers/search", { method: "POST", body: range, signal }) : skipToken,
    staleTime: 30_000,
  });

/** POST /mis/red-flags/rules/:code/versions (IK)(RA) -> 201 the new version: mutate({ code, body, idempotencyKey }). A stale or unchanged answer reads the rules again. */
export function useChangeRule() {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  const refresh = () => queryClient.invalidateQueries({ queryKey: misKeys.all });
  return useMutation({
    mutationFn: ({ code, body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return withReauth(() => api(`/mis/red-flags/rules/${at(code)}/versions`, { method: "POST", body, idempotencyKey }), confirmIdentity);
    },
    onSuccess: refresh,
    onError: (err) => (err?.code === PROBLEM.REDFLAG_RULE_STALE ? refresh() : undefined),
  });
}

/** POST /mis/digest-setting (IK)(RA) -> 201 the setting answer: mutate({ body, idempotencyKey }). */
export function useSetAudience() {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return withReauth(() => api("/mis/digest-setting", { method: "POST", body, idempotencyKey }), confirmIdentity);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: misKeys.all }),
  });
}

// ---- The monthly MIS (slice 37). Paths are those of the header of shared/src/contracts/mis.js. ----

/** GET /mis/kpis -> { kpis, youCan: { propose, sign } }. */
export const useKpis = () => useQuery({ queryKey: misKeys.kpis, queryFn: ({ signal }) => api("/mis/kpis", { signal }), staleTime: 10_000 });

/** GET /mis/kpis/:code/versions -> { kpi, versions } (newest first). Waits for a code (null). */
export const useKpiVersions = (code) =>
  useQuery({
    queryKey: misKeys.kpiVersions(code ?? ""),
    queryFn: code ? ({ signal }) => api(`/mis/kpis/${at(code)}/versions`, { signal }) : skipToken,
    staleTime: 10_000,
  });

/** POST /mis/kpis/:code/proposals (IK) -> 201 { approvalId, code, formulaVersion }: mutate({ code, body, idempotencyKey }). */
export function useProposeKpi() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ code, body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`/mis/kpis/${at(code)}/proposals`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: misKeys.all }),
    // A proposal already waiting is shown as such: read the dictionary again.
    onError: (err) => (err?.code === PROBLEM.KPI_PROPOSAL_PENDING ? queryClient.invalidateQueries({ queryKey: misKeys.kpis }) : undefined),
  });
}

/** POST /mis/monthly/packs/search -> pages of { packs, nextCursor }. */
export const usePacks = () =>
  useInfiniteQuery({
    queryKey: misKeys.packs,
    queryFn: ({ pageParam, signal }) => api("/mis/monthly/packs/search", { method: "POST", body: pageParam ? { cursor: pageParam } : {}, signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 30_000,
  });

/** GET /mis/monthly/packs/:id. Waits for an id (null). */
export const usePack = (id) =>
  useQuery({
    queryKey: misKeys.pack(id ?? ""),
    queryFn: id ? ({ signal }) => api(`/mis/monthly/packs/${at(id)}`, { signal }) : skipToken,
    staleTime: 30_000,
  });

/** POST /mis/monthly/packs/:id/release (IK)(RA) -> 201 the release: mutate({ id, body, idempotencyKey }). */
export function useReleasePack() {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationFn: ({ id, body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return withReauth(() => api(`/mis/monthly/packs/${at(id)}/release`, { method: "POST", body, idempotencyKey }), confirmIdentity);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: misKeys.all }),
    onError: (err) => (err?.code === PROBLEM.MONTHLY_PACK_RELEASED ? queryClient.invalidateQueries({ queryKey: misKeys.all }) : undefined),
  });
}

/** GET /mis/monthly/setting -> { current, history, nextPackMonth, nextPackAudience }. */
export const useMonthlySetting = () => useQuery({ queryKey: misKeys.monthlySetting, queryFn: ({ signal }) => api("/mis/monthly/setting", { signal }), staleTime: 10_000 });

/** POST /mis/monthly/setting (IK)(RA) -> 201 the setting answer: mutate({ body, idempotencyKey }). */
export function useSetMonthlyAudience() {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return withReauth(() => api("/mis/monthly/setting", { method: "POST", body, idempotencyKey }), confirmIdentity);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: misKeys.all }),
  });
}

const pages = (key, path, body = () => ({})) => ({
  queryKey: key,
  queryFn: ({ pageParam, signal }) => api(path, { method: "POST", body: pageParam ? { ...body(), cursor: pageParam } : body(), signal }),
  initialPageParam: undefined,
  getNextPageParam: (last) => last?.nextCursor ?? undefined,
  staleTime: 30_000,
});

/** POST /mis/scorecards/mine/search -> pages of { scorecards, nextCursor }: the doctor's own months. */
export const useMyScorecards = () => useInfiniteQuery(pages(misKeys.myScorecards, "/mis/scorecards/mine/search"));

/** POST /mis/scorecards/search { packId } -> pages of { scorecards, nextCursor }. Waits for a pack (null). */
export const useScorecards = (packId) =>
  useInfiniteQuery({ ...pages(misKeys.scorecards(packId ?? ""), "/mis/scorecards/search", () => ({ packId })), ...(packId ? {} : { queryFn: skipToken }) });

/** GET /mis/scorecards/:id. Waits for an id (null). */
export const useScorecard = (id) =>
  useQuery({
    queryKey: misKeys.scorecard(id ?? ""),
    queryFn: id ? ({ signal }) => api(`/mis/scorecards/${at(id)}`, { signal }) : skipToken,
    staleTime: 15_000,
  });

/** POST /mis/scorecards/:id/queries (IK) -> 201 the query: mutate({ id, body, idempotencyKey }). */
export function useRaiseQuery() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`/mis/scorecards/${at(id)}/queries`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: misKeys.all }),
    // A closed or full scorecard: read it again so the form goes away.
    onError: (err) => ([PROBLEM.SCORECARD_QUERY_CLOSED, PROBLEM.SCORECARD_QUERY_LIMIT].includes(err?.code) ? queryClient.invalidateQueries({ queryKey: misKeys.all }) : undefined),
  });
}

/** POST /mis/scorecard-queries/search { state } -> pages of { queries, nextCursor } for OPEN or ANSWERED. */
export const useScorecardQueries = (state) => useInfiniteQuery(pages(misKeys.queries(state), "/mis/scorecard-queries/search", () => ({ state })));

/** POST /mis/scorecard-queries/:id/answer (IK) -> 201 the query: mutate({ id, body, idempotencyKey }). */
export function useAnswerQuery() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`/mis/scorecard-queries/${at(id)}/answer`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: misKeys.all }),
    onError: (err) => (err?.code === PROBLEM.SCORECARD_QUERY_ANSWERED ? queryClient.invalidateQueries({ queryKey: misKeys.all }) : undefined),
  });
}

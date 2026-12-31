// The emergency feature's server state (slice 14), all through TanStack Query. Screens use these hooks and never
// call api() themselves.
//
// - The board (POST /ed/board, a search body: no patient data in an address) and today's counts (GET /ed/today)
//   are read when the screen opens and again every BOARD_REFRESH_SECONDS (30); the repeats are passive
//   (X-HIS-Passive), so a board left open never keeps an idle session alive.
// - A case (GET /ed/cases/:id) is read once per screen and after each write: every write answers { case }, which
//   replaces the one in the cache. Triage, hand-over and the others carry the case's `version` (a stale one is a 409).
// - Register, Triage, Medicines given, Disposition, Hand-over, Mark as MLC and Identify are creating POSTs: they carry
//   the attempt's Idempotency-Key and refuse to send without one.
// - An MLC read (GET /ed/mlc/:id) is logged by the server as an access, so it is read once per screen. The register
//   is a cursor-paged POST.
// - No price, dues, time of arrival, name of an unknown patient or MLC number is ever sent: the server decides them.
//
// Response shapes are in shared/src/contracts/emergency.js (its header comment). Nothing here is persisted: the cache
// is in memory, and is cleared when the session ends.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BOARD_REFRESH_SECONDS } from "@his/shared/emergency-rules";
import { api } from "../../shared/api.js";
import { needsAttemptKey } from "../../shared/attempt-key.js";
import { patientKeys } from "../patients/index.js";
import { opdKeys } from "../opd/index.js";
import { edKeys, edMutationKeys } from "./emergency.keys.js";

export const BOARD_POLL_MS = BOARD_REFRESH_SECONDS * 1000;
const at = (path, id) => `${path}/${encodeURIComponent(id)}`;
const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });

/** A read that repeats every BOARD_POLL_MS: the first read of the screen is the user's, every later one is passive. */
function usePolledRead(queryKey, read) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey,
    queryFn: ({ signal }) => read({ signal, passive: (queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0) > 0 }),
    refetchInterval: BOARD_POLL_MS,
    refetchIntervalInBackground: false,
  });
}

/** POST /ed/board { includeHandedOver } -> { now, refreshSeconds, cases }. Read again every 30 seconds. */
export function useBoard({ includeHandedOver = false } = {}) {
  return usePolledRead(edKeys.board(includeHandedOver), (extra) => post("/ed/board", { includeHandedOver }, extra));
}

/** GET /ed/today -> { today, arrivals, open, byDisposition, conversionRatePercent }. Read again every 30 seconds. */
export function useToday() {
  return usePolledRead(edKeys.today, (extra) => api("/ed/today", extra));
}

/** GET /ed/triage-scale -> { scale: { versionId, versionNo, status, categories } }. */
export function useTriageScale({ enabled = true } = {}) {
  return useQuery({
    queryKey: edKeys.scale,
    queryFn: enabled ? ({ signal }) => api("/ed/triage-scale", { signal }) : skipToken,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

/** GET /ed/options (ed.case.register) -> { panels: [{ id, name }], departments: [{ id, code, name }] }. */
export function useEdOptions({ enabled = true } = {}) {
  return useQuery({
    queryKey: edKeys.options,
    queryFn: enabled ? ({ signal }) => api("/ed/options", { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/** GET /ed/witnesses (ed.disposition.record) -> { staff: [{ staffId, fullName }] } (doctors and nurses). */
export function useWitnesses({ enabled = true } = {}) {
  return useQuery({
    queryKey: edKeys.witnesses,
    queryFn: enabled ? ({ signal }) => api("/ed/witnesses", { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/** GET /ed/departments/:id/doctors (ed.disposition.record) -> { doctors: [{ staffId, fullName }] }; nothing is asked without an id. */
export function useDepartmentDoctors(departmentId) {
  return useQuery({
    queryKey: edKeys.doctors(departmentId),
    queryFn: departmentId ? ({ signal }) => api(`${at("/ed/departments", departmentId)}/doctors`, { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

/** One case ({ case: CaseDetail }). `id` must be a UUID; pass enabled: false for anything else. */
export function useCase(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: edKeys.case(id),
    queryFn: enabled ? ({ signal }) => api(at("/ed/cases", id), { signal }) : skipToken,
    staleTime: 10_000,
    refetchOnWindowFocus: false, // a case read is logged; focus changes are not a reason to read again
  });
}

/** After a case write: the case as the server sent it, and the board and counts read again. */
function afterCaseWrite(queryClient, id, answer) {
  if (answer?.case) queryClient.setQueryData(edKeys.case(id), { case: answer.case });
  else queryClient.invalidateQueries({ queryKey: edKeys.case(id) });
  return Promise.all([queryClient.invalidateQueries({ queryKey: edKeys.boardAll }), queryClient.invalidateQueries({ queryKey: edKeys.today })]);
}

/** A stale write: read the case again so the screen shows what is true now. */
const readCaseAgain = (queryClient, id) => queryClient.invalidateQueries({ queryKey: edKeys.case(id) });

/** POST /ed/cases: mutate({ body, idempotencyKey }) -> { case: { encounterId, visitNo, version, patient, state } }. */
export function useRegisterCase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: edMutationKeys.register,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post("/ed/cases", body, { idempotencyKey });
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: edKeys.boardAll }),
        queryClient.invalidateQueries({ queryKey: edKeys.today }),
        queryClient.invalidateQueries({ queryKey: ["billing"] }),
      ]),
  });
}

/** POST /ed/cases/:id/triage: mutate({ body: { version, category, chiefComplaint, vitals }, idempotencyKey }) -> { case }. */
export function useTriage(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: edMutationKeys.triage(id),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/ed/cases", id)}/triage`, body, { idempotencyKey });
    },
    onSuccess: (answer) => Promise.all([afterCaseWrite(queryClient, id, answer), queryClient.invalidateQueries({ queryKey: opdKeys.visitVitals(id) })]),
    onError: () => readCaseAgain(queryClient, id),
  });
}

/** POST /ed/cases/:id/take: mutate({ version, reason }) -> { case }. A take-over needs a reason. */
export function useTakeCase(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: edMutationKeys.take(id),
    mutationFn: (body) => post(`${at("/ed/cases", id)}/take`, body),
    onSuccess: (answer) => afterCaseWrite(queryClient, id, answer),
    onError: () => readCaseAgain(queryClient, id),
  });
}

/** POST /ed/cases/:id/medication: mutate({ body, idempotencyKey }) -> { case }. */
export function useRecordMedication(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: edMutationKeys.medication(id),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/ed/cases", id)}/medication`, body, { idempotencyKey });
    },
    onSuccess: (answer) => afterCaseWrite(queryClient, id, answer),
    onError: () => readCaseAgain(queryClient, id),
  });
}

/** POST /ed/cases/:id/disposition: mutate({ body, idempotencyKey }) -> { case }. An admission or referral it creates shows on those desks' lists. */
export function useDisposition(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: edMutationKeys.disposition(id),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/ed/cases", id)}/disposition`, body, { idempotencyKey });
    },
    onSuccess: (answer) =>
      Promise.all([
        afterCaseWrite(queryClient, id, answer),
        queryClient.invalidateQueries({ queryKey: ["inpatient"] }),
        queryClient.invalidateQueries({ queryKey: opdKeys.referrals }),
        queryClient.invalidateQueries({ queryKey: ["billing"] }),
      ]),
    onError: () => readCaseAgain(queryClient, id),
  });
}

/** POST /ed/cases/:id/handover: mutate({ body, idempotencyKey }) -> { case }. */
export function useHandover(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: edMutationKeys.handover(id),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/ed/cases", id)}/handover`, body, { idempotencyKey });
    },
    onSuccess: (answer) => afterCaseWrite(queryClient, id, answer),
    onError: () => readCaseAgain(queryClient, id),
  });
}

/** POST /ed/cases/:id/mlc: mutate({ body: { details }, idempotencyKey }) -> { mlc }. The case is read again (isMlc, mlcId). */
export function useMarkMlc(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: edMutationKeys.markMlc(id),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/ed/cases", id)}/mlc`, body, { idempotencyKey });
    },
    onSuccess: (answer) => {
      if (answer?.mlc?.id) queryClient.setQueryData(edKeys.mlc(answer.mlc.id), { mlc: answer.mlc });
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: edKeys.case(id) }),
        queryClient.invalidateQueries({ queryKey: edKeys.boardAll }),
        queryClient.invalidateQueries({ queryKey: edKeys.mlcRegisterAll }),
      ]);
    },
    onError: () => readCaseAgain(queryClient, id),
  });
}

/** POST /ed/mlc/:mlcId/versions (Idempotency-Key): mutate({ body: { basedOnVersionNo, details }, idempotencyKey }) -> { mlc }. A stale basedOnVersionNo is a 409. */
export function useMlcVersion(mlcId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: edMutationKeys.mlcVersion(mlcId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/ed/mlc", mlcId)}/versions`, body, { idempotencyKey });
    },
    onSuccess: (answer) => {
      if (answer?.mlc) queryClient.setQueryData(edKeys.mlc(mlcId), { mlc: answer.mlc });
      return queryClient.invalidateQueries({ queryKey: edKeys.mlcRegisterAll });
    },
    onError: () => queryClient.invalidateQueries({ queryKey: edKeys.mlc(mlcId) }),
  });
}

/** GET /ed/mlc/:mlcId -> { mlc: MlcDetail }. Logged by the server as an access: read once per screen. */
export function useMlc(mlcId, { enabled = true } = {}) {
  return useQuery({
    queryKey: edKeys.mlc(mlcId),
    queryFn: enabled ? ({ signal }) => api(at("/ed/mlc", mlcId), { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/** POST /ed/mlc/search { from?, to?, nature?, caseOpen? } -> pages of { entries, nextCursor }. */
export function useMlcRegister(filters, { enabled = true } = {}) {
  return useInfiniteQuery({
    queryKey: edKeys.mlcRegister(filters),
    initialPageParam: null,
    queryFn: enabled ? ({ pageParam, signal }) => post("/ed/mlc/search", pageParam ? { ...filters, cursor: pageParam } : filters, { signal }) : skipToken,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    refetchOnWindowFocus: false, // every list of medico-legal records is a logged read
  });
}

/**
 * POST /patients/:id/identify: mutate({ body, idempotencyKey }) -> { patient } (NO_OTHER_RECORD) or { patient, notedUhid }
 * (HAS_RECORD). The patient's record and every case of the board are read again.
 */
export function useIdentifyPatient(patientId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: edMutationKeys.identify(patientId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/patients", patientId)}/identify`, body, { idempotencyKey });
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: patientKeys.detail(patientId) }),
        queryClient.invalidateQueries({ queryKey: [...edKeys.all, "case"] }),
        queryClient.invalidateQueries({ queryKey: edKeys.boardAll }),
      ]),
  });
}

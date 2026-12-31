// Radiology's server state (slice 12), all through TanStack Query.
//
// - The lists (To book, Today's studies, Reporting, Critical values) are POSTs,
//   so nothing typed or about a patient is ever in an address; they are infinite
//   queries (cursor pages). The calendar is a POST for one hospital date.
// - A visit's Imaging card and a report are logged by the server as an access,
//   so they are read once per screen (no reading again on window focus).
// - Book, Add machine, Add downtime, Verify and release, Amend and Record who was
//   told are creating POSTs: they carry the attempt's Idempotency-Key and refuse
//   to send without one. Every change to a booking, machine, downtime or draft
//   sends the row's `version` (a stale one is a 409).
// - No price, accession number, status or end time is ever sent: the server
//   decides them.
//
// Response shapes are in shared/src/contracts/radiology.js (its header comment).
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../shared/api.js";
import { needsAttemptKey } from "../../shared/attempt-key.js";
import { postJson as post, useSearchList } from "../../shared/search-list.queries.js";
import { useAuth } from "../platform/auth/index.js";
import { radiologyKeys, radiologyMutationKeys } from "./radiology.keys.js";
import { RADIOLOGY_PERMISSIONS } from "./permissions.js";

const at = (path, id) => `${path}/${encodeURIComponent(id)}`;
const put = (path, body) => api(path, { method: "PUT", body });

// ---- To book and the calendar
/** POST /radiology/to-book/search -> pages of { items, nextCursor }. */
export function useToBookList({ enabled = true } = {}) {
  return useSearchList({ key: radiologyKeys.toBook, path: "/radiology/to-book/search", body: {}, enabled });
}

/** POST /radiology/calendar: { date, machineIds? } -> { date, hours, machines }. Read again every 30 seconds. */
export function useCalendar(date, machineIds, { enabled = true } = {}) {
  const queryClient = useQueryClient();
  const ids = machineIds && machineIds.length > 0 ? [...machineIds].sort() : null;
  const key = radiologyKeys.calendar(date, ids ? ids.join(",") : "all");
  return useQuery({
    queryKey: key,
    queryFn: enabled
      ? ({ signal }) => post("/radiology/calendar", ids ? { date, machineIds: ids } : { date }, { signal, passive: (queryClient.getQueryState(key)?.dataUpdateCount ?? 0) > 0 })
      : skipToken,
    refetchInterval: enabled ? 30_000 : false,
    refetchIntervalInBackground: false,
  });
}

/** GET /radiology/machines -> { machines } (inactive ones included). */
export function useMachines({ enabled = true } = {}) {
  return useQuery({
    queryKey: radiologyKeys.machines,
    queryFn: enabled ? ({ signal }) => api("/radiology/machines", { signal }) : skipToken,
    staleTime: 30_000,
  });
}

/** After a booking or a study changes: every list and card that shows it is read again. */
function bookingsChanged(queryClient) {
  return Promise.all(
    [radiologyKeys.toBook, radiologyKeys.calendarAll, radiologyKeys.todayAll, radiologyKeys.reportingAll, radiologyKeys.criticalAll, radiologyKeys.overdueCount, [...radiologyKeys.all, "visit-imaging"]].map(
      (queryKey) => queryClient.invalidateQueries({ queryKey }),
    ),
  );
}

/** POST /radiology/bookings: mutate({ body: { orderItemId, machineId, startsAt }, idempotencyKey }) -> { booking, slip }. */
export function useBook() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: radiologyMutationKeys.book,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post("/radiology/bookings", body, { idempotencyKey });
    },
    onSuccess: () => bookingsChanged(queryClient),
  });
}

/** POST /radiology/bookings/:id/reschedule: mutate({ version, machineId, startsAt }) -> { booking }. */
export function useReschedule(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: radiologyMutationKeys.reschedule(id),
    mutationFn: (body) => post(`${at("/radiology/bookings", id)}/reschedule`, body),
    onSuccess: () => bookingsChanged(queryClient),
    onError: () => bookingsChanged(queryClient),
  });
}

/** POST /radiology/bookings/:id/cancel: mutate({ version, reason }) -> { booking }. */
export function useCancelBooking(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: radiologyMutationKeys.cancel(id),
    mutationFn: (body) => post(`${at("/radiology/bookings", id)}/cancel`, body),
    onSuccess: () => bookingsChanged(queryClient),
    onError: () => bookingsChanged(queryClient),
  });
}

/** POST /radiology/bookings/:id/no-show: mutate({ version }) -> { booking }. */
export function useNoShow(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: radiologyMutationKeys.noShow(id),
    mutationFn: (body) => post(`${at("/radiology/bookings", id)}/no-show`, body),
    onSuccess: () => bookingsChanged(queryClient),
    onError: () => bookingsChanged(queryClient),
  });
}

/** GET /radiology/bookings/:id/slip -> { slip }. Read once per print. */
export function useBookingSlip(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: radiologyKeys.slip(id),
    queryFn: enabled ? ({ signal }) => api(`${at("/radiology/bookings", id)}/slip`, { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

// ---- Machines
/** POST /radiology/machines: mutate({ body: { code, name, modality }, idempotencyKey }) -> { machine }. */
export function useCreateMachine() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: radiologyMutationKeys.createMachine,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post("/radiology/machines", body, { idempotencyKey });
    },
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: radiologyKeys.machines }), queryClient.invalidateQueries({ queryKey: radiologyKeys.calendarAll })]),
  });
}

/** PUT /radiology/machines/:id: mutate({ version, name, active }) -> { machine }. */
export function useUpdateMachine(id) {
  const queryClient = useQueryClient();
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: radiologyKeys.machines }), queryClient.invalidateQueries({ queryKey: radiologyKeys.calendarAll })]);
  return useMutation({
    mutationKey: radiologyMutationKeys.updateMachine(id),
    mutationFn: (body) => put(at("/radiology/machines", id), body),
    onSuccess: refresh,
    onError: refresh,
  });
}

/** POST /radiology/machines/:id/downtime: mutate({ body: { from, to, reason }, idempotencyKey }) -> { downtime }. */
export function useAddDowntime(machineId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: radiologyMutationKeys.addDowntime(machineId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/radiology/machines", machineId)}/downtime`, body, { idempotencyKey });
    },
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: radiologyKeys.machines }), queryClient.invalidateQueries({ queryKey: radiologyKeys.calendarAll })]),
  });
}

/** POST /radiology/machines/:id/downtime/:downtimeId/end: mutate({ version }) -> { downtime }. */
export function useEndDowntime(machineId, downtimeId) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: radiologyKeys.calendarAll });
  return useMutation({
    mutationKey: radiologyMutationKeys.endDowntime(downtimeId),
    mutationFn: (body) => post(`${at("/radiology/machines", machineId)}/downtime/${encodeURIComponent(downtimeId)}/end`, body),
    onSuccess: refresh,
    onError: refresh,
  });
}

// ---- Performing
/** POST /radiology/today/search: { machineId? } -> pages of { date, studies, nextCursor }. */
export function useTodayList(machineId, { enabled = true } = {}) {
  return useSearchList({ key: radiologyKeys.today(machineId ?? "all"), path: "/radiology/today/search", body: machineId ? { machineId } : {}, enabled });
}

export const STUDY_STEPS = Object.freeze(["check-in", "consent", "start", "finish"]);

/** POST /radiology/studies/:bookingId/<step>: mutate({ version, idChecked? }) -> { booking }. */
export function useStudyStep(bookingId, step) {
  const queryClient = useQueryClient();
  if (!STUDY_STEPS.includes(step)) throw new TypeError("not a study step");
  return useMutation({
    mutationKey: radiologyMutationKeys.step(bookingId, step),
    mutationFn: (body) => post(`${at("/radiology/studies", bookingId)}/${step}`, body),
    onSuccess: () => bookingsChanged(queryClient),
    onError: () => bookingsChanged(queryClient),
  });
}

// ---- Reports
/** POST /radiology/reporting/search for one tab -> pages of { studies, nextCursor }. */
export function useReportingList(tab, { enabled = true } = {}) {
  return useSearchList({ key: radiologyKeys.reporting(tab), path: "/radiology/reporting/search", body: { tab }, enabled });
}

/** GET /radiology/studies/:bookingId/report-draft -> { draft }. Read once per screen. */
export function useReportDraft(bookingId, { enabled = true } = {}) {
  return useQuery({
    queryKey: radiologyKeys.draft(bookingId),
    queryFn: enabled ? ({ signal }) => api(`${at("/radiology/studies", bookingId)}/report-draft`, { signal }) : skipToken,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
}

function draftChanged(queryClient, bookingId, answer) {
  if (answer?.draft) queryClient.setQueryData(radiologyKeys.draft(bookingId), { draft: answer.draft });
  else queryClient.invalidateQueries({ queryKey: radiologyKeys.draft(bookingId) });
  return Promise.all(
    [radiologyKeys.reportingAll, radiologyKeys.criticalAll, radiologyKeys.overdueCount, [...radiologyKeys.all, "visit-imaging"], [...radiologyKeys.all, "report", bookingId]].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );
}

/** PUT /radiology/studies/:bookingId/report-draft: mutate({ version, technique, findings, impression, critical }) -> { draft }. */
export function useSaveDraft(bookingId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: radiologyMutationKeys.saveDraft(bookingId),
    mutationFn: (body) => put(`${at("/radiology/studies", bookingId)}/report-draft`, body),
    onSuccess: (answer) => draftChanged(queryClient, bookingId, answer),
    onError: () => queryClient.invalidateQueries({ queryKey: radiologyKeys.draft(bookingId) }),
  });
}

/** POST /radiology/studies/:bookingId/release: mutate({ version, idempotencyKey }) -> { draft, report, critical }. */
export function useReleaseReport(bookingId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: radiologyMutationKeys.release(bookingId),
    mutationFn: ({ idempotencyKey, ...body }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/radiology/studies", bookingId)}/release`, body, { idempotencyKey });
    },
    onSuccess: (answer) => draftChanged(queryClient, bookingId, answer),
    // A replayed or lost release answers already_released (409): read the draft again so the page shows the truth.
    onError: () => queryClient.invalidateQueries({ queryKey: radiologyKeys.draft(bookingId) }),
  });
}

/** POST /radiology/studies/:bookingId/amend: mutate({ version, reason, technique, findings, impression, critical, idempotencyKey }) -> { draft, report, critical }. */
export function useAmendReport(bookingId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: radiologyMutationKeys.amend(bookingId),
    mutationFn: ({ idempotencyKey, ...body }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/radiology/studies", bookingId)}/amend`, body, { idempotencyKey });
    },
    onSuccess: (answer) => draftChanged(queryClient, bookingId, answer),
  });
}

/** GET /radiology/studies/:bookingId/report?version= -> { report }. `version` absent: the latest. Read once per screen. */
export function useRadiologyReport(bookingId, version, { enabled = true } = {}) {
  return useQuery({
    queryKey: radiologyKeys.report(bookingId, version ?? "latest"),
    queryFn: enabled ? ({ signal }) => api(`${at("/radiology/studies", bookingId)}/report${version ? `?version=${encodeURIComponent(version)}` : ""}`, { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

/** GET /radiology/visits/:encounterId/imaging -> { visitId, studies }: the doctor's card. Read once per screen. */
export function useVisitImaging(encounterId, { enabled = true } = {}) {
  return useQuery({
    queryKey: radiologyKeys.visitImaging(encounterId),
    queryFn: enabled ? ({ signal }) => api(`${at("/radiology/visits", encounterId)}/imaging`, { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

/** GET /opd/visits/:id/contrast-check -> { check: { status, text, creatinine } }. For the order form of a contrast study. */
export function useContrastCheck(visitId, { enabled = true } = {}) {
  return useQuery({
    queryKey: radiologyKeys.contrastCheck(visitId),
    queryFn: enabled ? ({ signal }) => api(`${at("/opd/visits", visitId)}/contrast-check`, { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

// ---- Critical findings
/** POST /radiology/critical/search for one list (open, overdue, closed) -> pages of { entries, overdueCount, nextCursor }. */
export function useRadiologyCriticalList(status, { enabled = true } = {}) {
  return useSearchList({ key: radiologyKeys.critical(status), path: "/radiology/critical/search", body: { status }, enabled, pollMs: 60_000 });
}

/** Whether this user may read radiology's critical entries (the radiologist, and the medical superintendent who oversees both modules). */
export function useMayReadRadiologyCritical() {
  const { can } = useAuth();
  return can(RADIOLOGY_PERMISSIONS.criticalRecord, { hospitalWide: true }) || can("lab.critical.oversee", { hospitalWide: true });
}

/** The radiology part of the menu's overdue count (a number, or undefined while unknown). Read every minute, passively. */
export function useRadiologyOverdueCount({ enabled = true } = {}) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: radiologyKeys.overdueCount,
    queryFn: enabled
      ? ({ signal }) => post("/radiology/critical/search", { status: "open" }, { signal, passive: (queryClient.getQueryState(radiologyKeys.overdueCount)?.dataUpdateCount ?? 0) > 0 })
      : skipToken,
    select: (answer) => (typeof answer?.overdueCount === "number" ? answer.overdueCount : undefined),
    refetchInterval: enabled ? 60_000 : false,
    refetchIntervalInBackground: false,
  });
}

function criticalChanged(queryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: radiologyKeys.criticalAll }),
    queryClient.invalidateQueries({ queryKey: radiologyKeys.overdueCount }),
    queryClient.invalidateQueries({ queryKey: [...radiologyKeys.all, "visit-imaging"] }),
  ]);
}

/** POST /radiology/critical/:id/communication: mutate({ body: { toName, toRole, how, toldAt?, readBack: true }, idempotencyKey }) -> { entry }. */
export function useRecordRadiologyCommunication(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: radiologyMutationKeys.communication(id),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at("/radiology/critical", id)}/communication`, body, { idempotencyKey });
    },
    onSuccess: () => criticalChanged(queryClient),
  });
}

/** POST /radiology/critical/:id/acknowledge: mutate() -> { entry }. The ordering doctor, on their own screen. */
export function useAcknowledgeRadiologyCritical(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: radiologyMutationKeys.acknowledge(id),
    mutationFn: () => post(`${at("/radiology/critical", id)}/acknowledge`, {}),
    onSuccess: () => criticalChanged(queryClient),
  });
}

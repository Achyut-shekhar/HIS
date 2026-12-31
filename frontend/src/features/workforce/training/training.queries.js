// Training as server state (slice 31, training builder), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/hr-lifecycle.js (plus the existing GET /hr/designations and GET /hr/departments for the filters). A creating POST takes the attempt's
// Idempotency-Key (needsAttemptKey refuses to send without one). Searches over people are POSTs: the typed text goes in the body, never in a path or a key.
import { useRef } from "react";
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { workforceKeys } from "../workforce.keys.js";

const at = (id) => encodeURIComponent(id);
const get = (path, enabled = true) => (enabled ? ({ signal }) => api(path, { signal }) : skipToken);
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""));

// ---- Reads
/** GET /hr/training/courses?includeInactive= -> { courses }. */
export const useCourses = (includeInactive = false) =>
  useQuery({ queryKey: workforceKeys.courses(includeInactive), queryFn: get(`/hr/training/courses?includeInactive=${includeInactive ? "true" : "false"}`), staleTime: 10_000 });
/** GET /hr/training/requirements -> { requirements }. */
export const useRequirements = () => useQuery({ queryKey: workforceKeys.requirements, queryFn: get("/hr/training/requirements"), staleTime: 10_000 });
/** GET /hr/training/sessions?from=&to=&courseId=&status= -> { sessions } (dates, ids and a fixed status only in the path). */
export function useTrainingSessions({ from, to, courseId = "", status = "" }) {
  const query = new URLSearchParams({ from, to });
  if (courseId) query.set("courseId", courseId);
  if (status) query.set("status", status);
  return useQuery({ queryKey: workforceKeys.trainingSessions({ from, to, courseId, status }), queryFn: get(`/hr/training/sessions?${query}`), staleTime: 10_000 });
}
/** GET /hr/training/sessions/:id -> { session }. */
export const useTrainingSession = (id) => useQuery({ queryKey: workforceKeys.trainingSession(id), queryFn: get(`/hr/training/sessions/${at(id)}`), staleTime: 5_000 });
/** GET /hr/staff/:id/training -> StaffTrainingAnswer. */
export const useStaffTraining = (staffId, { enabled = true } = {}) =>
  useQuery({ queryKey: workforceKeys.staffTraining(staffId), queryFn: get(`/hr/staff/${at(staffId)}/training`, enabled), staleTime: 10_000 });
/** GET /hr/me/training -> StaffTrainingAnswer (the staff id comes from the session). */
export const useMyTraining = ({ enabled = true } = {}) => useQuery({ queryKey: workforceKeys.myTraining, queryFn: get("/hr/me/training", enabled), staleTime: 10_000 });

/** POST /hr/training/due/search (paged by the answer's nextCursor, sent in the body). filters: { departmentId, designationId, courseId, status }. */
export function useTrainingDue(filters = {}) {
  return useInfiniteQuery({
    queryKey: workforceKeys.trainingDue(filters),
    queryFn: ({ pageParam, signal }) => api("/hr/training/due/search", { method: "POST", body: clean({ ...filters, cursor: pageParam }), signal }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 10_000,
  });
}

/**
 * POST /hr/training/people/search -> { staff }: the picker. Waits for a typed search of 2 characters. The key holds the length and a counter that moves
 * whenever the text changes, never the text (a name must not sit in a key).
 */
export function usePeopleSearch({ q, courseId = "" }) {
  const text = q.trim();
  const seen = useRef({ text: "", n: 0 });
  if (seen.current.text !== text) seen.current = { text, n: seen.current.n + 1 };
  return useQuery({
    queryKey: workforceKeys.trainingPeople({ courseId, length: text.length, n: seen.current.n }),
    queryFn: text.length >= 2 ? ({ signal }) => api("/hr/training/people/search", { method: "POST", body: clean({ q: text, courseId }), signal }) : skipToken,
    staleTime: 0,
    gcTime: 0,
  });
}

/** GET /hr/designations -> { data: [{ id, code, name, active }] } (hr.staff.read: a login without it simply gets no designation choices). */
export const useDesignations = ({ enabled = true } = {}) =>
  useQuery({ queryKey: [...workforceKeys.all, "training", "designations"], queryFn: get("/hr/designations", enabled), staleTime: 60_000, retry: false });
/** GET /hr/departments -> { data: [{ id, code, name }] }. */
export const useDepartments = ({ enabled = true } = {}) => useQuery({ queryKey: [...workforceKeys.all, "training", "departments"], queryFn: get("/hr/departments", enabled), staleTime: 60_000, retry: false });

/** GET /hr/training/lookups -> { designations: [{ id, name }], departments: [{ id, name }] } (hr.training.read; no hr.staff.read needed). */
export const useTrainingLookups = ({ enabled = true } = {}) =>
  useQuery({ queryKey: [...workforceKeys.all, "training", "lookups"], queryFn: get("/hr/training/lookups", enabled), staleTime: 60_000, retry: false });

// ---- Writes
/** Everything training changes is read again (lists, a session, a person's card): the whole ["workforce"] tree. */
function useWrite(path, { creating = false, method = "POST" } = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body, idempotencyKey }) => {
      if (creating) needsAttemptKey(idempotencyKey);
      return api(path(id), { method, body, idempotencyKey });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workforceKeys.all }),
    onError: () => queryClient.invalidateQueries({ queryKey: workforceKeys.all }),
  });
}

/** POST /hr/training/courses (IK) -> 201 { course }. */
export const useCreateCourse = () => useWrite(() => "/hr/training/courses", { creating: true });
/** PATCH /hr/training/courses/:id: mutate({ id, body }) -> { course }. */
export const useUpdateCourse = () => useWrite((id) => `/hr/training/courses/${at(id)}`, { method: "PATCH" });
/** POST /hr/training/requirements (IK) -> 201 { requirement }. */
export const useCreateRequirement = () => useWrite(() => "/hr/training/requirements", { creating: true });
/** POST /hr/training/requirements/:id/remove: mutate({ id, body: {} }) -> { requirement }. */
export const useRemoveRequirement = () => useWrite((id) => `/hr/training/requirements/${at(id)}/remove`);
/** POST /hr/training/sessions (IK) -> 201 { session }. */
export const useCreateSession = () => useWrite(() => "/hr/training/sessions", { creating: true });
/** PATCH /hr/training/sessions/:id -> { session }. */
export const useUpdateSession = () => useWrite((id) => `/hr/training/sessions/${at(id)}`, { method: "PATCH" });
/** POST /hr/training/sessions/:id/attendees (IK) -> { session }. */
export const useBookAttendees = () => useWrite((id) => `/hr/training/sessions/${at(id)}/attendees`, { creating: true });
/** POST /hr/training/sessions/:id/attendees/remove -> { session }. */
export const useRemoveAttendees = () => useWrite((id) => `/hr/training/sessions/${at(id)}/attendees/remove`);
/** POST /hr/training/sessions/:id/attendance -> { session }. */
export const useRecordAttendance = () => useWrite((id) => `/hr/training/sessions/${at(id)}/attendance`);
/** POST /hr/training/sessions/:id/cancel -> { session }. */
export const useCancelSession = () => useWrite((id) => `/hr/training/sessions/${at(id)}/cancel`);
/** POST /hr/training/completions (IK) -> 201 { completion }. */
export const useRecordCompletion = () => useWrite(() => "/hr/training/completions", { creating: true });
/** POST /hr/training/completions/:id/void -> { completion }. */
export const useVoidCompletion = () => useWrite((id) => `/hr/training/completions/${at(id)}/void`);

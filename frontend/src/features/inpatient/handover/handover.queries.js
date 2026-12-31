// The nursing handover's server state (slice 21, Inpatient care 6), all through TanStack Query.
//
// - The ward's Handover page (GET /inpatient/wards/:unitId/handover), the chart's handover notes and the nursing
//   superintendent's Handovers list repeat every HANDOVER_REFRESH_SECONDS (60), passively (an open screen never keeps an
//   idle session alive). Reads of patients' notes are logged by the server as accesses, so there is no reading again on
//   window focus.
// - Saving a note is a PUT carrying the note's version. Hand over, Add addendum and Close are creating POSTs with the
//   attempt's Idempotency-Key; Accept carries the handover's version. Every write reads the whole inpatient tree again
//   (My ward's status and banner, the chart's notes). A refusal that says the screen showed an old state reads it again too.
// - No price is ever sent or received here.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HANDOVER_REFRESH_SECONDS } from "@his/shared/contracts/handover-diet";
import { PROBLEM } from "@his/shared/problems";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { chartKeys, chartMutationKeys } from "../chart/chart.keys.js";
import { inpatientKeys } from "../inpatient.keys.js";
import { usePolledRead } from "../inpatient.queries.js";
import { HANDOVER_STATE_CODES } from "./handover-words.js";

export const HANDOVER_POLL_MS = HANDOVER_REFRESH_SECONDS * 1000;
const enc = encodeURIComponent;
const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });
const afterWrite = (queryClient) => queryClient.invalidateQueries({ queryKey: inpatientKeys.all });
const refreshOnState = (queryClient) => (err) => (HANDOVER_STATE_CODES.has(err?.code) || err?.code === PROBLEM.NOTE_VERSION_STALE ? afterWrite(queryClient) : undefined);

/** GET /inpatient/wards/:unitId/handover: the ward's Handover page data; nothing is asked without a unit. */
export function useWardHandover(unitId) {
  return usePolledRead(inpatientKeys.handover(unitId), (extra) => api(`/inpatient/wards/${enc(unitId)}/handover`, extra), HANDOVER_POLL_MS, Boolean(unitId));
}

/** GET /inpatient/handovers/:id -> { handover } (read-only). */
export function useHandover(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: inpatientKeys.handoverOne(id),
    queryFn: enabled && id ? ({ signal }) => api(`/inpatient/handovers/${enc(id)}`, { signal }) : skipToken,
    refetchOnWindowFocus: false,
  });
}

/** GET /inpatient/handovers?unitId=&flagged=true -> { asOf, handoverFirstDate, rows } (the nursing superintendent's list). */
export function useHandoverOversight({ unitId = null, flagged = false } = {}) {
  const query = [unitId ? `unitId=${enc(unitId)}` : null, flagged ? "flagged=true" : null].filter(Boolean).join("&");
  return usePolledRead(inpatientKeys.handovers(unitId, flagged), (extra) => api(`/inpatient/handovers${query ? `?${query}` : ""}`, extra), HANDOVER_POLL_MS);
}

/** GET /inpatient/admissions/:id/handover-notes -> { admissionId, from, notes } (the chart's Handover tab). */
export function useChartHandoverNotes(admissionId, { enabled = true } = {}) {
  return usePolledRead(chartKeys.handoverNotes(admissionId), (extra) => api(`/inpatient/admissions/${enc(admissionId)}/handover-notes`, extra), HANDOVER_POLL_MS, enabled);
}

/** PUT /inpatient/wards/:unitId/handover/notes/:admissionId: mutate({ admissionId, body }) -> { handover, note }. */
export function useSaveHandoverNote(unitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.saveHandoverNote(unitId),
    mutationFn: ({ admissionId, body }) => api(`/inpatient/wards/${enc(unitId)}/handover/notes/${enc(admissionId)}`, { method: "PUT", body }),
    onSuccess: () => afterWrite(queryClient),
    onError: refreshOnState(queryClient),
  });
}

/** POST /inpatient/wards/:unitId/handover/submit (IK): mutate({ body, idempotencyKey }) -> { handover }. */
export function useSubmitHandover(unitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.submitHandover(unitId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`/inpatient/wards/${enc(unitId)}/handover/submit`, body, { idempotencyKey });
    },
    onSuccess: () => afterWrite(queryClient),
    onError: refreshOnState(queryClient),
  });
}

/** POST /inpatient/handovers/:id/accept: mutate({ body: { version, comment? } }) -> { handover }. */
export function useAcceptHandover(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.acceptHandover(id),
    mutationFn: ({ body }) => post(`/inpatient/handovers/${enc(id)}/accept`, body),
    onSuccess: () => afterWrite(queryClient),
    onError: refreshOnState(queryClient),
  });
}

/** POST /inpatient/handover-notes/:id/addenda (IK): mutate({ body: { text }, idempotencyKey }) -> 201 { addendum, note }. */
export function useAddHandoverAddendum(noteId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.handoverAddendum(noteId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`/inpatient/handover-notes/${enc(noteId)}/addenda`, body, { idempotencyKey });
    },
    onSuccess: () => afterWrite(queryClient),
    onError: refreshOnState(queryClient),
  });
}

/** POST /inpatient/wards/:unitId/handover/close (IK): mutate({ body, idempotencyKey }) -> { handover }. */
export function useCloseHandover(unitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.closeHandover(unitId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`/inpatient/wards/${enc(unitId)}/handover/close`, body, { idempotencyKey });
    },
    onSuccess: () => afterWrite(queryClient),
    onError: refreshOnState(queryClient),
  });
}

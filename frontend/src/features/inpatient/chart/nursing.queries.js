// The nursing tabs' server state (slice 19, W4 to W8): observations, intake and output and risk reassessments.
// Reads repeat every WARD_REFRESH_SECONDS, passively (an open chart never keeps an idle session alive). Creating
// POSTs carry the attempt's Idempotency-Key. Every write reads the whole inpatient tree again (banner, lists, tabs).
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { inpatientKeys } from "../inpatient.keys.js";
import { usePolledRead } from "../inpatient.queries.js";
import { chartKeys } from "./chart.keys.js";
import { WARD_POLL_MS } from "./chart.queries.js";

const enc = encodeURIComponent;
const at = (admissionId) => `/inpatient/admissions/${enc(admissionId)}`;
const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });
const afterWrite = (queryClient) => queryClient.invalidateQueries({ queryKey: inpatientKeys.all });

/** GET .../observations (the default window) -> { observations, dueAt, overdue, needsReview, scale }. */
export function useObservations(admissionId) {
  return usePolledRead(chartKeys.observations(admissionId, "default"), (extra) => api(`${at(admissionId)}/observations`, extra), WARD_POLL_MS);
}

/** GET .../fluids?date= -> { date, entries, totals, previousDays }. `date` null: today. */
export function useFluids(admissionId, date) {
  const path = `${at(admissionId)}/fluids${date ? `?date=${enc(date)}` : ""}`;
  return usePolledRead(chartKeys.fluids(admissionId, date), (extra) => api(path, extra), WARD_POLL_MS);
}

/** GET .../risks -> { risks: [{ kind, latest, dueAt, due, history }] }. */
export function useRisks(admissionId) {
  return usePolledRead(chartKeys.risks(admissionId), (extra) => api(`${at(admissionId)}/risks`, extra), WARD_POLL_MS);
}

/** A creating POST under an admission: mutate({ body, idempotencyKey }). `segment`: observations, fluids or risks. */
function useCreate(admissionId, segment) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...chartKeys.all, admissionId, `record-${segment}`],
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at(admissionId)}/${segment}`, body, { idempotencyKey });
    },
    onSuccess: () => afterWrite(queryClient),
  });
}

export const useRecordObservation = (admissionId) => useCreate(admissionId, "observations");
export const useAddFluidEntry = (admissionId) => useCreate(admissionId, "fluids");
export const useReassessRisk = (admissionId) => useCreate(admissionId, "risks");

const ERROR_PATH = Object.freeze({ observation: "observations", fluid: "fluid-entries", risk: "risk-assessments" });

/** POST /inpatient/<observations|fluid-entries|risk-assessments>/:id/entered-in-error: mutate({ version, reason }). Read again on any outcome. */
export function useEnteredInError(kind, id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...chartKeys.all, "entered-in-error", kind, id],
    mutationFn: (body) => post(`/inpatient/${ERROR_PATH[kind]}/${enc(id)}/entered-in-error`, body),
    onSettled: () => afterWrite(queryClient),
  });
}

/** POST /inpatient/observations/:id/review: mutate({ note }). */
export function useReviewObservation(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...chartKeys.all, "review", id],
    mutationFn: (body) => post(`/inpatient/observations/${enc(id)}/review`, body),
    onSettled: () => afterWrite(queryClient),
  });
}

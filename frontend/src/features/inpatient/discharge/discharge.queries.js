// The Discharge tab's server state (slice 24), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/discharge.js. Creating POSTs carry the attempt's Idempotency-Key. Every write reads the whole inpatient tree again.
// The tab and the summary are read with an access log on the server, so the tab repeats passively every 60 seconds.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { WARD_REFRESH_SECONDS } from "@his/shared/contracts/ward-care";
import { DISCHARGE_BOARD_REFRESH_SECONDS } from "@his/shared/contracts/discharge";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { inpatientKeys } from "../inpatient.keys.js";
import { usePolledRead } from "../inpatient.queries.js";
import { dischargeKeys } from "./discharge.keys.js";

const POLL_MS = WARD_REFRESH_SECONDS * 1000;
const enc = encodeURIComponent;
const at = (admissionId) => `/inpatient/admissions/${enc(admissionId)}`;
const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });
const refresh = (queryClient) => queryClient.invalidateQueries({ queryKey: inpatientKeys.all });

/** The Discharge tab's answer (not wrapped). `admissionId` must be a UUID. */
export function useDischarge(admissionId, { enabled = true } = {}) {
  return usePolledRead(dischargeKeys.tab(admissionId), (extra) => api(`${at(admissionId)}/discharge`, extra), POLL_MS, enabled);
}

/** "Fill from current orders" and the offered parts: read only while the editor is open. */
export function useSummarySuggestions(admissionId, { enabled = true } = {}) {
  return useQuery({
    queryKey: dischargeKeys.suggestions(admissionId),
    queryFn: enabled ? ({ signal }) => api(`${at(admissionId)}/discharge-summary/suggestions`, { signal }) : skipToken,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

/** One summary version ({ summary: { head, sections } }), for reading an older version. */
export function useSummaryVersion(versionId, { enabled = true } = {}) {
  return useQuery({
    queryKey: dischargeKeys.version(versionId),
    queryFn: enabled ? ({ signal }) => api(`/inpatient/discharge-summary-versions/${enc(versionId)}`, { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

function useWrite(mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => refresh(queryClient) });
}
const keyed = (fn) => ({ body, idempotencyKey, ...rest }) => {
  needsAttemptKey(idempotencyKey);
  return fn({ body, idempotencyKey, ...rest });
};

/** mutate({ body: { expectedDepartureAt, note }, idempotencyKey }) -> 201 { advice }. */
export const useAdviseDischarge = (admissionId) =>
  useWrite(keyed(({ body, idempotencyKey }) => post(`${at(admissionId)}/discharge-advice`, body, { idempotencyKey })));
/** mutate({ body: { version, expectedDepartureAt, reason } }) -> { advice }. */
export const useChangeExpectedDeparture = (adviceId) => useWrite(({ body }) => post(`/inpatient/discharge-advice/${enc(adviceId)}/change`, body));
/** mutate({ body: { version, reason } }) -> { advice }. */
export const useWithdrawAdvice = (adviceId) => useWrite(({ body }) => post(`/inpatient/discharge-advice/${enc(adviceId)}/withdraw`, body));

/** mutate({ body: { sections }, idempotencyKey }) -> 201 { summary: { head, sections } }. */
export const useStartSummary = (admissionId) =>
  useWrite(keyed(({ body, idempotencyKey }) => post(`${at(admissionId)}/discharge-summary`, body, { idempotencyKey })));
/** mutate({ body: { version, sections } }) -> { summary }. */
export const useSaveSummary = (versionId) =>
  useWrite(({ body }) => api(`/inpatient/discharge-summary-versions/${enc(versionId)}`, { method: "PUT", body }));
/** mutate({ body: { version } }) -> { summary }. */
export const useSignSummary = (versionId) => useWrite(({ body }) => post(`/inpatient/discharge-summary-versions/${enc(versionId)}/sign`, body));
/** mutate({ body: { basedOnVersionNo, reason }, idempotencyKey }) -> 201 { summary }. */
export const useAmendSummary = (admissionId) =>
  useWrite(keyed(({ body, idempotencyKey }) => post(`${at(admissionId)}/discharge-summary/amend`, body, { idempotencyKey })));
/** The print data of a signed version, fetched when Print is pressed: mutate({ versionId }) -> { summary, printedAt, printedBy, layout } (the server logs the access). */
export function usePrintSummaryData() {
  return useMutation({ mutationFn: ({ versionId }) => api(`/inpatient/discharge-summary-versions/${enc(versionId)}/print`) });
}

/** mutate({ body: { linesAndDevicesRemoved, belongingsHandedOver, medicinesSentBack }, idempotencyKey }) -> 201 { clearance }. */
export const useRecordNursingClearance = (admissionId) =>
  useWrite(keyed(({ body, idempotencyKey }) => post(`${at(admissionId)}/discharge-clearances/nursing`, body, { idempotencyKey })));
/** mutate({ body: {}, idempotencyKey }) -> 201 { clearance }. */
export const useRecordPharmacyClearance = (admissionId) =>
  useWrite(keyed(({ body, idempotencyKey }) => post(`${at(admissionId)}/discharge-clearances/pharmacy`, body, { idempotencyKey })));
/** mutate({ body: { version, reason } }) -> { clearance }. */
export const useUndoClearance = (clearanceId) => useWrite(({ body }) => post(`/inpatient/discharge-clearances/${enc(clearanceId)}/undo`, body));

/** GET /inpatient/discharges?view=&unitId=&departmentId= -> { now, refreshSeconds, view, units, departments, rows }. Read every 60 s (passive repeats). */
export function useDischargeBoard({ view, unitId = null, departmentId = null }) {
  const query = new URLSearchParams({ view, ...(unitId ? { unitId } : {}), ...(departmentId ? { departmentId } : {}) }).toString();
  return usePolledRead(dischargeKeys.board({ view, unitId, departmentId }), (extra) => api(`/inpatient/discharges?${query}`, extra), DISCHARGE_BOARD_REFRESH_SECONDS * 1000, true);
}

/** Patient left: mutate({ body: { gatePassNumber } }) -> { end, admission, bed, gatePass }. Not a creating POST: the stay ends once. */
export const useRecordDeparture = (admissionId) => useWrite(({ body }) => post(`${at(admissionId)}/departure`, body));

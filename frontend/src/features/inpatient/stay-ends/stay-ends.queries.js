// The "Other ways the stay ends" section's server state (slice 25), all through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/stay-ends.js. Creating POSTs (IK) carry the attempt's Idempotency-Key and refuse to send without one. Every write reads
// the whole inpatient tree again (the bed, the board and the chart change with the end of a stay).
// The record read is logged by the server as an access, so it repeats passively every 60 seconds.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { STAY_END_REFRESH_SECONDS } from "@his/shared/contracts/stay-ends";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { inpatientKeys } from "../inpatient.keys.js";
import { usePolledRead } from "../inpatient.queries.js";
import { stayEndKeys } from "./stay-ends.keys.js";

const enc = encodeURIComponent;
const admissionAt = (id) => `/inpatient/admissions/${enc(id)}`;
const recordAt = (id) => `/inpatient/end-records/${enc(id)}`;
const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });
const refresh = (queryClient) => queryClient.invalidateQueries({ queryKey: inpatientKeys.all });

/** GET /inpatient/admissions/:id/end-record -> { endRecord: EndRecordView | null, youCan }. */
export function useAdmissionEndRecord(admissionId, { enabled = true } = {}) {
  return usePolledRead(stayEndKeys.admission(admissionId), (extra) => api(`${admissionAt(admissionId)}/end-record`, extra), STAY_END_REFRESH_SECONDS * 1000, enabled);
}

/** GET /inpatient/stay-ends?view=&kind=&unitId=&departmentId= -> StayEndsAnswer. Read every 60 s (passive repeats; the server logs the access). */
export function useStayEnds({ view, kind = null, unitId = null, departmentId = null }) {
  const query = new URLSearchParams({ view, ...(kind ? { kind } : {}), ...(unitId ? { unitId } : {}), ...(departmentId ? { departmentId } : {}) }).toString();
  return usePolledRead(stayEndKeys.list({ view, kind, unitId, departmentId }), (extra) => api(`/inpatient/stay-ends?${query}`, extra), STAY_END_REFRESH_SECONDS * 1000, true);
}

/** GET /inpatient/end-records/:id -> { endRecord }: read when a list needs the record row version for a step. */
export function useEndRecord(endRecordId, { enabled = true } = {}) {
  return useQuery({
    queryKey: stayEndKeys.record(endRecordId),
    queryFn: enabled ? ({ signal }) => api(recordAt(endRecordId), { signal }) : skipToken,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

/**
 * The staff a witness is chosen from: GET /inpatient/stay-end-staff -> { staff: [{ staffId, fullName }] }.
 * NOT IN THE CONTRACT HEADER YET (reported as a contract gap): the header has no staff list for the witness fields.
 */
export function useStayEndStaff({ enabled = true } = {}) {
  return useQuery({
    queryKey: stayEndKeys.staff,
    queryFn: enabled ? ({ signal }) => api("/inpatient/stay-end-staff", { signal }) : skipToken,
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

// ---- Recording (creating POSTs, IK): mutate({ body, idempotencyKey }) -> 201 { endRecord }
export const useRecordLama = (admissionId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${admissionAt(admissionId)}/lama`, body, { idempotencyKey })));
export const useRecordReferral = (admissionId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${admissionAt(admissionId)}/referral-out`, body, { idempotencyKey })));
export const useRecordAbsconding = (admissionId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${admissionAt(admissionId)}/absconding`, body, { idempotencyKey })));
export const useRecordDeath = (admissionId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${admissionAt(admissionId)}/death`, body, { idempotencyKey })));

// ---- Steps on a record. Not creating: mutate({ body }) -> { endRecord }
/** { version, reason }. */
export const useWithdrawEnd = (endRecordId) => useWrite(({ body }) => post(`${recordAt(endRecordId)}/withdraw`, body));
/** Patient left after a LAMA or a referral: { version } -> 200 { end, admission, bed, endRecord }. */
export const useEndDeparture = (endRecordId) => useWrite(({ body }) => post(`${recordAt(endRecordId)}/departure`, body));
/** { version, note? }. */
export const useAcknowledgeAbsconding = (endRecordId) => useWrite(({ body }) => post(`${recordAt(endRecordId)}/ms-acknowledge`, body));

// ---- Death steps (IK): mutate({ body, idempotencyKey })
/** { version }. */
export const useSignCertificate = (endRecordId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${recordAt(endRecordId)}/certificate/sign`, body, { idempotencyKey })));
/** { basedOnVersionNo, reason, cause }. */
export const useAmendCertificate = (endRecordId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${recordAt(endRecordId)}/certificate/amend`, body, { idempotencyKey })));
export const useRelativesInformed = (endRecordId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${recordAt(endRecordId)}/relatives-informed`, body, { idempotencyKey })));
/** { version, leftAt, destination, handover|null } -> { endRecord, end, admission, bed }. */
export const useBodyLeft = (endRecordId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${recordAt(endRecordId)}/body-left`, body, { idempotencyKey })));
/** { version, handover }. */
export const useBodyHandover = (endRecordId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${recordAt(endRecordId)}/body-handover`, body, { idempotencyKey })));
/** { version, reportedOn, registrationReference, certificateCopySent }. */
export const useRegistrarReport = (endRecordId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${recordAt(endRecordId)}/registrar-report`, body, { idempotencyKey })));
/** { version, reason } -> 201 { approvalRequest }. */
export const useProposeDeathVoid = (endRecordId) => useWrite(keyed(({ body, idempotencyKey }) => post(`${recordAt(endRecordId)}/death-void`, body, { idempotencyKey })));

// ---- Prints: fetched when Print is pressed (the server logs the access). mutate() -> the print answer.
const usePrintRead = (path) => useMutation({ mutationFn: (endRecordId) => api(`${recordAt(endRecordId)}/${path}`) });
export const usePrintCertificateData = () => usePrintRead("certificate/print");
export const usePrintLamaFormData = () => usePrintRead("lama-form/print");
export const usePrintReferralLetterData = () => usePrintRead("referral-letter/print");

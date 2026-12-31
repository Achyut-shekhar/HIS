// The consultation's server state, all through TanStack Query (screens never
// call api()).
//
// - The note (GET /opd/visits/:id/note) is logged by the server as an access,
//   so it is read once per screen (no reading again on window focus). Every
//   write answers with the note, which replaces the one in the cache.
// - The draft is saved with PUT and its version (a stale one is a 409
//   conflict); signing and amending carry the version too, so a repeat fails
//   safely. The allergy review is a new record each time: it carries the
//   attempt's Idempotency-Key.
// - The ICD-10 search is a mutation (one lookup per pause in typing), so the
//   typed words are never a query key; it holds no patient data.
//
// The note (NoteView, null before the doctor first saves): { id, status:
//   DRAFT | SIGNED, version, currentVersion (0 until first signed),
//   draft: null | { complaints, history, examination, advice,
//     diagnoses: [{ code, title, qualifier, isPrincipal }] } (to its own
//     doctor only), versions: [{ versionNo, complaints, history, examination,
//     advice, diagnoses, signedAt, signedBy: { displayName },
//     amendmentReason }] }.
// The search: { codes: [{ code, title }] }.
//
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { useReadAllergiesAgain } from "../../patients/index.js";
import { opdKeys, opdMutationKeys } from "../opd.keys.js";

const visitPath = (visitId) => `/opd/visits/${encodeURIComponent(visitId)}`;

/** The visit's note ({ note: NoteView | null }). `visitId` must be a UUID; pass enabled: false for anything else. */
export function useVisitNote(visitId, { enabled = true } = {}) {
  return useQuery({
    queryKey: opdKeys.visitNote(visitId),
    queryFn: enabled ? ({ signal }) => api(`${visitPath(visitId)}/note`, { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false, // every read is logged as an access
  });
}

/** After a write: the note as the server sent it (or read it again), and the doctor's queue. */
function afterNoteWrite(queryClient, visitId, answer) {
  if (answer && "note" in answer) {
    queryClient.setQueryData(opdKeys.visitNote(visitId), (prev) => ({ ...(prev ?? {}), note: answer.note }));
  } else {
    queryClient.invalidateQueries({ queryKey: opdKeys.visitNote(visitId) });
  }
  return queryClient.invalidateQueries({ queryKey: opdKeys.myQueue });
}

/** PUT /opd/visits/:id/note/draft: mutate({ body: { complaints, history, examination, advice, diagnoses, version } }) -> { note }. */
export function useSaveDraft(visitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: opdMutationKeys.saveDraft(visitId),
    mutationFn: ({ body }) => api(`${visitPath(visitId)}/note/draft`, { method: "PUT", body }),
    onSuccess: (answer) => afterNoteWrite(queryClient, visitId, answer),
  });
}

/** POST /opd/visits/:id/note/sign: mutate({ version, amendmentReason? }) -> { note }. */
export function useSignNote(visitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: opdMutationKeys.signNote(visitId),
    mutationFn: ({ version, amendmentReason }) =>
      api(`${visitPath(visitId)}/note/sign`, { method: "POST", body: amendmentReason ? { version, amendmentReason } : { version } }),
    onSuccess: (answer) => afterNoteWrite(queryClient, visitId, answer),
  });
}

/** POST /opd/visits/:id/note/amend: mutate({ version }) -> { note } (a draft from the last signed version). */
export function useAmendNote(visitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: opdMutationKeys.amendNote(visitId),
    mutationFn: ({ version }) => api(`${visitPath(visitId)}/note/amend`, { method: "POST", body: { version } }),
    onSuccess: (answer) => afterNoteWrite(queryClient, visitId, answer),
  });
}

/**
 * POST /opd/visits/:id/allergy-review: mutate({ listDigest, idempotencyKey }).
 * The patient's allergy reads (the banner's, the panel's) are read again, so
 * the review shows.
 */
export function useAllergyReview(visitId, patientId) {
  const readAllergiesAgain = useReadAllergiesAgain();
  return useMutation({
    mutationKey: opdMutationKeys.allergyReview(visitId),
    mutationFn: ({ listDigest, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${visitPath(visitId)}/allergy-review`, { method: "POST", body: { listDigest }, idempotencyKey });
    },
    onSettled: () => readAllergiesAgain(patientId),
  });
}

/** GET /opd/diagnosis-codes?q=: mutate(words) -> [{ code, title }]. Only the latest lookup's answer is shown. */
export function useDiagnosisSearch() {
  return useMutation({
    mutationKey: opdMutationKeys.diagnosisSearch,
    mutationFn: (q) => api(`/opd/diagnosis-codes?q=${encodeURIComponent(q)}`).then((r) => r.codes ?? []),
    gcTime: 0,
  });
}

// The allergy review the chart needs before a first round note and before any order (W2, W3): the same rule and row
// as the OPD consultation's review, but posted to the inpatient endpoint (POST /inpatient/admissions/:id/allergy-review);
// the OPD path refuses an inpatient encounter. The encounter id (to read the list's review state) comes from the admission read.
import { useRef } from "react";
import { PROBLEM } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { AllergyReviewRow, allergyReviewState, clinicalRefusalText } from "../../opd/index.js";
import { usePatientAllergies } from "../../patients/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { useAdmission } from "../inpatient.queries.js";
import { useInpatientAllergyReview } from "./chart.queries.js";

const ALLERGY_READ = "patients.allergy.read";

/**
 * The encounter's allergy state for a doctor who may write or order. Returns { encounterId, reviewed, review } where
 * `review` is the "Mark reviewed" row to show (null when the doctor may not read allergies: the server then decides).
 * Nothing is asked unless `enabled`.
 */
export function useEncounterAllergyReview(chart, enabled) {
  const { can } = useAuth();
  const mayRead = can(ALLERGY_READ, { hospitalWide: true });
  const admission = useAdmission(chart.admissionId, { enabled });
  const encounterId = admission.data?.admission?.encounterId ?? null;
  const patientId = chart.patient.id;
  const allergies = usePatientAllergies(patientId, { visitId: encounterId, enabled: enabled && mayRead && Boolean(encounterId) });
  const send = useInpatientAllergyReview(chart.admissionId);
  const keyRef = useRef(newAttemptKey());
  const data = allergies.data ?? null;

  function markReviewed() {
    if (!data?.listDigest) return;
    send.mutate(
      { listDigest: data.listDigest, idempotencyKey: keyRef.current },
      {
        onSuccess: () => {
          keyRef.current = newAttemptKey();
        },
        onError: (err) => {
          if (err.code === PROBLEM.ALLERGIES_CHANGED || err.code === PROBLEM.ALLERGIES_NOT_RECORDED) allergies.refetch();
        },
      },
    );
  }

  const state = allergyReviewState(data);
  // A doctor who may not read the list cannot review it here: the banner's answer stands.
  const reviewed = mayRead ? state.reviewed : chart.allergies.reviewed;
  const review =
    mayRead && encounterId ? (
      <AllergyReviewRow
        allergyData={data}
        reviewAllergies={send}
        errorText={send.isError ? clinicalRefusalText(send.error, "review") : null}
        onMarkReviewed={markReviewed}
        title="Allergy review for this admission"
        where="in this admission"
      />
    ) : null;
  return { encounterId, reviewed, review, ready: !mayRead || allergies.isSuccess };
}

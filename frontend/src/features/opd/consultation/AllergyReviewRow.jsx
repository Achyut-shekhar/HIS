// The "Mark reviewed" row of the allergy review (slice 5), shared by the consultation page and, from slice 19, the
// inpatient chart (the same endpoint and rule on another encounter). Presentational: the caller reads the patient's
// allergies with the encounter's review (usePatientAllergies(patientId, { visitId })), sends the review through
// useAllergyReview and passes both here. A review stands for the current list only: a changed list needs another.
import { Button, Group, Stack, Text } from "@mantine/core";
import { formatInstant } from "../../../shared/when.js";

/** { reviewed, needsReReview } for an allergy read (AllergyView): reviewed when the review's digest is the list's. */
export function allergyReviewState(allergyData) {
  const review = allergyData?.review ?? null;
  const known = Boolean(allergyData && allergyData.state !== "UNKNOWN");
  return {
    reviewed: Boolean(known && review && review.listDigest === allergyData.listDigest),
    needsReReview: Boolean(known && review && review.listDigest !== allergyData.listDigest),
  };
}

/**
 * allergyData: the allergy read. reviewAllergies: the mutation (isPending, isError). errorText: the words of its
 * error. onMarkReviewed(): send the review. title and where: "Visit allergy review" and "in this visit" by default.
 */
export function AllergyReviewRow({ allergyData, reviewAllergies, errorText = null, onMarkReviewed, title = "Visit allergy review", where = "in this visit" }) {
  const currentReview = allergyData?.review ?? null;
  const { reviewed, needsReReview } = allergyReviewState(allergyData);
  return (
    <Group justify="space-between" align="center" wrap="wrap" aria-label="Allergy review">
      <Stack gap={2}>
        <Text size="sm" fw={600}>
          {title}
        </Text>
        {allergyData?.state === "UNKNOWN" && (
          <Text size="sm" c="dimmed">
            Ask about allergies and add them or record No known allergies above before marking reviewed.
          </Text>
        )}
        {reviewed && (
          <Text size="sm" c="teal.9">
            Reviewed {where}
            {currentReview.reviewedAt ? ` · ${formatInstant(currentReview.reviewedAt)}` : ""}
            {currentReview.reviewedBy?.displayName ? ` · ${currentReview.reviewedBy.displayName}` : ""}
          </Text>
        )}
        {needsReReview && (
          <Text size="sm" c="orange.8">
            The allergy list changed since it was last reviewed. Confirm and mark reviewed again before signing.
          </Text>
        )}
        {allergyData && allergyData.state !== "UNKNOWN" && !currentReview && (
          <Text size="sm" c="dimmed">
            Not marked reviewed {where} yet.
          </Text>
        )}
        {reviewAllergies.isError && errorText && (
          <Text size="sm" c="red" role="alert">
            {errorText}
          </Text>
        )}
      </Stack>
      <Button
        variant={reviewed ? "light" : "filled"}
        color={needsReReview ? "orange" : undefined}
        disabled={!allergyData || allergyData.state === "UNKNOWN" || reviewed || reviewAllergies.isPending}
        loading={reviewAllergies.isPending}
        onClick={onMarkReviewed}
      >
        {reviewed ? "Reviewed" : "Mark reviewed"}
      </Button>
    </Group>
  );
}

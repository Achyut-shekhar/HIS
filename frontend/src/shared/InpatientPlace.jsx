// "Ward <name>, bed <code>" for an order of an admitted patient (slice 19): the lab and radiology lists carry
// `inpatient: { wardName, bedCode }` (null for anyone else), since an inpatient has no OPD visit to find them by.
import { Text } from "@mantine/core";

/** The words, or null when the entry is not an inpatient's. Pure. */
export function inpatientPlaceText(inpatient) {
  return inpatient ? `Ward ${inpatient.wardName}, bed ${inpatient.bedCode}` : null;
}

export function InpatientPlace({ inpatient }) {
  const text = inpatientPlaceText(inpatient);
  return text ? (
    <Text size="xs" fw={600}>
      {text}
    </Text>
  ) : null;
}

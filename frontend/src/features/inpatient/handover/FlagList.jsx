// The handover flags of a unit as a banner (slice 21, H4): "Handover not accepted by the next shift" and "Handover not done",
// each with its unit, shift and the time it was flagged from. Used by My ward and the ward's Handover page.
import { Alert, Stack, Text } from "@mantine/core";
import { formatInstant } from "../../../shared/when.js";
import { handoverFlagWords, shiftWords } from "./handover-words.js";

export function FlagList({ flags }) {
  if (!flags?.length) return null;
  return (
    <Stack gap="xs" aria-label="Handover flags">
      {flags.map((f) => (
        <Alert key={`${f.unitId}-${f.date}-${f.shift}-${f.flag}`} color="red" role="alert" title={handoverFlagWords(f.flag)}>
          <Text size="sm">
            {f.unitName}, {shiftWords(f)}. Flagged from {formatInstant(f.flaggedFrom)}.
          </Text>
        </Alert>
      ))}
    </Stack>
  );
}

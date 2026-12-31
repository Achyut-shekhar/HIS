// A visit's prescriptions, each line in plain words with what the checks found.
// Shown to the doctor (with Print and Cancel) and, read-only, to the OPD nurse
// on the visit page and to the pharmacist. No price: there is none in this
// slice.
import { Badge, Button, Group, Stack, Text } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { formatInstant } from "../../../shared/when.js";
import { isSigned, lineSentence, savedCheckNotes } from "./prescription-form.js";

/** One saved line as the sentence the patient reads. */
export const savedLineSentence = (line) => lineSentence({ ...line, item: line.item });

/** prescriptions: the API's list. onPrint(p) and onCancel(p) show their buttons only when given. */
export function PrescriptionsList({ prescriptions, onPrint, onCancel }) {
  return (
    <Stack gap="sm" role="list" aria-label="Prescriptions">
      {prescriptions.map((p) => (
        <Stack key={p.id} gap={4} role="listitem" aria-label={`Prescription signed ${formatInstant(p.signedAt)}`}>
          <Group justify="space-between" align="flex-start" wrap="wrap">
            <Group gap="xs">
              <Text size="sm" fw={600}>
                Signed {formatInstant(p.signedAt)}
                {p.doctor?.fullName ? ` · ${p.doctor.fullName}` : ""}
              </Text>
              <Badge variant="light" color={isSigned(p) ? "green" : "red"}>
                {isSigned(p) ? "Signed" : "Cancelled"}
              </Badge>
            </Group>
            {isSigned(p) && (onPrint || onCancel) && (
              <Group gap="xs">
                {onPrint && (
                  <Button size="xs" variant="light" leftSection={<IconPrinter size={14} aria-hidden="true" />} onClick={() => onPrint(p)}>
                    Print
                  </Button>
                )}
                {onCancel && (
                  <Button size="xs" variant="subtle" color="red" onClick={() => onCancel(p)}>
                    Cancel
                  </Button>
                )}
              </Group>
            )}
          </Group>
          {!isSigned(p) && p.cancelReason && (
            <Text size="xs" c="dimmed">
              Cancelled{p.cancelledAt ? ` ${formatInstant(p.cancelledAt)}` : ""}: {p.cancelReason}
            </Text>
          )}
          <Stack gap={2} component="ul" m={0} pl="md">
            {(p.lines ?? []).map((l, i) => {
              const notes = savedCheckNotes(l);
              return (
                <li key={i}>
                  <Text size="sm" td={isSigned(p) ? undefined : "line-through"}>
                    {savedLineSentence(l)}
                    {l.instructions ? `. ${l.instructions}` : ""}
                  </Text>
                  {notes.map((n) => (
                    <Text key={n} size="xs" c="dimmed">
                      {n}
                    </Text>
                  ))}
                </li>
              );
            })}
          </Stack>
        </Stack>
      ))}
    </Stack>
  );
}

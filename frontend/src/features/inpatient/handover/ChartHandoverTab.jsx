// The chart's Handover tab (slice 21): this admission's handover notes of the last 3 days with their addenda, read-only
// (GET /inpatient/admissions/:id/handover-notes, inpatient.chart.read). Reading is logged by the server.
import { Alert, Group, Loader, Stack, Text } from "@mantine/core";
import { formatDay } from "../../../shared/when.js";
import { readRefusalText } from "../words.js";
import { NoteCard } from "./HandoverNotes.jsx";
import { StatusBadge } from "./HandoverView.jsx";
import { useChartHandoverNotes } from "./handover.queries.js";
import { shiftWords } from "./handover-words.js";

export function HandoverTab({ chart }) {
  const query = useChartHandoverNotes(chart.admissionId);
  if (query.isPending && !query.error) return <Loader size="sm" aria-label="Reading the handover notes" />;
  if (query.error && !query.data) {
    return (
      <Alert color="red" role="alert">
        {readRefusalText(query.error)}
      </Alert>
    );
  }
  const notes = query.data.notes;
  if (notes.length === 0) {
    return (
      <Text size="sm" c="dimmed" role="status">
        No handover note since {formatDay(query.data.from)}.
      </Text>
    );
  }
  return (
    <Stack gap="md" aria-label="Handover notes">
      {notes.map((n) => (
        <Stack key={n.note.id} gap="xs">
          <Group gap="xs">
            <Text fw={600}>
              {n.unitName}: {shiftWords(n)}
            </Text>
            <StatusBadge status={n.status} />
          </Group>
          <NoteCard note={n.note} />
        </Stack>
      ))}
    </Stack>
  );
}

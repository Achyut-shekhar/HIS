// To rebook (front office, GET /opd/appointments/to-rebook): booked
// appointments of today or later whose slot the doctor no longer offers (the
// session ended, or the doctor is unavailable). Oldest date first. Phone the
// patient, then open the appointment to Reschedule it, or Cancel appointment
// with "The doctor is not available". Nothing is cancelled by itself.
import { Alert, Button, Center, Group, Loader, Stack, Text } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { AppointmentRowsTable } from "./parts.jsx";
import { useToRebook } from "./appointments.queries.js";
import { listRefusalText, TO_REBOOK_EXPLANATION } from "./words.js";

export function ToRebookPage() {
  const query = useToRebook();
  const rows = query.data?.appointments ?? [];
  return (
    <Stack maw={1100}>
      <PageHeader title="To rebook" parents={[{ label: "Appointments", to: "/opd/appointments" }]}>
        <Text size="sm" c="dimmed">
          {TO_REBOOK_EXPLANATION}
        </Text>
      </PageHeader>
      {query.error && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{listRefusalText(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {query.data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No appointment needs rebooking.
        </Text>
      )}
      {rows.length > 0 && <AppointmentRowsTable rows={rows} label="Appointments to rebook" />}
    </Stack>
  );
}

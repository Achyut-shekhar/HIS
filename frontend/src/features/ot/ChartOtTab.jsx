// The chart's OT tab (Inpatient care 8 and 9; GET /admissions/:id/ot): the patient's bookings and cases, newest first, with the
// signed operation note and the implants used, and Book OT for a doctor of the admission's department. Opening it is logged by
// the server as an access. No price is ever shown.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, List, Stack, Text } from "@mantine/core";
import { Link } from "react-router";
import { useAuth } from "../platform/auth/index.js";
import { formatInstant } from "../../shared/when.js";
import { BookOtDialog } from "./BookOtDialog.jsx";
import { StatusBadge } from "./BookingDetails.jsx";
import { OT_PERMISSIONS } from "./permissions.js";
import { useAdmissionOt } from "./ot.queries.js";
import { otRefusalText, sideWords } from "./words.js";

function SignedNote({ note }) {
  return (
    <Stack gap={2} aria-label="Operation note">
      <Text size="sm" fw={500}>
        Operation note, signed by {note.signedBy?.fullName} on {formatInstant(note.signedAt)}
      </Text>
      <Text size="sm">
        {note.procedureText}, side: {note.side ? sideWords(note.side) : "-"}
      </Text>
      <Text size="sm">Findings: {note.findings}</Text>
      <Text size="sm">Steps: {note.steps}</Text>
      {note.specimens && <Text size="sm">Specimens: {note.specimens}</Text>}
      {note.estimatedBloodLossMl !== null && note.estimatedBloodLossMl !== undefined && <Text size="sm">Estimated blood loss: {note.estimatedBloodLossMl} mL</Text>}
      {note.complications && <Text size="sm">Complications: {note.complications}</Text>}
      {note.postOpInstructions && <Text size="sm">After the operation: {note.postOpInstructions}</Text>}
      {note.addenda?.map((a) => (
        <Text key={a.id} size="xs" c="dimmed">
          Addendum by {a.writtenBy.fullName}, {formatInstant(a.writtenAt)}: {a.text}
        </Text>
      ))}
    </Stack>
  );
}

function Entry({ entry, chart }) {
  const { booking: b, case: c } = entry;
  // The booking and case pages need the OT schedule permission, which the medical records officer lacks: the tab itself still shows the notes.
  const { can } = useAuth();
  // The records officer may read the booking and the case once the stay has ended (read only).
  const mayOpen = can(OT_PERMISSIONS.scheduleRead) || (chart.status === "ENDED" && can("records.chart.read", { hospitalWide: true }));
  return (
    <Card withBorder aria-label={`Booking of ${formatInstant(b.startAt)}`}>
      <Stack gap="xs">
        <Group justify="space-between">
          <Text fw={500}>{b.procedure.name}</Text>
          <StatusBadge status={b.status} />
        </Group>
        <Text size="sm">
          {b.procedureText}, side: {sideWords(b.side)}. {formatInstant(b.startAt)}, {b.theatre.name}, {b.durationMin} minutes. Surgeon: {b.surgeon.fullName}.
        </Text>
        {b.status === "CANCELLED" && <Text size="sm">Cancelled: {b.cancelReason}</Text>}
        {c && (
          <Stack gap={4} aria-label="Case">
            <Group gap="xs">
              <Badge variant="light" color={c.status === "CLOSED" ? "gray" : "blue"} tt="none">
                {c.status === "CLOSED" ? "Case closed" : "Case in progress"}
              </Badge>
              {c.inOtAt && <Text size="sm">In the theatre {formatInstant(c.inOtAt)}</Text>}
              {c.outOtAt && <Text size="sm">Out {formatInstant(c.outOtAt)}</Text>}
            </Group>
            {c.operationNote ? <SignedNote note={c.operationNote} /> : <Text size="sm">The operation note is not signed yet.</Text>}
            {c.implants.length > 0 && (
              <Stack gap={2} aria-label="Implants used">
                <Text size="sm" fw={500}>
                  Implants used
                </Text>
                <List size="sm">
                  {c.implants.map((i) => (
                    <List.Item key={i.itemUseId}>
                      {i.itemName}, batch {i.batchNo}, serial {i.serialNo}
                    </List.Item>
                  ))}
                </List>
              </Stack>
            )}
          </Stack>
        )}
        {mayOpen && (
        <Group>
          <Button component={Link} to={`/ot/bookings/${encodeURIComponent(b.id)}`} size="xs" variant="default">
            Open the booking
          </Button>
          {c && (
            <Button component={Link} to={`/ot/cases/${encodeURIComponent(c.id)}`} size="xs" variant="default">
              Open the case
            </Button>
          )}
        </Group>
        )}
      </Stack>
    </Card>
  );
}

export function OtTab({ chart }) {
  const query = useAdmissionOt(chart.admissionId);
  const [booking, setBooking] = useState(false);
  if (query.error) return <Alert color="red" role="alert">{otRefusalText(query.error)}</Alert>;
  if (!query.data) return <Text size="sm">Loading...</Text>;
  const { bookings, youCan } = query.data;
  return (
    <Stack gap="md" aria-label="OT bookings and cases">
      {youCan.book && (
        <Group>
          <Button onClick={() => setBooking(true)}>Book OT</Button>
        </Group>
      )}
      {bookings.length === 0 ? (
        <Text size="sm" c="dimmed">
          No operation is booked for this admission.
        </Text>
      ) : (
        bookings.map((e) => <Entry key={e.booking.id} entry={e} chart={chart} />)
      )}
      {booking && <BookOtDialog admissionId={chart.admissionId} onClose={() => setBooking(false)} />}
    </Stack>
  );
}

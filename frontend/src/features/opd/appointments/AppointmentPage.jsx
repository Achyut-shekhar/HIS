// One appointment (GET /opd/appointments/:id): who, when, with whom, how it
// was booked, the last reminder call, a cancellation or a move, and the visit
// once checked in. The buttons depend on the state and on what the user may
// do:
// - Check in (today's booked appointment; opens the check-in step)
// - Reschedule (a booked one, also one the patient did not come to)
// - Cancel appointment (a booked one; kind and reason)
// - Print slip (a booked or checked-in one)
// A booked appointment whose slot is no longer offered says "To rebook" and
// why. No phone number is shown here (only Reminder calls and search show one).
import { useState } from "react";
import { Alert, Anchor, Button, Card, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { Link, useLocation, useParams } from "react-router";
import { appointmentIdParams } from "@his/shared/contracts/appointments";
import { formatUhid } from "@his/shared/uhid";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { OPD_PERMISSIONS } from "../permissions.js";
import { useAppointment } from "./appointments.queries.js";
import { AppointmentSlip } from "./AppointmentSlip.jsx";
import { CancelDialog } from "./CancelDialog.jsx";
import { AppointmentBadges, timeRange, WhoName } from "./parts.jsx";
import { RescheduleDialog } from "./RescheduleDialog.jsx";
import { appointmentRefusalText, cancelKindWords, listRefusalText, reminderOutcomeWords, sourceWords, TO_REBOOK_EXPLANATION } from "./words.js";

const APPOINTMENTS = Object.freeze({ label: "Appointments", to: "/opd/appointments" });

function Row({ label, children }) {
  if (children === null || children === undefined || children === false) return null;
  return (
    <Table.Tr>
      <Table.Th w={190}>{label}</Table.Th>
      <Table.Td>{children}</Table.Td>
    </Table.Tr>
  );
}

export function AppointmentPage() {
  const { appointmentId } = useParams();
  const { can } = useAuth();
  const location = useLocation();
  const valid = appointmentIdParams.safeParse({ id: appointmentId }).success;
  const query = useAppointment(appointmentId, { enabled: valid });
  const a = query.data;
  const [dialog, setDialog] = useState(null); // "reschedule" | "cancel"
  const { printing, print } = usePrint();
  const header = <PageHeader title={a ? `Appointment ${a.appointmentNo}` : "Appointment"} parents={[APPOINTMENTS]} />;

  if (!valid || !a) {
    return (
      <Stack maw={820}>
        {header}
        {!valid ? (
          <Alert color="red" role="alert">
            This is not a valid appointment address.
          </Alert>
        ) : query.error ? (
          <Alert color="red" role="alert">
            <Group justify="space-between">
              <Text size="sm">{listRefusalText(query.error)}</Text>
              <Button size="xs" onClick={() => query.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }

  const booked = a.status === "BOOKED";
  const mayBook = can(OPD_PERMISSIONS.appointmentBook, { hospitalWide: true });
  const mayCancel = can(OPD_PERMISSIONS.appointmentCancel, { hospitalWide: true });
  const mayCheckIn = can(OPD_PERMISSIONS.appointmentCheckin, { hospitalWide: true }) && can(OPD_PERMISSIONS.visitCreate, { hospitalWide: true });
  const mayOpenVisit = can(OPD_PERMISSIONS.visitRead, { hospitalWide: true });
  const mayOpenPatient = can("patients.patient.read", { hospitalWide: true });
  const justBooked = location.state?.justBooked === true;
  const didNotCome = booked && a.dayState === "DID_NOT_COME";

  return (
    <Stack maw={820}>
      {header}
      <Group justify="space-between" align="flex-start">
        <AppointmentBadges status={a.status} dayState={a.dayState} toRebook={a.toRebook} size="lg" />
        <Group>
          {booked && a.dayState === "TODAY" && mayCheckIn && (
            <Button component={Link} to={`/opd/appointments/${a.id}/check-in`}>
              Check in
            </Button>
          )}
          {booked && mayBook && (
            <Button variant="light" onClick={() => setDialog("reschedule")}>
              Reschedule
            </Button>
          )}
          {booked && mayCancel && (
            <Button variant="light" color="red" onClick={() => setDialog("cancel")}>
              Cancel appointment
            </Button>
          )}
          {a.status !== "CANCELLED" && (
            <Button variant="default" onClick={() => print("appointment")}>
              Print slip
            </Button>
          )}
        </Group>
      </Group>
      {justBooked && (
        <Alert color="green" role="status">
          Appointment {a.appointmentNo} is booked.
        </Alert>
      )}
      {didNotCome && (
        <Alert color="orange" role="status">
          The patient did not come on {formatDay(a.date)}. It cannot be checked in now. If the patient calls, reschedule it.
        </Alert>
      )}
      {a.toRebook && (
        <Alert color="grape" title="To rebook" role="status">
          {TO_REBOOK_EXPLANATION}
        </Alert>
      )}
      <Card withBorder>
        <Table withRowBorders aria-label="Appointment">
          <Table.Tbody>
            <Row label="Date and time">
              {formatDay(a.date)}, {timeRange(a.slotStart, a.slotEnd)}
            </Row>
            <Row label="Doctor">{a.doctor?.fullName}</Row>
            <Row label="Department">{a.department?.name}</Row>
            <Row label={a.patient ? "Patient" : "Caller"}>
              <WhoName patient={a.patient} caller={a.caller} linkPatient={mayOpenPatient} />
              {a.patient && (
                <Text size="sm" c="dimmed">
                  <Text span ff="monospace">
                    {formatUhid(a.patient.uhid)}
                  </Text>
                  {a.patient.ageText ? ` · ${a.patient.ageText}` : ""}
                </Text>
              )}
            </Row>
            <Row label="Booked as">
              {sourceWords(a.source)}
              {a.sourceVisitNo ? `, from visit ${a.sourceVisitNo}` : ""}
            </Row>
            <Row label="Booked">
              {formatInstant(a.createdAt)}
              {a.createdBy?.fullName ? ` by ${a.createdBy.fullName}` : ""}
            </Row>
            <Row label="Last reminder call">
              {a.reminder ? `${reminderOutcomeWords(a.reminder.outcome)}, ${formatInstant(a.reminder.remindedAt)}${a.reminder.remindedBy?.fullName ? ` by ${a.reminder.remindedBy.fullName}` : ""}` : null}
            </Row>
            {a.cancel && (
              <Row label="Cancelled">
                {cancelKindWords(a.cancel.kind)}: {a.cancel.reason}
                <Text size="sm" c="dimmed">
                  {formatInstant(a.cancel.cancelledAt)}
                  {a.cancel.cancelledBy?.fullName ? ` by ${a.cancel.cancelledBy.fullName}` : ""}
                </Text>
              </Row>
            )}
            <Row label="Moved from">
              {a.rescheduledFrom && (
                <Anchor component={Link} to={`/opd/appointments/${a.rescheduledFrom.id}`} ff="monospace">
                  {a.rescheduledFrom.appointmentNo}
                </Anchor>
              )}
            </Row>
            <Row label="Moved to">
              {a.rescheduledTo && (
                <Anchor component={Link} to={`/opd/appointments/${a.rescheduledTo.id}`} ff="monospace">
                  {a.rescheduledTo.appointmentNo}
                </Anchor>
              )}
            </Row>
            <Row label="Visit">
              {a.visit && (
                <Group gap="xs">
                  <Text span ff="monospace">
                    {a.visit.visitNo}
                  </Text>
                  {a.visit.token && <Text span>Token {a.visit.token.no}</Text>}
                  {mayOpenVisit && (
                    <Anchor component={Link} to={`/opd/visits/${a.visit.id}`}>
                      Open the visit
                    </Anchor>
                  )}
                </Group>
              )}
            </Row>
          </Table.Tbody>
        </Table>
      </Card>
      {a.status !== "CANCELLED" && <AppointmentSlip appointment={a} />}
      {printing === "appointment" && (
        <PrintRoot>
          <AppointmentSlip appointment={a} />
        </PrintRoot>
      )}
      {dialog === "reschedule" && <RescheduleDialog appointment={a} onClose={() => setDialog(null)} />}
      {dialog === "cancel" && <CancelDialog appointment={a} onClose={() => setDialog(null)} />}
      {query.error && (
        <Alert color="red" role="alert">
          {appointmentRefusalText(query.error)}
        </Alert>
      )}
    </Stack>
  );
}

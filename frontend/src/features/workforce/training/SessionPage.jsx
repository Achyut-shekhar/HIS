// One training session (/workforce/training/sessions/:sessionId, hr.training.read). What the buttons offer comes from the server's youCan flags:
// Book people (a POST search by name or employee number, with each person's due status for the course), Remove (before the session starts), Record
// attendance (from the start until 7 days after the end; ATTENDED with a pass or no result makes the person's completion), Change the session and Cancel
// session with a reason. A head of department sees only their own department's attendees (attendeesNotShown says how many are left out).
import { useState } from "react";
import { Alert, Button, Card, Group, NativeSelect, Stack, Table, Text, Textarea, Title } from "@mantine/core";
import { useParams } from "react-router";
import { bookAttendeesRequest, cancelSessionRequest, recordAttendanceRequest, sessionIdParams } from "@his/shared/contracts/hr-lifecycle";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { attendanceStateWords, trainingResultWords, workforceRefusalText } from "../words.js";
import { DueBadge, MutationError, PersonFinder, PersonLink, personText, QueryState, SessionBadge, sessionWhen } from "./parts.jsx";
import { ScheduleSessionDialog } from "./ScheduleSessionDialog.jsx";
import { useBookAttendees, useCancelSession, useRecordAttendance, useRemoveAttendees, useTrainingSession } from "./training.queries.js";

const CALENDAR = { label: "Training calendar", to: "/workforce/training" };

function BookPeople({ session }) {
  const book = useBookAttendees();
  const attempt = useAttemptKey();
  const [chosen, setChosen] = useState([]); // [{ id, fullName, employeeNo, dueStatus }]
  const [problem, setProblem] = useState(null);
  const taken = [...session.attendees.map((a) => a.staff.id), ...chosen.map((p) => p.id)];

  function send() {
    if (book.isPending) return;
    const parsed = bookAttendeesRequest.safeParse({ staffIds: chosen.map((p) => p.id) });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Choose the people to book");
      return;
    }
    setProblem(null);
    book.mutate(
      { id: session.id, body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          setChosen([]);
          book.reset();
        },
      },
    );
  }

  return (
    <Card withBorder aria-label="Book people">
      <Stack gap="sm">
        <Title order={4}>Book people</Title>
        <Text size="sm" c="dimmed">
          {session.seatsLeft === 1 ? "1 seat is left." : `${session.seatsLeft} seats are left.`} Only people who are working, and not leaving before the session, can be booked.
        </Text>
        <PersonFinder courseId={session.course.id} taken={taken} onChoose={(p) => setChosen((c) => [...c, p])} />
        {chosen.length > 0 && (
          <Stack gap={4}>
            <Text fw={600} size="sm">
              To book
            </Text>
            {chosen.map((p) => (
              <Group key={p.id} justify="space-between">
                <Text size="sm">{personText(p)}</Text>
                <Button size="xs" variant="subtle" color="gray" aria-label={`Do not book ${p.fullName}`} onClick={() => setChosen((c) => c.filter((x) => x.id !== p.id))}>
                  Do not book
                </Button>
              </Group>
            ))}
          </Stack>
        )}
        {problem && (
          <Alert color="red" role="alert">
            {problem}
          </Alert>
        )}
        <MutationError mutation={book} />
        <Group>
          <Button onClick={send} loading={book.isPending} disabled={chosen.length === 0}>
            Book {chosen.length === 1 ? "1 person" : `${chosen.length} people`}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

function RecordAttendance({ session }) {
  const record = useRecordAttendance();
  const initial = Object.fromEntries(session.attendees.map((a) => [a.staff.id, { attendance: a.attendance === "NOT_MARKED" ? "" : a.attendance, result: a.result ?? "" }]));
  const [rows, setRows] = useState(initial);
  const [problem, setProblem] = useState(null);
  const set = (id, patch) => setRows((r) => ({ ...r, [id]: { ...r[id], ...patch } }));

  function send() {
    if (record.isPending) return;
    const marks = session.attendees
      .filter((a) => rows[a.staff.id]?.attendance)
      .map((a) => ({ staffId: a.staff.id, attendance: rows[a.staff.id].attendance, result: rows[a.staff.id].attendance === "ATTENDED" && rows[a.staff.id].result ? rows[a.staff.id].result : null }));
    const parsed = recordAttendanceRequest.safeParse({ marks });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Mark at least one person");
      return;
    }
    setProblem(null);
    record.mutate({ id: session.id, body: parsed.data });
  }

  return (
    <Card withBorder aria-label="Record attendance">
      <Stack gap="sm">
        <Title order={4}>Record attendance</Title>
        <Text size="sm" c="dimmed">
          Open from the start of the session until 7 days after it ends (until {formatInstant(session.attendanceClosesAt)}). A person marked Attended with a Passed result,
          or no result, gets the course recorded as done. Marking again corrects the mark.
        </Text>
        <Table withTableBorder aria-label="Mark attendance">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Person</Table.Th>
              <Table.Th>Attendance</Table.Th>
              <Table.Th>Result</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {session.attendees.map((a) => (
              <Table.Tr key={a.staff.id}>
                <Table.Td>{personText(a.staff)}</Table.Td>
                <Table.Td>
                  <NativeSelect
                    aria-label={`Attendance of ${a.staff.fullName}`}
                    data={[{ value: "", label: "Not marked" }, { value: "ATTENDED", label: attendanceStateWords("ATTENDED") }, { value: "ABSENT", label: attendanceStateWords("ABSENT") }]}
                    value={rows[a.staff.id]?.attendance ?? ""}
                    onChange={(e) => set(a.staff.id, { attendance: e.currentTarget.value })}
                    disabled={record.isPending}
                  />
                </Table.Td>
                <Table.Td>
                  <NativeSelect
                    aria-label={`Result of ${a.staff.fullName}`}
                    data={[{ value: "", label: "No result" }, { value: "PASSED", label: trainingResultWords("PASSED") }, { value: "FAILED", label: trainingResultWords("FAILED") }]}
                    value={rows[a.staff.id]?.result ?? ""}
                    onChange={(e) => set(a.staff.id, { result: e.currentTarget.value })}
                    disabled={record.isPending || rows[a.staff.id]?.attendance !== "ATTENDED"}
                  />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        {problem && (
          <Alert color="red" role="alert">
            {problem}
          </Alert>
        )}
        <MutationError mutation={record} />
        {record.isSuccess && (
          <Alert color="green" role="status">
            Attendance recorded.
          </Alert>
        )}
        <Group>
          <Button onClick={send} loading={record.isPending}>
            Save attendance
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

function CancelDialog({ session, onClose }) {
  const cancel = useCancelSession();
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(null);
  function confirm() {
    cancel.reset();
    const parsed = cancelSessionRequest.safeParse({ reason });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Write the reason");
      return;
    }
    setProblem(null);
    cancel.mutate({ id: session.id, body: parsed.data }, { onSuccess: onClose });
  }
  return (
    <ConfirmDialog
      opened
      title="Cancel this session?"
      confirmLabel="Cancel session"
      cancelLabel="Keep the session"
      tone="danger"
      pending={cancel.isPending}
      error={problem ?? (cancel.isError ? workforceRefusalText(cancel.error) : null)}
      onConfirm={confirm}
      onCancel={() => !cancel.isPending && onClose()}
    >
      <Stack gap="sm">
        <Text size="sm">The people booked are not told by the system. A cancelled session stays on the calendar, marked Cancelled.</Text>
        <Textarea label="Reason" name="reason" withAsterisk autosize minRows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.currentTarget.value)} disabled={cancel.isPending} />
      </Stack>
    </ConfirmDialog>
  );
}

export function SessionPage() {
  const { sessionId } = useParams();
  const valid = sessionIdParams.safeParse({ id: sessionId }).success;
  const query = useTrainingSession(valid ? sessionId : "");
  const remove = useRemoveAttendees();
  const [cancelling, setCancelling] = useState(false);
  const [editing, setEditing] = useState(false);
  const session = query.data?.session;

  if (!valid) {
    return (
      <Stack maw={900}>
        <PageHeader title="Training session" parents={[CALENDAR]} />
        <Alert color="gray" role="status">
          There is no session at this address. Find it on the training calendar.
        </Alert>
      </Stack>
    );
  }
  if (!session) {
    return (
      <Stack maw={900}>
        <PageHeader title="Training session" parents={[CALENDAR]} />
        <QueryState query={query} what="the session" />
      </Stack>
    );
  }

  const { youCan } = session;
  const mayRemove = youCan.book && session.status === "SCHEDULED";
  return (
    <Stack maw={1000}>
      <PageHeader
        title={session.course.name}
        parents={[CALENDAR]}
        current="Session"
        action={
          <>
            {youCan.edit && (
              <Button variant="default" onClick={() => setEditing(true)}>
                Change the session
              </Button>
            )}
            {youCan.cancel && (
              <Button color="red" variant="light" onClick={() => setCancelling(true)}>
                Cancel session
              </Button>
            )}
          </>
        }
      />
      <Card withBorder>
        <Stack gap={4}>
          <Group gap="xs">
            <SessionBadge status={session.status} />
            <Text>{sessionWhen(session)}</Text>
          </Group>
          <Text size="sm">Place: {session.place}</Text>
          <Text size="sm">Trainer: {session.trainer}</Text>
          <Text size="sm">
            {session.booked} of {session.capacity} seats booked
          </Text>
          {session.status === "CANCELLED" && session.cancelReason && (
            <Alert color="gray" role="status">
              Cancelled. Reason: {session.cancelReason}
            </Alert>
          )}
        </Stack>
      </Card>

      <Card withBorder aria-label="Attendees">
        <Stack gap="sm">
          <Title order={4}>Attendees</Title>
          {session.attendees.length === 0 ? (
            <Text size="sm" c="dimmed" role="status">
              No one is booked yet.
            </Text>
          ) : (
            <Table withTableBorder aria-label="Booked people">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Person</Table.Th>
                  <Table.Th>Designation</Table.Th>
                  <Table.Th>This course</Table.Th>
                  <Table.Th>Attendance</Table.Th>
                  {mayRemove && <Table.Th />}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {session.attendees.map((a) => (
                  <Table.Tr key={a.staff.id}>
                    <Table.Td>
                      <PersonLink staff={a.staff} />
                    </Table.Td>
                    <Table.Td>{a.staff.designation ?? "-"}</Table.Td>
                    <Table.Td>{a.dueStatus ? <DueBadge status={a.dueStatus} /> : "Not mandatory for them"}</Table.Td>
                    <Table.Td>
                      {attendanceStateWords(a.attendance)}
                      {a.result ? `, ${trainingResultWords(a.result).toLowerCase()}` : ""}
                    </Table.Td>
                    {mayRemove && (
                      <Table.Td>
                        <Button
                          size="xs"
                          variant="subtle"
                          color="red"
                          aria-label={`Remove ${a.staff.fullName}`}
                          loading={remove.isPending && remove.variables?.body.staffIds[0] === a.staff.id}
                          onClick={() => remove.mutate({ id: session.id, body: { staffIds: [a.staff.id] } })}
                        >
                          Remove
                        </Button>
                      </Table.Td>
                    )}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
          {session.attendeesNotShown > 0 && (
            <Text size="sm" c="dimmed" role="status">
              {session.attendeesNotShown === 1 ? "1 more person from other departments is booked and is not shown to you." : `${session.attendeesNotShown} more people from other departments are booked and are not shown to you.`}
            </Text>
          )}
          <MutationError mutation={remove} />
        </Stack>
      </Card>

      {youCan.book && session.status === "SCHEDULED" && <BookPeople key={`book-${session.version}`} session={session} />}
      {youCan.mark && session.attendees.length > 0 && <RecordAttendance key={`mark-${session.version}-${session.attendees.map((a) => a.attendance + (a.result ?? "")).join("")}`} session={session} />}
      {cancelling && <CancelDialog session={session} onClose={() => setCancelling(false)} />}
      {editing && <ScheduleSessionDialog opened session={session} onClose={() => setEditing(false)} onDone={() => setEditing(false)} />}
    </Stack>
  );
}

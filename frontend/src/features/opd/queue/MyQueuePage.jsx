// My queue (doctor, GET /opd/queue/mine): today's patients with a token for
// the signed-in doctor, read again every 15 seconds. Waiting in token order
// (with how long each has waited), then the patient with the doctor, then
// those finished today.
//
// Call in (WAITING -> with the doctor) and Finish (-> finished) send the
// visit's version: if it changed on another screen the server refuses (409)
// and the list is read again. Only the visit's own doctor may do either; for
// anyone else the server answers "not found". (Slice 4 will make Finish need
// a signed consultation note.)
//
// Any grant of opd.consult.queue opens this screen (a unit's as well). The
// patient's name links to the visit only for users who may open visits
// (opd.visit.read, hospital-wide); for anyone else it is plain text.
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { PROBLEM } from "@his/shared/problems";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { useAuth } from "../../platform/auth/index.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { QUEUE_POLL_MS, useCallIn, useFinishVisit, useMyQueue } from "../opd.queries.js";
import { OPD_PERMISSIONS } from "../permissions.js";
import { RECORD_OUTCOME_FIRST } from "../outcome/outcome-words.js";
import { CLINICAL_PROBLEM, SEX_SHORT, visitRefusalText, visitTypeWords, waitWords } from "../words.js";

const POLL_SECONDS = QUEUE_POLL_MS / 1000;
/** Refusals after which the list on screen is out of date. */
const READ_AGAIN = new Set([PROBLEM.CONFLICT, PROBLEM.INVALID_STATE, PROBLEM.NOT_FOUND]);

function queueRefusalText(err) {
  if (err?.code === PROBLEM.NOT_FOUND) return "This patient is not in your queue any more. The list has been read again.";
  if (err?.code === PROBLEM.NOTE_NOT_SIGNED) return "Write and sign the consultation note before finishing the visit.";
  if (err?.code === CLINICAL_PROBLEM.OUTCOME_REQUIRED) return RECORD_OUTCOME_FIRST;
  return visitRefusalText(err);
}

function Patient({ visit, mayOpen }) {
  return (
    <Stack gap={0}>
      <Group gap="xs" wrap="wrap">
        {mayOpen ? (
          <Anchor component={Link} to={`/opd/visits/${visit.id}`} fw={600}>
            {visit.patient.fullName}
          </Anchor>
        ) : (
          <Text fw={600}>{visit.patient.fullName}</Text>
        )}
        {visit.vitalsFlagged === true && (
          <Badge color="red" variant="light" size="sm">
            Out of range
          </Badge>
        )}
        {visit.vitalsNoRange === true && (
          <Badge color="gray" variant="outline" size="sm" tt="none">
            No range
          </Badge>
        )}
        {visit.appointment?.slotStart && (
          <Badge color="blue" variant="light" size="sm" tt="none">
            Appointment {visit.appointment.slotStart}
          </Badge>
        )}
        {visit.carriedOver === true && (
          <Badge color="orange" variant="light" size="sm" tt="none">
            Started {formatDay(visit.serviceDate)}
          </Badge>
        )}
      </Group>
      <Text size="sm" c="dimmed">
        <Text span ff="monospace" inherit>
          {formatUhid(visit.patient.uhid)}
        </Text>
        {[visit.patient.ageText, SEX_SHORT[visit.patient.sex]].filter(Boolean).map((t) => ` · ${t}`)}
      </Text>
    </Stack>
  );
}

function Token({ visit }) {
  return (
    <Text fw={800} fz="xl">
      {visit.token?.no}
    </Text>
  );
}

export function MyQueuePage() {
  const { can } = useAuth();
  const mayOpenVisit = can(OPD_PERMISSIONS.visitRead, { hospitalWide: true });
  const mayConsultNote = can("opd.consult.note");
  const queue = useMyQueue();
  const callIn = useCallIn();
  const finish = useFinishVisit();
  const visits = queue.data?.visits ?? [];
  const waiting = visits.filter((v) => v.status === "WAITING");
  const withMe = visits.filter((v) => v.status === "IN_CONSULTATION");
  const finished = visits.filter((v) => v.status === "COMPLETED");
  const busy = callIn.isPending || finish.isPending;
  const failed = callIn.error ?? finish.error;

  const step = (mutation, visit) => {
    callIn.reset();
    finish.reset();
    mutation.mutate(
      { id: visit.id, version: visit.version },
      {
        onError: (err) => {
          if (READ_AGAIN.has(err.code)) queue.refetch();
        },
      },
    );
  };

  return (
    <Stack maw={1100}>
      <PageHeader title="My queue">
        <Text size="sm" c="dimmed">
          {queue.data?.serviceDate ? `Today, ${formatDay(queue.data.serviceDate)}. ` : ""}Patients with a token for you. The list updates every {POLL_SECONDS}{" "}
          seconds.
        </Text>
      </PageHeader>

      {failed && (
        <Alert color="red" role="alert">
          {queueRefusalText(failed)}
        </Alert>
      )}
      {queue.error && !queue.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(queue.error).message}</Text>
            <Button size="xs" onClick={() => queue.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {queue.isPending && !queue.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}

      {queue.data && (
        <>
          <Card withBorder>
            <Stack gap="xs">
              <Title order={3} size="h4">
                With you
              </Title>
              {withMe.length === 0 ? (
                <Text c="dimmed" size="sm">
                  Nobody is with you. Call in the next patient.
                </Text>
              ) : (
                <Table aria-label="With you">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Token</Table.Th>
                      <Table.Th>Patient</Table.Th>
                      <Table.Th>Consultation</Table.Th>
                      <Table.Th>Called in</Table.Th>
                      <Table.Th aria-label="Actions" />
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {withMe.map((v) => (
                      <Table.Tr key={v.id}>
                        <Table.Td>
                          <Token visit={v} />
                        </Table.Td>
                        <Table.Td>
                          <Patient visit={v} mayOpen={mayOpenVisit} />
                        </Table.Td>
                        <Table.Td>
                          {v.service?.name} ({visitTypeWords(v.visitType)})
                        </Table.Td>
                        <Table.Td>{formatInstant(v.times?.calledAt)}</Table.Td>
                        <Table.Td>
                          <Group gap="xs" wrap="nowrap">
                            {mayConsultNote && (
                              <Button component={Link} to={`/opd/visits/${v.id}/consultation`} size="sm" variant="light">
                                Consultation
                              </Button>
                            )}
                            <Button size="sm" onClick={() => step(finish, v)} loading={finish.isPending && finish.variables?.id === v.id} disabled={busy} aria-label={`Finish token ${v.token?.no}`}>
                              Finish
                            </Button>
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Stack>
          </Card>

          <Card withBorder>
            <Stack gap="xs">
              <Title order={3} size="h4">
                Waiting ({waiting.length})
              </Title>
              {waiting.length === 0 ? (
                <Text c="dimmed" size="sm">
                  Nobody is waiting.
                </Text>
              ) : (
                <Table striped aria-label="Waiting">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Token</Table.Th>
                      <Table.Th>Patient</Table.Th>
                      <Table.Th>Consultation</Table.Th>
                      <Table.Th>Waiting for</Table.Th>
                      <Table.Th aria-label="Actions" />
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {waiting.map((v, i) => (
                      <Table.Tr key={v.id}>
                        <Table.Td>
                          <Token visit={v} />
                        </Table.Td>
                        <Table.Td>
                          <Patient visit={v} mayOpen={mayOpenVisit} />
                        </Table.Td>
                        <Table.Td>
                          {v.service?.name} ({visitTypeWords(v.visitType)})
                        </Table.Td>
                        <Table.Td>{waitWords(v.waitingMinutes)}</Table.Td>
                        <Table.Td>
                          <Button
                            size="sm"
                            variant={i === 0 ? "filled" : "default"}
                            onClick={() => step(callIn, v)}
                            loading={callIn.isPending && callIn.variables?.id === v.id}
                            disabled={busy}
                            aria-label={`Call in token ${v.token?.no}`}
                          >
                            Call in
                          </Button>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Stack>
          </Card>

          <Card withBorder>
            <Stack gap="xs">
              <Title order={3} size="h4">
                Finished today ({finished.length})
              </Title>
              {finished.length === 0 ? (
                <Text c="dimmed" size="sm">
                  None yet.
                </Text>
              ) : (
                <Table striped aria-label="Finished today">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Token</Table.Th>
                      <Table.Th>Patient</Table.Th>
                      <Table.Th>Finished</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {finished.map((v) => (
                      <Table.Tr key={v.id}>
                        <Table.Td>{v.token?.no}</Table.Td>
                        <Table.Td>
                          <Patient visit={v} mayOpen={mayOpenVisit} />
                        </Table.Td>
                        <Table.Td>{formatInstant(v.times?.completedAt)}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Stack>
          </Card>
        </>
      )}
    </Stack>
  );
}

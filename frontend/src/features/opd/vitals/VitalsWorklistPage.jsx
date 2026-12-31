// Vitals (OPD nurse, doctor; GET /opd/vitals/worklist): today's visits
// waiting for a doctor or with one, by doctor, in token order, read again
// every 15 seconds. Each row says whether vitals were recorded (and whether
// any value was out of range) and opens Record vitals for the visit.
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { QUEUE_POLL_MS } from "../opd.queries.js";
import { SEX_SHORT, visitStatusWords } from "../words.js";
import { ProvisionalBadge } from "./parts.jsx";
import { useVitalsWorklist } from "./vitals.queries.js";

const POLL_SECONDS = QUEUE_POLL_MS / 1000;

/** Whether vitals were recorded: not yet, recorded, or recorded with a value out of range. */
const VITALS_LOOK = Object.freeze({
  NONE: { color: "gray", variant: "light", words: "Not yet" },
  DONE: { color: "blue", variant: "light", words: "Recorded" },
});

function VitalsState({ vitals }) {
  const recorded = (vitals?.count ?? 0) > 0;
  const out = recorded && vitals?.outOfRange;
  const noRange = recorded && vitals?.noRange === true;
  const look = recorded ? VITALS_LOOK.DONE : VITALS_LOOK.NONE;
  return (
    <Group gap={4} wrap="wrap">
      {out ? (
        <Badge color="red" variant="filled" tt="none">
          Out of range
        </Badge>
      ) : (
        <Badge color={look.color} variant={look.variant} tt="none">
          {look.words}
        </Badge>
      )}
      {noRange && (
        <Badge color="gray" variant="outline" tt="none">
          No range
        </Badge>
      )}
    </Group>
  );
}

function DoctorList({ group }) {
  const name = group.doctor?.fullName ?? "Doctor";
  const sorted = [...(group.visits ?? [])].sort((a, b) => (a.token?.no ?? 0) - (b.token?.no ?? 0));
  return (
    <Card withBorder>
      <Stack gap="xs">
        <Title order={3} size="h4">
          {name}
          {group.department?.name ? (
            <Text span c="dimmed" fw={400} inherit>
              {" "}
              · {group.department.name}
            </Text>
          ) : null}
        </Title>
        <Table striped aria-label={`Patients of ${name}`}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Token</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Vitals</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {sorted.map((v) => {
              const hasVitals = (v.vitals?.count ?? 0) > 0;
              return (
                <Table.Tr key={v.id}>
                  <Table.Td>
                    <Text fw={800} fz="xl">
                      {v.token?.no}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Stack gap={0}>
                      <Anchor component={Link} to={`/opd/visits/${v.id}/vitals`} fw={600}>
                        {v.patient.fullName}
                      </Anchor>
                      <Text size="sm" c="dimmed">
                        <Text span ff="monospace" inherit>
                          {formatUhid(v.patient.uhid)}
                        </Text>
                        {[v.patient.ageText, SEX_SHORT[v.patient.sex]].filter(Boolean).map((t) => ` · ${t}`)}
                      </Text>
                    </Stack>
                  </Table.Td>
                  <Table.Td>{visitStatusWords(v.status)}</Table.Td>
                  <Table.Td>
                    <VitalsState vitals={v.vitals} />
                  </Table.Td>
                  <Table.Td>
                    <Button
                      component={Link}
                      to={`/opd/visits/${v.id}/vitals`}
                      size="sm"
                      variant={hasVitals ? "default" : "filled"}
                      aria-label={`Record vitals for token ${v.token?.no}`}
                    >
                      Record vitals
                    </Button>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Stack>
    </Card>
  );
}

export function VitalsWorklistPage() {
  const list = useVitalsWorklist();
  const groups = list.data?.doctors ?? [];
  return (
    <Stack maw={1100}>
      <PageHeader title="Vitals" action={<ProvisionalBadge rangeSet={list.data?.rangeSet} />}>
        <Text size="sm" c="dimmed">
          {list.data?.serviceDate ? `Today, ${formatDay(list.data.serviceDate)}. ` : ""}Patients waiting for a doctor or with one, by doctor, in token
          order. The list updates every {POLL_SECONDS} seconds.
        </Text>
      </PageHeader>
      {list.error && !list.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(list.error).message}</Text>
            <Button size="xs" onClick={() => list.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {list.isPending && !list.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {list.data && groups.length === 0 && (
        <Text c="dimmed" size="sm">
          Nobody is waiting for a doctor now.
        </Text>
      )}
      {groups.map((g) => (
        <DoctorList key={g.doctor?.staffId ?? "none"} group={g} />
      ))}
    </Stack>
  );
}

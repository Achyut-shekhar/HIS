// The midnight census, a list of days (slice 17, W6; inpatient.census.read): each day's status, version, beds occupied,
// bed-days, charges (only for those who hold a billing permission: the server omits the amount) and charges waiting for
// a price. A day past its deadline with no run is shown in red as "Overdue". Open a day for its lines.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { Link } from "react-router";
import { isDateOnly } from "@his/shared/dates";
import { CENSUS_RUN_STATUS_LABELS } from "@his/shared/contracts/census";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { censusListRefusalText } from "../words.js";
import { useCensusList } from "./census.queries.js";

const STATUS_COLOR = Object.freeze({ SUCCEEDED: "green", RUNNING: "blue", FAILED: "red" });

export function CensusListPage() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const range = { from: isDateOnly(from) ? from : undefined, to: isDateOnly(to) ? to : undefined };
  const query = useCensusList(range);
  const data = query.data;
  const showMoney = Boolean(data?.entries.some((e) => e.totalPaise !== undefined));
  return (
    <Stack maw={1100}>
      <PageHeader title="Census">
        <Text size="sm" c="dimmed">
          Every night at midnight the hospital counts the occupied beds and charges each admitted patient a bed-day for the room class. Open a day to see its lines.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <TextInput label="From" type="date" value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput label="To" type="date" value={to} onChange={(e) => setTo(e.currentTarget.value)} />
        {(from || to) && (
          <Button
            variant="default"
            onClick={() => {
              setFrom("");
              setTo("");
            }}
          >
            Show the last 31 days
          </Button>
        )}
      </Group>
      {query.error && !data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{censusListRefusalText(query.error)}</Text>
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
      {data && data.firstDate === null && (
        <Alert color="yellow" role="status">
          The census is not switched on yet, so no bed-days are charged. IT sets its first date.
        </Alert>
      )}
      {data && (
        <Card withBorder aria-label="Census days">
          <Stack gap="xs">
            <Title order={3} size="h4">
              Days{data.firstDate ? ` from ${formatDay(data.firstDate)}` : ""}
            </Title>
            {data.entries.length === 0 ? (
              <Text size="sm" c="dimmed">
                There are no census days in this range.
              </Text>
            ) : (
              <Table aria-label="Census by day">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Day</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th ta="right">Version</Table.Th>
                    <Table.Th ta="right">Beds occupied</Table.Th>
                    <Table.Th ta="right">Bed-days</Table.Th>
                    {showMoney && <Table.Th ta="right">Charges</Table.Th>}
                    <Table.Th ta="right">Waiting for a price</Table.Th>
                    <Table.Th>Finished</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.entries.map((e) => (
                    <Table.Tr key={e.date}>
                      <Table.Td>
                        {e.status === null ? (
                          <Text fw={600}>{formatDay(e.date)}</Text>
                        ) : (
                          <Anchor component={Link} to={`/inpatient/census/${e.date}`} fw={600} aria-label={`Open the census of ${formatDay(e.date)}`}>
                            {formatDay(e.date)}
                          </Anchor>
                        )}
                      </Table.Td>
                      <Table.Td>
                        {e.status === null ? (
                          <Badge color="red" variant="filled">
                            {e.overdue ? "Overdue: not run" : "Not run"}
                          </Badge>
                        ) : (
                          <Group gap={6}>
                            <Badge color={STATUS_COLOR[e.status] ?? "gray"} variant="light">
                              {CENSUS_RUN_STATUS_LABELS[e.status] ?? "Unknown"}
                            </Badge>
                            {e.overdue && (
                              <Badge color="red" variant="filled">
                                Overdue
                              </Badge>
                            )}
                          </Group>
                        )}
                      </Table.Td>
                      <Table.Td ta="right">{e.version > 0 ? `v${e.version}` : "-"}</Table.Td>
                      <Table.Td ta="right">{e.occupied}</Table.Td>
                      <Table.Td ta="right">{e.bedDays}</Table.Td>
                      {showMoney && (
                        <Table.Td ta="right">
                          <Money paise={e.totalPaise} />
                        </Table.Td>
                      )}
                      <Table.Td ta="right">{e.exceptions}</Table.Td>
                      <Table.Td>{e.finishedAt ? formatInstant(e.finishedAt) : "-"}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </Stack>
        </Card>
      )}
    </Stack>
  );
}

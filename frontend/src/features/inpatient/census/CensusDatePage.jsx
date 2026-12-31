// One day's census (slice 17, W6): the frozen counts per ward, the lines (IP number, patient, UHID, ward, bed, class and
// the charge, or "No tariff: billing will price it"), the version history and Run again (billing head). The charge column
// and money are shown only when the server sent them (a billing permission); the admission desk sees counts and lines
// without amounts. An older version can be opened to compare. Run again always works on the latest version and shows what
// it changed.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { Link, useParams, useSearchParams } from "react-router";
import { isDateOnly } from "@his/shared/dates";
import { CENSUS_RUN_STATUS_LABELS, CENSUS_TRIGGER_LABELS, NO_TARIFF_TEXT } from "@his/shared/contracts/census";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { censusRefusalText } from "../words.js";
import { useCensusDay, useCensusRerun } from "./census.queries.js";
import { RerunDialog } from "./RerunDialog.jsx";

const STATUS_COLOR = Object.freeze({ SUCCEEDED: "green", RUNNING: "blue", FAILED: "red" });
const DATE_PARENTS = Object.freeze([{ label: "Census", to: "/inpatient/census" }]);

function ChangesAlert({ changes, onClose }) {
  return (
    <Alert color="green" role="status" withCloseButton closeButtonLabel="Close" onClose={onClose} title="The census was run again">
      <Text size="sm">
        Unchanged: {changes.carried}. Added: {changes.added}. Removed: {changes.removed}. Changed: {changes.changed}. Charges posted: {changes.chargesPosted}. Charges reversed: {changes.chargesReversed}.
      </Text>
    </Alert>
  );
}

function DayBody({ date, census, onRerunDone }) {
  const [, setSearch] = useSearchParams();
  const [asking, setAsking] = useState(false);
  const rerun = useCensusRerun(date);
  const attempt = useAttemptKey();
  const showMoney = census.totals.chargedPaise !== undefined;
  const latest = census.supersededBy === null;
  const dayText = formatDay(date);
  return (
    <>
      <Card withBorder aria-label="Summary">
        <Stack gap="sm">
          <Group justify="space-between" align="flex-start">
            <Group gap="md">
              <Badge size="lg" color={STATUS_COLOR[census.status] ?? "gray"} variant="light">
                {CENSUS_RUN_STATUS_LABELS[census.status] ?? "Unknown"}
              </Badge>
              <Text fw={600}>Version {census.version}</Text>
              {!latest && (
                <Badge color="orange" variant="light">
                  Replaced by version {census.supersededBy}
                </Badge>
              )}
            </Group>
            {census.youCan.rerun && latest && census.canRerun && (
              <Button onClick={() => setAsking(true)}>Run again</Button>
            )}
          </Group>
          {census.youCan.rerun && latest && !census.canRerun && (
            <Text size="sm" c="dimmed">
              {census.status === "FAILED" ? "The last run of this day failed, so it cannot be run again here. Ask IT." : "This census cannot be run again now: it is running, or the day has not ended, or it is not a day the census covers."}
            </Text>
          )}
          <Group gap="xl">
            <div>
              <Text size="xs" c="dimmed">
                Counted as of
              </Text>
              <Text>{formatInstant(census.asOf)}</Text>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                Started by
              </Text>
              <Text>{CENSUS_TRIGGER_LABELS[census.triggeredBy] ?? "Unknown"}</Text>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                Finished
              </Text>
              <Text>{census.finishedAt ? formatInstant(census.finishedAt) : "-"}</Text>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                Beds occupied
              </Text>
              <Text>{census.totals.occupied}</Text>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                Bed-days
              </Text>
              <Text>{census.totals.bedDays}</Text>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                Waiting for a price
              </Text>
              <Text>{census.totals.exceptions}</Text>
            </div>
            {showMoney && (
              <div>
                <Text size="xs" c="dimmed">
                  Charged
                </Text>
                <Money paise={census.totals.chargedPaise} fw={700} />
              </div>
            )}
          </Group>
          {census.reason && <Text size="sm">Reason for running again: {census.reason}</Text>}
        </Stack>
      </Card>

      <Card withBorder aria-label="Counts by ward">
        <Stack gap="xs">
          <Title order={3} size="h4">
            Counts by ward
          </Title>
          {census.units.length === 0 ? (
            <Text size="sm" c="dimmed">
              There are no wards in this census.
            </Text>
          ) : (
            <Table aria-label="Ward counts">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Ward</Table.Th>
                  <Table.Th ta="right">Occupied</Table.Th>
                  <Table.Th ta="right">Vacant</Table.Th>
                  <Table.Th ta="right">Reserved</Table.Th>
                  <Table.Th ta="right">To clean</Table.Th>
                  <Table.Th ta="right">Cleaning</Table.Th>
                  <Table.Th ta="right">Blocked</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {census.units.map((u) => (
                  <Table.Tr key={u.unitId}>
                    <Table.Td>{u.name}</Table.Td>
                    <Table.Td ta="right">{u.occupied}</Table.Td>
                    <Table.Td ta="right">{u.vacantClean}</Table.Td>
                    <Table.Td ta="right">{u.reserved}</Table.Td>
                    <Table.Td ta="right">{u.toClean}</Table.Td>
                    <Table.Td ta="right">{u.cleaning}</Table.Td>
                    <Table.Td ta="right">{u.blocked}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      </Card>

      <Card withBorder aria-label="Lines">
        <Stack gap="xs">
          <Title order={3} size="h4">
            Patients counted
          </Title>
          {census.lines.length === 0 ? (
            <Text size="sm" c="dimmed">
              No patient was in a bed at midnight.
            </Text>
          ) : (
            <Table aria-label="Census lines">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>IP number</Table.Th>
                  <Table.Th>Patient</Table.Th>
                  <Table.Th>UHID</Table.Th>
                  <Table.Th>Ward</Table.Th>
                  <Table.Th>Bed</Table.Th>
                  <Table.Th>Class</Table.Th>
                  {showMoney && <Table.Th ta="right">Charge</Table.Th>}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {census.lines.map((l) => (
                  <Table.Tr key={l.id}>
                    <Table.Td>
                      <Anchor component={Link} to={`/inpatient/admissions/${l.admissionId}`} aria-label={`Open admission ${l.admissionNo}`}>
                        {l.admissionNo}
                      </Anchor>
                    </Table.Td>
                    <Table.Td>{l.patient.fullName}</Table.Td>
                    <Table.Td>{l.patient.uhid}</Table.Td>
                    <Table.Td>{l.unit.name}</Table.Td>
                    <Table.Td>{l.bed.code}</Table.Td>
                    <Table.Td>{l.className}</Table.Td>
                    {showMoney && (
                      <Table.Td ta="right">
                        {l.charge?.state === "EXCEPTION" ? <Text size="sm" c="orange.8">{NO_TARIFF_TEXT}</Text> : <Money paise={l.charge?.amountPaise} />}
                      </Table.Td>
                    )}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      </Card>

      <Card withBorder aria-label="Versions">
        <Stack gap="xs">
          <Title order={3} size="h4">
            Versions
          </Title>
          <Table aria-label="Version history">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Version</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th>Started</Table.Th>
                <Table.Th>Started by</Table.Th>
                <Table.Th ta="right">Bed-days</Table.Th>
                {showMoney && <Table.Th ta="right">Charges</Table.Th>}
                <Table.Th>Reason</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {census.versions.map((v) => (
                <Table.Tr key={v.version}>
                  <Table.Td>
                    {v.version}
                    {v.supersededBy !== null && <Text span size="xs" c="dimmed"> (replaced by {v.supersededBy})</Text>}
                  </Table.Td>
                  <Table.Td>{CENSUS_RUN_STATUS_LABELS[v.status] ?? "Unknown"}</Table.Td>
                  <Table.Td>{formatInstant(v.startedAt)}</Table.Td>
                  <Table.Td>{CENSUS_TRIGGER_LABELS[v.triggeredBy] ?? "Unknown"}</Table.Td>
                  <Table.Td ta="right">{v.bedDays}</Table.Td>
                  {showMoney && (
                    <Table.Td ta="right">
                      <Money paise={v.totalPaise} />
                    </Table.Td>
                  )}
                  <Table.Td>{v.reason ?? "-"}</Table.Td>
                  <Table.Td>
                    {v.version === census.version ? (
                      <Text size="xs" c="dimmed">
                        Shown
                      </Text>
                    ) : (
                      <Button size="compact-xs" variant="default" onClick={() => setSearch({ version: String(v.version) })} aria-label={`Show version ${v.version}`}>
                        Show
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Stack>
      </Card>

      <RerunDialog
        opened={asking}
        dayText={dayText}
        pending={rerun.isPending}
        error={rerun.isError ? censusRefusalText(rerun.error) : null}
        onCancel={() => {
          setAsking(false);
          rerun.reset();
        }}
        onConfirm={(reason) => {
          const body = { reason };
          rerun.mutate(
            { body, idempotencyKey: attempt.keyFor(body) },
            {
              onSuccess: (answer) => {
                attempt.renew();
                setAsking(false);
                setSearch({});
                onRerunDone(answer.changes);
              },
            },
          );
        }}
      />
    </>
  );
}

export function CensusDatePage() {
  const { date } = useParams();
  const [search] = useSearchParams();
  const [changes, setChanges] = useState(null);
  const valid = isDateOnly(date);
  const rawVersion = search.get("version");
  const version = rawVersion && /^[0-9]{1,6}$/.test(rawVersion) ? Number(rawVersion) : null;
  const query = useCensusDay(date, version, { enabled: valid });
  const census = query.data?.census;
  const title = valid ? `Census of ${formatDay(date)}` : "Census";
  return (
    <Stack maw={1200}>
      <PageHeader title={title} parents={DATE_PARENTS} />
      {!valid && (
        <Alert color="red" role="alert">
          That is not a day. Go back to the census list.
        </Alert>
      )}
      {changes && <ChangesAlert changes={changes} onClose={() => setChanges(null)} />}
      {valid && query.error && !census && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{censusRefusalText(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {valid && query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {census && <DayBody date={date} census={census} onRerunDone={setChanges} />}
    </Stack>
  );
}

// Ward rounds (W9; menu Wards and beds; GET /inpatient/rounds?date=&departmentId=): for a head of department (their
// department) or the medical superintendent (every department), who has not been seen today and who needs a doctor's
// review. A date (today by default; a past day is recomputed as of that day's round-due time) and a department.
// Not-seen patients come first, then those needing review, then by ward and bed. It reads again every 60 seconds.
// No message is sent to anyone: this list is where the flag shows.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, Select, Stack, Table, Text, TextInput } from "@mantine/core";
import { Link } from "react-router";
import { hospitalDate, isDateOnly } from "@his/shared/dates";
import { WARD_REFRESH_SECONDS } from "@his/shared/contracts/ward-care";
import { formatUhid } from "@his/shared/uhid";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useOpdDepartments } from "../../opd/index.js";
import { BandBadge } from "../chart/BandBadge.jsx";
import { MedicationCount } from "../chart/MedicationFlags.jsx";
import { useWardRounds } from "../chart/chart.queries.js";
import { SEX_SHORT, dayWords, wardCareRefusalText } from "../words.js";

export function WardRoundsPage() {
  const today = hospitalDate();
  const [date, setDate] = useState(today);
  const [departmentId, setDepartmentId] = useState(null);
  const departments = useOpdDepartments();
  const validDate = isDateOnly(date);
  const query = useWardRounds({ date: validDate ? date : null, departmentId }, { enabled: validDate });
  const data = query.data;
  const rows = data?.rows ?? [];
  const notSeen = rows.filter((r) => r.notSeenToday).length;
  const needReview = rows.filter((r) => r.needsReview).length;
  const isToday = date === today;
  return (
    <Stack maw={1300}>
      <PageHeader title="Ward rounds">
        <Text size="sm" c="dimmed">
          Who has not been seen by a doctor, and who needs a doctor's review. It updates every {WARD_REFRESH_SECONDS} seconds.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <TextInput
          type="date"
          label="Date"
          value={date}
          max={today}
          error={validDate ? null : "Enter the day as YYYY-MM-DD"}
          onChange={(e) => setDate(e.currentTarget.value)}
        />
        {(departments.data ?? []).length > 1 && (
          <Select
            label="Department"
            placeholder="All my departments"
            clearable
            data={(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))}
            value={departmentId}
            onChange={setDepartmentId}
          />
        )}
      </Group>
      {query.error && !data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{wardCareRefusalText(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {validDate && query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {data && (
        <>
          <Text size="sm" role="status">
            {isToday ? `Round due by ${data.dueTime}.` : `As at the round-due time of ${formatDay(date)} (${data.dueTime}).`} Not seen: {notSeen}. Need a doctor's review: {needReview}.
          </Text>
          {rows.length === 0 ? (
            <Text c="dimmed" role="status">
              No patient was in the ward on this day.
            </Text>
          ) : (
            <Table striped aria-label="Ward rounds">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Ward and bed</Table.Th>
                  <Table.Th>Patient</Table.Th>
                  <Table.Th>Consultant</Table.Th>
                  <Table.Th>Stay</Table.Th>
                  <Table.Th>Last round</Table.Th>
                  <Table.Th>Seen</Table.Th>
                  <Table.Th>Early-warning score</Table.Th>
                  <Table.Th>Missed doses (24 h)</Table.Th>
                  <Table.Th>Rejected by pharmacy</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => (
                  <Table.Tr key={r.admissionId}>
                    <Table.Td>{r.ward || r.bed ? `${r.ward?.name ?? ""}${r.ward && r.bed ? ", " : ""}${r.bed ? `bed ${r.bed.code}` : ""}` : "-"}</Table.Td>
                    <Table.Td>
                      <Anchor component={Link} to={`/inpatient/admissions/${r.admissionId}/chart`} fw={600} aria-label={`Open the chart of ${r.patient.fullName}`}>
                        {r.patient.fullName}
                      </Anchor>
                      <Text size="xs" c="dimmed">
                        {[r.patient.ageText, SEX_SHORT[r.patient.sex]].filter(Boolean).join(" · ")} · {formatUhid(r.patient.uhid)} · {r.admissionNo}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {r.consultant.fullName}
                      <Text size="xs" c="dimmed">
                        {r.department.name}
                      </Text>
                    </Table.Td>
                    <Table.Td>{dayWords(r.daysSinceAdmission)}</Table.Td>
                    <Table.Td>
                      {r.lastRoundAt ? (
                        <>
                          {formatInstant(r.lastRoundAt)}
                          <Text size="xs" c="dimmed">
                            {r.lastRoundBy?.fullName}
                          </Text>
                        </>
                      ) : (
                        "No round note"
                      )}
                    </Table.Td>
                    <Table.Td>
                      {r.notSeenToday ? (
                        <Badge color="orange" variant="light">
                          Not seen today
                        </Badge>
                      ) : r.seenToday ? (
                        <Badge color="green" variant="light">
                          Seen
                        </Badge>
                      ) : (
                        "-"
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4}>
                        <BandBadge band={r.band} />
                        {r.needsReview && (
                          <Badge color="red" variant="filled">
                            Needs review
                          </Badge>
                        )}
                        {!r.band && <Text size="sm">-</Text>}
                      </Group>
                      {r.scoredAt && (
                        <Text size="xs" c="dimmed">
                          {formatInstant(r.scoredAt)}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <MedicationCount n={r.missedDoses24h} kind="missed" />
                    </Table.Td>
                    <Table.Td>
                      <MedicationCount n={r.rejectedByPharmacy} kind="rejected" />
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
          <Text size="xs" c="dimmed">
            Read {formatInstant(data.asOf)}.
          </Text>
        </>
      )}
    </Stack>
  );
}

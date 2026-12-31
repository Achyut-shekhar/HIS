// The ICU board (slice 23, I5; menu Wards and beds > ICU board; GET /inpatient/icu/board?unitId=): one ICU-kind unit's beds with the
// patient, the devices in place with their day number, whether the hourly chart is overdue, the latest early-warning band, the last
// ventilator mode and FiO2 and "No round note today". A unit picker lists the ICU units the user may see. It reads again every minute
// (passively). Links open the chart; the Hourly entry link opens the same chart, on its ICU tab for a nurse in an ICU bed.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, Select, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { BED_STATE_LABELS } from "@his/shared/contracts/inpatient";
import { ICU_BOARD_REFRESH_SECONDS, VENT_MODE_LABELS } from "@his/shared/contracts/icu";
import { formatUhid } from "@his/shared/uhid";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant, formatTime } from "../../../shared/when.js";
import { StaffThisShiftCard } from "../../workforce/index.js";
import { BandBadge } from "../chart/BandBadge.jsx";
import { SEX_SHORT, wardCareRefusalText } from "../words.js";
import { useIcuBoard } from "./icu.queries.js";
import { icuRefusalText, overdueWords } from "./words.js";

const chartPath = (admissionId) => `/inpatient/admissions/${encodeURIComponent(admissionId)}/chart`;
const patientLine = (p) => [p.ageText, SEX_SHORT[p.sex], formatUhid(p.uhid)].filter(Boolean).join(" · ");

function VentText({ vent }) {
  if (!vent) return null;
  const mode = vent.mode ? (VENT_MODE_LABELS[vent.mode] ?? vent.mode) : null;
  const text = [mode, vent.fio2 !== null && vent.fio2 !== undefined ? `FiO2 ${vent.fio2}%` : null].filter(Boolean).join(", ");
  return text ? <Text size="xs">Ventilator: {text}</Text> : null;
}

function BedRow({ bed }) {
  const p = bed.patient;
  if (!p) {
    return (
      <Table.Tr>
        <Table.Td fw={600}>{bed.code}</Table.Td>
        <Table.Td colSpan={6}>
          <Text size="sm" c="dimmed">
            {BED_STATE_LABELS[bed.state] ?? "Unknown"}
          </Text>
        </Table.Td>
      </Table.Tr>
    );
  }
  return (
    <Table.Tr>
      <Table.Td fw={600}>{bed.code}</Table.Td>
      <Table.Td>
        <Text size="sm" fw={500}>
          {p.patient.fullName}
        </Text>
        <Text size="xs" c="dimmed">
          {patientLine(p.patient)}
        </Text>
        <Text size="xs" c="dimmed">
          {p.consultant?.fullName ?? ""}
          {p.department?.name ? ` · ${p.department.name}` : ""}
          {p.daysInUnit !== null && p.daysInUnit !== undefined ? ` · Day ${p.daysInUnit} in the unit` : ""}
        </Text>
      </Table.Td>
      <Table.Td>
        {p.devices.length === 0 ? (
          <Text size="xs" c="dimmed">
            No device
          </Text>
        ) : (
          <Stack gap={2}>
            {p.devices.map((d) => (
              <Text key={d.id} size="xs">
                {d.text}
              </Text>
            ))}
          </Stack>
        )}
      </Table.Td>
      <Table.Td>
        <Stack gap={2}>
          {p.hourly?.overdue ? (
            <Text size="xs" c="red.8" fw={600}>
              {overdueWords(p.hourly.overdueSince)}
            </Text>
          ) : p.hourly?.dueAt ? (
            <Text size="xs">Next due {formatTime(p.hourly.dueAt)}</Text>
          ) : null}
          <Text size="xs" c="dimmed">
            {p.lastEntryAt ? `Last entry ${formatInstant(p.lastEntryAt)}` : "No hourly entry yet"}
          </Text>
        </Stack>
      </Table.Td>
      <Table.Td>
        <Stack gap={2}>
          <Group gap={4}>
            <BandBadge band={p.band} />
            {p.needsReview && (
              <Badge color="orange" variant="light" size="sm" tt="none">
                Needs a doctor's review
              </Badge>
            )}
          </Group>
          <VentText vent={p.lastVent} />
        </Stack>
      </Table.Td>
      <Table.Td>
        {p.notSeenToday && (
          <Badge color="orange" variant="light" size="sm" tt="none">
            No round note today
          </Badge>
        )}
      </Table.Td>
      <Table.Td>
        <Stack gap={2}>
          {p.youCan?.recordEntry && (
            <Anchor component={Link} to={chartPath(p.admissionId)} size="sm" aria-label={`Hourly entry for bed ${bed.code}`}>
              Hourly entry
            </Anchor>
          )}
          {p.youCan?.openChart && (
            <Anchor component={Link} to={chartPath(p.admissionId)} size="sm" aria-label={`Open the chart of bed ${bed.code}`}>
              Chart
            </Anchor>
          )}
        </Stack>
      </Table.Td>
    </Table.Tr>
  );
}

export function IcuBoardPage() {
  const [unitId, setUnitId] = useState(null);
  const query = useIcuBoard(unitId);
  const data = query.data;
  const units = data?.units ?? [];
  const beds = data?.beds ?? [];
  return (
    <Stack maw={1400}>
      <PageHeader title="ICU board">
        <Text size="sm" c="dimmed">
          The beds of an intensive care unit with the devices in place, the hourly chart and the latest score. It updates every {ICU_BOARD_REFRESH_SECONDS} seconds.
        </Text>
      </PageHeader>
      {units.length > 1 && (
        <Select
          label="Unit"
          allowDeselect={false}
          data={units.map((u) => ({ value: u.id, label: u.name }))}
          value={unitId ?? data?.unit?.id ?? null}
          onChange={setUnitId}
          maw={320}
        />
      )}
      {query.error && !data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{icuRefusalText(query.error) ?? wardCareRefusalText(query.error)}</Text>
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
      {data && !data.unit && (
        <Alert color="gray" role="status">
          You have no ICU unit to show. Ask IT if you need one.
        </Alert>
      )}
      {data?.unit && (
        <>
          <StaffThisShiftCard unitId={data.unit.id} />
          <Text size="sm" c="dimmed">
            {data.unit.name} · as of {formatInstant(data.asOf)}
          </Text>
          <Table.ScrollContainer minWidth={900}>
            <Table aria-label="ICU beds" verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Bed</Table.Th>
                  <Table.Th>Patient</Table.Th>
                  <Table.Th>Devices</Table.Th>
                  <Table.Th>Hourly chart</Table.Th>
                  <Table.Th>Score and ventilator</Table.Th>
                  <Table.Th>Round</Table.Th>
                  <Table.Th>Open</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {beds.map((b) => (
                  <BedRow key={b.bedId} bed={b} />
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          {beds.length === 0 && (
            <Text c="dimmed" size="sm">
              This unit has no beds.
            </Text>
          )}
        </>
      )}
    </Stack>
  );
}

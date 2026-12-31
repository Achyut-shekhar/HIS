// Device days and ICU occupancy (slice 23, I8; menu Wards and beds > Device days; GET /inpatient/device-days?month=&scope=&unitId=):
// for a month, each unit's days with the beds occupied, the beds in service, the occupancy and the patients with a ventilator, a
// central line and a urinary catheter at the midnight census; the totals (patient days, device days) and the device utilisation
// ratios (device days divided by patient days). ICU units by default, All units on request. A day without a census says so. The
// month downloads as CSV. No patient name is on this page. Infection rates need infection events, which are not recorded yet.
import { useState } from "react";
import { Alert, Button, Center, Group, Loader, SegmentedControl, Stack, Table, Text, TextInput } from "@mantine/core";
import { hospitalDate } from "@his/shared/dates";
import { NO_CENSUS_TEXT, NO_INFECTION_EVENTS_TEXT, isMonth } from "@his/shared/contracts/icu";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { saveTextFile } from "../../../shared/save-file.js";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { wardCareRefusalText } from "../words.js";
import { useDeviceDays, useDeviceDaysCsv } from "./icu.queries.js";
import { icuRefusalText } from "./words.js";

const SCOPES = Object.freeze([
  { value: "ICU", label: "ICU units" },
  { value: "ALL", label: "All units" },
]);
const dash = (v) => (v === null || v === undefined ? "-" : String(v));
const ratio = (v) => (v === null || v === undefined ? "-" : v.toFixed(2));
const percent = (v) => (v === null || v === undefined ? "-" : `${v}%`);

function UnitTable({ unit, dates }) {
  const byDate = new Map(unit.days.map((d) => [d.date, d]));
  const t = unit.totals;
  return (
    <Stack gap="xs">
      <Text fw={600}>{unit.unit.name}</Text>
      <Table.ScrollContainer minWidth={800}>
        <Table aria-label={`Device days of ${unit.unit.name}`} verticalSpacing={4} striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Date</Table.Th>
              <Table.Th>Occupied</Table.Th>
              <Table.Th>Beds in service</Table.Th>
              <Table.Th>Occupancy</Table.Th>
              <Table.Th>Ventilator</Table.Th>
              <Table.Th>Central line</Table.Th>
              <Table.Th>Urinary catheter</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {dates.map((date) => {
              const d = byDate.get(date);
              if (!d || !d.hasCensus) {
                return (
                  <Table.Tr key={date}>
                    <Table.Td>{formatDay(date)}</Table.Td>
                    <Table.Td colSpan={6}>
                      <Text size="sm" c="dimmed">
                        {NO_CENSUS_TEXT}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                );
              }
              return (
                <Table.Tr key={date}>
                  <Table.Td>{formatDay(date)}</Table.Td>
                  <Table.Td>{dash(d.occupied)}</Table.Td>
                  <Table.Td>{dash(d.bedsInService)}</Table.Td>
                  <Table.Td>{percent(d.occupancyPercent)}</Table.Td>
                  <Table.Td>{dash(d.ventilatorPatients)}</Table.Td>
                  <Table.Td>{dash(d.centralLinePatients)}</Table.Td>
                  <Table.Td>{dash(d.urinaryCatheterPatients)}</Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
          <Table.Tfoot>
            <Table.Tr>
              <Table.Th>Total ({t.daysWithCensus} days with a census)</Table.Th>
              <Table.Th>Patient days {t.patientDays}</Table.Th>
              <Table.Th />
              <Table.Th />
              <Table.Th>Device days {t.ventilatorDays}</Table.Th>
              <Table.Th>Device days {t.centralLineDays}</Table.Th>
              <Table.Th>Device days {t.urinaryCatheterDays}</Table.Th>
            </Table.Tr>
            <Table.Tr>
              <Table.Th>Device days per patient day</Table.Th>
              <Table.Th />
              <Table.Th />
              <Table.Th />
              <Table.Th>{ratio(t.ventilatorRatio)}</Table.Th>
              <Table.Th>{ratio(t.centralLineRatio)}</Table.Th>
              <Table.Th>{ratio(t.urinaryCatheterRatio)}</Table.Th>
            </Table.Tr>
          </Table.Tfoot>
        </Table>
      </Table.ScrollContainer>
    </Stack>
  );
}

export function DeviceDaysPage() {
  const [month, setMonth] = useState(hospitalDate().slice(0, 7));
  const [scope, setScope] = useState("ICU");
  const valid = isMonth(month);
  const query = useDeviceDays({ month, scope }, { enabled: valid });
  const csv = useDeviceDaysCsv();
  const data = query.data;
  const download = () => csv.mutate({ month, scope }, { onSuccess: (text) => saveTextFile(`device-days-${month}-${scope.toLowerCase()}.csv`, text) });
  return (
    <Stack maw={1200}>
      <PageHeader title="Device days and ICU occupancy">
        <Text size="sm" c="dimmed">
          From the midnight census: the beds occupied and the patients with a ventilator, a central line or a urinary catheter on each day of the month.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <TextInput type="month" label="Month" value={month} max={hospitalDate().slice(0, 7)} error={valid ? null : "Enter the month as YYYY-MM"} onChange={(e) => setMonth(e.currentTarget.value)} />
        <SegmentedControl aria-label="Units" data={SCOPES} value={scope} onChange={setScope} />
        <Button variant="default" onClick={download} loading={csv.isPending} disabled={!valid}>
          Download CSV
        </Button>
      </Group>
      {csv.error && (
        <Alert color="red" role="alert">
          {icuRefusalText(csv.error) ?? wardCareRefusalText(csv.error)}
        </Alert>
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
      {valid && query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {data && data.units.length === 0 && (
        <Text c="dimmed" size="sm">
          There is no unit to show.
        </Text>
      )}
      {data && (
        <>
          {data.units.map((u) => (
            <UnitTable key={u.unit.id} unit={u} dates={data.dates} />
          ))}
          <Text size="xs" c="dimmed">
            Generated {formatInstant(data.generatedAt)}. Patients are counted once a day at the midnight census; a ratio is the device days divided by the patient days. {data.infectionEventsRecorded ? "" : NO_INFECTION_EVENTS_TEXT}
          </Text>
        </>
      )}
    </Stack>
  );
}

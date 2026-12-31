// My ward's two medicine lists (slice 20, Inpatient care 5): Medicines due (the due and overdue doses of the ward's
// patients, soonest first) and Missed doses (this shift and the previous one, not yet closed). Each row opens the patient's
// Medicines tab, where the dose is given, held, refused or closed. They read again every 60 seconds. No price is shown.
import { Alert, Anchor, Badge, Button, Card, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { SHIFT_LABELS } from "@his/shared/contracts/medication";
import { formatUhid } from "@his/shared/uhid";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { drugTitle } from "../../opd/index.js";
import { useMedicinesDue, useMissedDoses } from "../chart/medication-charting.queries.js";
import { medDoseWords, medFrequencyLabel, medRouteLabel, slotStateWords } from "../chart/medication-words.js";
import { INPATIENT_PERMISSIONS } from "../permissions.js";
import { medicationRefusalText } from "../words.js";

const chartPath = (admissionId) => `/inpatient/admissions/${admissionId}/chart`;

function PatientCell({ row, canChart }) {
  return (
    <>
      {canChart ? (
        <Anchor component={Link} to={chartPath(row.admissionId)} fw={600} aria-label={`Open the medicines of ${row.patient.fullName}`}>
          {row.patient.fullName}
        </Anchor>
      ) : (
        <Text fw={600}>{row.patient.fullName}</Text>
      )}
      <Text size="xs" c="dimmed">
        {formatUhid(row.patient.uhid)}
        {row.bed ? ` · bed ${row.bed.code}` : ""}
      </Text>
    </>
  );
}

function ListCard({ title, label, query, empty, head, children }) {
  const rows = query.data?.rows ?? [];
  return (
    <Card withBorder aria-label={label}>
      <Stack gap="xs">
        <Title order={3} size="h4">
          {title}
        </Title>
        {query.isPending && !query.error && <Loader size="sm" aria-label={`Reading ${title}`} />}
        {query.error && !query.data && (
          <Alert color="red" role="alert">
            <Group justify="space-between">
              <Text size="sm">{medicationRefusalText(query.error)}</Text>
              <Button size="xs" onClick={() => query.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        )}
        {query.data && rows.length === 0 && (
          <Text size="sm" c="dimmed" role="status">
            {empty}
          </Text>
        )}
        {rows.length > 0 && (
          <Table aria-label={label}>
            <Table.Thead>
              <Table.Tr>{head.map((h) => <Table.Th key={h}>{h}</Table.Th>)}</Table.Tr>
            </Table.Thead>
            <Table.Tbody>{children(rows)}</Table.Tbody>
          </Table>
        )}
        {query.data && (
          <Text size="xs" c="dimmed">
            Read {formatInstant(query.data.asOf)}. It updates every 60 seconds.
          </Text>
        )}
      </Stack>
    </Card>
  );
}

export function MedicinesDue({ unitId }) {
  const { can } = useAuth();
  const canChart = can(INPATIENT_PERMISSIONS.chartRead);
  const query = useMedicinesDue(unitId);
  return (
    <ListCard title="Medicines due" label="Medicines due" query={query} empty="No dose is due or overdue on this ward." head={["Dose time", "Patient", "Medicine", "Dose", "State"]}>
      {(rows) =>
        rows.map((r) => (
          <Table.Tr key={`${r.orderId}-${r.scheduledFor}`}>
            <Table.Td>{formatInstant(r.scheduledFor)}</Table.Td>
            <Table.Td>
              <PatientCell row={r} canChart={canChart} />
            </Table.Td>
            <Table.Td>
              {drugTitle(r.item)}
              {r.item?.highAlert && (
                <Badge ml={6} color="red" variant="filled" size="sm">
                  High alert
                </Badge>
              )}
            </Table.Td>
            <Table.Td>
              {medDoseWords(r.dose, r.doseUnit)}, {medRouteLabel(r.route)}, {medFrequencyLabel(r.frequency).split(" ")[0]}
              {r.instructions && (
                <Text size="xs" c="dimmed">
                  {r.instructions}
                </Text>
              )}
            </Table.Td>
            <Table.Td>
              <Badge color={r.state === "OVERDUE" ? "orange" : "blue"} variant="light" tt="none">
                {slotStateWords(r.state)}
              </Badge>
            </Table.Td>
          </Table.Tr>
        ))
      }
    </ListCard>
  );
}

export function MissedDoses({ unitId }) {
  const { can } = useAuth();
  const canChart = can(INPATIENT_PERMISSIONS.chartRead);
  const query = useMissedDoses(unitId);
  return (
    <ListCard title="Missed doses" label="Missed doses" query={query} empty="No missed dose is waiting to be closed." head={["Dose time", "Patient", "Medicine", "Dose", "Shift"]}>
      {(rows) =>
        rows.map((r) => (
          <Table.Tr key={`${r.orderId}-${r.scheduledFor}`}>
            <Table.Td>{formatInstant(r.scheduledFor)}</Table.Td>
            <Table.Td>
              <PatientCell row={r} canChart={canChart} />
            </Table.Td>
            <Table.Td>{drugTitle(r.item)}</Table.Td>
            <Table.Td>{medDoseWords(r.dose, r.doseUnit)}</Table.Td>
            <Table.Td>
              <Badge color="red" variant="light" tt="none">
                {SHIFT_LABELS[r.shift] ?? r.shift}
              </Badge>
            </Table.Td>
          </Table.Tr>
        ))
      }
    </ListCard>
  );
}

/** Medicines due and Missed doses of one ward, for a nurse who charts medicines. */
export function MedicineLists({ unitId }) {
  return (
    <>
      <MedicinesDue unitId={unitId} />
      <MissedDoses unitId={unitId} />
    </>
  );
}

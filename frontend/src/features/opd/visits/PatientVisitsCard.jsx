// The OPD part of a patient's page (added by the app: app/patient-sections.js):
// - NewVisitAction: the New OPD visit button (front office).
// - PatientVisitsCard: the patient's visits of the last 90 days, newest
//   first, with their status and token; each opens the visit.
import { Alert, Anchor, Button, Card, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { IconStethoscope } from "@tabler/icons-react";
import { VISIT_HISTORY_DAYS } from "@his/shared/contracts/opd";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { fromUhidText } from "../../patients/index.js";
import { usePatientVisits } from "../opd.queries.js";
import { OutcomeSummary } from "../outcome/OutcomeSummary.jsx";
import { useVisitOutcome } from "../outcome/outcome.queries.js";
import { OPD_PERMISSIONS } from "../permissions.js";
import { visitTypeWords } from "../words.js";
import { StatusBadge } from "./parts.jsx";

export function NewVisitAction({ patient }) {
  return (
    <Button component={Link} to={`/patients/${patient.id}/visits/new`} leftSection={<IconStethoscope size={16} aria-hidden="true" />}>
      New OPD visit
    </Button>
  );
}

/** The outcome of the patient's latest finished visit, in words (front office sees less: the server omits the rest). */
function LastOutcome({ visit }) {
  const query = useVisitOutcome(visit.id);
  if (query.isLoading || query.isError || !query.data?.outcome) return null;
  return (
    <Stack gap={2} aria-label="Last outcome">
      <Text size="xs" c="dimmed">
        Outcome of the visit of {formatDay(visit.serviceDate)}
      </Text>
      <OutcomeSummary outcome={query.data.outcome} />
    </Stack>
  );
}

export function PatientVisitsCard({ patient }) {
  const history = usePatientVisits(patient.id);
  const { can } = useAuth();
  const visits = history.data?.visits ?? [];
  const lastFinished = can(OPD_PERMISSIONS.outcomeRead, { hospitalWide: true }) ? visits.find((v) => v.status === "COMPLETED") : null;
  return (
    <Card withBorder>
      <Stack gap="xs">
        <Title order={3} size="h4">
          Visits
        </Title>
        {history.error && (
          <Alert color="red" role="alert">
            <Group justify="space-between">
              <Text size="sm">{describeError(history.error).message}</Text>
              <Button size="xs" onClick={() => history.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        )}
        {history.isPending && !history.error && <Loader size="sm" />}
        {history.isSuccess && visits.length === 0 && (
          <Text c="dimmed" size="sm">
            No OPD visit in the last {VISIT_HISTORY_DAYS} days.
          </Text>
        )}
        {lastFinished && <LastOutcome visit={lastFinished} />}
        {visits.length > 0 && (
          <Table striped aria-label="Visits">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Date</Table.Th>
                <Table.Th>Department</Table.Th>
                <Table.Th>Doctor</Table.Th>
                <Table.Th>Visit type</Table.Th>
                <Table.Th>Token</Table.Th>
                <Table.Th>Status</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {visits.map((v) => (
                <Table.Tr key={v.id}>
                  <Table.Td>
                    <Anchor component={Link} to={`/opd/visits/${v.id}`} aria-label={`Open the visit of ${formatDay(v.serviceDate)} to ${v.doctor?.fullName}`}>
                      {formatDay(v.serviceDate)}
                    </Anchor>
                    {v.fromUhid && (
                      <Text size="xs" c="dimmed">
                        {fromUhidText(v.fromUhid)}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>{v.department?.name}</Table.Td>
                  <Table.Td>{v.doctor?.fullName}</Table.Td>
                  <Table.Td>{visitTypeWords(v.visitType)}</Table.Td>
                  <Table.Td>{v.token ? v.token.no : "-"}</Table.Td>
                  <Table.Td>
                    <StatusBadge status={v.status} dayState={v.dayState} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Card>
  );
}

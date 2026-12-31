// Admission requests (admission desk, GET /inpatient/admission-requests):
// patients a doctor asked to admit, urgent first, then the longest waiting.
// "Waiting" counts from the doctor's request until the desk records Admitted
// or Cancel (on the current process the patient is admitted outside this
// system). Read again every 30 seconds.
import { Alert, Anchor, Badge, Button, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { formatUhid } from "@his/shared/uhid";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { REQUESTS_POLL_MS, useAdmissionRequests } from "../inpatient.queries.js";
import { SEX_SHORT, diagnosisWords, readRefusalText, sourceWords, urgencyWords, waitingWords, wardTypeWords } from "../words.js";

export function AdmissionRequestsPage() {
  const query = useAdmissionRequests();
  const rows = query.data?.requests ?? [];
  return (
    <Stack maw={1200}>
      <PageHeader title="Admission requests">
        <Text size="sm" c="dimmed">
          Patients waiting for a bed, urgent first, then the longest waiting. The list updates every {REQUESTS_POLL_MS / 1000} seconds.
        </Text>
      </PageHeader>
      {query.error && !query.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{readRefusalText(query.error)}</Text>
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
      {query.data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No patient is waiting for admission.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Admission requests">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Urgency</Table.Th>
              <Table.Th>Source</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>UHID</Table.Th>
              <Table.Th>Department</Table.Th>
              <Table.Th>Consultant</Table.Th>
              <Table.Th>Ward type</Table.Th>
              <Table.Th>Provisional diagnosis</Table.Th>
              <Table.Th ta="right">Waiting</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>
                  {r.urgency === "URGENT" ? (
                    <Badge color="red" variant="light">
                      Urgent
                    </Badge>
                  ) : (
                    <Text size="sm">{urgencyWords(r.urgency)}</Text>
                  )}
                </Table.Td>
                <Table.Td>
                  {r.source === "EMERGENCY" ? (
                    <Badge color="red" variant="filled">
                      {sourceWords(r.source)}
                    </Badge>
                  ) : (
                    <Text size="sm">{sourceWords(r.source)}</Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <Anchor component={Link} to={`/inpatient/admission-requests/${r.id}`} fw={600} aria-label={`Open the admission request of ${r.patient.fullName}`}>
                    {r.patient.fullName}
                  </Anchor>
                  <Text size="xs" c="dimmed">
                    {[r.patient.ageText, SEX_SHORT[r.patient.sex]].filter(Boolean).join(" · ")}
                  </Text>
                </Table.Td>
                <Table.Td ff="monospace">{formatUhid(r.patient.uhid)}</Table.Td>
                <Table.Td>{r.department?.name}</Table.Td>
                <Table.Td>{r.consultant?.fullName}</Table.Td>
                <Table.Td>{wardTypeWords(r.wardType)}</Table.Td>
                <Table.Td>{diagnosisWords(r.diagnosis)}</Table.Td>
                <Table.Td ta="right">{waitingWords(r.waitingMinutes)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}

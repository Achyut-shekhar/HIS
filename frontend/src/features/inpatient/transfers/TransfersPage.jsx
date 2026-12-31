// Transfers (admission desk, Admission 7; POST /inpatient/transfers/search): the doctors' requests, urgent first, then
// the longest waiting. Hold a bed opens the bed board in "choose a bed" mode for the requested ward type; a held bed
// stays held (no expiry) until the receiving ward receives the patient, and Release returns the transfer to waiting.
// Read again every 30 seconds.
import { useState } from "react";
import { Alert, Badge, Button, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatUhid } from "@his/shared/uhid";
import { useTransferAction, useTransferList } from "../inpatient.queries.js";
import { SEX_SHORT, admissionRefusalText, readRefusalText, transferStatusWords, urgencyWords, waitingWords, wardTypeWords } from "../words.js";

export function TransfersPage() {
  const query = useTransferList();
  const action = useTransferAction();
  const [releasing, setReleasing] = useState(null);
  const rows = (query.data?.pages ?? []).flatMap((p) => p.entries ?? []);
  return (
    <Stack maw={1300}>
      <PageHeader title="Transfers">
        <Text size="sm" c="dimmed">
          Patients a doctor asked to move to another ward, urgent first, then the longest waiting.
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
          No transfer is waiting.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped aria-label="Transfers">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Urgency</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>From</Table.Th>
              <Table.Th>To</Table.Th>
              <Table.Th>Reason</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th ta="right">Waiting</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((t) => (
              <Table.Tr key={t.id}>
                <Table.Td>
                  {t.urgency === "URGENT" ? (
                    <Badge color="red" variant="light">
                      Urgent
                    </Badge>
                  ) : (
                    urgencyWords(t.urgency)
                  )}
                </Table.Td>
                <Table.Td>
                  <Text fw={600}>{t.patient.fullName}</Text>
                  <Text size="xs" c="dimmed">
                    {[t.patient.ageText, SEX_SHORT[t.patient.sex]].filter(Boolean).join(" · ")} · {formatUhid(t.patient.uhid)} · {t.admissionNo}
                  </Text>
                </Table.Td>
                <Table.Td>{t.fromBed ? `${t.fromBed.unitName}, ${t.fromBed.code}` : "-"}</Table.Td>
                <Table.Td>{t.heldBed ? `${t.heldBed.unitName}, bed ${t.heldBed.code}` : `${wardTypeWords(t.requestedWardType)}${t.requestedUnit ? `, ${t.requestedUnit.name}` : ""}`}</Table.Td>
                <Table.Td>{t.reason}</Table.Td>
                <Table.Td>{transferStatusWords(t.status)}</Table.Td>
                <Table.Td ta="right">{waitingWords(t.waitingMinutes)}</Table.Td>
                <Table.Td ta="right">
                  {t.status === "REQUESTED" ? (
                    <Button component={Link} to={`/inpatient/transfers/${t.id}/choose-bed`} size="xs">
                      Hold a bed
                    </Button>
                  ) : (
                    <Button size="xs" variant="default" onClick={() => setReleasing(t)}>
                      Release
                    </Button>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {query.hasNextPage && (
        <Group>
          <Button variant="default" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
            Show more
          </Button>
        </Group>
      )}
      <ConfirmDialog
        opened={releasing !== null}
        title="Release the held bed?"
        confirmLabel="Release"
        cancelLabel="Keep the bed"
        pending={action.isPending}
        error={action.isError ? admissionRefusalText(action.error) : null}
        onCancel={() => {
          if (action.isPending) return;
          setReleasing(null);
          action.reset();
        }}
        onConfirm={() => action.mutate({ transferId: releasing.id, action: "release", body: { version: releasing.version } }, { onSuccess: () => setReleasing(null) })}
      >
        {releasing && `The bed ${releasing.heldBed?.code ?? ""} is freed and the transfer goes back to waiting.`}
      </ConfirmDialog>
    </Stack>
  );
}

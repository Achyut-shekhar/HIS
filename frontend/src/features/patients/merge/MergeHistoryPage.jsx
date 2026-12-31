// Merge history (/patients/merges, patients.merge.read): every applied merge, newest first: the date, the record that
// stays, the record merged into it, Merged or Reversed, who proposed and who approved. Filter by status. Opens a merge.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { hospitalDate } from "@his/shared/dates";
import { MERGE_STATUSES } from "@his/shared/patient-merge-rules";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { formatDate } from "../format.js";
import { PATIENT_PERMISSIONS } from "../permissions.js";
import { FIND_A_PATIENT } from "../crumbs.js";
import { mergeStatusWords } from "./merge-words.js";
import { useMerges } from "./merge.queries.js";

const STATUS_OPTIONS = [{ value: "", label: "Merged and reversed" }, ...MERGE_STATUSES.map((s) => ({ value: s, label: mergeStatusWords(s) }))];

export function RecordLink({ record }) {
  const { can } = useAuth();
  // Roles without patients.patient.read (the medical superintendent) would land on a refusal page: show the UHID only.
  const mayOpen = can(PATIENT_PERMISSIONS.read, { hospitalWide: true });
  return (
    <div>
      {mayOpen ? (
        <Anchor component={Link} to={`/patients/${record.id}`} ff="monospace" aria-label={`Open the record ${formatUhid(record.uhid)}`}>
          {formatUhid(record.uhid)}
        </Anchor>
      ) : (
        <Text ff="monospace">{formatUhid(record.uhid)}</Text>
      )}
      <Text size="xs" c="dimmed">
        {record.fullName}
      </Text>
    </div>
  );
}

export function MergeStatusBadge({ merge }) {
  return (
    <Badge color={merge.status === "REVERSED" ? "gray" : "green"} variant="light">
      {mergeStatusWords(merge.status)}
    </Badge>
  );
}

export function MergeHistoryPage() {
  const [status, setStatus] = useState("");
  const list = useMerges(status ? { status } : {});
  const merges = list.data?.pages.flatMap((p) => p.merges) ?? [];
  return (
    <Stack maw={1200}>
      <PageHeader title="Merge history" parents={[FIND_A_PATIENT]}>
        <Text size="sm" c="dimmed">
          Every merge of two patient records, newest first.
        </Text>
      </PageHeader>
      <Group>
        <NativeSelect label="Show" name="status" data={STATUS_OPTIONS} value={status} onChange={(e) => setStatus(e.currentTarget.value)} />
      </Group>
      {list.isLoading && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {list.isError && !list.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(list.error).message}</Text>
            <Button size="xs" onClick={() => list.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {list.isSuccess && merges.length === 0 && (
        <Alert color="gray" role="status">
          No merge matches.
        </Alert>
      )}
      {merges.length > 0 && (
        <Table withTableBorder aria-label="Merges">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Date</Table.Th>
              <Table.Th>Record that stays</Table.Th>
              <Table.Th>Record merged into it</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Proposed by</Table.Th>
              <Table.Th>Approved by</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {merges.map((m) => (
              <Table.Tr key={m.id}>
                <Table.Td>{formatDate(hospitalDate(new Date(m.mergedAt)))}</Table.Td>
                <Table.Td>
                  <RecordLink record={m.survivor} />
                </Table.Td>
                <Table.Td>
                  <RecordLink record={m.merged} />
                </Table.Td>
                <Table.Td>
                  <MergeStatusBadge merge={m} />
                  {m.reversalPending && (
                    <Text size="xs" c="dimmed">
                      A reversal is waiting for approval
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>{m.proposedBy.fullName}</Table.Td>
                <Table.Td>{m.approvedBy.fullName}</Table.Td>
                <Table.Td>
                  <Anchor component={Link} to={`/patients/merges/${m.id}`} aria-label={`Open the merge of ${formatUhid(m.merged.uhid)} into ${formatUhid(m.survivor.uhid)}`}>
                    Open
                  </Anchor>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {list.hasNextPage && (
        <Group justify="center">
          <Button variant="default" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
            Show more
          </Button>
        </Group>
      )}
    </Stack>
  );
}

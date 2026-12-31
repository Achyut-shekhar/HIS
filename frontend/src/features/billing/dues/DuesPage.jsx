// Dues (/billing/dues; E8): admissions that ended by LAMA, death, referral or absconding (or a discharge) with money still to settle, the
// longest since the end first. Each row: the IP number, the patient, how the stay ended and when, the days since, the state (Amount due or
// Final bill not made), the final bill, the amount due (blank until the final bill is made), the credit and a link to the inpatient bill.
// The filters are All, Amount due and Final bill not made. Amounts are whole paise through the money helpers.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, SegmentedControl, Stack, Table, Text } from "@mantine/core";
import { ADMISSION_END_KIND_LABELS, DISCHARGE_CREDIT_STATUS_LABELS } from "@his/shared/discharge-rules";
import { DUES_FILTERS, DUES_FILTER_LABELS, DUES_STATE_LABELS } from "@his/shared/contracts/stay-ends";
import { formatUhid } from "@his/shared/uhid";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useDues } from "./dues.queries.js";
import { duesWords } from "./words.js";

const EMPTY = Object.freeze({ ALL: "No stay has ended with dues.", AMOUNT_DUE: "No stay has an amount due.", FINAL_BILL_NOT_MADE: "No stay is waiting for its final bill." });
const STATE_COLOR = Object.freeze({ AMOUNT_DUE: "red", FINAL_BILL_NOT_MADE: "orange" });

export function DuesPage() {
  const [state, setState] = useState("ALL");
  const query = useDues({ state });
  const rows = (query.data?.pages ?? []).flatMap((p) => p.rows ?? []);
  return (
    <Stack maw={1300}>
      <PageHeader title="Dues">
        <Text size="sm" c="dimmed">
          Stays that ended with money still to settle, the longest since the end first. Open the bill to collect or ask for a credit (the final bill is made there if it is not made yet).
        </Text>
      </PageHeader>
      <SegmentedControl aria-label="Dues shown" value={state} onChange={setState} data={DUES_FILTERS.map((f) => ({ value: f, label: DUES_FILTER_LABELS[f] }))} w="fit-content" />
      {query.error && !query.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{duesWords(query.error) ?? describeError(query.error).message}</Text>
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
          {EMPTY[state]}
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Dues">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>IP number</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Stay ended</Table.Th>
              <Table.Th>State</Table.Th>
              <Table.Th>Final bill</Table.Th>
              <Table.Th ta="right">Amount due</Table.Th>
              <Table.Th>Credit</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.admissionId}>
                <Table.Td ff="monospace">{r.ipNo}</Table.Td>
                <Table.Td>
                  {r.patient.fullName}
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(r.patient.uhid)}
                  </Text>
                  {r.payerKind === "PANEL" && (
                    <Badge variant="light" color="gray">
                      Panel
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>
                  {ADMISSION_END_KIND_LABELS[r.endKind]}
                  <Text size="xs" c="dimmed">
                    {formatInstant(r.endedAt)}, {r.daysSinceEnd === 0 ? "today" : `${r.daysSinceEnd} ${r.daysSinceEnd === 1 ? "day" : "days"} ago`}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Badge variant="light" color={STATE_COLOR[r.state] ?? "gray"}>
                    {DUES_STATE_LABELS[r.state]}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  {r.finalBill ? (
                    <Group gap={6}>
                      <Text size="sm" ff="monospace">
                        {r.finalBill.number}
                      </Text>
                      {!r.finalBill.current && (
                        <Badge color="orange" variant="light">
                          Not current
                        </Badge>
                      )}
                    </Group>
                  ) : (
                    "None yet"
                  )}
                </Table.Td>
                <Table.Td ta="right">
                  <Money paise={r.amountDuePaise} empty="Not known yet" fw={600} />
                </Table.Td>
                <Table.Td>{r.credit ? (DISCHARGE_CREDIT_STATUS_LABELS[r.credit.status] ?? r.credit.status) : "-"}</Table.Td>
                <Table.Td>
                  {r.youCan.openBill && (
                    <Anchor component={Link} to={`/billing/inpatient-bills/${r.admissionId}`} aria-label={`Open the bill of ${r.patient.fullName}`}>
                      Open the bill
                    </Anchor>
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
    </Stack>
  );
}

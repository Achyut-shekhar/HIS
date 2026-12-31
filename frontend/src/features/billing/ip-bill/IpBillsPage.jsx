// Inpatient bills (/billing/inpatient-bills): find an admission's bill account by IP number or UHID (a POST: nothing typed is in an address),
// for those in the ward, those whose stay has ended, or all. Each row shows the balance (signed: negative means the patient owes) and
// whether the final bill is current. The list is read again every 30 seconds.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Checkbox, Group, Loader, SegmentedControl, Stack, Table, Text, TextInput } from "@mantine/core";
import { IP_ACCOUNT_STATUS_FILTERS, FINAL_BILL_NOT_CURRENT_LABEL } from "@his/shared/contracts/discharge";
import { formatUhid } from "@his/shared/uhid";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { admissionStatusWords } from "../../inpatient/words.js";
import { IP_ACCOUNTS_POLL_MS, useIpAccountSearch } from "./ip-bill.queries.js";
import { SignedMoney } from "./signed-money.jsx";

const FILTER_WORDS = Object.freeze({ IN_WARD: "In the ward", ENDED: "Stay ended", ALL: "All" });

export function IpBillsPage() {
  const [typed, setTyped] = useState("");
  const [text, setText] = useState("");
  const [searchNo, setSearchNo] = useState(0); // the typed text stays out of the query key
  const [status, setStatus] = useState("IN_WARD");
  const [interimToday, setInterimToday] = useState(false);
  const query = useIpAccountSearch({ text, status, searchNo, interimToday });
  const rows = (query.data?.pages ?? []).flatMap((p) => p.entries ?? []);
  return (
    <Stack maw={1300}>
      <PageHeader title="Inpatient bills">
        <Text size="sm" c="dimmed">
          The bill account of an admitted patient: charges so far, interim and final bills, settlement and the gate pass. The list updates every {IP_ACCOUNTS_POLL_MS / 1000} seconds.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setText(typed.trim());
            setSearchNo((n) => n + 1);
          }}
        >
          <Group align="flex-end" gap="xs">
            <TextInput label="Find by IP number or UHID" name="text" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.currentTarget.value)} w={280} />
            <Button type="submit" variant="default">
              Search
            </Button>
          </Group>
        </form>
        <SegmentedControl aria-label="Show" value={status} onChange={setStatus} data={IP_ACCOUNT_STATUS_FILTERS.map((s) => ({ value: s, label: FILTER_WORDS[s] }))} />
        <Checkbox label="Interim bills made today" checked={interimToday} onChange={(e) => setInterimToday(e.currentTarget.checked)} mb={6} />
      </Group>
      {query.error && !query.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(query.error).message}</Text>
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
          {interimToday ? "No admission has an interim bill made today." : "No admission matches."}
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Inpatient bills">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>IP number</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Bed</Table.Th>
              <Table.Th>Stay</Table.Th>
              <Table.Th>Final bill</Table.Th>
              <Table.Th ta="right">Balance</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.admissionId}>
                <Table.Td ff="monospace">{r.ipNo}</Table.Td>
                <Table.Td>
                  <Anchor component={Link} to={`/billing/inpatient-bills/${r.admissionId}`} fw={600} aria-label={`Open the bill of ${r.patient.fullName}`}>
                    {r.patient.fullName}
                  </Anchor>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(r.patient.uhid)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  {r.bed ? `${r.ward?.name ? `${r.ward.name}, ` : ""}${r.bed.code}` : "-"}
                  <Text size="xs" c="dimmed">
                    {r.payerKind === "PANEL" ? "Panel" : "Cash"}
                  </Text>
                </Table.Td>
                <Table.Td>{admissionStatusWords(r.status)}</Table.Td>
                <Table.Td>
                  {r.finalBill ? (
                    <Group gap={6}>
                      <Text size="sm" ff="monospace">
                        {r.finalBill.number}
                      </Text>
                      {!r.finalBill.current && (
                        <Badge color="orange" variant="light">
                          {FINAL_BILL_NOT_CURRENT_LABEL}
                        </Badge>
                      )}
                    </Group>
                  ) : (
                    "None yet"
                  )}
                </Table.Td>
                <Table.Td ta="right">
                  <SignedMoney paise={r.balancePaise} fw={600} />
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

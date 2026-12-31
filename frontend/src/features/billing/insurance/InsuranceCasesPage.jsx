// Insurance cases (/billing/insurance; Cashless insurance 1 to 6, E5): the claims of patients whose payer is an insurer, a TPA or a government scheme.
// Tabs To act, Waiting for payer, Claims and Outstanding (with their counts), a payer filter, and a search by patient name, UHID or IP number (a POST:
// nothing typed is in an address). Each row: the patient, IP number, payer, status, the flags, the next step and how long the case has waited,
// longest first. The list is read again every 60 seconds.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, Select, Stack, Table, Tabs, Text, TextInput } from "@mantine/core";
import { CASE_FLAG_LABELS, CASE_TAB_LABELS, CASE_TABS } from "@his/shared/insurance-rules";
import { formatUhid } from "@his/shared/uhid";
import { Link } from "react-router";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { CASES_POLL_MS, useCaseSearch } from "./insurance.queries.js";
import { STATUS_COLORS, WARNING_FLAGS, insuranceWords } from "./words.js";

const EMPTY = Object.freeze({
  TO_ACT: "Nothing waits for the desk.",
  WAITING: "No claim is waiting for a payer.",
  CLAIMS: "No claim is waiting to be submitted.",
  OUTSTANDING: "No claim has money outstanding.",
});

export function InsuranceCasesPage() {
  const [tab, setTab] = useState("TO_ACT");
  const [payerId, setPayerId] = useState(null);
  const [typed, setTyped] = useState("");
  const [text, setText] = useState("");
  const [searchNo, setSearchNo] = useState(0); // the typed text stays out of the query key
  const query = useCaseSearch({ text, tab, payerId, searchNo });
  const pages = query.data?.pages ?? [];
  const rows = pages.flatMap((p) => p.rows ?? []);
  const first = pages[0];
  const counts = first?.counts;
  return (
    <Stack maw={1300}>
      <PageHeader title="Insurance cases">
        <Text size="sm" c="dimmed">
          Cashless claims from the eligibility check to the last payment, longest waiting first. The list updates every {CASES_POLL_MS / 1000} seconds.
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
            <TextInput label="Find by patient name, UHID or IP number" name="text" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.currentTarget.value)} w={320} />
            <Button type="submit" variant="default">
              Search
            </Button>
          </Group>
        </form>
        <Select
          label="Payer"
          placeholder="All payers"
          clearable
          value={payerId}
          onChange={setPayerId}
          data={(first?.payers ?? []).map((p) => ({ value: p.id, label: p.name }))}
          w={240}
          nothingFoundMessage="No payer"
        />
      </Group>
      <Tabs value={tab} onChange={setTab} keepMounted={false}>
        <Tabs.List aria-label="Insurance cases shown">
          {CASE_TABS.map((t) => (
            <Tabs.Tab key={t} value={t}>
              {CASE_TAB_LABELS[t]}
              {counts ? ` (${counts[t]})` : ""}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs>
      {query.error && !query.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{insuranceWords(query.error)}</Text>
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
          {text || payerId ? "No claim matches." : EMPTY[tab]}
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Insurance cases">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Patient</Table.Th>
              <Table.Th>IP number</Table.Th>
              <Table.Th>Payer</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Next step</Table.Th>
              <Table.Th>Waited</Table.Th>
              <Table.Th ta="right">Outstanding</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.id} data-case={r.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/billing/insurance/${r.id}`} fw={600} aria-label={`Open the claim of ${r.patient.fullName}`}>
                    {r.patient.fullName}
                  </Anchor>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(r.patient.uhid)}
                  </Text>
                </Table.Td>
                <Table.Td ff="monospace">{r.ipNo}</Table.Td>
                <Table.Td>{r.payer.name}</Table.Td>
                <Table.Td>
                  <Badge variant="light" color={STATUS_COLORS[r.status] ?? "gray"}>
                    {r.statusText}
                  </Badge>
                  <Group gap={4} mt={4}>
                    {r.flags.map((f) => (
                      <Badge key={f} size="xs" variant="light" color={WARNING_FLAGS.includes(f) ? "orange" : "gray"}>
                        {CASE_FLAG_LABELS[f] ?? f}
                      </Badge>
                    ))}
                  </Group>
                </Table.Td>
                <Table.Td>{r.nextStep.text}</Table.Td>
                <Table.Td>{r.waitedText}</Table.Td>
                <Table.Td ta="right">
                  <Money paise={r.outstandingPaise} />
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

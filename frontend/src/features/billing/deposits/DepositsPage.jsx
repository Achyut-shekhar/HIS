// Deposits (/billing/deposits): the live admissions with deposits or charges, for the billing executive, the billing
// head and the cashier. Each row: the IP number, the patient, the bed, the deposit status, what was deposited, the
// charges so far, the balance and **Low** when the balance is under the bed class's threshold (cash admissions only;
// panel and emergency admissions are listed with their status and are never Low). Low ones come first. The list is
// read again every 30 seconds. Find an admission by IP number or UHID (a POST: nothing typed is in an address), or
// show only the Low ones. Take deposit (cashier) opens the deposit in the cashier's own session; the receipt opens.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, Stack, Switch, Table, Text, TextInput } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { Link, useNavigate } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { DEPOSITS_POLL_MS, useDepositSearch } from "../deposits.queries.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { SignedMoney } from "../ip-bill/signed-money.jsx";
import { depositStatusLine } from "../words.js";
import { TakeDepositDialog } from "./TakeDepositDialog.jsx";

// Colours by status (theme.test.js reads the colour names from a const map in each file).
const STATUS_COLOR = Object.freeze({ MET: "green", SHORT: "red", NOT_NEEDED_EMERGENCY: "gray", NOT_NEEDED_PANEL: "gray", WAIVED: "green", WAIVER_PENDING: "orange" });
const LIVE = new Set(["STARTED", "ALLOTTED", "IN_WARD"]);

export function DepositsPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const mayTake = can(BILLING_PERMISSIONS.depositCollect, { hospitalWide: true });
  const mayOpenBill = can(BILLING_PERMISSIONS.ipBillRead, { hospitalWide: true });
  const [typed, setTyped] = useState("");
  const [text, setText] = useState("");
  const [searchNo, setSearchNo] = useState(0); // the typed text stays out of the query key
  const [lowOnly, setLowOnly] = useState(false);
  const [taking, setTaking] = useState(null);
  const query = useDepositSearch({ text, lowOnly, searchNo });
  const rows = (query.data?.pages ?? []).flatMap((p) => p.entries ?? []);
  const rowOfDialog = taking ? (rows.find((r) => r.admissionId === taking.admissionId) ?? taking) : null;
  return (
    <Stack maw={1300}>
      <PageHeader title="Deposits">
        <Text size="sm" c="dimmed">
          Admitted patients with deposits or charges, those with a low balance first. The list updates every {DEPOSITS_POLL_MS / 1000} seconds.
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
        <Switch label="Low balance only" checked={lowOnly} onChange={(e) => setLowOnly(e.currentTarget.checked)} mb={6} />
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
          {lowOnly ? "No admission has a low balance." : "No admission matches."}
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Deposits">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>IP number</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Bed</Table.Th>
              <Table.Th>Deposit</Table.Th>
              <Table.Th ta="right">Deposited</Table.Th>
              <Table.Th ta="right">Charges</Table.Th>
              <Table.Th ta="right">Balance</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.admissionId} data-low={r.isLow ? "true" : undefined}>
                <Table.Td ff="monospace">{r.admissionNo}</Table.Td>
                <Table.Td>
                  <Anchor component={Link} to={`/billing/deposits/${r.admissionId}`} fw={600} aria-label={`Open the deposits of ${r.patient.fullName}`}>
                    {r.patient.fullName}
                  </Anchor>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(r.patient.uhid)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  {r.bed ? `${r.bed.unitName}, ${r.bed.code}` : "No bed yet"}
                  <Text size="xs" c="dimmed">
                    {r.className}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Badge variant="light" color={STATUS_COLOR[r.depositStatus] ?? "gray"}>
                    {depositStatusLine(r.depositStatus)}
                  </Badge>
                </Table.Td>
                <Table.Td ta="right">
                  <Money paise={r.depositsPaise} />
                </Table.Td>
                <Table.Td ta="right">
                  <SignedMoney paise={r.netChargesPaise} />
                </Table.Td>
                <Table.Td ta="right">
                  <SignedMoney paise={r.balancePaise} fw={600} />
                  {r.isLow && (
                    <Group gap={4} justify="flex-end">
                      <Badge color="red" variant="filled">
                        Low
                      </Badge>
                      <Text size="xs" c="dimmed">
                        under <Money paise={r.lowBalancePaise} />
                      </Text>
                    </Group>
                  )}
                </Table.Td>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    {mayTake && LIVE.has(r.status) && (
                      <Button size="xs" onClick={() => setTaking(r)} aria-label={`Take a deposit for ${r.patient.fullName}`}>
                        Take deposit
                      </Button>
                    )}
                    {mayOpenBill && (
                      <Button size="xs" variant="default" component={Link} to={`/billing/inpatient-bills/${r.admissionId}`} aria-label={`Open the inpatient bill of ${r.patient.fullName}`}>
                        Bill
                      </Button>
                    )}
                  </Group>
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
      {rowOfDialog && (
        <TakeDepositDialog
          key={rowOfDialog.admissionId}
          admission={rowOfDialog}
          onClose={() => setTaking(null)}
          onTaken={({ receipt }) => {
            setTaking(null);
            navigate(`/billing/deposits/receipts/${receipt.id}`, { state: { justCollected: true, forDeposit: true } });
          }}
          onStale={() => query.refetch()}
        />
      )}
    </Stack>
  );
}

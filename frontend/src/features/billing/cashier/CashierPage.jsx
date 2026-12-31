// Cashier (/billing/cashier): the cashier's counter for OPD fees.
//
// - No open session: Open your session (counter name, opening cash).
// - Open: my session (counter, since when, the totals taken by mode, the cash
//   expected in the drawer), Close session, and Fees due: today's cash visits
//   with a fee not yet paid, oldest first, read again every 15 seconds, with
//   a filter by name or UHID (in the page: nothing typed goes to the
//   server). Collect opens the payment; once taken, the receipt opens.
// - Open, but from an earlier day: a session belongs to one hospital day, and
//   the server refuses payments in an older one (409 session_stale). The page
//   says so, puts Close session first, and Collect is off. "Today" is the
//   server's (the fees-due answer's serviceDate), else this computer's
//   hospital date (shared/dates.js) until that answer arrives.
// - Just after closing: what was closed (expected, counted, difference),
//   and the form to open a new session.
import { useState } from "react";
import { Alert, Button, Card, Center, Group, Loader, SimpleGrid, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { hospitalDate, isDateOnly } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { useNavigate } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant, formatTime } from "../../../shared/when.js";
import { useCurrentSession, useDues, useMedicineDues, useOrderDues, DUES_POLL_MS } from "../payments.queries.js";
import { PAYMENT_MODE_WORDS } from "../words.js";
import { cashRefundsPaid, differencePaise, differenceWords, filterDues, modeTotals } from "./cashier-money.js";
import { CloseSessionDialog, expectedCash } from "./CloseSessionDialog.jsx";
import { CollectDialog } from "./CollectDialog.jsx";
import { CollectMedicinesDialog } from "./CollectMedicinesDialog.jsx";
import { CollectOrdersDialog } from "./CollectOrdersDialog.jsx";
import { MedicinesDue } from "./MedicinesDue.jsx";
import { OrdersDue, orderDueRows } from "./OrdersDue.jsx";
import { OpenSessionForm } from "./OpenSessionForm.jsx";
import { RefundsToPay } from "./RefundsToPay.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { BILLING_PERMISSIONS } from "../permissions.js";

const POLL_SECONDS = DUES_POLL_MS / 1000;

function LoadFailed({ error, onRetry }) {
  return (
    <Alert color="red" role="alert">
      <Group justify="space-between">
        <Text size="sm">{describeError(error).message}</Text>
        <Button size="xs" onClick={onRetry}>
          Try again
        </Button>
      </Group>
    </Alert>
  );
}

/** Whether `session` was opened on a hospital date before `today`: no payment can be taken in it. */
function isStale(session, today) {
  return Boolean(session) && isDateOnly(session.businessDate) && isDateOnly(today) && session.businessDate < today;
}

function StaleSession({ session, onClose }) {
  return (
    <Alert color="orange" title={`This session is from ${formatDay(session.businessDate)}`} role="alert">
      <Stack gap="xs">
        <Text size="sm">
          A session belongs to one day: no fee can be collected in it today. Close it now (count the cash in the drawer), then open a new session
          for today.
        </Text>
        <Group>
          <Button color="red" onClick={onClose}>
            Close session
          </Button>
        </Group>
      </Stack>
    </Alert>
  );
}

function SessionCard({ session, stale, onClose }) {
  return (
    <Card withBorder>
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start">
          <div>
            <Title order={3} size="h4">
              Session open: {session.counterName}
            </Title>
            <Text size="sm" c="dimmed">
              Since {formatInstant(session.openedAt)}. Business date {formatDay(session.businessDate)}.
            </Text>
          </div>
          {!stale && (
            <Button variant="default" color="red" onClick={onClose}>
              Close session
            </Button>
          )}
        </Group>
        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm" aria-label="Taken in this session">
          {modeTotals(session).map((t) => (
            <div key={t.mode}>
              <Text size="xs" c="dimmed">
                {PAYMENT_MODE_WORDS[t.mode]} ({t.count})
              </Text>
              <Money paise={t.amountPaise} fw={600} />
            </div>
          ))}
          {cashRefundsPaid(session) > 0 && (
            <div>
              <Text size="xs" c="dimmed">
                Cash refunds paid out
              </Text>
              <Money paise={cashRefundsPaid(session)} fw={600} />
            </div>
          )}
          <div>
            <Text size="xs" c="dimmed">
              Expected cash in the drawer
            </Text>
            <Money paise={expectedCash(session)} fw={700} />
          </div>
        </SimpleGrid>
      </Stack>
    </Card>
  );
}

function ClosedSummary({ session }) {
  const counted = session.countedCashPaise;
  const expected = session.expectedCashPaise;
  const diff = Number.isSafeInteger(counted) && Number.isSafeInteger(expected) ? differencePaise(counted, expected) : null;
  return (
    <Alert color="green" title={`Session closed: ${session.counterName}`} role="status">
      <Stack gap={4}>
        <Text size="sm">
          Expected cash <Money paise={expected} />, counted <Money paise={counted} />.
          {diff !== null && ` ${differenceWords(diff)}.`}
        </Text>
        {session.differenceReason && <Text size="sm">Reason given: {session.differenceReason}</Text>}
      </Stack>
    </Alert>
  );
}

function FeesDue({ session, stale, onCollect }) {
  const dues = useDues({ enabled: Boolean(session) });
  const [filter, setFilter] = useState("");
  const rows = dues.data?.dues ?? [];
  const shown = filterDues(rows, filter);
  return (
    <Card withBorder>
      <Stack gap="sm">
        <Group justify="space-between" align="flex-end">
          <div>
            <Title order={3} size="h4">
              Fees due ({rows.length})
            </Title>
            <Text size="sm" c="dimmed">
              Today&apos;s cash visits with the consultation fee not yet paid, oldest first. The list updates every {POLL_SECONDS} seconds.
            </Text>
          </div>
          <TextInput
            label="Filter by name or UHID"
            name="filter"
            autoComplete="off"
            spellCheck={false}
            value={filter}
            onChange={(e) => {
              const { value } = e.currentTarget;
              setFilter(value);
            }}
            w={280}
          />
        </Group>
        {dues.error && !dues.data && <LoadFailed error={dues.error} onRetry={() => dues.refetch()} />}
        {dues.isPending && !dues.error && <Loader size="sm" />}
        {dues.data && rows.length === 0 && (
          <Text c="dimmed" role="status">
            No fee is due now.
          </Text>
        )}
        {rows.length > 0 && shown.length === 0 && (
          <Text c="dimmed" role="status">
            No fee due matches the filter.
          </Text>
        )}
        {shown.length > 0 && (
          <Table striped highlightOnHover aria-label="Fees due">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Time</Table.Th>
                <Table.Th>Patient</Table.Th>
                <Table.Th>Doctor</Table.Th>
                <Table.Th>Consultation</Table.Th>
                <Table.Th ta="right">Amount due</Table.Th>
                <Table.Th aria-label="Actions" />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {shown.map((d) => (
                <Table.Tr key={d.visitId}>
                  <Table.Td>{formatTime(d.createdAt)}</Table.Td>
                  <Table.Td>
                    <Group gap={6}>
                      <Text fw={600} size="sm">
                        {d.patient.fullName}
                      </Text>
                    </Group>
                    <Text size="xs" c="dimmed" ff="monospace">
                      {formatUhid(d.patient.uhid)}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{d.doctor?.fullName ?? ""}</Text>
                    <Text size="xs" c="dimmed">
                      {d.department?.name}
                    </Text>
                  </Table.Td>
                  <Table.Td>{d.service?.name}</Table.Td>
                  <Table.Td ta="right">
                    <Money paise={d.payablePaise ?? d.amountPaise} fw={600} />
                    {d.discount?.status === "APPROVED" && (
                      <Text size="xs" c="dimmed">
                        discount <Money paise={d.discount.amountPaise} /> off <Money paise={d.amountPaise} />
                      </Text>
                    )}
                    {d.discount?.status === "PENDING" && (
                      <Text size="xs" c="orange.8">
                        Discount awaiting approval
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Button
                      size="sm"
                      onClick={() => onCollect(d)}
                      disabled={stale || d.discount?.status === "PENDING"}
                      aria-label={`Collect from ${d.patient.fullName}`}
                    >
                      Collect
                    </Button>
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

export function CashierPage() {
  const navigate = useNavigate();
  const current = useCurrentSession();
  const [collecting, setCollecting] = useState(null);
  // The Orders due row being collected, as it was when opened; the live row replaces it as the list is read again
  // (the dialog must outlive the row: a payment empties it before the receipt opens).
  const [collectingOrders, setCollectingOrders] = useState(null);
  // The Medicines due row being collected, as it was when opened (live row replaces it as the list is read again).
  const [collectingMedicines, setCollectingMedicines] = useState(null);
  const [notice, setNotice] = useState(null);
  const [closing, setClosing] = useState(false);
  const [closed, setClosed] = useState(null);
  const { can } = useAuth();
  const mayReadRefunds = can(BILLING_PERMISSIONS.refundRead, { hospitalWide: true });
  const session = current.data ?? null;
  const dues = useDues({ enabled: Boolean(session) });
  const orderDues = useOrderDues({ enabled: Boolean(session) });
  const medicineDues = useMedicineDues({ enabled: Boolean(session) });
  const medicineRow = collectingMedicines
    ? ((medicineDues.data?.dues ?? []).find((r) => r.dispenseId === collectingMedicines.dispenseId) ?? collectingMedicines)
    : null;
  const orderRow = collectingOrders ? (orderDueRows(orderDues).find((r) => r.visitId === collectingOrders.visitId) ?? collectingOrders) : null;
  const serverToday = dues.data?.serviceDate;
  const stale = isStale(session, isDateOnly(serverToday) ? serverToday : hospitalDate());

  return (
    <Stack maw={1200}>
      <PageHeader title="Cashier">
        <Text size="sm" c="dimmed">
          Collect OPD consultation fees and payments for tests, procedures and medicines in your own session; the receipt and the token print from the receipt.
        </Text>
      </PageHeader>
      {current.error && !current.data && <LoadFailed error={current.error} onRetry={() => current.refetch()} />}
      {current.isPending && !current.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {closed && !session && <ClosedSummary session={closed} />}
      {current.isSuccess && !session && (
        <OpenSessionForm
          onStale={() => {
            setClosed(null);
            current.refetch();
          }}
        />
      )}
      {session && (
        <>
          {stale && <StaleSession session={session} onClose={() => setClosing(true)} />}
          <SessionCard session={session} stale={stale} onClose={() => setClosing(true)} />
          <FeesDue session={session} stale={stale} onCollect={setCollecting} />
          {notice && (
            <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
              {notice}
            </Alert>
          )}
          <OrdersDue onCollect={(row) => setCollectingOrders(row)} collectDisabled={stale} />
          <MedicinesDue onCollect={(row) => setCollectingMedicines(row)} collectDisabled={stale} />
          {mayReadRefunds && <RefundsToPay session={session} stale={stale} />}
        </>
      )}
      {session && collecting && (
        <CollectDialog
          key={collecting.visitId}
          due={collecting}
          onClose={() => setCollecting(null)}
          onCollected={({ receipt }) => {
            setCollecting(null);
            // A fee a discount took to nothing has no receipt: the token is issued and the list is read again.
            if (receipt?.id) navigate(`/billing/cashier/receipts/${receipt.id}`, { state: { justCollected: true } });
            else setNotice("Nothing to pay: the fee was covered by a discount, and the token has been issued.");
          }}
          onStale={() => {
            dues.refetch();
            current.refetch();
          }}
        />
      )}
      {session && orderRow && (
        <CollectOrdersDialog
          key={orderRow.visitId}
          row={orderRow}
          onClose={() => setCollectingOrders(null)}
          onCollected={({ receipt }) => {
            setCollectingOrders(null);
            if (receipt?.id) navigate(`/billing/cashier/receipts/${receipt.id}`, { state: { justCollected: true, forOrders: true } });
            else setNotice("Nothing to pay: the discount covered these tests and procedures. They are marked as paid.");
          }}
          onStale={() => {
            orderDues.refetch();
            current.refetch();
          }}
        />
      )}
      {session && medicineRow && (
        <CollectMedicinesDialog
          key={medicineRow.dispenseId}
          row={medicineRow}
          onClose={() => setCollectingMedicines(null)}
          onCollected={({ receipt }) => {
            setCollectingMedicines(null);
            navigate(`/billing/cashier/receipts/${receipt.id}`, { state: { justCollected: true, forMedicines: true } });
          }}
          onStale={() => {
            medicineDues.refetch();
            current.refetch();
          }}
        />
      )}
      {session && closing && (
        <CloseSessionDialog
          session={session}
          onClose={() => setClosing(false)}
          onClosed={(done) => {
            setClosing(false);
            setClosed(done);
          }}
          onStale={() => current.refetch()}
        />
      )}
    </Stack>
  );
}

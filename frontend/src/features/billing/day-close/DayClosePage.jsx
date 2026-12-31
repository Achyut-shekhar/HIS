// Day close (/billing/day-close), for the billing head (billing.day_close).
//
// Pick an earlier business date. The preview shows its cashier sessions (each
// must be closed), the receipts and refunds by mode, the expected and counted
// cash, and takes the card and UPI settlement totals from the terminals. Any
// difference needs a reason. Close day freezes the record; Download for
// accounts gives the day's receipts and refunds as a CSV file. Below, the
// days already closed (open one to see its frozen record).
import { useRef, useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Textarea, TextInput, Title } from "@mantine/core";
import { addDays, hospitalDate, isDateOnly } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { Money, formatRupees } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { saveTextFile } from "../../../shared/save-file.js";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { readRupees } from "../cashier/cashier-money.js";
import { useCloseDay, useDayCloseExport, useDayCloses, useDayClosePreview } from "../day-close.queries.js";
import { dayCloseRefusalText, PAYMENT_MODE_WORDS, sessionStatusWords } from "../words.js";
import { byMode, dayDifferences, netOf } from "./day-close-math.js";

// Badge colours (theme.test.js reads literals from a const map in the file).
const SESSION_COLOUR = { OPEN: "orange", CLOSED: "green" };
const REASON_MIN = 3; // as the server: 3 to 500 characters
const REASON_MAX = 500;

const yesterday = () => addDays(hospitalDate(), -1);

export function DayClosePage() {
  const [date, setDate] = useState(yesterday);
  const today = hospitalDate();
  const valid = isDateOnly(date) && date < today;
  return (
    <Stack maw={1100}>
      <PageHeader title="Day close">
        <Text size="sm" c="dimmed">
          Close an earlier business day once every cashier session of that day is closed. Check the day's figures, enter what the card and UPI terminals settled, and give a
          reason for any difference. A closed day cannot be changed.
        </Text>
      </PageHeader>
      <TextInput
        type="date"
        label="Business date"
        name="businessDate"
        w={220}
        max={yesterday()}
        value={date}
        error={isDateOnly(date) ? (date < today ? null : "Choose a day before today") : "Choose a date"}
        onChange={(e) => setDate(e.currentTarget.value)}
      />
      {valid && <DayPreview key={date} date={date} />}
      <ClosedDays onOpen={setDate} />
    </Stack>
  );
}

/** One date: the frozen record when it is closed, otherwise the preview with the form. */
function DayPreview({ date }) {
  const query = useDayClosePreview(date);
  if (query.isPending) {
    return (
      <Center mt="md">
        <Loader />
      </Center>
    );
  }
  if (query.error) {
    return (
      <Alert color="red" role="alert">
        <Group justify="space-between">
          <Text size="sm">{describeError(query.error).message}</Text>
          <Button size="xs" onClick={() => query.refetch()}>
            Try again
          </Button>
        </Group>
      </Alert>
    );
  }
  const preview = query.data;
  return preview.dayClose ? <ClosedRecord date={date} dayClose={preview.dayClose} /> : <OpenDay date={date} preview={preview} />;
}

function Totals({ receipts, refunds }) {
  const taken = byMode(receipts);
  const paidOut = byMode(refunds);
  return (
    <Stack gap="xs">
    <Title order={4} size="h5">
      Receipts and refunds by mode
    </Title>
    <Table aria-label="Receipts and refunds by mode">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Paid by</Table.Th>
          <Table.Th ta="right">Receipts</Table.Th>
          <Table.Th ta="right">Refunds paid</Table.Th>
          <Table.Th ta="right">Net</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {taken.map((t, i) => (
          <Table.Tr key={t.mode}>
            <Table.Td>{PAYMENT_MODE_WORDS[t.mode]}</Table.Td>
            <Table.Td ta="right">
              {t.count ?? "-"} / <Money paise={t.amountPaise} />
            </Table.Td>
            <Table.Td ta="right">
              {paidOut[i].count ?? "-"} / <Money paise={paidOut[i].amountPaise} />
            </Table.Td>
            <Table.Td ta="right">
              <Money paise={netOf(t.mode, receipts, refunds)} fw={600} />
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
    <Text size="xs" c="dimmed">
      Receipts and refunds include advance deposits of admitted patients and their refunds: it is all cash taken or paid out in the sessions. The file for
      accounts has a kind column (CHARGES or DEPOSIT) that tells them apart.
    </Text>
    </Stack>
  );
}

function Sessions({ sessions }) {
  if (!sessions?.length) return <Text c="dimmed">No cashier session on this day.</Text>;
  return (
    <Stack gap="xs">
    <Title order={4} size="h5">
      Cashier sessions of this day
    </Title>
    <Table aria-label="Cashier sessions of this day">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Counter</Table.Th>
          <Table.Th>Cashier</Table.Th>
          <Table.Th>Status</Table.Th>
          <Table.Th ta="right">Expected cash</Table.Th>
          <Table.Th ta="right">Counted cash</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {sessions.map((s) => (
          <Table.Tr key={s.id}>
            <Table.Td>{s.counterName}</Table.Td>
            <Table.Td>{s.cashierName}</Table.Td>
            <Table.Td>
              <Badge color={SESSION_COLOUR[s.status] ?? "gray"} variant="light">
                {sessionStatusWords(s.status)}
              </Badge>
            </Table.Td>
            <Table.Td ta="right">
              <Money paise={s.expectedCashPaise} />
            </Table.Td>
            <Table.Td ta="right">
              <Money paise={s.countedCashPaise} />
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
    </Stack>
  );
}

function DifferenceLine({ label, diff }) {
  if (diff === null) return null;
  return (
    <Text size="sm" fw={600} c={diff === 0 ? "green.9" : "orange.8"} role="status">
      {label}: {diff === 0 ? "matches the system's figure" : `${formatRupees(Math.abs(diff))} ${diff > 0 ? "more" : "less"} than the system's figure`}
    </Text>
  );
}

function ExportButton({ date }) {
  const exportDay = useDayCloseExport();
  return (
    <Stack gap={4} align="flex-start">
      <Button
        variant="default"
        loading={exportDay.isPending}
        onClick={() => exportDay.mutate(date, { onSuccess: (text) => saveTextFile(`day-close-${date}.csv`, text) })}
      >
        Download for accounts
      </Button>
      {exportDay.error && (
        <Text size="sm" c="red.8" role="alert">
          {describeError(exportDay.error).message}
        </Text>
      )}
    </Stack>
  );
}

function OpenDay({ date, preview }) {
  const close = useCloseDay();
  const attempt = useRef(null);
  const [card, setCard] = useState("");
  const [upi, setUpi] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  const pending = close.isPending;
  // The server may ask for a reason the screen did not expect: always offer the box then.
  const serverNeedsReason = close.error?.code === PROBLEM.VALIDATION_FAILED && (close.error.errors ?? []).some((e) => e.field === "reason");
  const cardRead = readRupees(card);
  const upiRead = readRupees(upi);
  const openSessions = preview.openSessions ?? (preview.sessions ?? []).filter((s) => s.status === "OPEN").length;
  const canClose = preview.closable ?? openSessions === 0;
  const totals = preview.totals ?? {};
  const diffs = dayDifferences({
    receipts: totals.receipts,
    refunds: totals.refunds,
    expectedCashPaise: totals.expectedCashPaise,
    countedCashPaise: totals.countedCashPaise,
    cardSettledPaise: cardRead.ok ? cardRead.paise : null,
    upiSettledPaise: upiRead.ok ? upiRead.paise : null,
  });

  const showReason = diffs.any || serverNeedsReason;

  function submit() {
    if (pending) return;
    const found = {};
    if (!cardRead.ok) found.card = cardRead.message ?? "Enter the card terminal's settlement total in rupees (0 if none)";
    if (!upiRead.ok) found.upi = upiRead.message ?? "Enter the UPI settlement total in rupees (0 if none)";
    const text = reason.trim();
    if (showReason && (text.length < REASON_MIN || text.length > REASON_MAX)) found.reason = `Say why the figures differ (${REASON_MIN} to ${REASON_MAX} characters)`;
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    attempt.current ??= newAttemptKey();
    close.mutate(
      { body: { businessDate: date, cardSettledPaise: cardRead.paise, upiSettledPaise: upiRead.paise, reason: showReason ? text : null }, idempotencyKey: attempt.current },
      {
        onSuccess: () => {
          attempt.current = null;
        },
        onError: (err) => {
          if (err.status >= 400 && err.status < 500 && err.code !== PROBLEM.NETWORK_ERROR) attempt.current = null; // refused: the next send is a new attempt
        },
      },
    );
  }

  const err = close.error;
  const serverFields = err?.code === PROBLEM.VALIDATION_FAILED ? Object.fromEntries((err.errors ?? []).map((e) => [e.field, e.message])) : {};
  return (
    <Stack>
      <Title order={3} size="h4">
        {formatDay(date)}
      </Title>
      <Sessions sessions={preview.sessions} />
      {!canClose && (
        <Alert color="orange" role="status" title="This day cannot be closed yet">
          {dayCloseRefusalText({ code: "day_not_closable", problem: { openSessions } })}
        </Alert>
      )}
      <Totals receipts={totals.receipts} refunds={totals.refunds} />
      <Card withBorder>
        <Stack gap="xs">
          <Group justify="space-between">
            <Text size="sm">Expected cash (sessions' opening cash, plus cash taken, less cash refunds)</Text>
            <Money paise={totals.expectedCashPaise} fw={600} aria-label="Expected cash" />
          </Group>
          <Group justify="space-between">
            <Text size="sm">Counted cash (as the cashiers counted it)</Text>
            <Money paise={totals.countedCashPaise} fw={600} aria-label="Counted cash" />
          </Group>
          <DifferenceLine label="Cash" diff={diffs.cash} />
        </Stack>
      </Card>
      {canClose && (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Stack>
            <Group align="flex-start">
              <TextInput
                label="Card settlement total (rupees)"
                description={cardRead.ok ? `Reads as ${cardRead.text}` : "From the card terminals' settlement slips; 0 if none"}
                name="cardSettledPaise"
                withAsterisk
                inputMode="decimal"
                autoComplete="off"
                w={300}
                value={card}
                error={errors.card ?? serverFields.cardSettledPaise}
                disabled={pending}
                onChange={(e) => {
                  setCard(e.currentTarget.value);
                  setErrors((x) => ({ ...x, card: undefined }));
                }}
              />
              <TextInput
                label="UPI settlement total (rupees)"
                description={upiRead.ok ? `Reads as ${upiRead.text}` : "From the UPI settlement report; 0 if none"}
                name="upiSettledPaise"
                withAsterisk
                inputMode="decimal"
                autoComplete="off"
                w={300}
                value={upi}
                error={errors.upi ?? serverFields.upiSettledPaise}
                disabled={pending}
                onChange={(e) => {
                  setUpi(e.currentTarget.value);
                  setErrors((x) => ({ ...x, upi: undefined }));
                }}
              />
            </Group>
            <DifferenceLine label="Card" diff={diffs.card} />
            <DifferenceLine label="UPI" diff={diffs.upi} />
            {showReason && (
              <Textarea
                label="Why do the figures differ?"
                name="reason"
                withAsterisk
                autosize
                minRows={2}
                maxLength={REASON_MAX}
                value={reason}
                error={errors.reason ?? serverFields.reason}
                disabled={pending}
                onChange={(e) => {
                  setReason(e.currentTarget.value);
                  setErrors((x) => ({ ...x, reason: undefined }));
                }}
              />
            )}
            {err && err.code !== PROBLEM.VALIDATION_FAILED && (
              <Alert color="red" role="alert">
                {dayCloseRefusalText(err)}
              </Alert>
            )}
            <Text size="sm" c="dimmed">
              Closing freezes this day: no receipt, session or refund can be dated to it afterwards.
            </Text>
            <Group>
              <Button type="submit" color="red" loading={pending}>
                Close day
              </Button>
            </Group>
          </Stack>
        </form>
      )}
      {close.isSuccess && (
        <Alert color="green" role="status">
          The day is closed.
        </Alert>
      )}
    </Stack>
  );
}

/** A closed day's frozen record, with the accounts download. */
function ClosedRecord({ date, dayClose }) {
  const t = dayClose.totals ?? {};
  const settled = dayClose.settled ?? {};
  const stored = dayClose.differences ?? {};
  const diffs = { cash: stored.cashPaise ?? null, card: stored.cardPaise ?? null, upi: stored.upiPaise ?? null };
  return (
    <Stack>
      <Title order={3} size="h4">
        {formatDay(date)}
      </Title>
      <Alert color="green" role="status" title="This day is closed">
        Closed {formatInstant(dayClose.closedAt)}
        {dayClose.closedBy?.displayName ? ` by ${dayClose.closedBy.displayName}` : ""}. The record below cannot be changed.
      </Alert>
      <Totals receipts={t.receipts} refunds={t.refunds} />
      <Card withBorder>
        <Stack gap="xs">
          <Group justify="space-between">
            <Text size="sm">Expected cash</Text>
            <Money paise={t.expectedCashPaise} fw={600} />
          </Group>
          <Group justify="space-between">
            <Text size="sm">Counted cash</Text>
            <Money paise={t.countedCashPaise} fw={600} />
          </Group>
          <Group justify="space-between">
            <Text size="sm">Card settlement total</Text>
            <Money paise={settled.cardPaise} fw={600} />
          </Group>
          <Group justify="space-between">
            <Text size="sm">UPI settlement total</Text>
            <Money paise={settled.upiPaise} fw={600} />
          </Group>
          <DifferenceLine label="Cash" diff={diffs.cash} />
          <DifferenceLine label="Card" diff={diffs.card} />
          <DifferenceLine label="UPI" diff={diffs.upi} />
          {dayClose.reason && (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Reason for the difference:
              </Text>{" "}
              {dayClose.reason}
            </Text>
          )}
        </Stack>
      </Card>
      <ExportButton date={date} />
    </Stack>
  );
}

function ClosedDays({ onOpen }) {
  const query = useDayCloses();
  const rows = (query.data?.pages ?? []).flatMap((p) => p.dayCloses ?? []);
  return (
    <Stack gap="xs">
      <Title order={3} size="h4">
        Closed days
      </Title>
      {query.isPending && (
        <Center>
          <Loader size="sm" />
        </Center>
      )}
      {query.isError && !query.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(query.error).message}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isSuccess && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No day has been closed yet.
        </Text>
      )}
      {rows.length > 0 && (
        <Table aria-label="Closed days">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Business date</Table.Th>
              <Table.Th>Closed</Table.Th>
              <Table.Th>By</Table.Th>
              <Table.Th ta="right">Counted cash</Table.Th>
              <Table.Th>Differences</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((d) => (
              <Table.Tr key={d.businessDate}>
                <Table.Td>{formatDay(d.businessDate)}</Table.Td>
                <Table.Td>{formatInstant(d.closedAt)}</Table.Td>
                <Table.Td>{d.closedBy?.displayName}</Table.Td>
                <Table.Td ta="right">
                  <Money paise={d.totals?.countedCashPaise} />
                </Table.Td>
                <Table.Td>{d.reason ? "Yes, with a reason" : "None"}</Table.Td>
                <Table.Td>
                  <Button size="compact-sm" variant="subtle" aria-label={`Open ${formatDay(d.businessDate)}`} onClick={() => onOpen(d.businessDate)}>
                    Open
                  </Button>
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

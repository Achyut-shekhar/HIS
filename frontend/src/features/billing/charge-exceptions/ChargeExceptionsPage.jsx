// Charge exceptions (billing executives and heads, GET
// /billing/charge-exceptions): consultations that could not be priced, newest
// first. A visit goes ahead without a price (care is never held for a missing
// tariff); billing sees it here. Setting the missing price is a price change
// (Propose a price change); once a price exists, a billing executive
// (billing.exception.price) selects Price now: the charge is posted from the
// tariff, never from a typed price, and becomes due. Priced ones are hidden
// unless asked for.
import { useRef, useState } from "react";
import { Alert, Anchor, Button, Center, Checkbox, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { usePriceException } from "../day-close.queries.js";
import { Money } from "../../../shared/Money.jsx";
import { useChargeExceptions } from "../payments.queries.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { chargeExceptionWords, priceExceptionRefusalText } from "../words.js";

const VISIT_READ = "opd.visit.read";

/** Price now for one open exception: posts its charge from the tariff. One attempt key per row until it is settled or refused. */
function PriceNow({ row }) {
  const price = usePriceException();
  const attempt = useRef(null);
  return (
    <Stack gap={2} align="flex-start">
      <Button
        size="compact-sm"
        loading={price.isPending}
        aria-label={`Price now: ${row.service?.name} for ${row.patient?.fullName}`}
        onClick={() => {
          attempt.current ??= newAttemptKey();
          price.mutate(
            { id: row.id, idempotencyKey: attempt.current },
            {
              onSuccess: () => {
                attempt.current = null;
              },
              onError: (err) => {
                if (err.status >= 400 && err.status < 500) attempt.current = null;
              },
            },
          );
        }}
      >
        Price now
      </Button>
      {price.error && (
        <Text size="xs" c="red.8" role="alert">
          {priceExceptionRefusalText(price.error)}
        </Text>
      )}
    </Stack>
  );
}

export function ChargeExceptionsPage() {
  const { can } = useAuth();
  const [includeResolved, setIncludeResolved] = useState(false);
  const exceptions = useChargeExceptions({ includeResolved });
  const mayPrice = can(BILLING_PERMISSIONS.exceptionPrice, { hospitalWide: true });
  const rows = exceptions.data ?? [];
  const mayOpenVisit = can(VISIT_READ, { hospitalWide: true });
  return (
    <Stack maw={1200}>
      <PageHeader title="Charge exceptions">
        <Text size="sm" c="dimmed">
          Consultations, tests and bed-days that could not be priced, newest first. The patient was seen or stayed; the price was missing. Set the missing price with a price change, then price the exception here.
        </Text>
      </PageHeader>
      <Checkbox label="Show priced exceptions too" checked={includeResolved} onChange={(e) => setIncludeResolved(e.currentTarget.checked)} />
      {exceptions.error && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(exceptions.error).message}</Text>
            <Button size="xs" onClick={() => exceptions.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {exceptions.isPending && !exceptions.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {exceptions.isSuccess && rows.length === 0 && (
        <Text c="dimmed" role="status">
          {includeResolved ? "No charge exception: every consultation so far had a price." : "No charge exception waiting: every consultation so far had a price, or has been priced."}
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped aria-label="Charge exceptions">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Date</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Service</Table.Th>
              <Table.Th>Doctor</Table.Th>
              <Table.Th>Price list</Table.Th>
              <Table.Th>Why</Table.Th>
              <Table.Th>Priced</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((x) => (
              <Table.Tr key={x.id}>
                <Table.Td>
                  {mayOpenVisit && x.visit?.id && x.kind !== "BED_DAY" ? (
                    <Anchor component={Link} to={`/opd/visits/${x.visit.id}`}>
                      {formatDay(x.serviceDate)}
                    </Anchor>
                  ) : (
                    formatDay(x.serviceDate)
                  )}
                  {x.kind === "BED_DAY" && (
                    <Text size="xs" c="dimmed">
                      Bed-day{x.visit?.admissionNo ? `, admission ${x.visit.admissionNo}` : ""}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{x.patient?.fullName}</Text>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(x.patient?.uhid)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{x.service?.name}</Text>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {x.service?.code}
                  </Text>
                </Table.Td>
                <Table.Td>{x.kind === "BED_DAY" ? "-" : (x.doctor?.fullName ?? "-")}</Table.Td>
                <Table.Td>{x.priceList?.name}</Table.Td>
                <Table.Td>{chargeExceptionWords(x.reason)}</Table.Td>
                <Table.Td>{x.resolvedAt ? formatInstant(x.resolvedAt) : mayPrice && x.canPrice !== false ? (
                    <Stack gap={2}>
                      {x.price && (
                        <Text size="xs" c="dimmed">
                          Would post <Money paise={x.price.amountPaise} />
                          {x.price.on === "TODAY" ? " (today's price)" : ""}
                        </Text>
                      )}
                      <PriceNow row={x} />
                    </Stack>
                  ) : (
                    "Waiting for a price"
                  )}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}

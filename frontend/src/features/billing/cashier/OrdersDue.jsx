// Orders due: cash visits with unpaid order items (tests and procedures),
// any day, oldest first, with a filter by name or UHID (in the page: nothing
// typed goes to the server). On the cashier page, Collect opens the payment
// for the items the patient pays for; for billing roles (no onCollect) the
// list is read-only. Each row links to the visit's OPD bill. Items the patient
// does not pay for stay here until paid or cancelled by the doctor.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Group, Loader, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { formatDay } from "../../../shared/when.js";
import { DUES_POLL_MS, useOrderDues } from "../payments.queries.js";
import { filterDues } from "./cashier-money.js";

const POLL_SECONDS = DUES_POLL_MS / 1000;

/** The rows of every page read so far. */
export const orderDueRows = (query) => (query.data?.pages ?? []).flatMap((p) => p.dues ?? []);

/** onCollect(row) (a row of the list): the cashier's Collect (omit for a read-only list); collectDisabled: no payment can be taken now. */
export function OrdersDue({ onCollect, collectDisabled = false, mayOpenBill = true, title = "Orders due" }) {
  const query = useOrderDues();
  const [filter, setFilter] = useState("");
  const rows = orderDueRows(query);
  const shown = filterDues(rows, filter);
  return (
    <Card withBorder aria-label={title}>
      <Stack gap="sm">
        <Group justify="space-between" align="flex-end">
          <div>
            <Title order={3} size="h4">
              {title} ({rows.length}
              {query.hasNextPage ? "+" : ""})
            </Title>
            <Text size="sm" c="dimmed">
              Cash visits with tests or procedures not yet paid, from any day, oldest first. The list updates every {POLL_SECONDS} seconds.
            </Text>
          </div>
          <TextInput
            label="Filter orders by name or UHID"
            name="orders-filter"
            autoComplete="off"
            spellCheck={false}
            value={filter}
            onChange={(e) => setFilter(e.currentTarget.value)}
            w={280}
          />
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
        {query.isPending && !query.error && <Loader size="sm" />}
        {query.data && rows.length === 0 && (
          <Text c="dimmed" role="status">
            No order is due now.
          </Text>
        )}
        {rows.length > 0 && shown.length === 0 && (
          <Text c="dimmed" role="status">
            No order due matches the filter.
          </Text>
        )}
        {shown.length > 0 && (
          <Table striped highlightOnHover aria-label={title}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Visit</Table.Th>
                <Table.Th>Patient</Table.Th>
                <Table.Th>Doctor</Table.Th>
                <Table.Th>Items</Table.Th>
                <Table.Th ta="right">Amount due</Table.Th>
                <Table.Th aria-label="Actions" />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {shown.map((d) => (
                <Table.Tr key={d.visitId}>
                  <Table.Td>{formatDay(d.serviceDate)}</Table.Td>
                  <Table.Td>
                    <Group gap={6}>
                      <Text fw={600} size="sm">
                        {d.patient.fullName}
                      </Text>
                      {d.emergency === true && (
                        <Badge color="red" variant="filled" size="sm">
                          Emergency
                        </Badge>
                      )}
                    </Group>
                    <Text size="xs" c="dimmed" ff="monospace">
                      {formatUhid(d.patient.uhid)}
                    </Text>
                  </Table.Td>
                  <Table.Td>{d.doctor?.fullName ?? (d.emergency === true ? "No doctor yet" : "")}</Table.Td>
                  <Table.Td>
                    {d.items.map((i) => (
                      <Text key={i.id} size="sm">
                        {i.name} (<Money paise={i.payablePaise ?? i.amountPaise} />)
                        {i.discount?.status === "APPROVED" && (
                          <Text span size="xs" c="dimmed">
                            {" "}
                            discount <Money paise={i.discount.amountPaise} /> off <Money paise={i.amountPaise} />
                          </Text>
                        )}
                        {i.discount?.status === "PENDING" && (
                          <Text span size="xs" c="orange.8">
                            {" "}
                            Discount awaiting approval
                          </Text>
                        )}
                      </Text>
                    ))}
                    {d.fee && (
                      <Text size="sm">
                        {d.fee.name} (<Money paise={d.fee.payablePaise} />)
                        {d.fee.discount?.status === "PENDING" && (
                          <Text span size="xs" c="orange.8">
                            {" "}
                            Discount awaiting approval
                          </Text>
                        )}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td ta="right">
                    <Money paise={d.totalDuePaise} fw={600} />
                  </Table.Td>
                  <Table.Td>
                    <Group gap="xs" wrap="nowrap">
                      {onCollect && (
                        <Button size="sm" onClick={() => onCollect(d)} disabled={collectDisabled} aria-label={`Collect orders from ${d.patient.fullName}`}>
                          Collect
                        </Button>
                      )}
                      {mayOpenBill && (
                        <Anchor component={Link} to={`/opd/visits/${d.visitId}/bill`} size="sm" aria-label={`OPD bill of ${d.patient.fullName}`}>
                          OPD bill
                        </Anchor>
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
      </Stack>
    </Card>
  );
}

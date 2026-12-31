// Medicines due: prepared dispenses of cash visits not yet paid (GET
// /pharmacy/medicine-dues), oldest first, with a filter by name or UHID (in the
// page: nothing typed goes to the server). On the cashier page, Collect takes
// the whole dispense in one receipt; a dispense the patient will not pay for is
// cancelled by the pharmacist, and leaves this list.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, Loader, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { formatInstant } from "../../../shared/when.js";
import { DUES_POLL_MS, useMedicineDues } from "../payments.queries.js";
import { filterDues } from "./cashier-money.js";

const POLL_SECONDS = DUES_POLL_MS / 1000;

/** onCollect(row) (a row of the list); collectDisabled: no payment can be taken now. */
export function MedicinesDue({ onCollect, collectDisabled = false }) {
  const query = useMedicineDues();
  const [filter, setFilter] = useState("");
  const rows = query.data?.dues ?? [];
  const shown = filterDues(rows, filter);
  return (
    <Card withBorder aria-label="Medicines due">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-end">
          <div>
            <Title order={3} size="h4">
              Medicines due ({rows.length})
            </Title>
            <Text size="sm" c="dimmed">
              Prepared medicines of cash patients, not yet paid, oldest first. The list updates every {POLL_SECONDS} seconds.
            </Text>
          </div>
          <TextInput
            label="Filter medicines by name or UHID"
            name="medicines-filter"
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
            No medicines are due now.
          </Text>
        )}
        {rows.length > 0 && shown.length === 0 && (
          <Text c="dimmed" role="status">
            No medicines due match the filter.
          </Text>
        )}
        {shown.length > 0 && (
          <Table striped highlightOnHover aria-label="Medicines due">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Prepared</Table.Th>
                <Table.Th>Patient</Table.Th>
                <Table.Th>Medicines</Table.Th>
                <Table.Th ta="right">Amount due</Table.Th>
                <Table.Th aria-label="Actions" />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {shown.map((d) => (
                <Table.Tr key={d.dispenseId}>
                  <Table.Td>{formatInstant(d.preparedAt)}</Table.Td>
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
                  <Table.Td>
                    {d.items.map((i, n) => (
                      <Text key={`${i.name}-${n}`} size="sm">
                        {i.name} x {i.quantity} (<Money paise={i.amountPaise} />)
                      </Text>
                    ))}
                  </Table.Td>
                  <Table.Td ta="right">
                    <Money paise={d.totalDuePaise} fw={600} />
                  </Table.Td>
                  <Table.Td>
                    {onCollect && (
                      <Button size="sm" onClick={() => onCollect(d)} disabled={collectDisabled} aria-label={`Collect medicines from ${d.patient.fullName}`}>
                        Collect
                      </Button>
                    )}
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

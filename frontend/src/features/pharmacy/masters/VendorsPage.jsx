// Pharmacy > Vendors (slice 13): the vendors goods are received from. A pharmacist proposes a new vendor
// (name, optional GSTIN) or deactivates or reactivates one; the medical superintendent approves. A vendor's
// name and GSTIN never change once created. An inactive vendor cannot be chosen at goods receipt.
import { useState } from "react";
import { Badge, Button, Group, Stack, Table, Text } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { ListState, SearchLine } from "../../../shared/masters/ListBits.jsx";
import { PendingList, WaitingBadge } from "../../../shared/masters/parts.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { PHARMACY_PERMISSIONS } from "../permissions.js";
import { ChangeVendorModal, ProposeVendorModal } from "./FormularyModals.jsx";
import { useVendorSearch } from "./masters.queries.js";

export function VendorsPage() {
  const { can } = useAuth();
  const canPropose = can(PHARMACY_PERMISSIONS.masterPropose, { hospitalWide: true });
  const [q, setQ] = useState("");
  const [inactive, setInactive] = useState(false);
  const [adding, setAdding] = useState(false);
  const [vendor, setVendor] = useState(null);
  const query = useVendorSearch({ includeInactive: inactive, q });
  const rows = (query.data?.pages ?? []).flatMap((p) => p.vendors ?? []);
  return (
    <Stack maw={1000}>
      <PageHeader title="Vendors" action={canPropose && <Button onClick={() => setAdding(true)}>Propose a vendor</Button>} />
      <SearchLine label="Vendor" onSearch={setQ} includeInactive={inactive} onIncludeInactive={setInactive} />
      <ListState query={query} rows={rows} empty="No vendor matches.">
        <Table withTableBorder aria-label="Vendors" verticalSpacing={6}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Vendor</Table.Th>
              <Table.Th>GSTIN</Table.Th>
              <Table.Th>State</Table.Th>
              {canPropose && <Table.Th />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((v) => (
              <Table.Tr key={v.id}>
                <Table.Td>
                  <Text size="sm" fw={600}>
                    {v.name}
                  </Text>
                  <PendingList pending={v.pending} />
                </Table.Td>
                <Table.Td>{v.gstin ?? "-"}</Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    <Badge color={v.active ? "green" : "gray"}>{v.active ? "Active" : "Inactive"}</Badge>
                    <WaitingBadge pending={v.pending} />
                  </Group>
                </Table.Td>
                {canPropose && (
                  <Table.Td>
                    <Button size="xs" variant="light" aria-label={`Propose a change to ${v.name}`} onClick={() => setVendor(v)}>
                      Propose a change
                    </Button>
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ListState>
      <ProposeVendorModal opened={adding} onClose={() => setAdding(false)} />
      <ChangeVendorModal vendor={vendor} onClose={() => setVendor(null)} />
    </Stack>
  );
}

// Packages (/billing/packages; menu Billing): the package master, one row per package with its status, its latest version, the version in force
// today and how many payers have a price. "Propose change" proposes a new package (the billing head approves). A package's own page shows its
// versions, inclusions and prices. Nothing here is a price typed into a bill.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, SegmentedControl, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { PACKAGE_STATUS_LABELS } from "@his/shared/package-rules";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { usePackages } from "./packages.queries.js";
import { ProposePackageChangeDialog } from "./ProposePackageChangeDialog.jsx";
import { PROPOSAL_SENT_TEXT } from "./words.js";

const FILTERS = [
  { value: "", label: "All" },
  { value: "ACTIVE", label: "Active" },
  { value: "INACTIVE", label: "Inactive" },
];

export function PackagesPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState("");
  const [proposing, setProposing] = useState(false);
  const [notice, setNotice] = useState(null);
  const query = usePackages({ status: status || null });
  const mayPropose = can(BILLING_PERMISSIONS.packageChangePropose, { hospitalWide: true });
  const rows = query.data?.packages ?? [];
  return (
    <Stack maw={1000}>
      <PageHeader
        title="Packages"
        parents={[{ label: "Billing", to: "/billing" }]}
        current="Packages"
        action={mayPropose && <Button onClick={() => setProposing(true)}>Propose change</Button>}
      />
      <Text size="sm">
        A package is a fixed price for a stay: some bed days and what else it includes, with a price for each payer. It is attached to an admission from the inpatient bill page.
      </Text>
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      <SegmentedControl aria-label="Status" data={FILTERS} value={status} onChange={setStatus} w="fit-content" />
      {query.isPending && (
        <Center mt="md">
          <Loader />
        </Center>
      )}
      {query.error && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(query.error).message}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No packages yet.
        </Text>
      )}
      {rows.length > 0 && (
        <Table aria-label="Packages" striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Code</Table.Th>
              <Table.Th>Name</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th ta="right">Latest version</Table.Th>
              <Table.Th ta="right">In force today</Table.Th>
              <Table.Th ta="right">Payers with a price</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((p) => (
              <Table.Tr key={p.id}>
                <Table.Td ff="monospace">{p.code}</Table.Td>
                <Table.Td>
                  <Anchor component={Link} to={`/billing/packages/${p.id}`}>
                    {p.name}
                  </Anchor>
                </Table.Td>
                <Table.Td>
                  <Badge variant="light" color={p.status === "ACTIVE" ? "green" : "gray"}>
                    {PACKAGE_STATUS_LABELS[p.status]}
                  </Badge>
                </Table.Td>
                <Table.Td ta="right">{p.latestVersionNo}</Table.Td>
                <Table.Td ta="right">{p.inForceVersionNo === null ? "None" : p.inForceVersionNo}</Table.Td>
                <Table.Td ta="right">{p.priceListCount}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {proposing && (
        <ProposePackageChangeDialog
          ops={["PACKAGE_CREATE"]}
          onClose={() => setProposing(false)}
          onSent={() => {
            setProposing(false);
            setNotice(`The new package was sent to the billing head. ${PROPOSAL_SENT_TEXT}`);
          }}
        />
      )}
    </Stack>
  );
}

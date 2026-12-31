// One package (/billing/packages/:packageId): its versions (newest first) with bed days, class and inclusions, its prices by payer with the
// dates they apply, a change waiting for approval, and Propose change (a new version, a price for a payer, or deactivating it).
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { useParams } from "react-router";
import { PACKAGE_CHANGE_OP_LABELS, PACKAGE_STATUS_LABELS } from "@his/shared/package-rules";
import { BED_CLASS_LABELS } from "@his/shared/inpatient-rules";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { InclusionText } from "./InclusionText.jsx";
import { usePackage } from "./packages.queries.js";
import { ProposePackageChangeDialog } from "./ProposePackageChangeDialog.jsx";
import { PROPOSAL_SENT_TEXT } from "./words.js";

export function PackagePage() {
  const { packageId } = useParams();
  const valid = isUuid(packageId);
  const query = usePackage(packageId, { enabled: valid });
  const [proposing, setProposing] = useState(false);
  const [notice, setNotice] = useState(null);
  const pkg = query.data?.package;
  const parents = [
    { label: "Billing", to: "/billing" },
    { label: "Packages", to: "/billing/packages" },
  ];
  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        <PageHeader title="Package" parents={parents} />
        <Alert color="gray" role="status" maw={520}>
          There is no package at this address.
        </Alert>
      </Stack>
    );
  }
  if (!pkg) {
    return (
      <Stack maw={900}>
        <PageHeader title="Package" parents={parents} />
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            <Group justify="space-between">
              <Text size="sm">{describeError(query.error).message}</Text>
              <Button size="xs" onClick={() => query.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }
  const ops = pkg.status === "ACTIVE" ? ["VERSION_ADD", "PRICE_SET", "PACKAGE_DEACTIVATE"] : ["VERSION_ADD", "PRICE_SET"];
  const mayPropose = pkg.youCan.propose && !pkg.pending;
  return (
    <Stack maw={1000}>
      <PageHeader
        title={`${pkg.name} (${pkg.code})`}
        parents={parents}
        current="Package"
        action={mayPropose && <Button onClick={() => setProposing(true)}>Propose change</Button>}
      />
      <Group gap="sm">
        <Badge variant="light" color={pkg.status === "ACTIVE" ? "green" : "gray"}>
          {PACKAGE_STATUS_LABELS[pkg.status]}
        </Badge>
        <Text size="sm">{pkg.inForceVersionNo === null ? "No version is in force today." : `Version ${pkg.inForceVersionNo} is in force today.`}</Text>
      </Group>
      {pkg.description && <Text size="sm">{pkg.description}</Text>}
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {pkg.pending && (
        <Alert color="orange" role="status" title="Waiting for approval">
          {PACKAGE_CHANGE_OP_LABELS[pkg.pending.operation] ?? pkg.pending.operation}, proposed by {pkg.pending.proposedBy.fullName}, {formatInstant(pkg.pending.proposedAt)}. Another change can be proposed after it is decided.
        </Alert>
      )}
      <Card withBorder aria-label="Versions">
        <Stack gap="sm">
          <Title order={3} size="h4">
            Versions
          </Title>
          {pkg.versions.map((v) => (
            <Stack key={v.id} gap={2} aria-label={`Version ${v.versionNo}`}>
              <Text size="sm" fw={600}>
                Version {v.versionNo}, valid from {formatDay(v.validFrom)}
              </Text>
              <Text size="sm">
                {v.bedDays} bed {v.bedDays === 1 ? "day" : "days"} in {BED_CLASS_LABELS[v.bedClass] ?? v.bedClass} or a lower class
              </Text>
              {v.inclusions
                .filter((i) => i.kind !== "BED_DAYS")
                .map((i) => (
                  <Text size="sm" key={i.id}>
                    Includes <InclusionText inclusion={i} />
                  </Text>
                ))}
              {v.exclusionsNote && (
                <Text size="sm" c="dimmed">
                  Not included: {v.exclusionsNote}
                </Text>
              )}
            </Stack>
          ))}
        </Stack>
      </Card>
      <Card withBorder aria-label="Prices">
        <Stack gap="sm">
          <Title order={3} size="h4">
            Prices
          </Title>
          {pkg.prices.length === 0 ? (
            <Text size="sm" c="dimmed">
              No payer has a price yet. A package cannot be attached for a payer without a price.
            </Text>
          ) : (
            <Table aria-label="Package prices" fz="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Payer</Table.Th>
                  <Table.Th ta="right">Price</Table.Th>
                  <Table.Th>From</Table.Th>
                  <Table.Th>To</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {pkg.prices.map((p) => (
                  <Table.Tr key={p.id}>
                    <Table.Td>{p.priceListName}</Table.Td>
                    <Table.Td ta="right">
                      <Money paise={p.pricePaise} />
                    </Table.Td>
                    <Table.Td>{formatDay(p.validFrom)}</Table.Td>
                    <Table.Td>{p.validTo ? formatDay(p.validTo) : "No end date"}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      </Card>
      {proposing && (
        <ProposePackageChangeDialog
          ops={ops}
          pkg={pkg}
          onClose={() => setProposing(false)}
          onSent={() => {
            setProposing(false);
            setNotice(`The change was sent to the billing head. ${PROPOSAL_SENT_TEXT}`);
          }}
        />
      )}
    </Stack>
  );
}

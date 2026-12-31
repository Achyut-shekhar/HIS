// Rate contracts (/stores/rate-contracts; slice 29, E3): the approved vendors and their contracted rate per pack, by item or vendor, current, starting later
// and ended, with the changes waiting for approval. The purchase officer proposes a contract (Propose a contract) or its end (End contract); the materials
// manager or the medical superintendent decides in Approvals. Buttons follow the server's `youCan`; the server checks again. Rates are integer paise.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, NativeSelect, Stack, Table, Text, Title } from "@mantine/core";
import { RATE_CONTRACT_STATUSES } from "@his/shared/stores-rules";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { rateContractStatusWords } from "../words.js";
import { EndContractDialog } from "./EndContractDialog.jsx";
import { LookupPicker, itemOptions, vendorOptions } from "./LookupPicker.jsx";
import { ProposeContractDialog } from "./ProposeContractDialog.jsx";
import { useRateContracts, useStoreItemSearch, useStoreVendorSearch } from "./rate-contracts.queries.js";

const STATUS_COLOURS = { CURRENT: "green", UPCOMING: "blue", ENDED: "gray" };

export function RateContractsPage() {
  const [item, setItem] = useState(null);
  const [vendor, setVendor] = useState(null);
  const [status, setStatus] = useState("");
  const query = useRateContracts({ itemId: item?.id ?? "", vendorId: vendor?.id ?? "", status });
  const [dialog, setDialog] = useState(null); // "propose" | { end: contract }
  const [notice, setNotice] = useState(null);
  const data = query.data;
  const waitingFor = new Set((data?.pending ?? []).map((p) => p.contractId).filter(Boolean));
  return (
    <Stack maw={1100}>
      <PageHeader title="Rate contracts">
        <Text size="sm" c="dimmed">
          The vendors approved to supply an item and the rate of one pack. A purchase order takes its price only from a contract.
        </Text>
      </PageHeader>
      <Card withBorder aria-label="Filter contracts">
        <Group align="flex-start" gap="lg">
          <LookupPicker label="Item" placeholder="Type part of the item's name" useSearch={useStoreItemSearch} pick={itemOptions} value={item} onChange={setItem} />
          <LookupPicker label="Vendor" placeholder="Type part of the vendor's name" useSearch={useStoreVendorSearch} pick={vendorOptions} value={vendor} onChange={setVendor} />
          <NativeSelect
            label="State"
            value={status}
            data={[{ value: "", label: "All" }, ...RATE_CONTRACT_STATUSES.map((s) => ({ value: s, label: rateContractStatusWords(s) }))]}
            onChange={(e) => setStatus(e.currentTarget.value)}
          />
        </Group>
      </Card>
      {query.error && !data && (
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
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {data && (
        <>
          <Card withBorder aria-label="Contracts">
            <Stack gap="sm">
              <Group justify="space-between">
                <Title order={3} size="h4">
                  Contracts
                </Title>
                {data.youCan.propose && (
                  <Button variant="default" size="xs" onClick={() => setDialog("propose")}>
                    Propose a contract
                  </Button>
                )}
              </Group>
              {data.contracts.length === 0 ? (
                <Text size="sm" c="dimmed" role="status">
                  No contract matches.
                </Text>
              ) : (
                <Table aria-label="Rate contracts">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Vendor</Table.Th>
                      <Table.Th>Item</Table.Th>
                      <Table.Th ta="right">Units in a pack</Table.Th>
                      <Table.Th ta="right">Rate of a pack</Table.Th>
                      <Table.Th>Valid from</Table.Th>
                      <Table.Th>Valid to</Table.Th>
                      <Table.Th>State</Table.Th>
                      {data.youCan.propose && <Table.Th />}
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {data.contracts.map((c) => (
                      <Table.Tr key={c.id} data-contract={c.id}>
                        <Table.Td>{c.vendor.name}</Table.Td>
                        <Table.Td>
                          {c.item.name}{" "}
                          <Text span size="xs" c="dimmed">
                            {c.item.code}
                          </Text>{" "}
                          {c.item.essential && <Badge color="teal">Essential</Badge>}
                        </Table.Td>
                        <Table.Td ta="right">{c.packSize}</Table.Td>
                        <Table.Td ta="right">
                          <Money paise={c.ratePackPaise} />
                        </Table.Td>
                        <Table.Td>{formatDay(c.validFrom)}</Table.Td>
                        <Table.Td>{c.validTo === null ? "No end" : formatDay(c.validTo)}</Table.Td>
                        <Table.Td>
                          <Group gap={4}>
                            <Badge color={STATUS_COLOURS[c.status] ?? "gray"} variant="light">{rateContractStatusWords(c.status)}</Badge>
                            {waitingFor.has(c.id) && <Badge color="orange">Change waiting</Badge>}
                          </Group>
                        </Table.Td>
                        {data.youCan.propose && (
                          <Table.Td>
                            {c.status !== "ENDED" && !waitingFor.has(c.id) && (
                              <Button size="compact-xs" variant="default" aria-label={`End contract: ${c.item.name} from ${c.vendor.name}`} onClick={() => setDialog({ end: c })}>
                                End contract
                              </Button>
                            )}
                          </Table.Td>
                        )}
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Stack>
          </Card>

          {data.pending.length > 0 && (
            <Card withBorder aria-label="Changes waiting">
              <Stack gap="sm">
                <Title order={3} size="h4">
                  Changes waiting for approval
                </Title>
                {data.pending.map((p) => (
                  <Stack gap={2} key={p.approvalRequestId} data-request={p.approvalRequestId}>
                    <Text size="sm">
                      <Text span fw={700} inherit>
                        {p.op === "END" ? "End a contract" : "New contract"}:
                      </Text>{" "}
                      {p.summary}
                    </Text>
                    <Text size="xs" c="dimmed">
                      Proposed by {p.proposedBy.fullName} on {formatInstant(p.proposedAt)}{" "}
                      <Anchor component={Link} to={`/approvals/${p.approvalRequestId}`} size="xs">
                        Open the request
                      </Anchor>
                    </Text>
                  </Stack>
                ))}
              </Stack>
            </Card>
          )}
        </>
      )}
      {dialog === "propose" && (
        <ProposeContractDialog
          onClose={() => setDialog(null)}
          onSent={() => {
            setDialog(null);
            setNotice("The contract was sent for approval. Nothing changes until it is approved.");
          }}
        />
      )}
      {dialog?.end && (
        <EndContractDialog
          contract={dialog.end}
          onClose={() => setDialog(null)}
          onSent={() => {
            setDialog(null);
            setNotice("The end of the contract was sent for approval. The contract stays as it is until then.");
          }}
        />
      )}
    </Stack>
  );
}

// Purchase approval limits (/stores/purchase-limits; slice 29, E10): the most each role may approve for a purchase order and for a stock adjustment,
// since when, and the changes waiting for the medical superintendent. A role with no row cannot approve that kind. The materials manager proposes a
// change (Propose a change; the medical superintendent decides it in Approvals). Every button follows the server's `youCan`; the server checks again.
// Amounts are integer paise through the money helpers.
import { useState } from "react";
import { Alert, Anchor, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { PURCHASE_LIMIT_SCOPES, limitText } from "@his/shared/stores-rules";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { formatRupees, Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { limitScopeWords } from "../words.js";
import { ProposePurchaseLimitDialog } from "./ProposePurchaseLimitDialog.jsx";
import { usePurchaseLimits } from "./limits.queries.js";

export function PurchaseLimitsPage() {
  const query = usePurchaseLimits();
  const [dialog, setDialog] = useState(false);
  const [notice, setNotice] = useState(null);
  const data = query.data;
  const sorted = data ? [...data.limits].sort((a, b) => a.roleName.localeCompare(b.roleName) || PURCHASE_LIMIT_SCOPES.indexOf(a.scope) - PURCHASE_LIMIT_SCOPES.indexOf(b.scope)) : [];
  return (
    <Stack maw={1000}>
      <PageHeader title="Purchase approval limits">
        <Text size="sm" c="dimmed">
          The most each role may approve for a purchase order and for a stock adjustment. Above a role&apos;s limit the request goes to a role with a higher limit.
        </Text>
      </PageHeader>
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
          <Card withBorder aria-label="Limits in force">
            <Stack gap="sm">
              <Group justify="space-between">
                <Title order={3} size="h4">
                  Limits in force
                </Title>
                {data.youCan.propose && (
                  <Button variant="default" size="xs" onClick={() => setDialog(true)}>
                    Propose a change
                  </Button>
                )}
              </Group>
              {sorted.length === 0 ? (
                <Text size="sm" c="dimmed" role="status">
                  No role has a limit yet, so nobody can approve these.
                </Text>
              ) : (
                <Table aria-label="Limits">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Role</Table.Th>
                      <Table.Th>Covers</Table.Th>
                      <Table.Th ta="right">Limit</Table.Th>
                      <Table.Th>Since</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {sorted.map((l) => (
                      <Table.Tr key={`${l.roleCode}:${l.scope}`} data-role={l.roleCode} data-scope={l.scope}>
                        <Table.Td>{l.roleName}</Table.Td>
                        <Table.Td>{limitScopeWords(l.scope)}</Table.Td>
                        <Table.Td ta="right">{l.maxPaise === null ? limitText(null, formatRupees) : <Money paise={l.maxPaise} />}</Table.Td>
                        <Table.Td>{formatDay(l.since)}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
              <Text size="xs" c="dimmed">
                A role that is not listed for a kind cannot approve it. A stock adjustment&apos;s limit counts the value of the whole adjustment, whether stock goes up or down.
              </Text>
            </Stack>
          </Card>

          {data.pendingChanges.length > 0 && (
            <Card withBorder aria-label="Changes waiting">
              <Stack gap="sm">
                <Title order={3} size="h4">
                  Changes waiting for the medical superintendent
                </Title>
                {data.pendingChanges.map((c) => (
                  <Stack gap={2} key={c.approvalRequestId} data-request={c.approvalRequestId}>
                    <Text size="sm">
                      <Text span fw={700} inherit>
                        {c.roleName}, {limitScopeWords(c.scope)}:
                      </Text>{" "}
                      {c.currentExists ? limitText(c.currentMaxPaise, formatRupees) : "no limit row yet"} to {limitText(c.proposedMaxPaise, formatRupees)}, from {formatDay(c.validFrom)}
                    </Text>
                    <Text size="xs" c="dimmed">
                      Proposed by {c.proposedBy.fullName} on {formatInstant(c.proposedAt)}: {c.reason}{" "}
                      <Anchor component={Link} to={`/approvals/${c.approvalRequestId}`} size="xs">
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
      {dialog && data && (
        <ProposePurchaseLimitDialog
          limits={data.limits}
          onClose={() => setDialog(false)}
          onSent={() => {
            setDialog(false);
            setNotice("The change was sent to the medical superintendent. Nothing changes until it is approved.");
          }}
        />
      )}
    </Stack>
  );
}

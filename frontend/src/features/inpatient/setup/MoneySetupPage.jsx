// Room classes and deposits (slice 17, W12; Billing -> Room classes and deposits): each bed class with its name, room
// service and deposit rule (minimum and low-balance line, Provisional until approved), proposals waiting for approval
// marked beside the current values. The billing executive proposes; the billing head approves on the Approvals screen.
// Nothing here changes a class or a rule directly. Amounts in rupees (the API carries paise).
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { MONEY_SETUP_REVIEW_NOTE } from "@his/shared/contracts/inpatient-setup";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { INPATIENT_PERMISSIONS } from "../permissions.js";
import { RULE_STATUS_WORDS, setupRefusalText } from "../words.js";
import { MoneySetupDialog } from "./MoneySetupDialogs.jsx";
import { PendingCard, WaitingBadge } from "./PendingBadge.jsx";
import { useSetupMoney } from "./setup.queries.js";

const STATUS_COLOR = Object.freeze({ PROVISIONAL: "orange", APPROVED: "green" });

export function MoneySetupPage() {
  const { can } = useAuth();
  const propose = can(INPATIENT_PERMISSIONS.moneySetupPropose, { hospitalWide: true });
  const query = useSetupMoney();
  const [dialog, setDialog] = useState(null);
  const [sent, setSent] = useState(false);
  const data = query.data;
  const waiting = (cls) => (data?.pending ?? []).some((p) => p.objectId === cls.id); // a money proposal names the bed class, for both ops
  const open = (d) => {
    setSent(false);
    setDialog(d);
  };
  return (
    <Stack maw={1100}>
      <PageHeader title="Room classes and deposits">
        <Text size="sm" c="dimmed">
          What each bed class is called, the room service its bed-day is charged as, and the deposit asked before a bed is allotted. Every change is asked for here and decided by the billing head on the Approvals screen; nothing changes before that.
        </Text>
      </PageHeader>
      <Alert color="gray" role="note">
        {data?.reviewNote ?? MONEY_SETUP_REVIEW_NOTE}
      </Alert>
      {sent && (
        <Alert color="green" role="status" withCloseButton closeButtonLabel="Close" onClose={() => setSent(false)} title="Sent for approval">
          The change is waiting for the billing head. It shows here as Waiting for approval.
        </Alert>
      )}
      {query.error && !data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{setupRefusalText(query.error)}</Text>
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
      {data && <PendingCard pending={data.pending} />}
      {data && (
        <Card withBorder>
          <Table withTableBorder verticalSpacing={6} aria-label="Room classes">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Class</Table.Th>
                <Table.Th>Room service</Table.Th>
                <Table.Th>Minimum deposit</Table.Th>
                <Table.Th>Low-balance line</Table.Th>
                <Table.Th>Rule</Table.Th>
                {propose && <Table.Th>Change</Table.Th>}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.classes.map((c) => (
                <Table.Tr key={c.id}>
                  <Table.Td>
                    <Text fw={600} size="sm">
                      {c.name}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {c.code}
                    </Text>
                  </Table.Td>
                  <Table.Td>{c.service ? `${c.service.name} (${c.service.code})` : "-"}</Table.Td>
                  <Table.Td>
                    <Money paise={c.rule?.minimumPaise} />
                  </Table.Td>
                  <Table.Td>
                    <Money paise={c.rule?.lowBalancePaise} />
                  </Table.Td>
                  <Table.Td>
                    <Group gap={6}>
                      {c.rule ? <Badge color={STATUS_COLOR[c.rule.status] ?? "gray"}>{RULE_STATUS_WORDS[c.rule.status] ?? "Unknown"}</Badge> : "No rule"}
                      {waiting(c) && <WaitingBadge />}
                    </Group>
                  </Table.Td>
                  {propose && (
                    <Table.Td>
                      <Group gap={6}>
                        <Button size="compact-xs" variant="default" aria-label={`Change the name and room service of ${c.name}`} onClick={() => open({ kind: "CLASS_UPDATE", cls: c })}>
                          Change name or service
                        </Button>
                        {c.rule && (
                          <Button size="compact-xs" variant="default" aria-label={`Change the deposit rule of ${c.name}`} onClick={() => open({ kind: "DEPOSIT_RULE", cls: c })}>
                            Change deposit rule
                          </Button>
                        )}
                      </Group>
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Card>
      )}
      {dialog && (
        <MoneySetupDialog
          key={`${dialog.kind}-${dialog.cls.id}`}
          {...dialog}
          services={data?.services ?? []}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setSent(true);
          }}
        />
      )}
    </Stack>
  );
}

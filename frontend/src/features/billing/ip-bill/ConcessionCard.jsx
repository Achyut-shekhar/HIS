// The Concession card of the inpatient bill (E3, Billing 5): what the patient owes now and who pays what, the concessions of this admission (waiting,
// approved, rejected, withdrawn), Propose concession (billing executive) and Withdraw (the proposer's own waiting one). A concession lowers only what the
// patient owes (never the package or the payer's part). It is for a user who may read concessions; the buttons follow the server's `youCan` and the
// position's `refusal` (the reason a new one would be refused now); the server checks again. Amounts are integer paise.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, Stack, Table, Text, Title } from "@mantine/core";
import { CONCESSION_REFUSAL_TEXT, CONCESSION_STATUS_LABELS } from "@his/shared/billing-control-rules";
import { Money } from "../../../shared/Money.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { concessionRefusalText } from "../limits/words.js";
import { discountReasonWords } from "../words.js";
import { ProposeConcessionDialog } from "./ProposeConcessionDialog.jsx";
import { useConcessions, useWithdrawConcession } from "./concessions.queries.js";

const STATUS_COLOR = Object.freeze({ PENDING: "yellow", APPROVED: "green", REJECTED: "red", WITHDRAWN: "gray" });

function Fact({ label, children }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      {children}
    </div>
  );
}

export function ConcessionCard({ admissionId }) {
  const query = useConcessions(admissionId);
  const { can } = useAuth();
  const withdraw = useWithdrawConcession();
  const [dialog, setDialog] = useState(false);
  const [notice, setNotice] = useState(null);
  const data = query.data;
  if (!data) {
    // A failed read of this card must not hide the bill: say so quietly.
    return query.error ? (
      <Card withBorder aria-label="Concession">
        <Text size="sm" c="dimmed" role="status">
          The concessions of this admission could not be read.
        </Text>
      </Card>
    ) : null;
  }
  const { position, concessions, youCan } = data;
  // The server's youCan.propose is false while a concession waits or the position refuses one, so the viewer's own permission decides whether the (disabled) button and the reason show.
  const holdsPropose = can(BILLING_PERMISSIONS.concessionPropose, { hospitalWide: true });
  const hasWaiting = concessions.some((c) => c.status === "PENDING");
  const mayPropose = youCan.propose && position.refusal === null && !hasWaiting;
  const blockedWhy = hasWaiting ? "a concession is already waiting for approval" : position.refusal !== null && position.known ? (CONCESSION_REFUSAL_TEXT[position.refusal]?.toLowerCase() ?? "not allowed") : null;
  const blocked = !mayPropose && blockedWhy !== null && (holdsPropose || youCan.propose);
  return (
    <Card withBorder aria-label="Concession">
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={3} size="h4">
            Concession
          </Title>
          {(youCan.propose || blocked) && (
            <Button variant="default" size="xs" disabled={!mayPropose} onClick={() => setDialog(true)}>
              Propose concession
            </Button>
          )}
        </Group>
        {notice && (
          <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
            {notice}
          </Alert>
        )}
        {position.known ? (
          <Group gap="xl">
            <Fact label="Patient owes now (before deposits)">
              <Money paise={position.duePaise} />
            </Fact>
            {position.insured && (
              <Fact label="Payer pays">
                <Money paise={position.payerPaysPaise} />
              </Fact>
            )}
            <Fact label="Patient pays">
              <Money paise={position.patientPaysPaise} />
            </Fact>
            <Fact label="Most a concession can be">
              <Money paise={position.maxConcessionPaise} fw={700} />
            </Fact>
          </Group>
        ) : (
          <Text size="sm" role="status">
            {CONCESSION_REFUSAL_TEXT.NO_FINAL_APPROVAL}.
          </Text>
        )}
        {blocked && blockedWhy !== null && (
          <Text size="sm" c="dimmed" role="status">
            No concession can be proposed now: {blockedWhy}.
          </Text>
        )}
        {concessions.length === 0 ? (
          <Text size="sm" c="dimmed">
            No concession was proposed for this admission.
          </Text>
        ) : (
          <Table aria-label="Concessions" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Proposed</Table.Th>
                <Table.Th ta="right">Amount</Table.Th>
                <Table.Th>Reason</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {concessions.map((c) => (
                <Table.Tr key={c.id} data-concession={c.id}>
                  <Table.Td>
                    {formatInstant(c.proposedAt)}
                    <Text size="xs" c="dimmed">
                      {c.proposedBy.fullName}
                    </Text>
                  </Table.Td>
                  <Table.Td ta="right">
                    <Money paise={c.amountPaise} />
                  </Table.Td>
                  <Table.Td>
                    {c.reasonName ?? discountReasonWords(c.reasonCode)}
                    {c.note ? (
                      <Text size="xs" c="dimmed">
                        {c.note}
                      </Text>
                    ) : null}
                  </Table.Td>
                  <Table.Td>
                    <Badge variant="light" color={STATUS_COLOR[c.status] ?? "gray"}>
                      {CONCESSION_STATUS_LABELS[c.status] ?? c.status}
                    </Badge>
                    {c.status === "PENDING" && c.blockedBy === "above_your_limit" && (
                      <Text size="xs" c="dimmed">
                        Above the billing head's limit: the medical superintendent decides
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td ta="right">
                    {youCan.withdrawIds.includes(c.id) && (
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        color="gray"
                        aria-label="Withdraw the concession"
                        loading={withdraw.isPending && withdraw.variables?.id === c.id}
                        onClick={() => withdraw.mutate({ id: c.id, version: c.version }, { onSuccess: () => setNotice("The concession was withdrawn.") })}
                      >
                        Withdraw
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
        {withdraw.error && (
          <Alert color="red" role="alert">
            {concessionRefusalText(withdraw.error)}
          </Alert>
        )}
      </Stack>
      {dialog && (
        <ProposeConcessionDialog
          admissionId={admissionId}
          position={position}
          onClose={() => setDialog(false)}
          onDone={() => {
            setDialog(false);
            setNotice("The concession was sent for approval. The bill changes only when it is approved.");
          }}
        />
      )}
    </Card>
  );
}

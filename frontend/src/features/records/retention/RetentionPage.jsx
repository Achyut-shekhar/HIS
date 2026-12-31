// Retention (/records/retention; E8): the rules in force for each class and their history. Nothing is deleted when a retention date passes (MR12):
// the Charts page lists what is due for review. Propose change (records.retention.propose) sends a new rule to the medical superintendent, who
// decides it at Approvals; past closures keep their dates. The placeholders the hospital starts with are to be confirmed against the applicable rules.
import { useState } from "react";
import { Alert, Anchor, Button, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { RETENTION_CLASSES, RETENTION_CLASS_LABELS } from "@his/shared/contracts/records";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { ProposeDialog } from "./ProposeDialog.jsx";
import { RETENTION_PERMISSIONS } from "./permissions.js";
import { useRetentionRules } from "./retention.queries.js";
import { ruleText } from "./words.js";

const byClass = (a, b) => RETENTION_CLASSES.indexOf(a.class) - RETENTION_CLASSES.indexOf(b.class);

export function RetentionPage() {
  const { can } = useAuth();
  const query = useRetentionRules();
  const [proposing, setProposing] = useState(null); // the class to start from, "" for none
  const [sent, setSent] = useState(null);
  const inForce = [...(query.data?.inForce ?? [])].sort(byClass);
  const history = [...(query.data?.rules ?? [])].sort((a, b) => byClass(a, b) || b.effectiveFrom.localeCompare(a.effectiveFrom));
  const mayPropose = can(RETENTION_PERMISSIONS.propose);
  return (
    <Stack maw={1100}>
      <PageHeader
        title="Retention"
        action={
          mayPropose ? (
            <Button onClick={() => setProposing("")} aria-label="Propose change">
              Propose change
            </Button>
          ) : null
        }
      >
        <Text size="sm" c="dimmed">
          How long a closed medical record is kept after the stay ends. Nothing is deleted when the date passes: the record is listed as due for review. A change is decided by the medical superintendent.
        </Text>
      </PageHeader>
      {sent && (
        <Alert color="green" role="status" withCloseButton onClose={() => setSent(null)}>
          The change was sent to the medical superintendent.{" "}
          {sent.id && (
            <Anchor component={Link} to={`/approvals/${sent.id}`}>
              Open the request
            </Anchor>
          )}
        </Alert>
      )}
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
      {query.isPending && !query.error && (
        <Center mt="md">
          <Loader />
        </Center>
      )}
      {query.data && (
        <>
          <Text fw={600}>Rules in force</Text>
          {inForce.length === 0 ? (
            <Text c="dimmed" role="status">
              No rule is in force.
            </Text>
          ) : (
            <Table striped aria-label="Rules in force">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Class</Table.Th>
                  <Table.Th>Kept</Table.Th>
                  <Table.Th>From</Table.Th>
                  <Table.Th>Approved</Table.Th>
                  {mayPropose && <Table.Th>Action</Table.Th>}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {inForce.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td>{RETENTION_CLASS_LABELS[r.class]}</Table.Td>
                    <Table.Td>{ruleText(r)}</Table.Td>
                    <Table.Td>{formatDay(r.effectiveFrom)}</Table.Td>
                    <Table.Td>
                      {formatInstant(r.approvedAt)}
                      {r.approvedBy ? ` by ${r.approvedBy.fullName}` : ""}
                    </Table.Td>
                    {mayPropose && (
                      <Table.Td>
                        <Button size="xs" variant="default" aria-label={`Propose a change to ${RETENTION_CLASS_LABELS[r.class]}`} onClick={() => setProposing(r.class)}>
                          Propose change
                        </Button>
                      </Table.Td>
                    )}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
          <Text fw={600} mt="md">
            History
          </Text>
          <Table striped aria-label="Rule history">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Class</Table.Th>
                <Table.Th>Kept</Table.Th>
                <Table.Th>From</Table.Th>
                <Table.Th>Approved</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {history.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td>{RETENTION_CLASS_LABELS[r.class]}</Table.Td>
                  <Table.Td>{ruleText(r)}</Table.Td>
                  <Table.Td>{formatDay(r.effectiveFrom)}</Table.Td>
                  <Table.Td>
                    {formatInstant(r.approvedAt)}
                    {r.approvedBy ? ` by ${r.approvedBy.fullName}` : ""}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </>
      )}
      {proposing !== null && (
        <ProposeDialog
          initialClass={proposing}
          onClose={() => setProposing(null)}
          onDone={(request) => {
            setProposing(null);
            setSent(request ?? {});
          }}
        />
      )}
    </Stack>
  );
}

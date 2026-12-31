// One indent (/stores/indents/:id): its lines with the usual use and the highlight, and Cancel while nothing was issued (the server's youCan.cancel).
// The store keeper goes on to Issue from here (youCan.issue).
import { useState } from "react";
import { Alert, Badge, Button, Group, Modal, Paper, Stack, Table, Text, Textarea } from "@mantine/core";
import { Link, useParams } from "react-router";
import { cancelIndentRequest } from "@his/shared/contracts/stores";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { indentStatusWords, lineCloseReasonWords, storesRefusalText } from "../words.js";
import { firstIssue, HighlightBadge, personName, QueryState, usualUseText } from "../stock/parts.jsx";
import { useCancelIndent, useIndent } from "../stock/stock.queries.js";

function CancelDialog({ indent, onClose }) {
  const cancel = useCancelIndent();
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const send = () => {
    const parsed = cancelIndentRequest.safeParse({ version: indent.version, reason: reason.trim() === "" ? null : reason.trim() });
    if (!parsed.success) return setError(firstIssue(parsed.error));
    setError(null);
    cancel.mutate({ id: indent.id, body: parsed.data }, { onSuccess: onClose });
  };
  return (
    <Modal opened centered title="Cancel this indent" onClose={() => !cancel.isPending && onClose()}>
      <Stack>
        <Text size="sm">Nothing has been issued, so the indent can be cancelled. The store keeper will not see it any more.</Text>
        <Textarea label="Why (optional)" maxLength={200} value={reason} disabled={cancel.isPending} error={error} onChange={(e) => setReason(e.currentTarget.value)} />
        {cancel.isError && (
          <Alert color="red" role="alert">
            {storesRefusalText(cancel.error)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" disabled={cancel.isPending} onClick={onClose}>
            Keep the indent
          </Button>
          <Button color="red" loading={cancel.isPending} onClick={send}>
            Cancel the indent
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export function IndentViewPage() {
  const { indentId } = useParams();
  const q = useIndent(indentId);
  const [cancelling, setCancelling] = useState(false);
  const indent = q.data?.indent;
  return (
    <Stack maw={1000}>
      <PageHeader title={indent ? `Indent ${indent.number}` : "Indent"} parents={[{ label: "Indents", to: "/stores/indents" }]} />
      <QueryState query={q} what="the indent" />
      {indent && (
        <>
          <Paper withBorder p="sm">
            <Stack gap={4}>
              <Text size="sm">
                <Text span fw={600}>
                  Unit:
                </Text>{" "}
                {indent.unit?.name}
              </Text>
              <Text size="sm">
                <Text span fw={600}>
                  State:
                </Text>{" "}
                {indentStatusWords(indent.status)}
              </Text>
              <Text size="sm">
                <Text span fw={600}>
                  Raised:
                </Text>{" "}
                {formatInstant(indent.raisedAt)} by {personName(indent.raisedBy)}
              </Text>
              {indent.note && <Text size="sm">Note: {indent.note}</Text>}
            </Stack>
          </Paper>
          <Table withTableBorder aria-label="Indent lines">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Item</Table.Th>
                <Table.Th ta="right">Requested</Table.Th>
                <Table.Th ta="right">Issued</Table.Th>
                <Table.Th>Usual use</Table.Th>
                <Table.Th>Line</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {indent.lines.map((l) => (
                <Table.Tr key={l.id}>
                  <Table.Td>
                    {l.item.name}
                    {l.item.essential && (
                      <Badge ml={6} variant="light" color="green" tt="none">
                        Essential
                      </Badge>
                    )}
                  </Table.Td>
                  <Table.Td ta="right">{l.requested}</Table.Td>
                  <Table.Td ta="right">{l.issued}</Table.Td>
                  <Table.Td>
                    <Text size="sm">{usualUseText(l.usualMonthlyUse)}</Text>
                    <HighlightBadge highlight={l.highlight} />
                  </Table.Td>
                  <Table.Td>{l.closedReason ? `Closed: ${lineCloseReasonWords(l.closedReason)}` : l.issued >= l.requested ? "Issued in full" : ""}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Group>
            {indent.youCan?.cancel && (
              <Button color="red" variant="light" onClick={() => setCancelling(true)}>
                Cancel indent
              </Button>
            )}
            {indent.youCan?.issue && (
              <Button component={Link} to={`/stores/issue/${indent.id}`}>
                Issue
              </Button>
            )}
          </Group>
          {cancelling && <CancelDialog indent={indent} onClose={() => setCancelling(false)} />}
        </>
      )}
    </Stack>
  );
}

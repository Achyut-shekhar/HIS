// One issue (/stores/issues/:id): its batch rows and who issued it. A consuming unit's person Acknowledges it (youCan.acknowledge): per line the units
// received, by default all of them; receiving less needs a reason, and the shortfall is shown to the materials manager on the Issue page. No stock moves.
// An issue to a store is received on Receive transfers instead.
import { useState } from "react";
import { Alert, Badge, Button, Paper, Stack, Table, Text, Textarea, TextInput } from "@mantine/core";
import { Link, useParams } from "react-router";
import { acknowledgeIssueRequest } from "@his/shared/contracts/stores";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { issueStatusWords, storesRefusalText } from "../words.js";
import { firstIssue, personName, QueryState } from "../stock/parts.jsx";
import { useAcknowledge, useIssueOf } from "../stock/stock.queries.js";

/** The issue's batch rows summed per indent line: [{ lineId, item, issued }] in the order the lines first appear. */
function linesOf(rows) {
  const lines = new Map();
  for (const r of rows) {
    const line = lines.get(r.lineId) ?? { lineId: r.lineId, item: r.item, issued: 0 };
    line.issued += r.units;
    lines.set(r.lineId, line);
  }
  return [...lines.values()];
}

function AcknowledgeForm({ issue }) {
  const acknowledge = useAcknowledge();
  const lines = linesOf(issue.rows);
  const [received, setReceived] = useState(() => Object.fromEntries(lines.map((l) => [l.lineId, String(l.issued)])));
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const short = lines.some((l) => Number(received[l.lineId]) < l.issued);
  const send = () => {
    const body = {
      version: issue.version,
      lines: lines.map((l) => ({ lineId: l.lineId, receivedUnits: received[l.lineId].trim() === "" ? Number.NaN : Number(received[l.lineId]) })),
      reason: short && reason.trim() !== "" ? reason.trim() : null,
    };
    for (const l of lines) {
      const n = body.lines.find((x) => x.lineId === l.lineId).receivedUnits;
      if (!Number.isInteger(n) || n < 0) return setError(`Enter whole units received for ${l.item.name}`);
      if (n > l.issued) return setError(`${l.item.name}: no more than the ${l.issued} issued can be received`);
    }
    if (short && body.reason === null) return setError("Say why less was received (at least 3 characters)");
    const parsed = acknowledgeIssueRequest.safeParse(body);
    if (!parsed.success) return setError(firstIssue(parsed.error));
    setError(null);
    acknowledge.mutate({ id: issue.id, body: parsed.data });
  };
  return (
    <Stack aria-label="Acknowledge">
      <Text fw={600}>Acknowledge</Text>
      <Text size="sm" c="dimmed">
        Confirm what your unit received. Nothing moves in stock; a shortfall is shown to the materials manager.
      </Text>
      <Table withTableBorder aria-label="Received per item">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Item</Table.Th>
            <Table.Th ta="right">Issued</Table.Th>
            <Table.Th w={160}>Received</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {lines.map((l) => (
            <Table.Tr key={l.lineId}>
              <Table.Td>{l.item.name}</Table.Td>
              <Table.Td ta="right">{l.issued}</Table.Td>
              <Table.Td>
                <TextInput
                  aria-label={`Received of ${l.item.name}`}
                  inputMode="numeric"
                  autoComplete="off"
                  disabled={acknowledge.isPending}
                  value={received[l.lineId]}
                  onChange={(e) => {
                    const value = e.currentTarget.value;
                    setReceived((r) => ({ ...r, [l.lineId]: value }));
                    setError(null);
                  }}
                />
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {short && <Textarea label="Why was less received?" withAsterisk maxLength={200} value={reason} disabled={acknowledge.isPending} onChange={(e) => setReason(e.currentTarget.value)} />}
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {acknowledge.isError && (
        <Alert color="red" role="alert">
          {storesRefusalText(acknowledge.error)}
        </Alert>
      )}
      <Button w="fit-content" loading={acknowledge.isPending} onClick={send}>
        Acknowledge
      </Button>
    </Stack>
  );
}

export function IssueViewPage() {
  const { issueId } = useParams();
  const q = useIssueOf(issueId);
  const issue = q.data?.issue;
  return (
    <Stack maw={1000}>
      <PageHeader title={issue ? `Issue ${issue.number}` : "Issue"} parents={[{ label: "Indents", to: "/stores/indents" }]} />
      <QueryState query={q} what="the issue" />
      {issue && (
        <>
          <Paper withBorder p="sm">
            <Stack gap={4}>
              <Text size="sm">
                Indent{" "}
                <Text span fw={600} inherit>
                  {issue.indentNumber}
                </Text>{" "}
                to {issue.toUnit?.name}
              </Text>
              <Text size="sm">
                State: {issueStatusWords(issue.status)}
                {issue.short && (
                  <Badge ml={6} color="red" variant="light" tt="none">
                    Short by {issue.shortUnits}
                  </Badge>
                )}
              </Text>
              <Text size="sm">
                Issued {formatInstant(issue.issuedAt)} by {personName(issue.issuedBy)}
              </Text>
              {issue.receivedAt && (
                <Text size="sm">
                  Received {formatInstant(issue.receivedAt)} by {personName(issue.receivedBy)}
                </Text>
              )}
              {issue.shortReason && <Text size="sm">Reason for the shortfall: {issue.shortReason}</Text>}
            </Stack>
          </Paper>
          <Table withTableBorder aria-label="Batches issued">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Item</Table.Th>
                <Table.Th>Batch</Table.Th>
                <Table.Th>Expiry</Table.Th>
                <Table.Th ta="right">Issued</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {issue.rows.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td>{r.item.name}</Table.Td>
                  <Table.Td ff="monospace">{r.batchNo}</Table.Td>
                  <Table.Td>{formatDay(r.expiryDate)}</Table.Td>
                  <Table.Td ta="right">{r.units}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {issue.toStore && issue.youCan?.receive && (
            <Button component={Link} to={`/stores/transfers/${issue.id}`} w="fit-content">
              Receive this transfer
            </Button>
          )}
          {issue.youCan?.acknowledge && <AcknowledgeForm key={issue.version} issue={issue} />}
        </>
      )}
    </Stack>
  );
}

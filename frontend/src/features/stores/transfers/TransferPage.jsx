// Receive one transfer (/stores/transfers/:id): per batch the units that arrived (by default all of what was issued; never more). A shortfall needs a
// reason and becomes a transit loss, a stock adjustment sent for approval for the units still in transit (the materials manager or the medical
// superintendent decides, within their limit). One Idempotency-Key per attempt.
import { useState } from "react";
import { Alert, Anchor, Button, Paper, Stack, Table, Text, Textarea, TextInput } from "@mantine/core";
import { Link, useParams } from "react-router";
import { receiveTransferRequest } from "@his/shared/contracts/stores";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { issueStatusWords, storesRefusalText } from "../words.js";
import { firstIssue, personName, QueryState } from "../stock/parts.jsx";
import { useReceiveTransfer, useTransfer } from "../stock/stock.queries.js";

function ReceiveForm({ transfer, onDone }) {
  const receive = useReceiveTransfer();
  const attempt = useAttemptKey();
  const [received, setReceived] = useState(() => Object.fromEntries(transfer.rows.map((r) => [r.id, String(r.units)])));
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const short = transfer.rows.some((r) => Number(received[r.id]) < r.units);
  const send = () => {
    for (const r of transfer.rows) {
      const text = received[r.id].trim();
      const n = text === "" ? Number.NaN : Number(text);
      if (!Number.isInteger(n) || n < 0) return setError(`Enter whole units received for ${r.item.name}, batch ${r.batchNo}`);
      if (n > r.units) return setError(`${r.item.name}, batch ${r.batchNo}: no more than the ${r.units} issued can be received`);
    }
    const body = { version: transfer.version, rows: transfer.rows.map((r) => ({ rowId: r.id, receivedUnits: Number(received[r.id]) })), reason: short && reason.trim() !== "" ? reason.trim() : null };
    if (short && body.reason === null) return setError("Say why less was received (at least 3 characters)");
    const parsed = receiveTransferRequest.safeParse(body);
    if (!parsed.success) return setError(firstIssue(parsed.error));
    setError(null);
    receive.mutate({ id: transfer.id, body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: (answer) => {
      attempt.renew();
      onDone(answer);
    } });
  };
  return (
    <Stack aria-label="Receive">
      <Table withTableBorder aria-label="Batches to receive">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Item</Table.Th>
            <Table.Th>Batch</Table.Th>
            <Table.Th>Expiry</Table.Th>
            <Table.Th ta="right">Issued</Table.Th>
            <Table.Th w={160}>Received</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {transfer.rows.map((r) => (
            <Table.Tr key={r.id}>
              <Table.Td>{r.item.name}</Table.Td>
              <Table.Td ff="monospace">{r.batchNo}</Table.Td>
              <Table.Td>{formatDay(r.expiryDate)}</Table.Td>
              <Table.Td ta="right">{r.units}</Table.Td>
              <Table.Td>
                <TextInput
                  aria-label={`Received of ${r.item.name}, batch ${r.batchNo}`}
                  inputMode="numeric"
                  autoComplete="off"
                  disabled={receive.isPending}
                  value={received[r.id]}
                  onChange={(e) => {
                    const value = e.currentTarget.value;
                    setReceived((all) => ({ ...all, [r.id]: value }));
                    setError(null);
                  }}
                />
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {short && (
        <>
          <Alert color="orange" role="status">
            Less arrived than was issued. The difference is written off as a transit loss once it is approved.
          </Alert>
          <Textarea label="Why was less received?" withAsterisk maxLength={200} value={reason} disabled={receive.isPending} onChange={(e) => setReason(e.currentTarget.value)} />
        </>
      )}
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {receive.isError && (
        <Alert color="red" role="alert">
          {storesRefusalText(receive.error)}
        </Alert>
      )}
      <Button w="fit-content" loading={receive.isPending} onClick={send}>
        Receive
      </Button>
    </Stack>
  );
}

export function TransferPage() {
  const { transferId } = useParams();
  const q = useTransfer(transferId);
  const [result, setResult] = useState(null);
  const transfer = q.data?.transfer;
  return (
    <Stack maw={1000}>
      <PageHeader title={transfer ? `Transfer ${transfer.number}` : "Transfer"} parents={[{ label: "Receive transfers", to: "/stores/transfers" }]} />
      <QueryState query={q} what="the transfer" />
      {result && (
        <Alert color="green" role="status" title="Received">
          <Text size="sm">The units that arrived are in the store now.</Text>
          {result.adjustment && result.approvalRequest && (
            <Text size="sm">
              A transit loss of <Money paise={result.adjustment.valuePaise} /> was sent for approval.{" "}
              <Anchor component={Link} to={`/approvals/${result.approvalRequest.id}`}>
                Open the request
              </Anchor>
            </Text>
          )}
        </Alert>
      )}
      {transfer && (
        <>
          <Paper withBorder p="sm">
            <Stack gap={4}>
              <Text size="sm">To {transfer.toUnit?.name}</Text>
              <Text size="sm">State: {issueStatusWords(transfer.status)}</Text>
              <Text size="sm">
                Issued {formatInstant(transfer.issuedAt)} by {personName(transfer.issuedBy)}
              </Text>
              {transfer.receivedAt && (
                <Text size="sm">
                  Received {formatInstant(transfer.receivedAt)} by {personName(transfer.receivedBy)}
                </Text>
              )}
              {transfer.shortReason && <Text size="sm">Reason for the shortfall: {transfer.shortReason}</Text>}
            </Stack>
          </Paper>
          {transfer.status === "IN_TRANSIT" && transfer.youCan?.receive && !result && <ReceiveForm key={transfer.version} transfer={transfer} onDone={setResult} />}
          {transfer.status !== "IN_TRANSIT" && (
            <Table withTableBorder aria-label="Batches received">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Item</Table.Th>
                  <Table.Th>Batch</Table.Th>
                  <Table.Th ta="right">Issued</Table.Th>
                  <Table.Th ta="right">Received</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {transfer.rows.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td>{r.item.name}</Table.Td>
                    <Table.Td ff="monospace">{r.batchNo}</Table.Td>
                    <Table.Td ta="right">{r.units}</Table.Td>
                    <Table.Td ta="right">{r.receivedUnits ?? ""}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </>
      )}
    </Stack>
  );
}

// One count (/stores/counts/:id). While it is OPEN the sheet is BLIND: item, batch and expiry, never the system quantity, and a box for the units
// counted (Save counts stamps the time each was counted; saving again overwrites). A batch found that the store has no record of is noted, never added to
// stock by an adjustment. Submit asks the server to find the differences: where one has no reason the server answers count_lines_missing with the ids of the lines;
// the ids, and the reason boxes of those lines appear (a reason from the list; Other needs a note). Once submitted the sheet shows the system quantity
// at the moment each line was counted, the difference and the reason, and the adjustment waiting for approval.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Group, Modal, NativeSelect, Paper, Stack, Table, Text, Textarea, TextInput, Title } from "@mantine/core";
import { Link, useParams } from "react-router";
import { cancelCountRequest, COUNT_REASONS, noteUnrecordedBatchRequest, recordCountRequest, submitCountRequest } from "@his/shared/contracts/stores";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { countReasonWords, countStatusWords, storesRefusalText } from "../words.js";
import { firstIssue, personName, QueryState } from "../stock/parts.jsx";
import { useCancelCount, useCount, useNoteUnrecorded, useRecordCount, useStoreItems, useSubmitCount } from "../stock/stock.queries.js";

const REASON_OPTIONS = [{ value: "", label: "Choose why" }, ...COUNT_REASONS.map((r) => ({ value: r, label: countReasonWords(r) }))];

function CancelDialog({ count, onClose }) {
  const cancel = useCancelCount();
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const send = () => {
    const parsed = cancelCountRequest.safeParse({ version: count.version, reason: reason.trim() });
    if (!parsed.success) return setError(firstIssue(parsed.error));
    setError(null);
    cancel.mutate({ id: count.id, body: parsed.data }, { onSuccess: onClose });
  };
  return (
    <Modal opened centered title="Cancel this count" onClose={() => !cancel.isPending && onClose()}>
      <Stack>
        <Text size="sm">The counts entered so far are kept on record. The store can then be counted again.</Text>
        <Textarea label="Why" withAsterisk maxLength={200} value={reason} error={error} disabled={cancel.isPending} onChange={(e) => setReason(e.currentTarget.value)} />
        {cancel.isError && (
          <Alert color="red" role="alert">
            {storesRefusalText(cancel.error)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={cancel.isPending}>
            Keep counting
          </Button>
          <Button color="red" loading={cancel.isPending} onClick={send}>
            Cancel the count
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function UnrecordedForm({ count }) {
  const note = useNoteUnrecorded();
  const attempt = useAttemptKey();
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const found = useStoreItems(q);
  const [item, setItem] = useState(null);
  const [batchNo, setBatchNo] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [units, setUnits] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState(null);
  const send = () => {
    const parsed = noteUnrecordedBatchRequest.safeParse({ itemId: item?.id, batchNo: batchNo.trim(), expiryDate, units: Number(units), note: text.trim() === "" ? null : text.trim() });
    if (!parsed.success) return setError(item ? firstIssue(parsed.error) : "Choose the item");
    setError(null);
    note.mutate(
      { id: count.id, body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          setItem(null);
          setBatchNo("");
          setExpiryDate("");
          setUnits("");
          setText("");
        },
      },
    );
  };
  return (
    <Card withBorder aria-label="Batch with no record">
      <Stack gap="xs">
        <Title order={4}>A batch the store has no record of</Title>
        <Text size="sm" c="dimmed">
          Note it here. It is shown on the review and is never added to stock by an adjustment: stock comes in only by receipt or transfer.
        </Text>
        {!item && (
          <>
            <Group align="flex-end">
              <TextInput label="Find the item" autoComplete="off" spellCheck={false} w={280} value={typed} onChange={(e) => setTyped(e.currentTarget.value)} />
              <Button variant="default" onClick={() => setQ(typed.trim())}>
                Search items
              </Button>
            </Group>
            {(found.data?.items ?? []).map((i) => (
              <Group key={i.id} justify="space-between">
                <Text size="sm">{i.name}</Text>
                <Button size="xs" variant="light" aria-label={`Choose ${i.name}`} onClick={() => setItem(i)}>
                  Choose
                </Button>
              </Group>
            ))}
          </>
        )}
        {item && (
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              {item.name}{" "}
              <Button size="compact-xs" variant="subtle" onClick={() => setItem(null)}>
                Change
              </Button>
            </Text>
            <Group align="flex-start">
              <TextInput label="Batch number" autoComplete="off" w={160} value={batchNo} onChange={(e) => setBatchNo(e.currentTarget.value)} />
              <TextInput label="Expiry date" type="date" w={170} value={expiryDate} onChange={(e) => setExpiryDate(e.currentTarget.value)} />
              <TextInput label="Units found" inputMode="numeric" autoComplete="off" w={130} value={units} onChange={(e) => setUnits(e.currentTarget.value)} />
              <TextInput label="Note (optional)" maxLength={200} w={240} value={text} onChange={(e) => setText(e.currentTarget.value)} />
            </Group>
            <Button w="fit-content" variant="default" loading={note.isPending} onClick={send}>
              Note this batch
            </Button>
          </Stack>
        )}
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        {note.isError && (
          <Alert color="red" role="alert">
            {storesRefusalText(note.error)}
          </Alert>
        )}
      </Stack>
    </Card>
  );
}

function BlindSheet({ count }) {
  const record = useRecordCount();
  const submit = useSubmitCount();
  const attempt = useAttemptKey();
  // What is typed, by line; a line not touched shows what was saved. The system quantity is never on this sheet.
  const [typed, setTyped] = useState({});
  const [reasons, setReasons] = useState({}); // lineId -> { reason, note }
  const [needing, setNeeding] = useState(() => new Set()); // lineIds the server asked a reason for
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const shown = (l) => typed[l.id] ?? (l.countedUnits === null ? "" : String(l.countedUnits));
  // A line the server already named as different is final (count_line_frozen): its figure is locked and only its reason is added.
  const frozen = (l) => l.revealed === true || needing.has(l.id);
  const changed = count.lines.filter((l) => !frozen(l) && typed[l.id] !== undefined && typed[l.id].trim() !== "" && typed[l.id].trim() !== String(l.countedUnits));
  const uncounted = count.lines.filter((l) => l.countedUnits === null);
  const saveCounts = () => {
    const entries = changed.map((l) => ({ lineId: l.id, countedUnits: Number(typed[l.id]) }));
    const parsed = recordCountRequest.safeParse({ entries });
    if (!parsed.success) return setError(firstIssue(parsed.error));
    setError(null);
    record.mutate({ id: count.id, body: parsed.data }, { onSuccess: () => setTyped({}) });
  };
  const send = () => {
    const list = [...needing].map((lineId) => ({ lineId, reason: reasons[lineId]?.reason ?? "", note: (reasons[lineId]?.note ?? "").trim() === "" ? null : reasons[lineId].note.trim() }));
    const parsed = submitCountRequest.safeParse({ version: count.version, reasons: list.filter((r) => r.reason !== "") });
    if (!parsed.success) return setError(firstIssue(parsed.error));
    if (list.some((r) => r.reason === "")) return setError("Choose why the count differs for every line marked");
    setError(null);
    submit.mutate(
      { id: count.id, body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: (answer) => {
          attempt.renew();
          setResult(answer);
        },
        onError: (err) => {
          // The server names the ids of the count lines that still need a reason (a line not counted yet is only reported by the hint).
          if (err.code === "count_lines_missing" && Array.isArray(err.problem?.lines)) {
            const named = new Set(err.problem.lines);
            setNeeding(new Set(count.lines.filter((l) => named.has(l.id) && l.countedUnits !== null).map((l) => l.id)));
          }
        },
      },
    );
  };
  if (result) {
    return (
      <Alert color="green" role="status" title="Count submitted">
        {result.adjustment ? (
          <Text size="sm">
            The differences were sent for approval as stock adjustment {result.adjustment.number}.{" "}
            {result.approvalRequest && (
              <Anchor component={Link} to={`/approvals/${result.approvalRequest.id}`}>
                Open the request
              </Anchor>
            )}
          </Text>
        ) : (
          <Text size="sm">No difference was found: the count is closed.</Text>
        )}
      </Alert>
    );
  }
  const noteMissing = submit.error?.code === "count_lines_missing";
  return (
    <Stack>
      <Table withTableBorder aria-label="Count sheet">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Item</Table.Th>
            <Table.Th>Batch</Table.Th>
            <Table.Th>Expiry</Table.Th>
            <Table.Th w={160}>Units counted</Table.Th>
            <Table.Th>Counted at</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {count.lines.map((l) => (
            <Table.Tr key={l.id} data-line={l.id}>
              <Table.Td>{l.item.name}</Table.Td>
              <Table.Td ff="monospace">{l.batchNo}</Table.Td>
              <Table.Td>{formatDay(l.expiryDate)}</Table.Td>
              <Table.Td>
                <TextInput
                  aria-label={`Units counted of ${l.item.name}, batch ${l.batchNo}`}
                  inputMode="numeric"
                  autoComplete="off"
                  disabled={record.isPending || submit.isPending || frozen(l)}
                  value={shown(l)}
                  onChange={(e) => {
                    const value = e.currentTarget.value;
                    setTyped((t) => ({ ...t, [l.id]: value }));
                    setError(null);
                  }}
                />
              </Table.Td>
              <Table.Td>{l.countedAt ? formatInstant(l.countedAt) : ""}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Button w="fit-content" variant="default" disabled={changed.length === 0} loading={record.isPending} onClick={saveCounts}>
        Save counts
      </Button>
      {record.isError && (
        <Alert color="red" role="alert">
          {storesRefusalText(record.error)}
        </Alert>
      )}
      <UnrecordedForm count={count} />
      {needing.size > 0 && (
        <Card withBorder aria-label="Reasons for the differences">
          <Stack gap="sm">
            <Title order={4}>Why do these differ?</Title>
            <Text size="sm" c="dimmed">
              The counts below do not match the system. Give a reason for each.
            </Text>
            {count.lines
              .filter((l) => needing.has(l.id))
              .map((l) => {
                const r = reasons[l.id] ?? { reason: "", note: "" };
                return (
                  <Group key={l.id} align="flex-start">
                    <Text size="sm" w={260}>
                      {l.item.name}, batch {l.batchNo}
                    </Text>
                    <NativeSelect
                      aria-label={`Reason for ${l.item.name}, batch ${l.batchNo}`}
                      data={REASON_OPTIONS}
                      value={r.reason}
                      onChange={(e) => {
                        const { value } = e.currentTarget;
                        setReasons((all) => ({ ...all, [l.id]: { ...r, reason: value } }));
                      }}
                    />
                    {r.reason === "OTHER" && (
                      <TextInput
                        aria-label={`Note for ${l.item.name}, batch ${l.batchNo}`}
                        placeholder="Add a note"
                        maxLength={200}
                        value={r.note}
                        onChange={(e) => {
                          const { value } = e.currentTarget;
                          setReasons((all) => ({ ...all, [l.id]: { ...r, note: value } }));
                        }}
                      />
                    )}
                  </Group>
                );
              })}
          </Stack>
        </Card>
      )}
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {submit.isError && (
        <Alert color={noteMissing ? "orange" : "red"} role="alert">
          {noteMissing && needing.size > 0 ? "Give a reason for each difference marked above, then submit again." : storesRefusalText(submit.error)}
        </Alert>
      )}
      {changed.length > 0 && (
        <Text size="sm" c="dimmed">
          Save your counts before you submit.
        </Text>
      )}
      {uncounted.length > 0 && changed.length === 0 && (
        <Text size="sm" c="dimmed">
          {uncounted.length} batch{uncounted.length === 1 ? "" : "es"} still to count.
        </Text>
      )}
      <Button w="fit-content" disabled={changed.length > 0 || uncounted.length > 0 || !count.youCan?.submit} loading={submit.isPending} onClick={send}>
        Submit the count
      </Button>
    </Stack>
  );
}

function SubmittedSheet({ count }) {
  return (
    <Table withTableBorder aria-label="Count review">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Item</Table.Th>
          <Table.Th>Batch</Table.Th>
          <Table.Th ta="right">System</Table.Th>
          <Table.Th ta="right">Counted</Table.Th>
          <Table.Th ta="right">Difference</Table.Th>
          <Table.Th>Reason</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {count.lines.map((l) => (
          <Table.Tr key={l.id}>
            <Table.Td>{l.item.name}</Table.Td>
            <Table.Td ff="monospace">{l.batchNo}</Table.Td>
            <Table.Td ta="right">{l.systemUnits ?? ""}</Table.Td>
            <Table.Td ta="right">{l.countedUnits ?? ""}</Table.Td>
            <Table.Td ta="right">{l.differenceUnits ?? ""}</Table.Td>
            <Table.Td>{l.reason ? `${countReasonWords(l.reason)}${l.note ? `: ${l.note}` : ""}` : ""}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

export function CountPage() {
  const { countId } = useParams();
  const q = useCount(countId);
  const [cancelling, setCancelling] = useState(false);
  const count = q.data?.count;
  const open = count?.status === "OPEN";
  return (
    <Stack maw={1000}>
      <PageHeader title={count ? `Count ${count.number}` : "Count"} parents={[{ label: "Stock counts", to: "/stores/counts" }]} />
      <QueryState query={q} what="the count" />
      {count && (
        <>
          <Paper withBorder p="sm">
            <Stack gap={4}>
              <Text size="sm">
                {count.store?.name}, {count.itemKind ? count.itemKind.toLowerCase() : "all items"}
              </Text>
              <Text size="sm">
                State:{" "}
                <Badge variant="light" tt="none">
                  {countStatusWords(count.status)}
                </Badge>
              </Text>
              <Text size="sm">
                Started {formatInstant(count.startedAt)} by {personName(count.startedBy)}
              </Text>
              {count.adjustmentId && (
                <Anchor component={Link} to={`/stores/adjustments/${count.adjustmentId}`} size="sm">
                  Open the stock adjustment
                </Anchor>
              )}
            </Stack>
          </Paper>
          {open && count.youCan?.record && <BlindSheet key={count.version} count={count} />}
          {open && !count.youCan?.record && (
            <Alert color="gray" role="status">
              This count is in progress. Only the person with the count grant for this store enters it.
            </Alert>
          )}
          {!open && <SubmittedSheet count={count} />}
          {count.unrecorded.length > 0 && (
            <Table withTableBorder aria-label="Batches with no record">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Found, not on record</Table.Th>
                  <Table.Th>Batch</Table.Th>
                  <Table.Th>Expiry</Table.Th>
                  <Table.Th ta="right">Units</Table.Th>
                  <Table.Th>Note</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {count.unrecorded.map((u) => (
                  <Table.Tr key={u.id}>
                    <Table.Td>{u.item.name}</Table.Td>
                    <Table.Td ff="monospace">{u.batchNo}</Table.Td>
                    <Table.Td>{formatDay(u.expiryDate)}</Table.Td>
                    <Table.Td ta="right">{u.units}</Table.Td>
                    <Table.Td>{u.note ?? ""}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
          {open && count.youCan?.cancel && (
            <Button w="fit-content" color="red" variant="light" onClick={() => setCancelling(true)}>
              Cancel count
            </Button>
          )}
          {cancelling && <CancelDialog count={count} onClose={() => setCancelling(false)} />}
        </>
      )}
    </Stack>
  );
}

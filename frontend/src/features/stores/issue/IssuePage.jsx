// Issue one indent (/stores/issue/:id): per line what was requested, what was issued, what is still wanted, the main store's usable stock and the batches
// the server will take (earliest expiry first; an expired batch is shown and never taken). The keeper enters the units to issue (at most what is still
// wanted and in stock) and/or closes a line with a reason (the rest of it is not issued). One Idempotency-Key per attempt. A refusal for stock reads the
// plan again.
import { useState } from "react";
import { Alert, Badge, Button, Group, NativeSelect, Paper, Stack, Table, Text, TextInput } from "@mantine/core";
import { Link, useParams } from "react-router";
import { issueRequest, LINE_CLOSE_REASONS } from "@his/shared/contracts/stores";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { indentStatusWords, lineCloseReasonWords, storesRefusalText } from "../words.js";
import { firstIssue, HighlightBadge, QueryState } from "../stock/parts.jsx";
import { useIssue, useIssuePlan } from "../stock/stock.queries.js";

const CLOSE_OPTIONS = [{ value: "", label: "Do not close" }, ...LINE_CLOSE_REASONS.map((r) => ({ value: r, label: lineCloseReasonWords(r) }))];

// done is the answer: issue is null when lines were only closed (nothing left the store).
function Done({ done }) {
  if (!done.issue) {
    return (
      <Alert color="green" role="status" title="Lines closed">
        <Group gap="md">
          <Text size="sm">Nothing was issued. The indent {done.indent?.number} is now {indentStatusWords(done.indent?.status).toLowerCase()}.</Text>
          <Button component={Link} to="/stores/issue" size="xs" variant="light">
            Back to Issue
          </Button>
        </Group>
      </Alert>
    );
  }
  const issue = done.issue;
  return (
    <Alert color="green" role="status" title={`Issued ${issue.number}`}>
      <Group gap="md">
        <Text size="sm">
          {issue.totalUnits} units {issue.toStore ? `sent to ${issue.toUnit?.name}; they are in transit until the store receives them.` : `issued to ${issue.toUnit?.name}; the unit acknowledges what it received.`}
        </Text>
        <Button component={Link} to="/stores/issue" size="xs" variant="light">
          Back to Issue
        </Button>
      </Group>
    </Alert>
  );
}

function PlanForm({ plan, onDone }) {
  const issue = useIssue();
  const attempt = useAttemptKey();
  const open = plan.lines.filter((l) => !l.closedReason && l.remaining > 0);
  const [entry, setEntry] = useState(() =>
    Object.fromEntries(open.map((l) => [l.lineId, { units: l.suggestedPicks.reduce((sum, p) => sum + p.units, 0) > 0 ? String(l.suggestedPicks.reduce((sum, p) => sum + p.units, 0)) : "", close: "", note: "" }])),
  );
  const [error, setError] = useState(null);
  const change = (lineId, patch) => {
    setEntry((e) => ({ ...e, [lineId]: { ...e[lineId], ...patch } }));
    setError(null);
  };
  const send = () => {
    const lines = [];
    for (const l of open) {
      const e = entry[l.lineId];
      const units = e.units.trim() === "" ? 0 : Number(e.units);
      if (!Number.isInteger(units) || units < 0) return setError(`Enter whole units for ${l.item.name}`);
      if (units > l.maxIssue) return setError(`At most ${l.maxIssue} units of ${l.item.name} can be issued now`);
      if (units === 0 && e.close === "") continue;
      lines.push({ lineId: l.lineId, units, close: e.close === "" ? null : { reason: e.close, note: e.note.trim() === "" ? null : e.note.trim() } });
    }
    const parsed = issueRequest.safeParse({ version: plan.indent.version, lines });
    if (!parsed.success) return setError(firstIssue(parsed.error));
    setError(null);
    issue.mutate({ id: plan.indent.id, body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: (answer) => {
      attempt.renew();
      onDone(answer);
    } });
  };
  return (
    <Stack>
      <Table withTableBorder aria-label="Issue lines">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Item</Table.Th>
            <Table.Th ta="right">Requested</Table.Th>
            <Table.Th ta="right">Issued so far</Table.Th>
            <Table.Th ta="right">In stock (usable)</Table.Th>
            <Table.Th>Batches the system will take</Table.Th>
            <Table.Th w={130}>Units to issue</Table.Th>
            <Table.Th w={200}>Close the line</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {plan.lines.map((l) => {
            const e = entry[l.lineId];
            const batchOf = new Map(l.batches.map((b) => [b.batchId, b]));
            return (
              <Table.Tr key={l.lineId}>
                <Table.Td>
                  {l.item.name}
                  <div>
                    <HighlightBadge highlight={l.highlight} />
                  </div>
                </Table.Td>
                <Table.Td ta="right">{l.requested}</Table.Td>
                <Table.Td ta="right">{l.issued}</Table.Td>
                <Table.Td ta="right">{l.usableStock}</Table.Td>
                <Table.Td>
                  {l.batches.map((b) => (
                    <Text key={b.batchId} size="sm" c={b.expired ? "red" : undefined}>
                      {b.batchNo}, expires {formatDay(b.expiryDate)}, {b.onHand} on hand{b.expired ? " (expired, not taken)" : ""}
                    </Text>
                  ))}
                  {l.suggestedPicks.map((p) => (
                    <Text key={p.batchId} size="xs" c="dimmed">
                      Takes {p.units} from {batchOf.get(p.batchId)?.batchNo}
                    </Text>
                  ))}
                </Table.Td>
                {e ? (
                  <>
                    <Table.Td>
                      <TextInput aria-label={`Units to issue of ${l.item.name}`} inputMode="numeric" autoComplete="off" disabled={issue.isPending} value={e.units} onChange={(ev) => change(l.lineId, { units: ev.currentTarget.value })} />
                    </Table.Td>
                    <Table.Td>
                      <NativeSelect aria-label={`Close the line of ${l.item.name}`} disabled={issue.isPending} data={CLOSE_OPTIONS} value={e.close} onChange={(ev) => change(l.lineId, { close: ev.currentTarget.value })} />
                      {e.close === "OTHER" && (
                        <TextInput aria-label={`Note for ${l.item.name}`} placeholder="Add a note" maxLength={200} mt={4} value={e.note} onChange={(ev) => change(l.lineId, { note: ev.currentTarget.value })} />
                      )}
                    </Table.Td>
                  </>
                ) : (
                  <Table.Td colSpan={2}>
                    <Text size="sm" c="dimmed">
                      {l.closedReason ? `Closed: ${lineCloseReasonWords(l.closedReason)}` : "Issued in full"}
                    </Text>
                  </Table.Td>
                )}
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {issue.isError && (
        <Alert color="red" role="alert">
          {storesRefusalText(issue.error)}
        </Alert>
      )}
      <Group>
        <Button disabled={open.length === 0} loading={issue.isPending} onClick={send}>
          Issue
        </Button>
      </Group>
    </Stack>
  );
}

export function IssuePage() {
  const { indentId } = useParams();
  const q = useIssuePlan(indentId);
  const plan = q.data;
  const [done, setDone] = useState(null);
  return (
    <Stack maw={1100}>
      <PageHeader title={plan ? `Issue ${plan.indent.number}` : "Issue an indent"} parents={[{ label: "Issue", to: "/stores/issue" }]}>
        {plan && (
          <Paper withBorder p="xs">
            <Group gap="md">
              <Text size="sm">Unit: {plan.indent.unit?.name}</Text>
              {plan.toStore && (
                <Badge variant="light" tt="none">
                  Goes to a store: in transit until it is received
                </Badge>
              )}
              {plan.indent.note && <Text size="sm">Note: {plan.indent.note}</Text>}
            </Group>
          </Paper>
        )}
      </PageHeader>
      <QueryState query={q} what="the indent" />
      {done && <Done done={done} />}
      {plan && !done && <PlanForm key={`${plan.indent.id}-${plan.indent.version}`} plan={plan} onDone={setDone} />}
    </Stack>
  );
}

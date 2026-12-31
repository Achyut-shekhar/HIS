// Raise an indent (/stores/indents/new): choose one of MY units, find the items, enter the units, then "Check usual use". The check (POST
// /pharmacy/indents/usual-use, which saves nothing) shows each line's usual monthly use and marks a line above 1.5 times it, or with no use in 90 days,
// BEFORE anything is saved; the highlight never blocks. "Raise the indent" then sends it (one Idempotency-Key per attempt, the body checked with the
// shared schema). The units are whole units (tablets, ampoules, pieces), never packs.
import { useState } from "react";
import { Alert, Button, Card, Group, NativeSelect, Stack, Table, Text, Textarea, TextInput } from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { useNavigate } from "react-router";
import { MAX_LINES, raiseIndentRequest } from "@his/shared/contracts/stores";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { storesRefusalText } from "../words.js";
import { firstIssue, HighlightBadge, QueryState, usualUseText } from "../stock/parts.jsx";
import { useIndentUnits, useRaiseIndent, useStoreItems, useUsualUse } from "../stock/stock.queries.js";

function ItemFinder({ onAdd, full, chosen }) {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const found = useStoreItems(q);
  const items = found.data?.items ?? [];
  return (
    <Card withBorder aria-label="Find an item">
      <Stack gap="xs">
        <Group align="flex-end">
          <TextInput
            label="Find an item to add"
            autoComplete="off"
            spellCheck={false}
            w={320}
            value={typed}
            onChange={(e) => setTyped(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                setQ(typed.trim());
              }
            }}
          />
          <Button type="button" variant="default" onClick={() => setQ(typed.trim())}>
            Search items
          </Button>
        </Group>
        {found.isError && (
          <Alert color="red" role="alert">
            {storesRefusalText(found.error)}
          </Alert>
        )}
        {found.isSuccess && items.length === 0 && (
          <Text size="sm" c="dimmed" role="status">
            No item matches.
          </Text>
        )}
        {items.map((item) => (
          <Group key={item.id} justify="space-between">
            <Text size="sm">
              {item.name} <Text span c="dimmed" ff="monospace" size="xs">{item.code}</Text>
            </Text>
            <Button size="xs" variant="light" aria-label={`Add ${item.name}`} disabled={full || chosen.has(item.id)} onClick={() => onAdd(item)}>
              {chosen.has(item.id) ? "Added" : "Add"}
            </Button>
          </Group>
        ))}
      </Stack>
    </Card>
  );
}

export function IndentNewPage() {
  const navigate = useNavigate();
  const units = useIndentUnits();
  const usual = useUsualUse();
  const raise = useRaiseIndent();
  const attempt = useAttemptKey();
  const [unitId, setUnitId] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState([]); // { item, units: string }
  const [errors, setErrors] = useState(null);
  const [checked, setChecked] = useState(null); // the usual-use answer for exactly these lines
  const edit = (change) => {
    change();
    setChecked(null);
    setErrors(null);
  };
  const build = () => {
    const parsed = raiseIndentRequest.safeParse({ unitId, note: note.trim() === "" ? null : note.trim(), lines: lines.map((l) => ({ itemId: l.item.id, units: Number(l.units) })) });
    if (!parsed.success) {
      setErrors(firstIssue(parsed.error));
      return null;
    }
    return parsed.data;
  };
  const check = () => {
    const body = build();
    if (!body) return;
    usual.mutate({ body: { unitId: body.unitId, lines: body.lines } }, { onSuccess: (answer) => setChecked(answer.lines) });
  };
  const send = () => {
    const body = build();
    if (!body) return;
    raise.mutate(
      { body, idempotencyKey: attempt.keyFor(body) },
      {
        onSuccess: (answer) => {
          attempt.renew();
          navigate(`/stores/indents/${answer.indent.id}`);
        },
      },
    );
  };
  const mine = units.data?.units ?? [];
  const byItem = new Map((checked ?? []).map((l) => [l.itemId, l]));
  const busy = usual.isPending || raise.isPending;
  return (
    <Stack maw={900}>
      <PageHeader title="Raise an indent" parents={[{ label: "Indents", to: "/stores/indents" }]}>
        <Text size="sm" c="dimmed">
          Ask the main store for items for one of your units. Quantities are in units (tablets, ampoules, pieces).
        </Text>
      </PageHeader>
      <QueryState query={units} what="your units" />
      {units.isSuccess && (
        <NativeSelect
          label="Unit"
          withAsterisk
          disabled={busy}
          value={unitId}
          data={[{ value: "", label: "Choose the unit" }, ...mine.map((u) => ({ value: u.id, label: u.name }))]}
          onChange={(e) => edit(() => setUnitId(e.currentTarget.value))}
        />
      )}
      <ItemFinder
        full={lines.length >= MAX_LINES}
        chosen={new Set(lines.map((l) => l.item.id))}
        onAdd={(item) => edit(() => setLines((l) => [...l, { item, units: "" }]))}
      />
      {lines.length > 0 && (
        <Table withTableBorder aria-label="Indent lines">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Item</Table.Th>
              <Table.Th w={160}>Units</Table.Th>
              <Table.Th>Usual use</Table.Th>
              <Table.Th w={60} />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {lines.map((l, i) => {
              const u = byItem.get(l.item.id);
              return (
                <Table.Tr key={l.item.id}>
                  <Table.Td>
                    {l.item.name}
                    <Text size="xs" c="dimmed" ff="monospace">
                      {l.item.code}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <TextInput
                      aria-label={`Units of ${l.item.name}`}
                      inputMode="numeric"
                      autoComplete="off"
                      disabled={busy}
                      value={l.units}
                      onChange={(e) => {
                        const value = e.currentTarget.value;
                        edit(() => setLines((all) => all.map((x, j) => (j === i ? { ...x, units: value } : x))));
                      }}
                    />
                  </Table.Td>
                  <Table.Td>
                    {u ? (
                      <Stack gap={2}>
                        <Text size="sm">{usualUseText(u.usualMonthlyUse)}</Text>
                        <HighlightBadge highlight={u.highlight} />
                      </Stack>
                    ) : (
                      <Text size="sm" c="dimmed">
                        Not checked yet
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Button size="xs" variant="subtle" color="red" aria-label={`Remove ${l.item.name}`} disabled={busy} onClick={() => edit(() => setLines((all) => all.filter((_, j) => j !== i)))}>
                      <IconTrash size={14} aria-hidden="true" />
                    </Button>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      )}
      <Textarea label="Note (optional)" maxLength={300} disabled={busy} value={note} onChange={(e) => edit(() => setNote(e.currentTarget.value))} />
      {errors && (
        <Alert color="red" role="alert">
          {errors}
        </Alert>
      )}
      {usual.isError && (
        <Alert color="red" role="alert">
          {storesRefusalText(usual.error)}
        </Alert>
      )}
      {raise.isError && (
        <Alert color="red" role="alert">
          {storesRefusalText(raise.error)}
        </Alert>
      )}
      {checked && checked.some((l) => l.highlight) && (
        <Alert color="orange" role="status" title="Some lines are above the usual use">
          The store keeper sees the same mark. It does not stop the indent: check the units, then raise it.
        </Alert>
      )}
      <Group>
        {!checked && (
          <Button variant="default" disabled={lines.length === 0 || busy} loading={usual.isPending} onClick={check}>
            Check usual use
          </Button>
        )}
        <Button disabled={!checked || busy} loading={raise.isPending} onClick={send}>
          Raise the indent
        </Button>
      </Group>
    </Stack>
  );
}

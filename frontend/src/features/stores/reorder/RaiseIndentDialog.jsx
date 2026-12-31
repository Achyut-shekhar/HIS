// "Raise indent to main store" from Below reorder level (a pharmacy or the OT store): the selected items with the suggested units (changeable), for the
// store's own unit. Posts to POST /pharmacy/indents; the server checks the caller's grant covers the unit. One Idempotency-Key per attempt.
import { useRef, useState } from "react";
import { Alert, Button, Group, Modal, Stack, Table, Text, Textarea, TextInput } from "@mantine/core";
import { raiseIndentRequest } from "@his/shared/contracts/stores";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { storesRefusalText } from "../words.js";
import { useRaiseIndent } from "./reorder.queries.js";

const WHOLE = /^[1-9][0-9]{0,6}$/;

export function RaiseIndentDialog({ rows, unit, onClose, onRaised }) {
  const raise = useRaiseIndent();
  const keyRef = useRef(newAttemptKey());
  const [unitsTyped, setUnitsTyped] = useState({});
  const [note, setNote] = useState("");
  const [error, setError] = useState(null);
  const unitsOf = (row) => unitsTyped[row.itemId] ?? String(Math.max(1, row.suggestedUnits));
  const pending = raise.isPending;
  const err = raise.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);

  function touched() {
    keyRef.current = newAttemptKey();
    raise.reset();
  }
  function send(body) {
    raise.mutate({ body, idempotencyKey: keyRef.current }, { onSuccess: () => onRaised() });
  }
  function submit(e) {
    e.preventDefault();
    if (pending) return;
    if (rows.some((r) => !WHOLE.test(unitsOf(r).trim()))) {
      setError("Enter whole units from 1 for every item");
      return;
    }
    const parsed = raiseIndentRequest.safeParse({
      unitId: unit.id,
      note: note.trim() === "" ? null : note.trim(),
      lines: rows.map((r) => ({ itemId: r.itemId, units: Number(unitsOf(r).trim()) })),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the indent");
      return;
    }
    setError(null);
    send(parsed.data);
  }
  return (
    <Modal opened onClose={onClose} title="Raise indent to main store" size="lg">
      <form noValidate onSubmit={submit}>
        <Stack>
          <Text size="sm" c="dimmed">
            For {unit.name}. The main store issues what it can; you confirm what you receive.
          </Text>
          <Table aria-label="Lines of the new indent">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Item</Table.Th>
                <Table.Th ta="right">Suggested units</Table.Th>
                <Table.Th>Units to ask for</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.itemId}>
                  <Table.Td>{r.itemName}</Table.Td>
                  <Table.Td ta="right">{r.suggestedUnits}</Table.Td>
                  <Table.Td>
                    <TextInput
                      aria-label={`Units of ${r.itemName}`}
                      name={`units-${r.itemId}`}
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={7}
                      w={110}
                      value={unitsOf(r)}
                      disabled={pending}
                      onChange={(e) => {
                        const typed = e.currentTarget.value;
                        setUnitsTyped((p) => ({ ...p, [r.itemId]: typed }));
                        setError(null);
                        touched();
                      }}
                    />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Textarea
            label="Note"
            name="note"
            autosize
            minRows={1}
            maxLength={300}
            value={note}
            disabled={pending}
            onChange={(e) => {
              setNote(e.currentTarget.value);
              touched();
            }}
          />
          {error && (
            <Text size="sm" c="red.9" role="alert">
              {error}
            </Text>
          )}
          {uncertain && (
            <Alert color="orange" title="Not sure this was saved" role="alert">
              <Stack gap="xs">
                <Text size="sm">The answer did not arrive. Retry will not raise the indent twice.</Text>
                <Group>
                  <Button size="xs" onClick={() => raise.variables && send(raise.variables.body)}>
                    Retry
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}
          {err && !uncertain && (
            <Alert color="red" role="alert">
              {storesRefusalText(err)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={pending}>
              Back
            </Button>
            <Button type="submit" loading={pending}>
              Raise the indent
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

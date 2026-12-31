// Consumables, implants and OT medicines used in the case, from the OT store. Search by name or code, or scan an item's
// barcode (a keyboard-wedge scanner types the code and presses Enter); the store's units left and its batches are shown. Recording
// a line takes the units from the first batch to expire unless a batch is chosen; an implant is one unit with its serial number.
// A line is cancelled with a reason while the case runs (the stock goes back). No price is shown anywhere.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, NativeSelect, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { ITEM_KIND_LABELS, SERIAL_MAX, itemUseProblem, cancelItemUseRequest, recordItemUseRequest } from "@his/shared/contracts/ot";
import { RETRYABLE } from "@his/shared/problems";
import { ConfirmDialog } from "../../shared/ConfirmDialog.jsx";
import { fieldErrors } from "../../shared/errors.js";
import { formatDay, formatInstant } from "../../shared/when.js";
import { useAttemptKey } from "../inpatient/attempt.js";
import { ReasonDialog } from "../inpatient/admissions/ReasonDialog.jsx";
import { issuesByField } from "../inpatient/chart/nursing-forms.js";
import { EMPTY_ITEM, itemBody } from "./case-forms.js";
import { useCaseWrite, useStoreItemSearch } from "./case.queries.js";
import { caseRefusalText } from "./words.js";

function UseDialog({ case_, item, onClose }) {
  const write = useCaseWrite(case_.id);
  const attempt = useAttemptKey();
  const [fields, setFields] = useState(EMPTY_ITEM);
  const [errors, setErrors] = useState({});
  const implant = item.kind === "IMPLANT";
  const set = (patch) => {
    attempt.renew();
    setFields((f) => ({ ...f, ...patch }));
  };

  function confirm() {
    write.reset();
    const body = itemBody(item, fields);
    const parsed = recordItemUseRequest.safeParse(body);
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error));
      return;
    }
    if (itemUseProblem({ kind: item.kind, units: parsed.data.units, serialNo: parsed.data.serialNo }) === "serial_required") {
      setErrors({ serialNo: "Enter the serial number" });
      return;
    }
    setErrors({});
    write.mutate(
      { path: "items", body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          onClose();
        },
      },
    );
  }
  const err = write.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const shown = { ...(err?.status === 422 ? fieldErrors(err) : {}), ...errors };
  const busy = write.isPending;
  const unit = item.unitWord ?? "unit";
  return (
    <ConfirmDialog
      opened
      title={`Use ${item.name}`}
      confirmLabel="Record use"
      pending={busy}
      error={err ? (uncertain ? "Not sure this was saved. Press Record use again: it will not be recorded twice." : caseRefusalText(err)) : null}
      onConfirm={confirm}
      onCancel={() => !busy && onClose()}
    >
      <Stack gap="sm">
        <Text size="sm">
          {ITEM_KIND_LABELS[item.kind]}. {item.onHand} {unit}
          {item.onHand === 1 ? "" : "s"} in the OT store in all. One line uses units from one batch: see each batch below.
        </Text>
        <NativeSelect
          label="Batch"
          data={[{ value: "", label: "First to expire (automatic)" }, ...item.batches.map((b) => ({ value: b.batchId, label: `${b.batchNo}, expires ${formatDay(b.expiry)}, ${b.onHand} left` }))]}
          value={fields.batchId}
          error={shown.batchId}
          disabled={busy}
          onChange={(e) => set({ batchId: e.currentTarget.value })}
        />
        {implant ? (
          <TextInput
            label="Serial number"
            description="From the implant's label. One unit is recorded."
            withAsterisk
            maxLength={SERIAL_MAX}
            autoComplete="off"
            data-autofocus
            value={fields.serialNo}
            error={shown.serialNo}
            disabled={busy}
            onChange={(e) => set({ serialNo: e.currentTarget.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                confirm();
              }
            }}
          />
        ) : (
          <TextInput
            label={`Units used (${unit}s)`}
            withAsterisk
            inputMode="numeric"
            autoComplete="off"
            data-autofocus
            value={fields.units}
            error={shown.units}
            disabled={busy}
            onChange={(e) => set({ units: e.currentTarget.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                confirm();
              }
            }}
          />
        )}
      </Stack>
    </ConfirmDialog>
  );
}

function Finder({ onPick, disabled }) {
  const search = useStoreItemSearch();
  const [words, setWords] = useState("");
  const found = search.data?.rows ?? [];
  function find() {
    const q = words.trim();
    if (q.length === 0) return;
    search.mutate(q, {
      onSuccess: (answer) => {
        // A scanned code names one item: open it straight away.
        const exact = (answer.rows ?? []).filter((r) => r.code.toLowerCase() === q.toLowerCase());
        if (exact.length === 1) {
          setWords("");
          onPick(exact[0]);
        }
      },
    });
  }
  return (
    <Stack gap="xs">
      <Group align="flex-end">
        <TextInput
          label="Find an item in the OT store"
          description="Type a name or a code, or scan the item's barcode, then press Enter."
          name="store-item-search"
          autoComplete="off"
          spellCheck={false}
          w={360}
          value={words}
          disabled={disabled}
          onChange={(e) => setWords(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              find();
            }
          }}
        />
        <Button type="button" variant="default" loading={search.isPending} disabled={disabled} onClick={find}>
          Search items
        </Button>
      </Group>
      {search.isError && (
        <Alert color="red" role="alert">
          {caseRefusalText(search.error)}
        </Alert>
      )}
      {search.isSuccess && found.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No item with stock in the OT store matches.
        </Text>
      )}
      {found.length > 0 && (
        <Stack gap={4} role="list" aria-label="Items found">
          {found.map((i) => (
            <Group key={i.itemId} justify="space-between" role="listitem">
              <Text size="sm">
                {i.name} ({ITEM_KIND_LABELS[i.kind]}), {i.onHand} left{i.unitWord ? ` (${i.unitWord})` : ""}
              </Text>
              <Button size="xs" variant="default" onClick={() => onPick(i)} aria-label={`Use ${i.name}`}>
                Use
              </Button>
            </Group>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

export function ItemsPanel({ case_ }) {
  const write = useCaseWrite(case_.id);
  const [using, setUsing] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const canRecord = case_.youCan.recordItems && case_.status === "IN_PROGRESS";
  const close = () => {
    setCancelling(null);
    write.reset();
  };
  return (
    <Card withBorder aria-label="Consumables and implants used">
      <Stack gap="sm">
        <Title order={3} size="h4">
          Consumables and implants used
        </Title>
        {canRecord && <Finder onPick={setUsing} disabled={false} />}
        {case_.items.length === 0 ? (
          <Text size="sm" c="dimmed">
            Nothing is recorded as used yet.
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={700}>
            <Table aria-label="Items used">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Item</Table.Th>
                  <Table.Th>Batch</Table.Th>
                  <Table.Th>Units</Table.Th>
                  <Table.Th>Serial number</Table.Th>
                  <Table.Th>Recorded</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {case_.items.map((l) => (
                  <Table.Tr key={l.id}>
                    <Table.Td>
                      {l.item.name}
                      <Text size="xs" c="dimmed">
                        {ITEM_KIND_LABELS[l.item.kind]}
                      </Text>
                    </Table.Td>
                    <Table.Td>{l.batchNo}</Table.Td>
                    <Table.Td>{l.units}</Table.Td>
                    <Table.Td>{l.serialNo ?? ""}</Table.Td>
                    <Table.Td>
                      {l.recordedBy.fullName}, {formatInstant(l.recordedAt)}
                      {l.status === "CANCELLED" && (
                        <Text size="xs" c="dimmed">
                          Cancelled: {l.cancelReason}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      {l.status === "CANCELLED" ? (
                        <Badge color="gray" variant="light" tt="none">
                          Cancelled
                        </Badge>
                      ) : (
                        canRecord && (
                          <Button size="xs" variant="default" color="red" onClick={() => setCancelling(l)} aria-label={`Cancel the line for ${l.item.name}`}>
                            Cancel line
                          </Button>
                        )
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Stack>
      {using && <UseDialog case_={case_} item={using} onClose={() => setUsing(null)} />}
      <ReasonDialog
        opened={cancelling !== null}
        title="Cancel this line?"
        description="The units go back to the OT store."
        label="Why is it cancelled?"
        confirmLabel="Cancel line"
        cancelLabel="Keep it"
        tone="danger"
        pending={write.isPending}
        error={write.isError ? caseRefusalText(write.error) : null}
        onCancel={close}
        onConfirm={(reason) => {
          const body = cancelItemUseRequest.safeParse({ reason });
          if (body.success) write.mutate({ path: `items/${encodeURIComponent(cancelling.id)}/cancel`, body: body.data }, { onSuccess: close });
        }}
      />
    </Card>
  );
}

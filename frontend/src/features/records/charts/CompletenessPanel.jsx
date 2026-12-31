// The Completeness part of the record page (E3): each item that applies to the stay with its owner, whether it is complete, where it can still be
// fixed, and the officer's tools: Record file received (a date), the Paper pages filed tick, and Accept as missing with a reason (20 characters or
// more) for any missing item. Every control shows only when the server says the user may.
import { useState } from "react";
import { Alert, Badge, Button, Card, Checkbox, Group, Modal, Stack, Table, Text, Textarea, TextInput, Title } from "@mantine/core";
import { ACCEPT_REASON_MAX, ACCEPT_REASON_MIN, ITEM_OWNER_LABELS, acceptMissingRequest, manualItemsRequest, receiveFileRequest } from "@his/shared/contracts/records";
import { hospitalDate } from "@his/shared/dates";
import { formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { useAcceptMissing, useManualItems, useReceiveFile } from "./charts.queries.js";
import { recordsRefusalText } from "./words.js";

function AcceptDialog({ chart, item, onClose }) {
  const accept = useAcceptMissing(chart.admissionId);
  const attempt = useAttemptKey();
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  function submit() {
    if (accept.isPending) return;
    const parsed = acceptMissingRequest.safeParse({ itemId: item.id, reason, version: chart.chart.version });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    accept.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => { attempt.renew(); onClose(); } });
  }
  return (
    <Modal opened onClose={onClose} title={`Accept as missing: ${item.label}`}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">The record can then be closed without this item. Your name, the reason and the time are kept with the record.</Text>
          <Textarea
            label="Why is it accepted as missing"
            description={`At least ${ACCEPT_REASON_MIN} characters`}
            autosize
            minRows={3}
            maxLength={ACCEPT_REASON_MAX}
            value={reason}
            error={error}
            data-autofocus
            onChange={(e) => {
              setReason(e.currentTarget.value);
              setError(null);
              accept.reset();
            }}
          />
          {accept.error && (
            <Alert color="red" role="alert">
              {recordsRefusalText(accept.error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={accept.isPending}>
              Accept as missing
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function ReceiveFile({ chart }) {
  const receive = useReceiveFile(chart.admissionId);
  const [date, setDate] = useState(hospitalDate());
  const [error, setError] = useState(null);
  function submit() {
    if (receive.isPending) return;
    const parsed = receiveFileRequest.safeParse({ receivedOn: date, version: chart.chart.version });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    receive.mutate({ body: parsed.data });
  }
  return (
    <Stack gap={4}>
      <Group align="flex-end" gap="xs">
        <TextInput
          type="date"
          label="File received on"
          size="xs"
          value={date}
          error={error}
          onChange={(e) => {
            setDate(e.currentTarget.value);
            setError(null);
            receive.reset();
          }}
        />
        <Button size="xs" variant="default" loading={receive.isPending} onClick={submit}>
          Record file received
        </Button>
      </Group>
      {receive.error && (
        <Alert color="red" role="alert">
          {recordsRefusalText(receive.error)}
        </Alert>
      )}
    </Stack>
  );
}

function PaperFiled({ chart, item }) {
  const tick = useManualItems(chart.admissionId);
  const ticked = item.status === "ok" && !item.accepted;
  return (
    <Stack gap={4}>
      <Checkbox
        label="Paper pages filed"
        checked={ticked}
        disabled={tick.isPending}
        onChange={(e) => {
          const parsed = manualItemsRequest.safeParse({ paperPagesFiled: e.currentTarget.checked, version: chart.chart.version });
          if (parsed.success) tick.mutate({ body: parsed.data });
        }}
      />
      {tick.error && (
        <Alert color="red" role="alert">
          {recordsRefusalText(tick.error)}
        </Alert>
      )}
    </Stack>
  );
}

export function CompletenessPanel({ chart }) {
  const [accepting, setAccepting] = useState(null);
  const { items, resolved, total } = chart.completeness;
  return (
    <Card component="section" withBorder aria-label="Completeness">
      <Stack>
        <Group justify="space-between">
          <Title order={3}>Completeness</Title>
          <Text size="sm" c="dimmed">
            {resolved} of {total} items complete
          </Text>
        </Group>
        <Table verticalSpacing="sm" aria-label="Completeness items">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Item</Table.Th>
              <Table.Th>Owner</Table.Th>
              <Table.Th>State</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {items.map((i) => {
              const accepted = i.accepted;
              return (
                <Table.Tr key={i.id} data-item={i.id} data-status={accepted ? "accepted" : i.status}>
                  <Table.Td>
                    <Text size="sm" fw={600}>
                      {i.label}
                    </Text>
                    {i.detail && (
                      <Text size="xs" c="dimmed">
                        {i.detail}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>{ITEM_OWNER_LABELS[i.owner]}</Table.Td>
                  <Table.Td>
                    {accepted ? (
                      <>
                        <Badge color="orange" variant="light">
                          Accepted as missing
                        </Badge>
                        <Text size="xs" c="dimmed">
                          {accepted.reason} ({accepted.by.fullName}, {formatInstant(accepted.at)})
                        </Text>
                      </>
                    ) : i.status === "ok" ? (
                      <Badge color="green" variant="light">
                        Complete
                      </Badge>
                    ) : (
                      <>
                        <Badge color="red" variant="light">
                          Missing
                        </Badge>
                        {i.fixAt && (
                          <Text size="xs" c="dimmed">
                            {i.fixAt}
                          </Text>
                        )}
                      </>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Stack gap={6} align="flex-start">
                      {i.id === "FILE_RECEIVED" && i.status === "missing" && !accepted && chart.youCan.receive && <ReceiveFile chart={chart} />}
                      {i.id === "PAPER_FILED" && chart.youCan.tickManual && !accepted && <PaperFiled chart={chart} item={i} />}
                      {i.status === "missing" && !accepted && chart.youCan.acceptMissing && (
                        <Button size="xs" variant="light" color="orange" onClick={() => setAccepting(i)} aria-label={`Accept as missing: ${i.label}`}>
                          Accept as missing
                        </Button>
                      )}
                    </Stack>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Stack>
      {accepting && <AcceptDialog key={accepting.id} chart={chart} item={accepting} onClose={() => setAccepting(null)} />}
    </Card>
  );
}

// The nursing superintendent's Handovers page (slice 21, Inpatient care 6; GET /inpatient/handovers): every ward's handovers
// of the last 3 days with status, people and flags; a unit filter and "Flagged only"; View a handover's notes; Close with a
// reason a handover that was not accepted or a shift nobody handed over. It reads again every 60 seconds.
import { useState } from "react";
import { Alert, Anchor, Button, Card, Center, Checkbox, Group, Loader, Modal, Select, Stack, Table, Text, Textarea, Title } from "@mantine/core";
import { CLOSE_REASON_MAX, closeHandoverRequest } from "@his/shared/contracts/handover-diet";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { useBedBoard } from "../inpatient.queries.js";
import { readRefusalText } from "../words.js";
import { FlagBadge, HandoverView, StatusBadge } from "./HandoverView.jsx";
import { useCloseHandover, useHandover, useHandoverOversight } from "./handover.queries.js";
import { handoverRefusalText, shiftWords } from "./handover-words.js";

const rowKey = (r) => `${r.unitId}-${r.date}-${r.shift}`;
/** A shift can be closed while no accepted or closed handover exists for it. */
const mayClose = (r) => r.status === null || r.status === "DRAFT" || r.status === "SUBMITTED";

function ViewDialog({ row, onClose }) {
  const query = useHandover(row.handoverId);
  return (
    <Modal opened onClose={onClose} size="xl" title={`${row.unitName}: ${shiftWords(row)}`}>
      {query.isPending && !query.error && <Loader size="sm" aria-label="Reading the handover" />}
      {query.error && <Alert color="red" role="alert">{readRefusalText(query.error)}</Alert>}
      {query.data && <HandoverView handover={query.data.handover} youCan={{ addendum: true }} />}
    </Modal>
  );
}

function CloseDialog({ row, onClose }) {
  const close = useCloseHandover(row.unitId);
  const attempt = useAttemptKey();
  const needsVersion = row.handoverId !== null; // a draft is closed with its own version too
  const handover = useHandover(row.handoverId, { enabled: needsVersion });
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(null);
  function confirm() {
    close.reset();
    const version = needsVersion ? (handover.data?.handover.version ?? null) : null;
    const parsed = closeHandoverRequest.safeParse({ shiftDate: row.date, shift: row.shift, version, reason });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Say why the handover is closed");
      return;
    }
    setProblem(null);
    close.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => { attempt.renew(); onClose(); } });
  }
  return (
    <ConfirmDialog
      opened
      title={`Close the handover of ${row.unitName}?`}
      confirmLabel="Close with a reason"
      pending={close.isPending || (needsVersion && handover.isPending)}
      error={close.isError ? handoverRefusalText(close.error) : needsVersion && handover.error ? readRefusalText(handover.error) : null}
      onConfirm={confirm}
      onCancel={() => {
        if (!close.isPending) onClose();
      }}
    >
      <Stack gap="xs">
        <Text size="sm">
          {shiftWords(row)}. Closing says no further acceptance is needed. It never fills or changes the notes. Example reason: "Same nurse continued on a double shift".
        </Text>
        <Textarea label="Reason" value={reason} onChange={(e) => setReason(e.currentTarget.value)} maxLength={CLOSE_REASON_MAX} autosize minRows={2} error={problem} data-autofocus />
      </Stack>
    </ConfirmDialog>
  );
}

export function HandoversPage() {
  const [unitId, setUnitId] = useState(null);
  const [flagged, setFlagged] = useState(false);
  const [viewing, setViewing] = useState(null);
  const [closing, setClosing] = useState(null);
  const query = useHandoverOversight({ unitId, flagged });
  const board = useBedBoard({});
  const wards = board.data?.wards ?? [];
  const rows = query.data?.rows ?? [];
  return (
    <Stack maw={1200}>
      <PageHeader title="Handovers">
        <Text size="sm" c="dimmed">
          Every ward's nursing handovers of the last 3 days, and the ones that were not accepted or not done.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        {wards.length > 0 && <Select label="Ward" placeholder="All wards" data={wards.map((w) => ({ value: w.unitId, label: w.name }))} value={unitId} onChange={setUnitId} clearable maw={280} />}
        <Checkbox label="Flagged only" checked={flagged} onChange={(e) => setFlagged(e.currentTarget.checked)} />
      </Group>
      {query.error && !query.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{readRefusalText(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {query.data && (
        <Card withBorder aria-label="Handovers">
          <Stack gap="xs">
            <Title order={3} size="h4">
              Last 3 days
            </Title>
            {rows.length === 0 ? (
              <Text size="sm" c="dimmed" role="status">
                {flagged ? "No handover is flagged." : "No handover in the last 3 days."}
              </Text>
            ) : (
              <Table aria-label="Handovers of the last 3 days">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Ward</Table.Th>
                    <Table.Th>Shift</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th>Handed over</Table.Th>
                    <Table.Th>Accepted</Table.Th>
                    <Table.Th>Flag</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rows.map((r) => (
                    <Table.Tr key={rowKey(r)}>
                      <Table.Td>{r.unitName}</Table.Td>
                      <Table.Td>{shiftWords(r)}</Table.Td>
                      <Table.Td>
                        <StatusBadge status={r.status} />
                        {r.status === "CLOSED" && r.closeReason && (
                          <Text size="xs" c="dimmed">
                            {r.closeReason}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>{r.submittedBy ? `${r.submittedBy.fullName}, ${formatInstant(r.submittedAt)}` : "-"}</Table.Td>
                      <Table.Td>{r.acceptedBy ? `${r.acceptedBy.fullName}, ${formatInstant(r.acceptedAt)}` : "-"}</Table.Td>
                      <Table.Td>
                        <FlagBadge flag={r.flag} />
                      </Table.Td>
                      <Table.Td ta="right">
                        <Group gap="xs" justify="flex-end" wrap="nowrap">
                          {r.handoverId && r.status !== "DRAFT" && (
                            <Anchor component="button" type="button" size="sm" onClick={() => setViewing(r)} aria-label={`View the handover of ${r.unitName}, ${shiftWords(r)}`}>
                              View
                            </Anchor>
                          )}
                          {mayClose(r) && (
                            <Button size="compact-xs" variant="default" onClick={() => setClosing(r)} aria-label={`Close the handover of ${r.unitName}, ${shiftWords(r)}`}>
                              Close with a reason
                            </Button>
                          )}
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
            <Text size="xs" c="dimmed">
              Read {formatInstant(query.data.asOf)}. It updates every 60 seconds.
              {query.data.handoverFirstDate ? "" : " The Handover not done flag is off until the hospital sets its start date."}
            </Text>
          </Stack>
        </Card>
      )}
      {viewing && <ViewDialog row={viewing} onClose={() => setViewing(null)} />}
      {closing && <CloseDialog key={rowKey(closing)} row={closing} onClose={() => setClosing(null)} />}
    </Stack>
  );
}

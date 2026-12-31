// Priority limits (/facilities/limits, facilities.request.read or facilities.limits.manage): for each priority, the time to assign and the time to finish a
// request, with the history of changes (who, when, why). The facilities manager (facilities.limits.manage) changes one, with a reason; a request keeps the limit
// that was in force when it was raised.
import { useState } from "react";
import { Alert, Button, Card, NumberInput, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { LIMIT_MAX_MINUTES, LIMIT_MIN_MINUTES, updateLimitRequest } from "@his/shared/contracts/facilities";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { FACILITIES_PERMISSIONS } from "../permissions.js";
import { facilitiesRefusalText, priorityWords } from "../words.js";
import { QueryState, formatInstant, minutesText } from "./parts.jsx";
import { useLimits, useUpdateLimit } from "./requests.queries.js";

function ChangeDialog({ limit, onClose }) {
  const update = useUpdateLimit();
  const [assign, setAssign] = useState(limit.assignWithinMinutes);
  const [done, setDone] = useState(limit.doneWithinMinutes);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(null);

  function save() {
    update.reset();
    const parsed = updateLimitRequest.safeParse({ assignWithinMinutes: Number(assign), doneWithinMinutes: Number(done), reason: reason.trim(), version: limit.version });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Check the form");
      return;
    }
    setProblem(null);
    update.mutate({ priority: limit.priority, body: parsed.data }, { onSuccess: onClose });
  }

  return (
    <ConfirmDialog
      opened
      title={`Change the ${priorityWords(limit.priority)} limits`}
      confirmLabel="Save limits"
      pending={update.isPending}
      error={problem ?? (update.isError ? facilitiesRefusalText(update.error) : null)}
      onConfirm={save}
      onCancel={() => !update.isPending && onClose()}
    >
      <Stack gap="sm">
        <Text size="sm">Requests already raised keep the limits that were in force when they were raised.</Text>
        <NumberInput label="Assign within (minutes)" min={LIMIT_MIN_MINUTES} max={LIMIT_MAX_MINUTES} allowDecimal={false} value={assign} onChange={setAssign} />
        <NumberInput label="Done within (minutes)" min={LIMIT_MIN_MINUTES} max={LIMIT_MAX_MINUTES} allowDecimal={false} value={done} onChange={setDone} />
        <TextInput label="Reason" withAsterisk value={reason} onChange={(e) => setReason(e.currentTarget.value)} maxLength={500} />
      </Stack>
    </ConfirmDialog>
  );
}

export function LimitsPage() {
  const { can } = useAuth();
  const mayChange = can(FACILITIES_PERMISSIONS.limitsManage);
  const query = useLimits();
  const [changing, setChanging] = useState(null);
  const limits = query.data?.limits ?? [];
  return (
    <Stack maw={1000}>
      <PageHeader title="Priority limits">
        <Text size="sm" c="dimmed">
          How long a request may wait to be assigned and to be finished, by priority. Both run from the moment it is raised and do not stop while waiting for parts.
        </Text>
      </PageHeader>
      <QueryState query={query} what="the limits" />
      {limits.length > 0 && (
        <Table withTableBorder aria-label="Priority limits">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Priority</Table.Th>
              <Table.Th>Assign within</Table.Th>
              <Table.Th>Done within</Table.Th>
              {mayChange && <Table.Th />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {limits.map((l) => (
              <Table.Tr key={l.priority}>
                <Table.Td>{priorityWords(l.priority)}</Table.Td>
                <Table.Td>{minutesText(l.assignWithinMinutes)}</Table.Td>
                <Table.Td>{minutesText(l.doneWithinMinutes)}</Table.Td>
                {mayChange && (
                  <Table.Td>
                    <Button size="xs" variant="default" aria-label={`Change the ${priorityWords(l.priority)} limits`} onClick={() => setChanging(l)}>
                      Change
                    </Button>
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {limits.map((l) => (
        <Card key={l.priority} withBorder aria-label={`History of the ${priorityWords(l.priority)} limits`}>
          <Title order={4} mb="xs">
            History: {priorityWords(l.priority)}
          </Title>
          {l.history.length === 0 ? (
            <Text size="sm" c="dimmed">
              Never changed.
            </Text>
          ) : (
            <Stack gap={4}>
              {l.history.map((h) => (
                <Text key={`${h.effectiveFrom}-${h.assignWithinMinutes}-${h.doneWithinMinutes}`} size="sm">
                  From {formatInstant(h.effectiveFrom)}: assign within {minutesText(h.assignWithinMinutes)}, done within {minutesText(h.doneWithinMinutes)}
                  {h.changedBy ? `, set by ${h.changedBy.fullName}` : ""}
                  {h.reason ? `. ${h.reason}` : ""}
                </Text>
              ))}
            </Stack>
          )}
        </Card>
      ))}
      {changing && <ChangeDialog key={changing.priority} limit={changing} onClose={() => setChanging(null)} />}
      {!mayChange && query.isSuccess && (
        <Alert color="gray" variant="light" role="status">
          Only the facilities manager changes these limits.
        </Alert>
      )}
    </Stack>
  );
}

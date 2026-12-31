// Alert times (/alerts/settings): for each kind and level that has a deadline, the minutes an alert waits for an acknowledgement before it goes to the next level, with
// the history of changes. alerts.read_all reads; alerts.settings.manage (the server's youCan.change) changes, with a reason. A change applies to levels that start
// after it. Minutes are 5 to 1440 in steps of 5.
import { useState } from "react";
import { Alert, Button, Group, Modal, NumberInput, Stack, Table, Text, Textarea, Title } from "@mantine/core";
import { changeSettingRequest } from "@his/shared/contracts/alerts";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { formatInstant } from "../../shared/when.js";
import { useAttemptKey } from "../inpatient/attempt.js";
import { useAlertSettings, useChangeSetting } from "./alerts.queries.js";
import { QueryState } from "./parts.jsx";
import { alertRefusalText, recipientTypeWords } from "./words.js";

function ChangeDialog({ setting, onClose }) {
  const change = useChangeSetting();
  const attempt = useAttemptKey();
  const [minutes, setMinutes] = useState(setting.minutes);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  function submit() {
    if (change.isPending) return;
    const parsed = changeSettingRequest.safeParse({ kind: setting.kind, level: setting.level, minutes: typeof minutes === "number" ? minutes : Number.NaN, reason: reason.trim() });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    change.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: onClose });
  }
  return (
    <Modal
      opened
      centered
      onClose={() => !change.isPending && onClose()}
      title={
        <Title order={4} component="span">
          Change alert time
        </Title>
      }
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">
            {setting.kindLabel}, level {setting.level} ({recipientTypeWords(setting.recipientType)})
          </Text>
          <NumberInput label="Minutes to acknowledge" name="minutes" description="5 to 1440, in steps of 5" min={5} max={1440} step={5} allowDecimal={false} data-autofocus value={minutes} disabled={change.isPending} onChange={setMinutes} />
          <Textarea label="Reason" name="reason" withAsterisk autosize minRows={2} value={reason} disabled={change.isPending} error={error} onChange={(e) => { setReason(e.currentTarget.value); setError(null); change.reset(); }} />
          {change.error && (
            <Alert color="red" role="alert">
              {alertRefusalText(change.error)}
            </Alert>
          )}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={change.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={change.isPending}>
              Save change
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

export function AlertTimesPage() {
  const query = useAlertSettings();
  const [changing, setChanging] = useState(null);
  const [showing, setShowing] = useState(null);
  const data = query.data;
  const key = (s) => `${s.kind}-${s.level}`;
  return (
    <Stack maw={1100}>
      <PageHeader title="Alert times">
        <Text size="sm" c="dimmed">
          How long each alert waits for an acknowledgement before it goes to the next level. A change applies to levels that start after it, and every change is kept with its reason.
        </Text>
      </PageHeader>
      <QueryState query={query} what="the alert times" />
      {data && (
        <Table withTableBorder aria-label="Alert times">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Kind</Table.Th>
              <Table.Th>Level</Table.Th>
              <Table.Th>Goes to</Table.Th>
              <Table.Th>Minutes</Table.Th>
              <Table.Th>Since</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.settings.map((s) => (
              <Table.Tr key={key(s)}>
                <Table.Td>{s.kindLabel}</Table.Td>
                <Table.Td>{s.level}</Table.Td>
                <Table.Td>{recipientTypeWords(s.recipientType)}</Table.Td>
                <Table.Td>
                  {s.minutes}
                  {s.effectiveFrom === null ? ` (default)` : ` (default ${s.defaultMinutes})`}
                </Table.Td>
                <Table.Td>{s.effectiveFrom ? formatInstant(s.effectiveFrom) : ""}</Table.Td>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    {data.youCan.change && (
                      <Button size="xs" onClick={() => setChanging(s)} aria-label={`Change ${s.kindLabel} level ${s.level}`}>
                        Change
                      </Button>
                    )}
                    <Button size="xs" variant="default" onClick={() => setShowing(showing === key(s) ? null : key(s))} aria-label={`History of ${s.kindLabel} level ${s.level}`}>
                      History
                    </Button>
                  </Group>
                  {showing === key(s) && (
                    <Stack gap={2} mt="xs" aria-label="History">
                      {s.history.length === 0 && (
                        <Text size="xs" c="dimmed">
                          Never changed.
                        </Text>
                      )}
                      {s.history.map((h, i) => (
                        <Text size="xs" key={i}>
                          {formatInstant(h.effectiveFrom)}: {h.minutes} minutes, by {h.setBy.fullName}. {h.reason}
                        </Text>
                      ))}
                    </Stack>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {changing && <ChangeDialog setting={changing} onClose={() => setChanging(null)} />}
    </Stack>
  );
}

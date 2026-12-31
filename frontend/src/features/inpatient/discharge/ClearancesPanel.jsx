// Discharge 3: the nursing and the pharmacy clearance. The nursing one is three ticks, all needed; the server refuses it while a device
// is in place, the pharmacy one while a return waits for its check. A clearance can be undone with a reason until the gate pass.
import { useState } from "react";
import { Alert, Badge, Button, Card, Checkbox, Group, List, Stack, Text, Textarea, Title } from "@mantine/core";
import {
  CLEARANCE_UNDO_REASON_MIN,
  NURSING_CLEARANCE_ITEMS,
  clearanceBlockText,
  nursingClearanceRequest,
  undoClearanceRequest,
} from "@his/shared/contracts/discharge";
import { formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { useRecordNursingClearance, useRecordPharmacyClearance, useUndoClearance } from "./discharge.queries.js";
import { dischargeRefusalText, reasonsOf } from "./words.js";

function Refusal({ error }) {
  if (!error) return null;
  const reasons = reasonsOf(error);
  return (
    <Alert color="red" role="alert">
      <Text size="sm">{dischargeRefusalText(error)}</Text>
      {reasons.length > 0 && (
        <List size="sm" mt={4}>
          {reasons.map((r) => (
            <List.Item key={r.code}>{r.text}</List.Item>
          ))}
        </List>
      )}
    </Alert>
  );
}

function UndoForm({ clearance, onClose }) {
  const undo = useUndoClearance(clearance.id);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  function submit() {
    undo.reset();
    const parsed = undoClearanceRequest.safeParse({ version: clearance.version, reason: reason.trim() });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    undo.mutate({ body: parsed.data }, { onSuccess: onClose });
  }
  return (
    <Stack gap="xs" aria-label="Undo the clearance">
      <Textarea
        label="Why is it undone?"
        description={`At least ${CLEARANCE_UNDO_REASON_MIN} characters. The row stays on record.`}
        value={reason}
        error={error}
        disabled={undo.isPending}
        onChange={(e) => setReason(e.currentTarget.value)}
        autosize
        minRows={2}
      />
      <Refusal error={undo.error} />
      <Group>
        <Button color="red" loading={undo.isPending} onClick={submit}>
          Undo clearance
        </Button>
        <Button variant="subtle" color="gray" onClick={onClose} disabled={undo.isPending}>
          Cancel
        </Button>
      </Group>
    </Stack>
  );
}

function Recorded({ clearance, canUndo }) {
  const [undoing, setUndoing] = useState(false);
  return (
    <Stack gap="xs">
      <Group gap="xs">
        <Badge color="teal">Recorded</Badge>
        <Text size="sm">
          {clearance.recordedBy.fullName}, {formatInstant(clearance.recordedAt)}
        </Text>
      </Group>
      {clearance.ticks && (
        <List size="sm" aria-label="Ticks">
          {NURSING_CLEARANCE_ITEMS.map((i) => (
            <List.Item key={i.key}>{i.label}</List.Item>
          ))}
        </List>
      )}
      {canUndo && !undoing && (
        <Group>
          <Button variant="default" size="xs" onClick={() => setUndoing(true)}>
            Undo
          </Button>
        </Group>
      )}
      {undoing && <UndoForm clearance={clearance} onClose={() => setUndoing(false)} />}
    </Stack>
  );
}

function NursingForm({ admissionId, discharge }) {
  const record = useRecordNursingClearance(admissionId);
  const attempt = useAttemptKey();
  const [ticks, setTicks] = useState({ linesAndDevicesRemoved: false, belongingsHandedOver: false, medicinesSentBack: false });
  const [error, setError] = useState(null);
  function submit() {
    record.reset();
    const parsed = nursingClearanceRequest.safeParse(ticks);
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    record.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => attempt.renew() });
  }
  return (
    <Stack gap="xs">
      {discharge.devicesActive.length > 0 && (
        <Alert color="orange" role="status">
          {discharge.devicesActive.map((d) => (
            <Text key={d.id} size="sm">
              {clearanceBlockText("DEVICE_ACTIVE", { device: d.label })}
            </Text>
          ))}
        </Alert>
      )}
      {discharge.openLabels > 0 && (
        <Text size="sm">
          {discharge.openLabels} ward-dispensed medicine label{discharge.openLabels === 1 ? "" : "s"} still with the patient: send them back to the pharmacy.
        </Text>
      )}
      {NURSING_CLEARANCE_ITEMS.map((i) => (
        <Checkbox
          key={i.key}
          label={i.label}
          checked={ticks[i.key]}
          disabled={record.isPending}
          onChange={(e) => {
            const { checked } = e.currentTarget;
            setTicks((t) => ({ ...t, [i.key]: checked }));
          }}
        />
      ))}
      {error && (
        <Text size="sm" c="red" role="alert">
          {error}
        </Text>
      )}
      <Refusal error={record.error} />
      <Group>
        <Button loading={record.isPending} onClick={submit}>
          Record nursing clearance
        </Button>
      </Group>
    </Stack>
  );
}

function PharmacyForm({ admissionId, discharge }) {
  const record = useRecordPharmacyClearance(admissionId);
  const attempt = useAttemptKey();
  return (
    <Stack gap="xs">
      {discharge.returnsPending > 0 && (
        <Alert color="orange" role="status">
          {clearanceBlockText("RETURN_PENDING")} ({discharge.returnsPending})
        </Alert>
      )}
      <Text size="sm">Records that the pharmacy has nothing outstanding for this patient.</Text>
      <Refusal error={record.error} />
      <Group>
        <Button loading={record.isPending} onClick={() => record.mutate({ body: {}, idempotencyKey: attempt.keyFor({}) }, { onSuccess: () => attempt.renew() })}>
          Record pharmacy clearance
        </Button>
      </Group>
    </Stack>
  );
}

export function ClearancesPanel({ discharge }) {
  const { clearances, youCan, admissionId, advice } = discharge;
  return (
    <Card withBorder aria-label="Clearances">
      <Stack gap="md">
        <Title order={4} component="h3">
          Clearances
        </Title>
        <Stack gap="xs" aria-label="Nursing clearance">
          <Text fw={600}>Nursing clearance</Text>
          {clearances.nursing ? (
            <Recorded clearance={clearances.nursing} canUndo={youCan.undoNursingClearance} />
          ) : youCan.recordNursingClearance ? (
            <NursingForm admissionId={admissionId} discharge={discharge} />
          ) : (
            <Text size="sm" c="dimmed">
              {advice ? "Not recorded yet." : "Advise discharge first."}
            </Text>
          )}
        </Stack>
        <Stack gap="xs" aria-label="Pharmacy clearance">
          <Text fw={600}>Pharmacy clearance</Text>
          {clearances.pharmacy ? (
            <Recorded clearance={clearances.pharmacy} canUndo={youCan.undoPharmacyClearance} />
          ) : youCan.recordPharmacyClearance ? (
            <PharmacyForm admissionId={admissionId} discharge={discharge} />
          ) : (
            <Text size="sm" c="dimmed">
              {advice ? "Not recorded yet." : "Advise discharge first."}
            </Text>
          )}
        </Stack>
      </Stack>
    </Card>
  );
}

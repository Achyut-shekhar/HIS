// The Hand-over card (emergency nurse, after the disposition): when the patient left the emergency department and a
// note. For a LAMA case the nurse also ticks that the paper form is signed (the signer and the witness were recorded
// with the disposition). After the hand-over the case is closed and frozen: nothing about it changes, and no order,
// note, vitals, prescription or medicine entry is accepted.
// One Idempotency-Key per attempt: Retry after a lost answer never hands the case over twice.
import { useRef, useState } from "react";
import { Alert, Button, Card, Checkbox, Group, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import { handoverRequest } from "@his/shared/contracts/emergency";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { formatInstant } from "../../../shared/when.js";
import { useHandover } from "../emergency.queries.js";
import { hospitalTimeText, instantFromText, minuteStartMs } from "../times.js";
import { edRefusalText } from "../words.js";

/** { body } for POST /ed/cases/:id/handover, or { errors }. Pure. */
export function checkHandover(form, { version, arrivedAt, disposedAt = null, isLama, now = new Date() }) {
  const errors = {};
  const departedAt = instantFromText(form.departedAtText);
  if (departedAt === null) errors.departedAtText = "Enter the date and time the patient left";
  else if (Date.parse(departedAt) > now.getTime()) errors.departedAtText = "The time cannot be in the future";
  else if (arrivedAt && Date.parse(departedAt) < Date.parse(arrivedAt)) errors.departedAtText = "The time cannot be before the patient arrived";
  else if (disposedAt && Date.parse(departedAt) < minuteStartMs(disposedAt)) errors.departedAtText = "The patient cannot leave before the disposition";
  if (isLama && !form.lamaFormSigned) errors.lamaFormSigned = "Tick that the LAMA form is signed";
  if (Object.keys(errors).length > 0) return { errors };
  const parsed = handoverRequest.safeParse({ version, departedAt, note: form.note, lamaFormSigned: isLama ? form.lamaFormSigned : false });
  return parsed.success ? { body: parsed.data } : { errors: { form: parsed.error.issues[0]?.message ?? "Check the form" } };
}

function HandoverForm({ kase: c }) {
  const handover = useHandover(c.encounterId);
  const keyRef = useRef(newAttemptKey());
  const isLama = c.disposition?.kind === "LAMA";
  const [form, setForm] = useState({ departedAtText: hospitalTimeText(), note: "", lamaFormSigned: false });
  const [errors, setErrors] = useState({});
  const change = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors({});
    keyRef.current = newAttemptKey();
    handover.reset();
  };
  function send(body) {
    handover.mutate({ body, idempotencyKey: keyRef.current });
  }
  function submit() {
    if (handover.isPending) return;
    const { body, errors: found } = checkHandover(form, { version: c.version, arrivedAt: c.arrivedAt, disposedAt: c.disposition?.disposedAt ?? null, isLama });
    setErrors(found ?? {});
    if (body) send(body);
  }
  const err = handover.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        Record the hand-over once the patient has left: {c.disposition?.kind === "ADMIT" ? "to the ward" : "from the emergency department"}. The case is then closed.
      </Text>
      {isLama && (
        <Alert color="gray" role="note">
          LAMA form signed by {c.disposition.lama?.signedByName}, witness {c.disposition.lama?.witness?.fullName}.
        </Alert>
      )}
      <TextInput type="datetime-local" label="Departed at" name="departedAtText" withAsterisk value={form.departedAtText} error={errors.departedAtText} disabled={handover.isPending} onChange={(e) => change({ departedAtText: e.currentTarget.value })} />
      <Textarea label="Note (optional)" name="note" minRows={2} autosize maxLength={500} value={form.note} disabled={handover.isPending} onChange={(e) => change({ note: e.currentTarget.value })} />
      {isLama && (
        <Checkbox label="The LAMA form is signed" name="lamaFormSigned" checked={form.lamaFormSigned} error={errors.lamaFormSigned} disabled={handover.isPending} onChange={(e) => change({ lamaFormSigned: e.currentTarget.checked })} />
      )}
      {errors.form && (
        <Alert color="red" role="alert">
          {errors.form}
        </Alert>
      )}
      {err && uncertain && (
        <Alert color="orange" title="Not sure this was saved" role="alert">
          <Group>
            <Text size="sm">The answer did not arrive. Retry will not hand the case over twice.</Text>
            <Button size="xs" onClick={() => handover.variables && send(handover.variables.body)}>
              Retry
            </Button>
          </Group>
        </Alert>
      )}
      {err && !uncertain && (
        <Alert color="red" role="alert">
          {edRefusalText(err)}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button loading={handover.isPending} onClick={submit}>
          Record hand-over
        </Button>
      </Group>
    </Stack>
  );
}

/** canRecord: the user may record the hand-over (ed.handover.record). */
export function HandoverCard({ kase: c, canRecord }) {
  if (!c.disposition) return null;
  if (!c.handover && !canRecord) return null;
  return (
    <Card withBorder aria-label="Hand-over">
      <Stack gap="sm">
        <Title order={4} component="h3">
          Hand-over
        </Title>
        {c.handover ? (
          <Stack gap={4}>
            <Text size="sm">
              Left the emergency department {formatInstant(c.handover.departedAt)}, handed over by {c.handover.handedOverBy?.fullName}.
            </Text>
            {c.handover.note && <Text size="sm">Note: {c.handover.note}</Text>}
            <Text size="xs" c="dimmed">
              This case is closed. Nothing about it can change any more.
            </Text>
          </Stack>
        ) : (
          <HandoverForm kase={c} />
        )}
      </Stack>
    </Card>
  );
}

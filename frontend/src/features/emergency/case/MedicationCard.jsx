// The Medicines given chart. Each signed, not cancelled prescription line of this case shows Given (the time, the dose
// given and the route) and Not given (the time and the reason) for the emergency nurse (ed.medication.record) while the
// case is open; the chart lists every entry, newest last, for everyone who may see the case. A medicine can be charted
// only from a signed prescription of this case; the time is not in the future and not before arrival (the server checks).
// One Idempotency-Key per attempt: Retry after a lost answer never charts a medicine twice.
import { useRef, useState } from "react";
import { Alert, Badge, Button, Card, Group, Modal, NativeSelect, Radio, Stack, Table, Text, TextInput, Textarea, Title } from "@mantine/core";
import { medicationRequest } from "@his/shared/contracts/emergency";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { formatInstant } from "../../../shared/when.js";
import { useRecordMedication } from "../emergency.queries.js";
import { hospitalTimeText, instantFromText } from "../times.js";
import { edRefusalText, ROUTE_OPTIONS, routeWords } from "../words.js";

const EMPTY = Object.freeze({ outcome: "GIVEN", givenAtText: "", doseGiven: "", route: "", notGivenReason: "" });

/** { body } for POST /ed/cases/:id/medication, or { errors }. Pure. */
export function checkMedication(form, line, { arrivedAt, now = new Date() }) {
  const errors = {};
  const givenAt = instantFromText(form.givenAtText);
  if (givenAt === null) errors.givenAtText = "Enter the date and time";
  else if (Date.parse(givenAt) > now.getTime()) errors.givenAtText = "The time cannot be in the future";
  else if (arrivedAt && Date.parse(givenAt) < Date.parse(arrivedAt)) errors.givenAtText = "The time cannot be before the patient arrived";
  const input =
    form.outcome === "GIVEN"
      ? { outcome: "GIVEN", prescriptionLineId: line.prescriptionLineId, givenAt: givenAt ?? undefined, doseGiven: form.doseGiven, route: form.route || undefined }
      : { outcome: "NOT_GIVEN", prescriptionLineId: line.prescriptionLineId, givenAt: givenAt ?? undefined, notGivenReason: form.notGivenReason };
  if (form.outcome === "GIVEN") {
    if (!form.doseGiven.trim()) errors.doseGiven = "Write the dose given";
    if (!form.route) errors.route = "Choose the route";
  } else if (form.notGivenReason.trim().length < 3) errors.notGivenReason = "Say why it was not given";
  if (Object.keys(errors).length > 0) return { errors };
  const parsed = medicationRequest.safeParse(input);
  return parsed.success ? { body: parsed.data } : { errors: { form: parsed.error.issues[0]?.message ?? "Check the form" } };
}

function MedicationDialog({ kase: c, line, initialOutcome, onClose }) {
  const record = useRecordMedication(c.encounterId);
  const keyRef = useRef(newAttemptKey());
  const [form, setForm] = useState({ ...EMPTY, outcome: initialOutcome, givenAtText: hospitalTimeText() });
  const [errors, setErrors] = useState({});
  const change = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors({});
    keyRef.current = newAttemptKey();
    record.reset();
  };
  function send(body) {
    record.mutate({ body, idempotencyKey: keyRef.current }, { onSuccess: onClose });
  }
  function submit() {
    if (record.isPending) return;
    const { body, errors: found } = checkMedication(form, line, { arrivedAt: c.arrivedAt });
    setErrors(found ?? {});
    if (body) send(body);
  }
  const err = record.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <Modal opened onClose={onClose} centered title={<Title order={4} component="span">{`${line.drugName}`}</Title>}>
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {line.instruction}
        </Text>
        <Radio.Group value={form.outcome} onChange={(outcome) => change({ outcome })} aria-label="Given or not given">
          <Group>
            <Radio value="GIVEN" label="Given" />
            <Radio value="NOT_GIVEN" label="Not given" />
          </Group>
        </Radio.Group>
        <TextInput type="datetime-local" label={form.outcome === "GIVEN" ? "Time given" : "Time"} name="givenAtText" withAsterisk value={form.givenAtText} error={errors.givenAtText} onChange={(e) => change({ givenAtText: e.currentTarget.value })} />
        {form.outcome === "GIVEN" ? (
          <>
            <TextInput label="Dose given" name="doseGiven" withAsterisk autoComplete="off" maxLength={60} value={form.doseGiven} error={errors.doseGiven} onChange={(e) => change({ doseGiven: e.currentTarget.value })} />
            <NativeSelect label="Route" name="route" withAsterisk data={[{ value: "", label: "Choose one" }, ...ROUTE_OPTIONS]} value={form.route} error={errors.route} onChange={(e) => change({ route: e.currentTarget.value })} />
          </>
        ) : (
          <Textarea label="Why was it not given?" name="notGivenReason" withAsterisk minRows={2} autosize maxLength={200} value={form.notGivenReason} error={errors.notGivenReason} onChange={(e) => change({ notGivenReason: e.currentTarget.value })} />
        )}
        {errors.form && (
          <Alert color="red" role="alert">
            {errors.form}
          </Alert>
        )}
        {err && uncertain && (
          <Alert color="orange" title="Not sure this was saved" role="alert">
            <Group>
              <Text size="sm">The answer did not arrive. Retry will not chart it twice.</Text>
              <Button size="xs" onClick={() => record.variables && send(record.variables.body)}>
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
        <Group justify="space-between">
          <Button variant="subtle" color="gray" onClick={onClose} disabled={record.isPending}>
            Cancel
          </Button>
          <Button loading={record.isPending} onClick={submit}>
            {form.outcome === "GIVEN" ? "Record as given" : "Record as not given"}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** canRecord: the user may chart (ed.medication.record) and the case is open. */
export function MedicationCard({ kase: c, canRecord }) {
  const [dialog, setDialog] = useState(null); // { line, outcome }
  const { lines, entries } = c.medication;
  return (
    <Card withBorder aria-label="Medicines given">
      <Stack gap="sm">
        <Title order={4} component="h3">
          Medicines given
        </Title>
        {lines.length === 0 ? (
          <Text size="sm" c="dimmed">
            No signed prescription yet. A medicine appears here once the doctor signs the prescription.
          </Text>
        ) : (
          <Stack gap={6} role="list" aria-label="Signed medicines">
            {lines.map((l) => (
              <Group key={l.prescriptionLineId} justify="space-between" wrap="wrap" role="listitem">
                <Text size="sm">
                  <strong>{l.drugName}</strong>: {l.instruction}
                </Text>
                {canRecord && (
                  <Group gap="xs">
                    <Button size="xs" variant="light" onClick={() => setDialog({ line: l, outcome: "GIVEN" })} aria-label={`Given: ${l.drugName}`}>
                      Given
                    </Button>
                    <Button size="xs" variant="default" onClick={() => setDialog({ line: l, outcome: "NOT_GIVEN" })} aria-label={`Not given: ${l.drugName}`}>
                      Not given
                    </Button>
                  </Group>
                )}
              </Group>
            ))}
          </Stack>
        )}
        {entries.length > 0 && (
          <Table withTableBorder aria-label="Medicines chart">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Medicine</Table.Th>
                <Table.Th>Time</Table.Th>
                <Table.Th>Outcome</Table.Th>
                <Table.Th>Dose and route, or the reason</Table.Th>
                <Table.Th>Recorded by</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {entries.map((e) => (
                <Table.Tr key={e.id}>
                  <Table.Td>{e.drugName}</Table.Td>
                  <Table.Td>{formatInstant(e.givenAt)}</Table.Td>
                  <Table.Td>
                    <Badge color={e.outcome === "GIVEN" ? "green" : "orange"} variant="light">
                      {e.outcome === "GIVEN" ? "Given" : "Not given"}
                    </Badge>
                  </Table.Td>
                  <Table.Td>{e.outcome === "GIVEN" ? `${e.doseGiven}, ${routeWords(e.route)}` : e.notGivenReason}</Table.Td>
                  <Table.Td>{e.recordedBy?.fullName}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
      {dialog && <MedicationDialog kase={c} line={dialog.line} initialOutcome={dialog.outcome} onClose={() => setDialog(null)} />}
    </Card>
  );
}

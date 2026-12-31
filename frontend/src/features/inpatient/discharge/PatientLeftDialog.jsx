// Patient left (Discharge 5 and 6): the nurse of the patient's unit scans or types the gate pass number. It must be this admission's valid
// gate pass. The server sets the time, ends the stay and sends the bed to cleaning. The stay ends once, so the call carries no key.
import { useState } from "react";
import { Alert, Button, Group, Modal, Stack, Text, TextInput, Title } from "@mantine/core";
import { departureRequest } from "@his/shared/contracts/discharge";
import { useRecordDeparture } from "./discharge.queries.js";
import { dischargeRefusalText } from "./words.js";

/** row: a board row ({ admissionId, ipNo, patient, bed }). onDone(answer): the stay has ended. */
export function PatientLeftDialog({ row, onClose, onDone }) {
  const record = useRecordDeparture(row.admissionId);
  const [number, setNumber] = useState("");
  const [error, setError] = useState(null);
  function submit() {
    if (record.isPending) return;
    const parsed = departureRequest.safeParse({ gatePassNumber: number });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    record.mutate({ body: parsed.data }, { onSuccess: onDone });
  }
  return (
    <Modal
      opened
      centered
      onClose={() => !record.isPending && onClose()}
      title={
        <Title order={4} component="span">
          Patient left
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
            {row.patient.fullName}, IP number {row.ipNo}
            {row.bed ? `, bed ${row.bed.code}` : ""}. Recording this ends the stay and sends the bed to cleaning.
          </Text>
          <TextInput
            label="Gate pass number"
            description="Scan or type the number printed on the gate pass, like GP-2627-000123"
            name="gatePassNumber"
            withAsterisk
            autoComplete="off"
            spellCheck={false}
            data-autofocus
            value={number}
            error={error}
            disabled={record.isPending}
            onChange={(e) => {
              setNumber(e.currentTarget.value);
              setError(null);
              record.reset();
            }}
          />
          {record.error && (
            <Alert color="red" role="alert">
              {dischargeRefusalText(record.error)}
            </Alert>
          )}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={record.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={record.isPending}>
              Patient left
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

// The Doctor card: who has the case. An emergency doctor with ed.treatment.take sees Take this case while nobody has
// it, and another doctor's patient shows Take over, which asks for a reason. The first take moves the case to "With
// doctor" and stops the board's waiting clock; a take-over only changes the doctor (the earlier one stays in the record).
import { useState } from "react";
import { Alert, Button, Card, Group, Stack, Text, Textarea, Title } from "@mantine/core";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useTakeCase } from "../emergency.queries.js";
import { edRefusalText } from "../words.js";

export function DoctorCard({ kase: c, canTake }) {
  const take = useTakeCase(c.encounterId);
  const [overOpen, setOverOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState(null);
  const closed = Boolean(c.departedAt);
  const mine = c.youAreCurrentDoctor;

  function takeNow() {
    take.mutate({ version: c.version, reason: null });
  }

  function takeOver() {
    const text = reason.trim().replace(/\s+/g, " ");
    if (text.length < 3) {
      setReasonError("Say why you are taking this case over (at least 3 characters)");
      return;
    }
    take.mutate(
      { version: c.version, reason: text },
      {
        onSuccess: () => {
          setOverOpen(false);
          setReason("");
        },
      },
    );
  }

  return (
    <Card withBorder aria-label="Doctor">
      <Stack gap="sm">
        <Title order={4} component="h3">
          Doctor
        </Title>
        {c.doctor ? (
          <Text size="sm">
            {mine ? "You are treating this patient." : `${c.doctor.fullName} is treating this patient.`}
            {c.doctorFirstSeenAt ? ` First seen by a doctor ${formatInstant(c.doctorFirstSeenAt)}.` : ""}
          </Text>
        ) : (
          <Text size="sm" c="dimmed">
            No doctor has taken this case yet.
          </Text>
        )}
        {take.isError && !overOpen && (
          <Alert color="red" role="alert">
            {edRefusalText(take.error)}
          </Alert>
        )}
        {canTake && !closed && !c.disposition && !c.doctor && (
          <Group>
            <Button loading={take.isPending} onClick={takeNow}>
              Take this case
            </Button>
          </Group>
        )}
        {canTake && !closed && !c.disposition && c.doctor && !mine && (
          <Group>
            <Button variant="light" color="orange" onClick={() => { take.reset(); setOverOpen(true); }}>
              Take over
            </Button>
          </Group>
        )}
      </Stack>
      <ConfirmDialog
        opened={overOpen}
        title="Take over this case?"
        confirmLabel="Take over"
        pending={take.isPending}
        error={take.isError ? edRefusalText(take.error) : null}
        onConfirm={takeOver}
        onCancel={() => {
          if (take.isPending) return;
          setOverOpen(false);
          setReasonError(null);
        }}
      >
        <Stack gap="sm">
          <Text size="sm">
            {c.doctor?.fullName} is treating this patient. After you take over, you write the note, the orders and the prescription, and {c.doctor?.fullName} no longer can.
          </Text>
          <Textarea
            label="Why are you taking this case over?"
            withAsterisk
            minRows={2}
            autosize
            maxLength={500}
            value={reason}
            error={reasonError}
            disabled={take.isPending}
            onChange={(e) => {
              setReason(e.currentTarget.value);
              setReasonError(null);
            }}
          />
        </Stack>
      </ConfirmDialog>
    </Card>
  );
}

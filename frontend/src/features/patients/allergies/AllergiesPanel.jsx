// The Allergies panel (on the consultation): the patient's allergy list,
// and for users who may record allergies (patients.allergy.record):
// - Add allergy: substance, reaction (optional) and severity. The attempt's
//   Idempotency-Key is made when the dialog opens, so a retry never adds it twice.
// - Entered in error, with a reason: the allergy leaves the list but is never
//   deleted (it stays below, struck through, with the reason).
// - No known allergies: only while no allergy is on the list (the server
//   refuses it otherwise).
// `review` is shown under the list: the consultation's Mark reviewed (OPD
// owns the review, as it belongs to the visit).
//
// It shares the banner's read (the same visitId gives the same key).
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, Loader, Modal, Radio, Stack, Table, Text, Textarea, TextInput, Title } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { PROBLEM } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { describeError, fieldErrors } from "../../../shared/errors.js";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { PATIENT_PERMISSIONS } from "../permissions.js";
import { checkAllergy, checkErrorReason, ALLERGY_LIMITS, EMPTY_ALLERGY } from "./allergy-form.js";
import { activeAllergies, allergiesInError, allergyRefusalText, allergySummary, SEVERITIES, severityWords, SUMMARY_WORDS } from "./allergy-words.js";
import { useAddAllergy, useAllergyInError, useNoKnownAllergies, usePatientAllergies } from "./allergies.queries.js";

/** Severe stands out; the rest are light. */
const SEVERITY_LOOK = Object.freeze({
  SEVERE: { color: "red", variant: "filled" },
  MODERATE: { color: "orange", variant: "light" },
  MILD: { color: "yellow", variant: "light" },
  UNKNOWN: { color: "gray", variant: "light" },
});

/** Refusals after which the list on screen is out of date. */
const READ_AGAIN = new Set([PROBLEM.CONFLICT, PROBLEM.NOT_FOUND, PROBLEM.IDEMPOTENCY_KEY_REUSED]);

function SeverityBadge({ severity }) {
  const look = SEVERITY_LOOK[severity] ?? SEVERITY_LOOK.UNKNOWN;
  return (
    <Badge color={look.color} variant={look.variant} tt="none">
      {severityWords(severity)}
    </Badge>
  );
}

function AddAllergyDialog({ patientId, opened, onClose, onRefused }) {
  const add = useAddAllergy(patientId);
  const [key, setKey] = useState(() => newAttemptKey());
  const [values, setValues] = useState(EMPTY_ALLERGY);
  const [errors, setErrors] = useState({});

  function close() {
    if (add.isPending) return;
    add.reset();
    setValues(EMPTY_ALLERGY);
    setErrors({});
    setKey(newAttemptKey());
    onClose();
  }

  const set = (field, value) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  function submit() {
    if (add.isPending) return;
    add.reset();
    const { body, errors: found } = checkAllergy(values);
    setErrors(found ?? {});
    if (!body) return;
    add.mutate(
      { body, idempotencyKey: key },
      {
        onSuccess: () => {
          add.reset();
          setValues(EMPTY_ALLERGY);
          setKey(newAttemptKey());
          onClose();
        },
        onError: (err) => {
          if (READ_AGAIN.has(err.code)) onRefused?.();
        },
      },
    );
  }

  const err = add.error;
  const server = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err) : {};
  const failure = err && !(err.code === PROBLEM.VALIDATION_FAILED && Object.keys(server).length > 0) ? allergyRefusalText(err, "add") : null;
  return (
    <Modal opened={opened} onClose={close} centered title={<Title order={4} component="span">Add allergy</Title>}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <TextInput
            label="Substance"
            description="The drug, food or other substance, as the patient names it"
            name="substance"
            withAsterisk
            autoComplete="off"
            maxLength={ALLERGY_LIMITS.substance}
            value={values.substance}
            error={errors.substance ?? server.substance}
            disabled={add.isPending}
            data-autofocus
            onChange={(e) => {
              const { value } = e.currentTarget;
              set("substance", value);
            }}
          />
          <TextInput
            label="Reaction"
            description="Optional: what happened, for example rash or breathlessness"
            name="reaction"
            autoComplete="off"
            maxLength={ALLERGY_LIMITS.reaction}
            value={values.reaction}
            error={errors.reaction ?? server.reaction}
            disabled={add.isPending}
            onChange={(e) => {
              const { value } = e.currentTarget;
              set("reaction", value);
            }}
          />
          <Radio.Group
            label="Severity"
            name="severity"
            withAsterisk
            value={values.severity}
            error={errors.severity ?? server.severity}
            onChange={(value) => set("severity", value)}
          >
            <Group mt={4}>
              {SEVERITIES.map((s) => (
                <Radio key={s} value={s} label={s === "UNKNOWN" ? "Not known" : severityWords(s)} disabled={add.isPending} />
              ))}
            </Group>
          </Radio.Group>
          {failure && (
            <Alert color="red" role="alert">
              {failure}
            </Alert>
          )}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={close} disabled={add.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={add.isPending}>
              Add allergy
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function InErrorDialog({ patientId, allergy, onClose, onRefused }) {
  const mark = useAllergyInError(patientId);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);

  function close() {
    if (mark.isPending) return;
    mark.reset();
    setReason("");
    setError(null);
    onClose();
  }

  function confirm() {
    mark.reset();
    const checked = checkErrorReason(reason);
    if (checked.error) {
      setError(checked.error);
      return;
    }
    setError(null);
    mark.mutate(
      { allergyId: allergy.id, reason: checked.reason, version: allergy.version },
      {
        onSuccess: () => {
          mark.reset();
          setReason("");
          onClose();
        },
        onError: (err) => {
          if (READ_AGAIN.has(err.code)) onRefused?.();
        },
      },
    );
  }

  const err = mark.error;
  const serverField = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err).reason : undefined;
  return (
    <ConfirmDialog
      opened={allergy !== null}
      title="Mark this allergy entered in error?"
      confirmLabel="Entered in error"
      cancelLabel="Keep it"
      tone="danger"
      pending={mark.isPending}
      error={err && !serverField ? allergyRefusalText(err, "error") : null}
      onConfirm={confirm}
      onCancel={close}
    >
      <Stack gap="sm">
        <Text size="sm">
          {allergy ? `${allergy.substance} (${severityWords(allergy.severity)})` : ""} leaves the allergy list. It is not deleted: it stays on record as
          entered in error, with your reason and your name.
        </Text>
        <Textarea
          label="Why was it entered in error?"
          name="reason"
          withAsterisk
          autosize
          minRows={2}
          maxLength={ALLERGY_LIMITS.reason}
          value={reason}
          error={error ?? serverField}
          disabled={mark.isPending}
          data-autofocus
          onChange={(e) => {
            const { value } = e.currentTarget;
            setReason(value);
            setError(null);
          }}
        />
      </Stack>
    </ConfirmDialog>
  );
}

function NoneKnownDialog({ patientId, view, opened, onClose, onRefused }) {
  const none = useNoKnownAllergies(patientId);
  function close() {
    if (none.isPending) return;
    none.reset();
    onClose();
  }
  return (
    <ConfirmDialog
      opened={opened}
      title="Record No known allergies?"
      confirmLabel="Record No known allergies"
      pending={none.isPending}
      error={none.error ? allergyRefusalText(none.error, "none") : null}
      onConfirm={() =>
        none.mutate(
          { version: view?.version },
          {
            onSuccess: () => {
              none.reset();
              onClose();
            },
            onError: (err) => {
              if (err.status === 409 || READ_AGAIN.has(err.code)) onRefused?.();
            },
          },
        )
      }
      onCancel={close}
    >
      Only after asking the patient (or the person with them) about allergies to medicines, foods and anything else. Doctors and nurses then see
      &quot;No known allergies&quot; on the patient&apos;s banner.
    </ConfirmDialog>
  );
}

export function AllergiesPanel({ patientId, visitId = null, review = null }) {
  const { can } = useAuth();
  const mayRecord = can(PATIENT_PERMISSIONS.allergyRecord, { hospitalWide: true });
  const query = usePatientAllergies(patientId, { visitId });
  const [adding, setAdding] = useState(false);
  const [inError, setInError] = useState(null);
  const [noneKnown, setNoneKnown] = useState(false);
  const view = query.data;
  const active = activeAllergies(view);
  const struck = allergiesInError(view);
  const summary = allergySummary(view);
  const readAgain = () => query.refetch();

  return (
    <Card withBorder>
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={3} size="h4">
            Allergies
          </Title>
          {mayRecord && view && (
            <Group gap="xs">
              {summary === "UNKNOWN" && (
                <Button size="xs" variant="default" onClick={() => setNoneKnown(true)}>
                  No known allergies
                </Button>
              )}
              <Button size="xs" leftSection={<IconPlus size={14} aria-hidden="true" />} onClick={() => setAdding(true)}>
                Add allergy
              </Button>
            </Group>
          )}
        </Group>

        {query.isPending && <Loader size="sm" aria-label="Reading the allergies" />}
        {query.error && (
          <Alert color="red" role="alert">
            <Group justify="space-between">
              <Text size="sm">The allergy list could not be read: {describeError(query.error).message}</Text>
              <Button size="xs" onClick={readAgain}>
                Try again
              </Button>
            </Group>
          </Alert>
        )}

        {view && summary === "UNKNOWN" && (
          <Alert color="yellow" role="status">
            {SUMMARY_WORDS.UNKNOWN}. Ask the patient, then add each allergy{mayRecord ? ", or record No known allergies" : ""}.
          </Alert>
        )}
        {view && summary === "NONE_KNOWN" && <Text>{SUMMARY_WORDS.NONE_KNOWN}</Text>}
        {active.length > 0 && (
          <Table aria-label="Allergy list">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Substance</Table.Th>
                <Table.Th>Reaction</Table.Th>
                <Table.Th>Severity</Table.Th>
                <Table.Th>Recorded</Table.Th>
                {mayRecord && <Table.Th aria-label="Actions" />}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {active.map((a) => (
                <Table.Tr key={a.id}>
                  <Table.Td fw={700}>{a.substance}</Table.Td>
                  <Table.Td>{a.reaction || "-"}</Table.Td>
                  <Table.Td>
                    <SeverityBadge severity={a.severity} />
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">
                      {formatInstant(a.recordedAt)}
                      {a.recordedBy?.displayName ? `, ${a.recordedBy.displayName}` : ""}
                    </Text>
                  </Table.Td>
                  {mayRecord && (
                    <Table.Td>
                      <Button size="compact-sm" variant="subtle" color="gray" onClick={() => setInError(a)} aria-label={`Entered in error: ${a.substance}`}>
                        Entered in error
                      </Button>
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
        {struck.length > 0 && (
          <Stack gap={2} aria-label="Entered in error">
            <Text size="xs" c="dimmed">
              Entered in error (not on the list):
            </Text>
            {struck.map((a) => (
              <Text key={a.id} size="sm" c="dimmed">
                <Text span td="line-through" inherit>
                  {a.substance}
                </Text>
                {a.errorReason ? `: ${a.errorReason}` : ""}
              </Text>
            ))}
          </Stack>
        )}
        {view && review}
      </Stack>
      {mayRecord && (
        <>
          <AddAllergyDialog patientId={patientId} opened={adding} onClose={() => setAdding(false)} onRefused={readAgain} />
          <InErrorDialog patientId={patientId} allergy={inError} onClose={() => setInError(null)} onRefused={readAgain} />
          <NoneKnownDialog patientId={patientId} view={view} opened={noneKnown} onClose={() => setNoneKnown(false)} onRefused={readAgain} />
        </>
      )}
    </Card>
  );
}

// Add a professional registration (HR, POST /hr/staff/:id/registrations):
// the profession, the issuing council as written on the certificate, the
// number, and the registration date and last valid day when the certificate
// gives them. Checked with the API's own contract as typed, then today's
// rules (no registration date after today, no last valid day before it).
//
// Nothing counts yet: the server answers 201 with an approval request, and a
// second person verifies it (onSent). One dialog opening is one attempt with
// one Idempotency-Key, so a repeat never enters it twice. A registration of
// the same profession already waiting is said in words, with a link to it.
import { useState } from "react";
import { Alert, Button, Group, Modal, NativeSelect, SimpleGrid, Stack, Text, TextInput, Title } from "@mantine/core";
import { createRegistrationRequest, PROFESSIONS } from "@his/shared/contracts/hr";
import { hospitalDate, isDateOnly } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { fieldErrors } from "../../../shared/errors.js";
import { sentForApproval, useCreateRegistration, waitingRequestId } from "../admin.queries.js";
import { RequestLink } from "../components/SentForApproval.jsx";
import { professionWords, registrationRefusalText } from "../words.js";

const PROFESSION_OPTIONS = Object.freeze([{ value: "", label: "Choose the profession" }, ...PROFESSIONS.map((p) => ({ value: p, label: professionWords(p) }))]);
const EMPTY = Object.freeze({ profession: "", council: "", registrationNo: "", registeredOn: "", validUntil: "" });

/** Today's rules the contract cannot check (the server checks them too): { field: message }. */
export function registrationDateErrors({ registeredOn, validUntil }, today = hospitalDate()) {
  const out = {};
  if (isDateOnly(registeredOn) && registeredOn > today) out.registeredOn = "The registration date cannot be in the future";
  if (isDateOnly(validUntil) && validUntil < today) out.validUntil = "The last valid day cannot be in the past";
  return out;
}

/** staff: the staff record (id, fullName). onSent({ approvalId, profession }): sent for verification. */
export function AddRegistrationDialog({ staff, opened, onClose, onSent }) {
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      closeOnClickOutside={false}
      size="lg"
      title={
        <Title order={4} component="span">
          Add a professional registration
        </Title>
      }
    >
      {opened && <AddRegistrationForm staff={staff} onCancel={onClose} onSent={onSent} />}
    </Modal>
  );
}

function AddRegistrationForm({ staff, onCancel, onSent }) {
  const create = useCreateRegistration(staff.id);
  // One attempt, one key: every send of this form carries it; a new dialog is a new attempt.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const pending = create.isPending;

  const set = (field) => (e) => {
    const { value } = e.currentTarget;
    setValues((v) => ({ ...v, [field]: value }));
  };

  function submit(event) {
    event.preventDefault();
    create.reset();
    const found = {};
    const parsed = createRegistrationRequest.safeParse(values);
    if (!parsed.success) for (const i of parsed.error.issues) found[i.path[0] ?? "form"] ??= i.message;
    for (const [field, message] of Object.entries(registrationDateErrors(values))) found[field] ??= message;
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const profession = parsed.data.profession;
    create.mutate(
      { body: parsed.data, idempotencyKey },
      {
        onSuccess: (result) => {
          const approval = sentForApproval(result) ?? sentForApproval({ approval: { id: result?.registration?.approvalId } });
          onSent({ approvalId: approval?.id ?? null, profession });
        },
      },
    );
  }

  const err = create.error;
  const serverFields = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err) : {};
  const shown = { ...serverFields, ...errors };
  const waiting = waitingRequestId(err);
  // A refusal without a field or a waiting request to point at is said in one line.
  const message = !err || waiting || Object.keys(serverFields).length > 0 ? null : registrationRefusalText(err);

  return (
    <form onSubmit={submit} noValidate aria-label="Add a professional registration">
      <Stack>
        <Text size="sm">
          For <strong>{staff.fullName}</strong>. An HR manager, never the person who enters it, verifies it against the council&apos;s register or the original certificate
          before it counts.
        </Text>
        {waiting && (
          <Alert color="yellow" role="alert">
            <Stack gap={4}>
              <Text size="sm">
                Not sent: a {professionWords(create.variables?.body?.profession)} registration for this staff member is already waiting for
                verification.
              </Text>
              <RequestLink approvalId={waiting}>Open the waiting request</RequestLink>
            </Stack>
          </Alert>
        )}
        {message && (
          <Alert color="red" role="alert">
            {message}
          </Alert>
        )}
        <NativeSelect
          label="Profession"
          name="profession"
          withAsterisk
          data={PROFESSION_OPTIONS}
          value={values.profession}
          error={shown.profession}
          disabled={pending}
          onChange={set("profession")}
        />
        <TextInput
          label="Issuing council"
          description="As written on the certificate"
          name="council"
          withAsterisk
          autoComplete="off"
          maxLength={220}
          value={values.council}
          error={shown.council}
          disabled={pending}
          onChange={set("council")}
        />
        <TextInput
          label="Registration number"
          description="As on the certificate; spaces are left out"
          name="registrationNo"
          withAsterisk
          autoComplete="off"
          spellCheck={false}
          maxLength={60}
          w={320}
          value={values.registrationNo}
          error={shown.registrationNo}
          disabled={pending}
          onChange={set("registrationNo")}
        />
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <TextInput
            label="Registration date (optional)"
            name="registeredOn"
            placeholder="YYYY-MM-DD"
            autoComplete="off"
            maxLength={10}
            value={values.registeredOn}
            error={shown.registeredOn}
            disabled={pending}
            onChange={set("registeredOn")}
          />
          <TextInput
            label="Last valid day (optional)"
            description="Leave empty when the certificate gives none"
            name="validUntil"
            placeholder="YYYY-MM-DD"
            autoComplete="off"
            maxLength={10}
            value={values.validUntil}
            error={shown.validUntil}
            disabled={pending}
            onChange={set("validUntil")}
          />
        </SimpleGrid>
        <Group justify="space-between">
          <Button variant="subtle" color="gray" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" loading={pending}>
            Send for verification
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

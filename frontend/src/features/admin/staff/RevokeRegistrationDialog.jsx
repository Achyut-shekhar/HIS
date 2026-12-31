// Revoke a verified registration (HR, POST /hr/staff/:id/registrations/
// :registrationId/revoke): why (entered in error, suspended by the council,
// removed from the register, other) and a note, needed for Other. It takes
// effect at once. A council reason (suspended by the council, removed from
// the register) revokes every verified registration of that profession of the
// person, not only this one; entered in error and other revoke only this one,
// so another current registration may keep a clinical role working (the card
// says so after). Revoking needs the password confirmed recently (D6): the
// re-authentication dialog asks, and the same request is sent once more.
import { useState } from "react";
import { NativeSelect, Stack, Text, Textarea } from "@mantine/core";
import { REGISTRATION_REVOKE_REASONS, revokeRegistrationRequest } from "@his/shared/contracts/hr";
import { PROBLEM } from "@his/shared/problems";
import { fieldErrors } from "../../../shared/errors.js";
import { useRevokeRegistration } from "../admin.queries.js";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { professionWords, registrationRefusalText, REVOKE_REASON_WORDS } from "../words.js";

const REASON_OPTIONS = Object.freeze([{ value: "", label: "Choose the reason" }, ...REGISTRATION_REVOKE_REASONS.map((r) => ({ value: r, label: REVOKE_REASON_WORDS[r] }))]);

/** registration: the row to revoke (null: closed). onRevoked(registration, response): done; response is { registration, revoked, stillCurrent }. */
export function RevokeRegistrationDialog({ staff, registration, onClose, onRevoked }) {
  const revoke = useRevokeRegistration(staff.id);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  const opened = Boolean(registration);

  function close() {
    if (revoke.isPending) return;
    revoke.reset();
    setReason("");
    setNote("");
    setErrors({});
    onClose();
  }

  function confirm() {
    revoke.reset();
    const parsed = revokeRegistrationRequest.safeParse({ reason, note });
    if (!parsed.success) {
      const found = {};
      for (const i of parsed.error.issues) found[i.path[0] ?? "reason"] ??= i.message;
      setErrors(found);
      return;
    }
    setErrors({});
    const revoked = registration;
    revoke.mutate(
      { registrationId: revoked.id, body: parsed.data },
      {
        onSuccess: (response) => {
          revoke.reset();
          setReason("");
          setNote("");
          onRevoked(revoked, response);
        },
      },
    );
  }

  const pending = revoke.isPending;
  const err = revoke.error;
  const serverFields = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err) : {};
  const shown = { ...serverFields, ...errors };
  const failure = err && Object.keys(serverFields).length === 0 ? registrationRefusalText(err, { revoke: true }) : null;
  return (
    <ConfirmDialog
      opened={opened}
      title="Revoke this registration?"
      confirmLabel="Revoke registration"
      tone="danger"
      pending={pending}
      error={failure}
      onConfirm={confirm}
      onCancel={close}
    >
      {opened && (
        <Stack gap="sm">
          <Text size="sm">
            The {professionWords(registration.profession)} registration {registration.registrationNo} of {staff.fullName} stops counting now.
          </Text>
          <Text size="sm">
            Suspended by the council or Removed from the register revokes every verified {professionWords(registration.profession)} registration of{" "}
            {staff.fullName}, not only this one. Entered in error or Other revokes only this one.
          </Text>
          <NativeSelect
            label="Why?"
            name="reason"
            withAsterisk
            data={REASON_OPTIONS}
            value={reason}
            error={shown.reason}
            disabled={pending}
            onChange={(e) => {
              const { value } = e.currentTarget;
              setReason(value);
              setErrors((x) => ({ ...x, reason: undefined }));
            }}
          />
          <Textarea
            label={reason === "OTHER" ? "Note" : "Note (optional)"}
            description={reason === "OTHER" ? "Say why: the reason is Other" : undefined}
            name="note"
            withAsterisk={reason === "OTHER"}
            autosize
            minRows={2}
            maxLength={500}
            value={note}
            error={shown.note}
            disabled={pending}
            onChange={(e) => {
              const { value } = e.currentTarget;
              setNote(value);
              setErrors((x) => ({ ...x, note: undefined }));
            }}
          />
        </Stack>
      )}
    </ConfirmDialog>
  );
}

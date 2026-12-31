// "Request non-formulary medicine" (slice 29, E2, ST4): the doctor of a current visit or admission asks to use a medicine that is in the item master
// but not in the formulary, with the clinical reason (at least 10 characters). The medical superintendent decides (with a fresh password). Approved, the
// medicine can be prescribed or ordered for this patient until the encounter ends or 30 days pass; every other check still runs. The patient is the
// encounter's: only its id is sent. One Idempotency-Key per attempt; "Not sure this was saved" with Retry when the answer did not arrive.
import { useState } from "react";
import { Alert, Button, Group, Modal, Stack, Text, Textarea, Title } from "@mantine/core";
import { requestNonFormularyRequest } from "@his/shared/contracts/stores";
import { RETRYABLE } from "@his/shared/problems";
import { NON_FORMULARY_VALID_DAYS } from "@his/shared/stores-rules";
import { issuesByField } from "../../billing/packages/ProposalDialog.jsx";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { LookupPicker } from "../rate-contracts/LookupPicker.jsx";
import { storesRefusalText } from "../words.js";
import { useNonFormularyItemSearch, useRequestNonFormulary } from "./non-formulary.queries.js";

const medicineOptions = (answer) => (answer.items ?? []).map((i) => ({ id: i.id, label: `${i.name} (${i.code})` }));

/** `encounter` is { kind: "VISIT" | "ADMISSION", id }. */
export function RequestNonFormularyDialog({ encounter, onClose, onSent }) {
  const mutation = useRequestNonFormulary();
  const attempt = useAttemptKey();
  const [item, setItem] = useState(null);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  function send(body) {
    mutation.mutate({ body, idempotencyKey: attempt.keyFor(body) }, { onSuccess: (answer) => onSent(answer) });
  }
  function submit() {
    if (mutation.isPending) return;
    const parsed = requestNonFormularyRequest.safeParse({ itemId: item?.id, encounter: { kind: encounter.kind, id: encounter.id }, reason: reason.trim() });
    if (!parsed.success) {
      const fields = issuesByField(parsed.error);
      return setErrors({ itemId: fields.itemId ? "Choose the medicine" : undefined, reason: fields.reason });
    }
    setErrors({});
    send(parsed.data);
  }
  const err = mutation.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const pending = mutation.isPending;
  return (
    <Modal
      opened
      centered
      size="lg"
      closeOnClickOutside={false}
      onClose={() => !pending && onClose()}
      title={
        <Title order={4} component="span">
          Request non-formulary medicine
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
            For a medicine the formulary does not hold. The medical superintendent decides. If approved, you can prescribe or order it for this patient until this {encounter.kind === "VISIT" ? "visit" : "admission"} ends or {NON_FORMULARY_VALID_DAYS} days pass, whichever comes
            first. The allergy, duplicate, dose and interaction checks still run.
          </Text>
          <LookupPicker label="Medicine" placeholder="Type part of the medicine's name or code" useSearch={useNonFormularyItemSearch} pick={medicineOptions} value={item} onChange={setItem} error={errors.itemId} disabled={pending} />
          <Textarea label="Why this medicine is needed" description="At least 10 characters" withAsterisk autosize minRows={2} maxLength={500} disabled={pending} value={reason} error={errors.reason} onChange={(e) => setReason(e.currentTarget.value)} />
          {err &&
            (uncertain ? (
              <Alert color="orange" title="Not sure this was saved" role="alert">
                <Stack gap="xs">
                  <Text size="sm">The answer did not arrive. Retry will not do it twice.</Text>
                  <Group>
                    <Button size="xs" onClick={() => mutation.variables && send(mutation.variables.body)}>
                      Retry
                    </Button>
                  </Group>
                </Stack>
              </Alert>
            ) : (
              <Alert color="red" role="alert">
                {storesRefusalText(err)}
              </Alert>
            ))}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" loading={pending}>
              Send for approval
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

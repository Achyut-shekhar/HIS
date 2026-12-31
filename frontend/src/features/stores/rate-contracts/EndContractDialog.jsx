// "End contract" on Rate contracts (slice 29, E3): propose that a contract's last valid day is a date. Sent for approval; the contract stays as it is until then.
// One Idempotency-Key per attempt; "Not sure this was saved" with Retry when the answer did not arrive.
import { useState } from "react";
import { Alert, Button, Group, Modal, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import { endRateContractRequest } from "@his/shared/contracts/stores";
import { hospitalDate } from "@his/shared/dates";
import { RETRYABLE } from "@his/shared/problems";
import { issuesByField } from "../../billing/packages/ProposalDialog.jsx";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { formatDay } from "../../../shared/when.js";
import { storesRefusalText } from "../words.js";
import { useEndRateContract } from "./rate-contracts.queries.js";

export function EndContractDialog({ contract, onClose, onSent }) {
  const mutation = useEndRateContract();
  const attempt = useAttemptKey();
  const [validTo, setValidTo] = useState(() => hospitalDate());
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  function send(variables) {
    mutation.mutate({ ...variables, idempotencyKey: attempt.keyFor(variables.body) }, { onSuccess: (answer) => onSent(answer) });
  }
  function submit() {
    if (mutation.isPending) return;
    const parsed = endRateContractRequest.safeParse({ validTo, note: note.trim() === "" ? null : note.trim() });
    if (!parsed.success) return setErrors(issuesByField(parsed.error));
    if (parsed.data.validTo < contract.validFrom) return setErrors({ validTo: "The contract has not started by that day" });
    setErrors({});
    send({ id: contract.id, body: parsed.data });
  }
  const err = mutation.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const pending = mutation.isPending;
  return (
    <Modal
      opened
      centered
      onClose={() => !pending && onClose()}
      title={
        <Title order={4} component="span">
          End a rate contract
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
            {contract.item.name} from {contract.vendor.name}, valid from {formatDay(contract.validFrom)}. The last day is still valid. Nothing changes until the change is approved.
          </Text>
          <TextInput type="date" label="Last valid day" withAsterisk disabled={pending} value={validTo} error={errors.validTo} onChange={(e) => setValidTo(e.currentTarget.value)} />
          <Textarea label="Note" autosize minRows={2} maxLength={300} disabled={pending} value={note} error={errors.note} onChange={(e) => setNote(e.currentTarget.value)} />
          {err &&
            (uncertain ? (
              <Alert color="orange" title="Not sure this was saved" role="alert">
                <Stack gap="xs">
                  <Text size="sm">The answer did not arrive. Retry will not do it twice.</Text>
                  <Group>
                    <Button size="xs" onClick={() => mutation.variables && send(mutation.variables)}>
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

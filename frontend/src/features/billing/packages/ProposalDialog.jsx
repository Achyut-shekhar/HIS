// The shell of a proposal dialog (Attach package, Remove package, and the reason of a package change): an explanation, the fields, a reason of
// 20 or more characters, "Not sure this was saved" with Retry (same key, same body) when the answer did not arrive, and the server's words
// when it refuses. One Idempotency-Key per attempt. `check(reason)` returns { body } or { errors } for the fields it owns.
import { useState } from "react";
import { Alert, Button, Group, Modal, Stack, Text, Textarea, Title } from "@mantine/core";
import { PROPOSAL_REASON_MAX, PROPOSAL_REASON_MIN } from "@his/shared/package-rules";
import { RETRYABLE } from "@his/shared/problems";
import { useAttemptKey } from "../../inpatient/attempt.js";

export function ProposalDialog({ title, intro, confirmLabel = "Send for approval", reasonLabel = "Why?", mutation, refusalText, check, onClose, onSent, children }) {
  const attempt = useAttemptKey();
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  function send(body) {
    mutation.mutate({ body, idempotencyKey: attempt.keyFor(body) }, { onSuccess: (answer) => onSent(answer) });
  }
  function submit() {
    if (mutation.isPending) return;
    const result = check(reason.trim());
    if (result.errors) return setErrors(result.errors);
    setErrors({});
    send(result.body);
  }
  const err = mutation.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <Modal
      opened
      centered
      size="lg"
      onClose={() => !mutation.isPending && onClose()}
      title={
        <Title order={4} component="span">
          {title}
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
          {intro && <Text size="sm">{intro}</Text>}
          {typeof children === "function" ? children({ errors, pending: mutation.isPending }) : children}
          <Textarea
            label={reasonLabel}
            description={`At least ${PROPOSAL_REASON_MIN} characters`}
            value={reason}
            error={errors.reason}
            disabled={mutation.isPending}
            maxLength={PROPOSAL_REASON_MAX}
            autosize
            minRows={2}
            withAsterisk
            onChange={(e) => setReason(e.currentTarget.value)}
          />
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
                {refusalText(err)}
              </Alert>
            ))}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={mutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={mutation.isPending}>
              {confirmLabel}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

/** Zod issues as { field: message } (the first issue of a field wins). */
export const issuesByField = (error) => Object.fromEntries(error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]).reverse());

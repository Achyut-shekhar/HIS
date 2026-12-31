// Close case (POST /ot/cases/:id/close): lists what is still missing (the three checklist phases, both signed records and the
// four times). The case closes only when nothing is missing; the server and the database refuse it otherwise. Closing posts the
// charges on the patient's account; nothing about money is shown here.
import { useState } from "react";
import { Alert, Button, Card, List, Stack, Text, Title } from "@mantine/core";
import { closeCaseRequest } from "@his/shared/contracts/ot";
import { RETRYABLE } from "@his/shared/problems";
import { ConfirmDialog } from "../../shared/ConfirmDialog.jsx";
import { formatInstant } from "../../shared/when.js";
import { useAttemptKey } from "../inpatient/attempt.js";
import { useCaseWrite } from "./case.queries.js";
import { caseRefusalText } from "./words.js";

export function CloseCasePanel({ case_ }) {
  const write = useCaseWrite(case_.id);
  const attempt = useAttemptKey();
  const [open, setOpen] = useState(false);

  if (case_.status === "CLOSED") {
    return (
      <Alert color="gray" role="status" title="Case closed">
        Closed by {case_.closedBy?.fullName} on {formatInstant(case_.closedAt)}. Nothing in it can be changed; a signed record can still get an addendum.
      </Alert>
    );
  }
  const missing = case_.closeMissing;
  function close() {
    const parsed = closeCaseRequest.parse({ version: case_.version });
    write.mutate(
      { path: "close", body: parsed, idempotencyKey: attempt.keyFor(parsed) },
      {
        onSuccess: () => {
          attempt.renew();
          setOpen(false);
        },
      },
    );
  }
  const err = write.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <Card withBorder aria-label="Close case">
      <Stack gap="sm">
        <Title order={3} size="h4">
          Close case
        </Title>
        {missing.length > 0 ? (
          <Stack gap={4}>
            <Text size="sm">The case cannot be closed yet. Still needed:</Text>
            <List size="sm" aria-label="Still needed to close">
              {missing.map((m) => (
                <List.Item key={m.code}>{m.text}</List.Item>
              ))}
            </List>
          </Stack>
        ) : (
          <Text size="sm">Everything needed is done. Closing ends the case: the lines of consumables and implants and the times are frozen.</Text>
        )}
        {case_.youCan.close && (
          <div>
            <Button disabled={missing.length > 0} onClick={() => setOpen(true)}>
              Close case
            </Button>
          </div>
        )}
      </Stack>
      {open && (
        <ConfirmDialog
          opened
          title="Close this case?"
          confirmLabel="Close case"
          cancelLabel="Not yet"
          pending={write.isPending}
          error={err ? (uncertain ? "Not sure this was saved. Press Close case again: it will not be closed twice." : caseRefusalText(err)) : null}
          onConfirm={close}
          onCancel={() => !write.isPending && setOpen(false)}
        >
          <Text size="sm">After closing, the times, the checklist and the items used cannot be changed.</Text>
        </ConfirmDialog>
      )}
    </Card>
  );
}

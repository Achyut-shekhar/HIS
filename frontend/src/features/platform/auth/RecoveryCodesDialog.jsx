// The recovery codes, shown once (at enrolment and when new ones are made):
// copy and print, and "I have saved these codes" must be ticked before Done.
// The dialog cannot be closed any other way, so the codes are not lost to a
// stray click or Esc. The codes come from a mutation's result (gcTime 0): on
// Done the caller resets that mutation, and they are gone from memory.
import { useState } from "react";
import { Button, Checkbox, CopyButton, Group, Modal, Paper, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { formatRecoveryCode } from "@his/shared/contracts/auth";
import "../../../shared/print.css";

/** A code as printed, XXXXX-XXXXX, whether the server sent it with or without the dash. */
export function showRecoveryCode(code) {
  const plain = String(code).replace(/[\s-]+/g, "").toUpperCase();
  return /^[A-Z2-7]{10}$/.test(plain) ? formatRecoveryCode(plain) : String(code);
}

/** codes: the recovery codes from the server; onDone: called once they are saved. */
export function RecoveryCodesDialog({ opened, codes, onDone }) {
  return (
    <Modal
      opened={opened}
      onClose={() => {}}
      withCloseButton={false}
      closeOnEscape={false}
      closeOnClickOutside={false}
      size="lg"
      title={
        <Title order={4} component="span">
          Save your recovery codes
        </Title>
      }
    >
      {opened && <CodesBody codes={codes ?? []} onDone={onDone} />}
    </Modal>
  );
}

function CodesBody({ codes, onDone }) {
  const [saved, setSaved] = useState(false);
  const shown = codes.map(showRecoveryCode);
  return (
    <Stack>
      <Text size="sm">
        If you lose your phone, each code lets you log in once instead of the 6-digit code. Print them or copy them somewhere safe now, away from this
        computer. They are not shown again.
      </Text>
      <Paper withBorder p="md" className="his-print-area">
        <Text fw={700} size="sm" mb="xs">
          GEIMS HIS recovery codes
        </Text>
        <SimpleGrid component="ol" cols={2} spacing="xs" m={0} pl="lg" aria-label="Recovery codes">
          {shown.map((code) => (
            <Text component="li" key={code} ff="monospace" size="lg">
              {code}
            </Text>
          ))}
        </SimpleGrid>
      </Paper>
      <Group>
        <CopyButton value={shown.join("\n")}>
          {({ copied, copy }) => (
            <Button variant="default" onClick={copy}>
              {copied ? "Copied" : "Copy the codes"}
            </Button>
          )}
        </CopyButton>
        <Button variant="default" onClick={() => window.print()}>
          Print the codes
        </Button>
      </Group>
      <Checkbox
        label="I have saved these codes"
        checked={saved}
        onChange={(e) => {
          const { checked } = e.currentTarget;
          setSaved(checked);
        }}
      />
      <Group justify="flex-end">
        <Button disabled={!saved} onClick={onDone}>
          Done
        </Button>
      </Group>
    </Stack>
  );
}

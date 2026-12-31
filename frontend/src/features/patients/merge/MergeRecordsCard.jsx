// Merge records, on an ACTIVE patient's page (patients.merge.propose, hospital-wide): opens the steps of ProposeMergeFlow
// with this record as one of the two. While a merge or reversal of this record waits for approval, it says so instead.
import { useState } from "react";
import { Button, Card, Group, Stack, Text, Title } from "@mantine/core";
import { IconGitMerge } from "@tabler/icons-react";
import { ProposeMergeFlow, WAITING_NOTICE } from "./ProposeMergeFlow.jsx";

export function MergeRecordsCard({ patient }) {
  const [open, setOpen] = useState(false);
  return (
    <Card withBorder aria-label="Merge records">
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={3} size="h4">
            Merge records
          </Title>
          {!open && !patient.mergePending && (
            <Button variant="default" leftSection={<IconGitMerge size={16} aria-hidden="true" />} onClick={() => setOpen(true)}>
              Merge records
            </Button>
          )}
          {open && (
            <Button variant="subtle" onClick={() => setOpen(false)}>
              Close
            </Button>
          )}
        </Group>
        {patient.mergePending && (
          <Text size="sm" role="status">
            {WAITING_NOTICE}. Nothing more can be proposed for this record until it is decided.
          </Text>
        )}
        {!open && !patient.mergePending && (
          <Text size="sm" c="dimmed">
            If this person has another record (a duplicate, or a temporary emergency record), merge the two into one.
          </Text>
        )}
        {open && !patient.mergePending && <ProposeMergeFlow thisId={patient.id} />}
      </Stack>
    </Card>
  );
}

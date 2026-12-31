// Merged records, on the surviving record's page: each record merged into this one, with the date and the reason (the
// server gives the reason only to users who may read the merge history). Opens that merged record; with the merge history
// permission, also the merge.
import { Anchor, Card, Group, Stack, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { hospitalDate } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { useAuth } from "../../platform/auth/index.js";
import { formatDate } from "../format.js";
import { PATIENT_PERMISSIONS } from "../permissions.js";

export function MergedRecordsCard({ patient }) {
  const { can } = useAuth();
  const list = patient.mergedRecords ?? [];
  if (list.length === 0) return null;
  const mayReadMerges = can(PATIENT_PERMISSIONS.mergeRead, { hospitalWide: true });
  return (
    <Card withBorder aria-label="Merged records">
      <Stack gap="xs">
        <Title order={3} size="h4">
          Merged records
        </Title>
        {list.map((m) => (
          <Group key={m.mergeId} justify="space-between" wrap="nowrap" align="flex-start">
            <div>
              <Anchor component={Link} to={`/patients/${m.id}`} ff="monospace" aria-label={`Open the merged record ${formatUhid(m.uhid)}`}>
                {formatUhid(m.uhid)}
              </Anchor>
              <Text size="sm" c="dimmed">
                Merged on {formatDate(hospitalDate(new Date(m.mergedAt)))}
                {m.reason ? `: ${m.reason}` : ""}
              </Text>
            </div>
            {mayReadMerges && (
              <Anchor component={Link} to={`/patients/merges/${m.mergeId}`} size="sm">
                Open the merge
              </Anchor>
            )}
          </Group>
        ))}
      </Stack>
    </Card>
  );
}

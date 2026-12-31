// My ward's handover block (slice 21, Inpatient care 6): the unit's handover status for the shift, the flags as a banner, and
// Write handover and Accept handover, which open the ward's Handover page. `handover` is the census unit's `handover` field.
import { Button, Card, Group, Stack, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { FlagList } from "../handover/FlagList.jsx";
import { StatusBadge } from "../handover/HandoverView.jsx";
import { shiftWords } from "../handover/handover-words.js";

export function HandoverCard({ unitId, handover }) {
  if (!handover) return null;
  const to = `/inpatient/ward/${unitId}/handover`;
  return (
    <Card withBorder aria-label="Handover">
      <Stack gap="xs">
        <Group gap="sm">
          <Title order={3} size="h4">
            Handover
          </Title>
          <StatusBadge status={handover.status} />
        </Group>
        <Text size="sm" c="dimmed">
          {shiftWords(handover.shift)}
        </Text>
        <FlagList flags={handover.flags} />
        <Group>
          {handover.youCan?.write && (
            <Button component={Link} to={to} size="xs">
              Write handover
            </Button>
          )}
          {handover.waiting && handover.youCan?.accept && (
            <Button component={Link} to={to} size="xs" variant="default">
              Accept handover
            </Button>
          )}
        </Group>
      </Stack>
    </Card>
  );
}

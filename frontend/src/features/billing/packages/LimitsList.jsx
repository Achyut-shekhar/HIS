// "Package limits used so far": one line per inclusion with what was used of its limit, in the words of the shared rules ("3 of 5",
// "2 of 4 days", "₹12,000.00 of ₹20,000.00"). An exhausted limit says so. Nothing is computed here: used and limit come from the server.
import { Badge, Group, Stack, Text } from "@mantine/core";
import { limitUsageText } from "@his/shared/package-rules";
import { formatRupees } from "../../../shared/Money.jsx";

export function LimitsList({ limits = [], label = "Package limits used so far" }) {
  if (limits.length === 0) return null;
  return (
    <Stack gap={4} aria-label={label}>
      <Text size="sm" fw={600}>
        {label}
      </Text>
      {limits.map((l) => (
        <Group key={l.inclusionId} gap="xs" wrap="nowrap">
          <Text size="sm">
            {l.label}: {limitUsageText(l.kind, l.used, l.limit, formatRupees)}
          </Text>
          {l.exhausted && (
            <Badge color="orange" variant="light" size="sm">
              Limit reached
            </Badge>
          )}
        </Group>
      ))}
    </Stack>
  );
}

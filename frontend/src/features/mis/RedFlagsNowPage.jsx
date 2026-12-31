// Red flags now (/mis/red-flags): every enabled red flag evaluated at the moment the page is opened (nothing is stored), in the same layout as a digest's red flags.
import { Button, Group, Stack, Text } from "@mantine/core";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { formatTime } from "../../shared/when.js";
import { useRedFlagsNow } from "./mis.queries.js";
import { FlagList, QueryState } from "./parts.jsx";

export function RedFlagsNowPage() {
  const query = useRedFlagsNow();
  return (
    <Stack maw={1100}>
      <PageHeader
        title="Red flags now"
        action={
          <Button variant="default" loading={query.isFetching} onClick={() => query.refetch()}>
            Check again
          </Button>
        }
      >
        <Text size="sm" c="dimmed">
          The red flags as they stand this minute, each with its owner. Nothing here is saved: the 9:00 digest keeps its own copy.
        </Text>
      </PageHeader>
      <QueryState query={query} what="the red flags" />
      {query.data && (
        <>
          <Group gap="xs">
            <Text size="sm" fw={600}>
              Checked at {formatTime(query.data.checkedAt)}
            </Text>
          </Group>
          <FlagList flags={query.data.flags} />
        </>
      )}
    </Stack>
  );
}

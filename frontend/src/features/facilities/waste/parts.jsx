// Small pieces of the waste screens: loading and error state, "Show more", the category and flag badges, weights in kilograms and the entries table. Plain text only.
import { Alert, Badge, Button, Center, Group, Loader, Table, Text } from "@mantine/core";
import { gramsToKg } from "@his/shared/facilities-compliance-rules";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { facilitiesRefusalText, wasteCategoryWords, wasteEntryFlagWords, wasteEntryStatusWords } from "../words.js";

/** Grams as "2.500 kg" (only through the shared helper). */
export const kg = (grams) => `${gramsToKg(grams)} kg`;
export const hoursText = (h) => `${h} ${h === 1 ? "hour" : "hours"}`;

export function QueryState({ query, what }) {
  if (query.isPending && query.fetchStatus !== "idle") {
    return (
      <Center py="md" role="status" aria-label={`Loading ${what}`}>
        <Loader size="sm" />
      </Center>
    );
  }
  if (query.isError) {
    return (
      <Alert color="red" role="alert">
        {facilitiesRefusalText(query.error)}
      </Alert>
    );
  }
  return null;
}

export function ShowMore({ query }) {
  if (!query.hasNextPage) return null;
  return (
    <Group>
      <Button variant="default" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
        Show more
      </Button>
    </Group>
  );
}

const CATEGORY_COLOR = { YELLOW: "yellow", RED: "red", WHITE: "gray", BLUE: "blue" };
export const CategoryBadge = ({ category }) => (
  <Badge color={CATEGORY_COLOR[category] ?? "gray"} variant="light">
    {wasteCategoryWords(category)}
  </Badge>
);

export const FlagBadges = ({ flags }) =>
  (flags ?? []).map((f) => (
    <Badge key={f} color="red" variant="filled">
      {wasteEntryFlagWords(f)}
    </Badge>
  ));

/** A list of entries (WasteEntry of the contract). onCorrect(entry) is offered only where the server's youCan.correct says so. */
export function EntriesTable({ entries, label, onCorrect }) {
  return (
    <Table withTableBorder aria-label={label}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Unit</Table.Th>
          <Table.Th>Date</Table.Th>
          <Table.Th>Category</Table.Th>
          <Table.Th>Bags</Table.Th>
          <Table.Th>Weight</Table.Th>
          <Table.Th>Recorded</Table.Th>
          <Table.Th>Status</Table.Th>
          {onCorrect && <Table.Th />}
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {entries.map((e) => (
          <Table.Tr key={e.id}>
            <Table.Td>{e.unit.name}</Table.Td>
            <Table.Td>{formatDay(e.date)}</Table.Td>
            <Table.Td>
              <CategoryBadge category={e.category} />
            </Table.Td>
            <Table.Td>{e.bags}</Table.Td>
            <Table.Td>{kg(e.grams)}</Table.Td>
            <Table.Td>
              {formatInstant(e.recordedAt)}
              <Text size="xs" c="dimmed">
                {e.recordedBy.fullName}
              </Text>
            </Table.Td>
            <Table.Td>
              <Group gap={4}>
                <Text size="sm">{wasteEntryStatusWords(e.status)}</Text>
                {e.handoverNumber && (
                  <Text size="xs" c="dimmed">
                    {e.handoverNumber}
                  </Text>
                )}
                <FlagBadges flags={e.flags} />
              </Group>
              {e.voidReason && (
                <Text size="xs" c="dimmed">
                  Reason: {e.voidReason}
                </Text>
              )}
            </Table.Td>
            {onCorrect && <Table.Td>{e.youCan?.correct && <Button size="xs" variant="default" onClick={() => onCorrect(e)}>Correct</Button>}</Table.Td>}
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

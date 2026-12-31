// Pieces of the masters lists: the search line and the list states (loading, error, empty, Load more).
import { useState } from "react";
import { Alert, Button, Checkbox, Group, Loader, Stack, Text, TextInput } from "@mantine/core";
import { describeError } from "../errors.js";

/** A search line: the words are applied on Search (or Enter), never on every key. */
export function SearchLine({ label, onSearch, includeInactive, onIncludeInactive, extra = null }) {
  const [q, setQ] = useState("");
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(q);
      }}
      aria-label={`${label} search`}
    >
      <Group align="flex-end" gap="sm" wrap="wrap">
        <TextInput
          label={label}
          description="Type at least 2 characters, or leave empty to list the first ones"
          value={q}
          autoComplete="off"
          onChange={(e) => {
            const { value } = e.currentTarget;
            setQ(value);
          }}
          w={320}
        />
        <Button type="submit" variant="default">
          Search
        </Button>
        {onIncludeInactive && (
          <Checkbox
            label="Show inactive"
            checked={includeInactive}
            onChange={(e) => {
              const { checked } = e.currentTarget;
              onIncludeInactive(checked);
            }}
          />
        )}
        {extra}
      </Group>
    </form>
  );
}

/** What a paged list shows around its rows: loading, an error with Try again, the empty words, and Load more. `rows` are all loaded rows. */
export function ListState({ query, rows, empty, children }) {
  if (query.isLoading) {
    return (
      <Group gap="xs">
        <Loader size="xs" />
        <Text size="sm">Reading...</Text>
      </Group>
    );
  }
  if (query.isError && !query.data) {
    return (
      <Alert color="red" role="alert">
        <Group justify="space-between">
          <Text size="sm">{describeError(query.error).message}</Text>
          <Button size="xs" onClick={() => query.refetch()}>
            Try again
          </Button>
        </Group>
      </Alert>
    );
  }
  return (
    <Stack gap="xs">
      {rows.length > 0 ? children : query.isSuccess && <Text size="sm">{empty}</Text>}
      {query.hasNextPage && (
        <Group>
          <Button size="xs" variant="default" onClick={() => query.fetchNextPage()} loading={query.isFetchingNextPage}>
            Load more
          </Button>
        </Group>
      )}
    </Stack>
  );
}

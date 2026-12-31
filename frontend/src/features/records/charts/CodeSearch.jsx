// A search box over a code master (ICD-10 or the procedure list): type at least 2 characters, choose a result. The words typed are the search
// (they are sent as the query of a read; no patient data is typed here). `useSearch(text)` is useIcd10Search or useProcedureSearch.
import { useState } from "react";
import { Alert, Button, Loader, Stack, Text, TextInput } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { describeError } from "../../../shared/errors.js";

const PAUSE_MS = 250;

export function CodeSearch({ label, description, useSearch, onPick, disabled = false, noun = "code" }) {
  const [text, setText] = useState("");
  const [debounced] = useDebouncedValue(text, PAUSE_MS);
  const query = useSearch(debounced);
  const codes = query.data?.codes ?? [];
  const searched = debounced.trim().length >= 2;
  return (
    <Stack gap={4}>
      <TextInput
        label={label}
        description={description}
        placeholder={`Type a ${noun} or a name`}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.currentTarget.value)}
        rightSection={query.isFetching ? <Loader size="xs" /> : null}
      />
      {query.error && (
        <Alert color="red" role="alert">
          {describeError(query.error).message}
        </Alert>
      )}
      {searched && !query.isFetching && !query.error && query.data && codes.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No {noun} matches. Check the spelling, or try another word.
        </Text>
      )}
      {codes.length > 0 && (
        <Stack gap={2} aria-label={`${label} results`}>
          {codes.map((c) => (
            <Button
              key={c.code}
              variant="default"
              size="xs"
              justify="flex-start"
              disabled={disabled}
              aria-label={`Choose ${c.code}, ${c.title}`}
              onClick={() => {
                onPick(c);
                setText("");
              }}
            >
              {c.code}: {c.title}
              {c.system ? ` (${c.system})` : ""}
            </Button>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

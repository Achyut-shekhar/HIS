// Choose one item or vendor by typing two or more characters of its name: the matches are listed with a Choose button, and the chosen one is shown
// with Change. `useSearch(text)` is a query hook answering the list; `pick(answer)` turns its answer into [{ id, label }]. Pure UI: it sends nothing but the typed words.
import { useEffect, useState } from "react";
import { Button, Group, Loader, Stack, Text, TextInput } from "@mantine/core";

export function LookupPicker({ label, placeholder, useSearch, pick, value, onChange, error, disabled = false }) {
  const [typed, setTyped] = useState("");
  const [words, setWords] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setWords(typed), 180);
    return () => clearTimeout(timer);
  }, [typed]);
  const search = useSearch(words);
  const rows = search.data ? pick(search.data) : [];
  if (value) {
    return (
      <Stack gap={2}>
        <Text size="sm" fw={500}>
          {label}
        </Text>
        <Group gap="xs">
          <Text size="sm" data-chosen={label}>
            {value.label}
          </Text>
          <Button size="compact-xs" variant="subtle" disabled={disabled} onClick={() => onChange(null)} aria-label={`Change ${label.toLowerCase()}`}>
            Change
          </Button>
        </Group>
        {error && (
          <Text size="xs" c="red.9" role="alert">
            {error}
          </Text>
        )}
      </Stack>
    );
  }
  return (
    <Stack gap={4}>
      <TextInput label={label} placeholder={placeholder} autoComplete="off" spellCheck={false} disabled={disabled} value={typed} error={error} withAsterisk onChange={(e) => setTyped(e.currentTarget.value)} />
      {search.isFetching && words.trim().length >= 2 && (
        <Group gap="xs">
          <Loader size="xs" />
          <Text size="xs" c="dimmed">
            Searching...
          </Text>
        </Group>
      )}
      {search.isError && (
        <Text size="xs" c="red.9" role="alert">
          The search did not work. Try again.
        </Text>
      )}
      {words.trim().length >= 2 && search.isSuccess && rows.length === 0 && (
        <Text size="xs" c="dimmed" role="status">
          Nothing matches.
        </Text>
      )}
      {rows.length > 0 && (
        <Stack gap={4} role="list" aria-label={`${label} matches`}>
          {rows.map((r) => (
            <Group key={r.id} justify="space-between" wrap="nowrap" role="listitem">
              <Text size="sm">{r.label}</Text>
              <Button
                size="xs"
                variant="light"
                disabled={disabled}
                aria-label={`Choose ${r.label}`}
                onClick={() => {
                  onChange(r);
                  setTyped("");
                  setWords("");
                }}
              >
                Choose
              </Button>
            </Group>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

/** [{ id, label }] of an item search answer ({ items }): "<name> (<code>)", with the Essential mark. */
export const itemOptions = (answer) => (answer.items ?? []).map((i) => ({ id: i.id, label: `${i.name} (${i.code})${i.essential ? ", Essential" : ""}` }));
/** [{ id, label }] of a vendor search answer ({ vendors }). */
export const vendorOptions = (answer) => (answer.vendors ?? []).map((v) => ({ id: v.id, label: v.name }));

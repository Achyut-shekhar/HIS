// Choose an existing generic: type part of the name, Search, then pick one.
import { useState } from "react";
import { Button, Group, NativeSelect, Stack, Text, TextInput } from "@mantine/core";
import { useGenericPicker } from "./masters.queries.js";

export function GenericPicker({ value, onChange, error, label = "Generic" }) {
  const [q, setQ] = useState("");
  const search = useGenericPicker();
  const results = search.data ?? [];
  return (
    <Stack gap={4}>
      <Group align="flex-end" gap="xs" wrap="nowrap">
        <TextInput
          label={label}
          description={value ? `Chosen: ${value.name}` : "Type part of the name, then Search"}
          value={q}
          error={error}
          autoComplete="off"
          onChange={(e) => {
            const { value: v } = e.currentTarget;
            setQ(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (q.trim().length >= 2) search.mutate(q);
            }
          }}
          style={{ flex: 1 }}
        />
        <Button variant="default" onClick={() => search.mutate(q)} disabled={q.trim().length < 2} loading={search.isPending}>
          Search generics
        </Button>
      </Group>
      {search.isSuccess && results.length === 0 && (
        <Text size="sm" c="dimmed">
          No generic has that name. Choose New generic to propose it with the medicine.
        </Text>
      )}
      {results.length > 0 && (
        <NativeSelect
          aria-label="Generics found"
          data={[{ value: "", label: "Choose one" }, ...results.map((g) => ({ value: g.id, label: g.name }))]}
          value={value?.id ?? ""}
          onChange={(e) => {
            const { value: id } = e.currentTarget;
            const g = results.find((r) => r.id === id);
            onChange(g ? { id: g.id, name: g.name } : null);
          }}
        />
      )}
    </Stack>
  );
}

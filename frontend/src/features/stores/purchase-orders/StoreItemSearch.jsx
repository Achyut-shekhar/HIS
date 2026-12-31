// Find an item of the item master by code or name (GET /pharmacy/store-items?q=&kind=) and add it. Not a <form>: it sits inside forms, and Enter searches
// instead of saving. The words typed are an item name only; nothing about a patient.
import { useState } from "react";
import { Alert, Button, Card, Group, Stack, Text, TextInput } from "@mantine/core";
import { describeError } from "../../../shared/errors.js";
import { useStoreItems } from "./purchase-orders.queries.js";

const KIND_WORDS = Object.freeze({ DRUG: "drug", CONSUMABLE: "consumable", IMPLANT: "implant" });

export function StoreItemSearch({ disabled = false, full = false, onAdd, kind = "", label = "Find an item to add" }) {
  const [words, setWords] = useState("");
  const [submitted, setSubmitted] = useState("");
  const search = useStoreItems(submitted, kind, { enabled: submitted !== "" });
  const found = search.data?.items ?? [];
  const find = () => setSubmitted(words.trim());
  return (
    <Card withBorder aria-label="Find an item">
      <Stack gap="xs">
        <Group align="flex-end">
          <TextInput
            label={label}
            name="item-search"
            autoComplete="off"
            spellCheck={false}
            w={320}
            value={words}
            disabled={disabled}
            onChange={(e) => setWords(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                find();
              }
            }}
          />
          <Button type="button" variant="default" loading={search.isFetching} disabled={disabled || words.trim() === ""} onClick={find}>
            Search items
          </Button>
        </Group>
        {search.isError && (
          <Alert color="red" role="alert">
            {describeError(search.error).message}
          </Alert>
        )}
        {search.isSuccess && found.length === 0 && (
          <Text size="sm" c="dimmed" role="status">
            No item matches.
          </Text>
        )}
        {found.length > 0 && (
          <Stack gap={4} role="list" aria-label="Items found">
            {found.map((item) => (
              <Group key={item.id} justify="space-between" role="listitem">
                <Text size="sm">
                  {item.name} ({item.code}, {KIND_WORDS[item.kind] ?? "item"})
                  {item.essential ? " - Essential" : ""}
                  {item.kind === "DRUG" && item.inFormulary === false ? " - not in the formulary" : ""}
                </Text>
                <Button type="button" size="xs" variant="light" disabled={disabled || full} aria-label={`Add ${item.name}`} onClick={() => onAdd(item)}>
                  Add
                </Button>
              </Group>
            ))}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

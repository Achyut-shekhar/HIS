// The Reorder levels tab: each item's reorder level and maximum level for the chosen store (units). Setting one needs no approval; it is audited. Both are
// whole units from 0, and the maximum is not below the reorder level (checked with the shared schema; the server checks again). Follows the server's youCan.set.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, Loader, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { setReorderLevelRequest } from "@his/shared/contracts/stores";
import { describeError } from "../../../shared/errors.js";
import { formatInstant } from "../../../shared/when.js";
import { StoreItemSearch } from "../purchase-orders/StoreItemSearch.jsx";
import { storesRefusalText } from "../words.js";
import { useReorderLevels, useSetReorderLevel } from "./reorder.queries.js";

const WHOLE = /^(0|[1-9][0-9]{0,6})$/;

export function ReorderLevelsTab({ storeCode, storeName }) {
  const query = useReorderLevels(storeCode);
  const save = useSetReorderLevel();
  const [item, setItem] = useState(null); // { id, name, code }
  const [reorderLevel, setReorderLevel] = useState("");
  const [maxLevel, setMaxLevel] = useState("");
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);
  const levels = query.data?.levels ?? [];
  const maySet = query.data?.youCan?.set === true;

  function choose(next, reorder = "", max = "") {
    setItem(next);
    setReorderLevel(String(reorder));
    setMaxLevel(String(max));
    setError(null);
    setSaved(null);
    save.reset();
  }
  function submit(e) {
    e.preventDefault();
    if (save.isPending || !item) return;
    if (!WHOLE.test(reorderLevel.trim()) || !WHOLE.test(maxLevel.trim())) {
      setError("Enter whole units from 0 for both levels");
      return;
    }
    const parsed = setReorderLevelRequest.safeParse({ storeCode, itemId: item.id, reorderLevel: Number(reorderLevel.trim()), maxLevel: Number(maxLevel.trim()) });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the levels");
      return;
    }
    setError(null);
    save.mutate(parsed.data, {
      onSuccess: () => {
        setSaved(`Levels saved for ${item.name}.`);
        setItem(null);
      },
    });
  }
  return (
    <Stack>
      {query.isLoading && <Loader size="sm" />}
      {query.isError && !query.data && (
        <Alert color="red" role="alert">
          {describeError(query.error).message}
        </Alert>
      )}
      {saved && (
        <Alert color="green" role="status">
          {saved}
        </Alert>
      )}
      {maySet && (
        <Card withBorder aria-label="Set a level">
          <Stack gap="sm">
            <Title order={3} size="h4">
              Set levels for {storeName}
            </Title>
            <StoreItemSearch label="Find the item" onAdd={(found) => choose(found)} />
            {item && (
              <form noValidate onSubmit={submit}>
                <Stack gap="xs">
                  <Text fw={600}>
                    {item.name} ({item.code})
                  </Text>
                  <Group align="flex-start">
                    <TextInput
                      label="Reorder level (units)"
                      name="reorderLevel"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={7}
                      w={170}
                      value={reorderLevel}
                      disabled={save.isPending}
                      onChange={(e) => setReorderLevel(e.currentTarget.value)}
                    />
                    <TextInput
                      label="Maximum level (units)"
                      name="maxLevel"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={7}
                      w={170}
                      value={maxLevel}
                      disabled={save.isPending}
                      onChange={(e) => setMaxLevel(e.currentTarget.value)}
                    />
                    <Button type="submit" mt={24} loading={save.isPending}>
                      Save levels
                    </Button>
                    <Button type="button" mt={24} variant="default" disabled={save.isPending} onClick={() => choose(null)}>
                      Cancel
                    </Button>
                  </Group>
                  {error && (
                    <Text size="sm" c="red.9" role="alert">
                      {error}
                    </Text>
                  )}
                  {save.error && (
                    <Alert color="red" role="alert">
                      {storesRefusalText(save.error)}
                    </Alert>
                  )}
                </Stack>
              </form>
            )}
          </Stack>
        </Card>
      )}
      {query.isSuccess && levels.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No levels are set for this store yet.
        </Text>
      )}
      {levels.length > 0 && (
        <Table aria-label="Reorder levels">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Item</Table.Th>
              <Table.Th ta="right">Reorder level</Table.Th>
              <Table.Th ta="right">Maximum level</Table.Th>
              <Table.Th>Set</Table.Th>
              {maySet && <Table.Th />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {levels.map((l) => (
              <Table.Tr key={l.itemId} data-item={l.itemId}>
                <Table.Td>
                  {l.itemName} ({l.itemCode}){" "}
                  {l.essential && (
                    <Badge size="xs" variant="light">
                      Essential
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td ta="right">{l.reorderLevel}</Table.Td>
                <Table.Td ta="right">{l.maxLevel}</Table.Td>
                <Table.Td>
                  <Text size="xs">
                    {formatInstant(l.setAt)}
                    {l.setBy ? ` by ${l.setBy.fullName}` : ""}
                  </Text>
                </Table.Td>
                {maySet && (
                  <Table.Td>
                    <Button size="xs" variant="subtle" aria-label={`Change levels of ${l.itemName}`} onClick={() => choose({ id: l.itemId, name: l.itemName, code: l.itemCode }, l.reorderLevel, l.maxLevel)}>
                      Change
                    </Button>
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}

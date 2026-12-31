// Clearance (/workforce/clearance, POST /hr/clearance/search, hr.exit.clear): the items of leavers that wait for my function, with Clear and Dues noted
// (a note says what is due, no amounts). The page shows no exit kind and never the exit's note. Nobody clears an item of their own exit.
import { useState } from "react";
import { Button, Group, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { CLEARANCE_ITEMS, CLEARANCE_STATES } from "@his/shared/exit-rules";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { QueryState, personText } from "../leave/parts.jsx";
import { clearanceItemWords, clearanceOutcomeWords } from "../words.js";
import { ClearItemDialog } from "./ExitDialogs.jsx";
import { useClearanceSearch } from "./exits.queries.js";

const STATE_OPTIONS = CLEARANCE_STATES.map((s) => ({ value: s, label: s === "WAITING" ? "Waiting" : "Cleared" }));
const ITEM_OPTIONS = [{ value: "", label: "Every item" }, ...CLEARANCE_ITEMS.map((i) => ({ value: i, label: clearanceItemWords(i) }))];

export function ClearancePage() {
  const { user } = useAuth();
  const [state, setState] = useState("WAITING");
  const [item, setItem] = useState("");
  const [clearing, setClearing] = useState(null);
  const search = useClearanceSearch({ state, item });
  const rows = (search.data?.pages ?? []).flatMap((p) => p.items ?? []);
  return (
    <Stack maw={1100}>
      <PageHeader title="Clearance">
        <Text size="sm" c="dimmed">
          The items leavers need cleared by your function. Choose Clear when it is done, or Dues noted and write what is due (no amounts).
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <NativeSelect label="State" data={STATE_OPTIONS} value={state} onChange={(e) => setState(e.currentTarget.value)} w={200} />
        <NativeSelect label="Item" data={ITEM_OPTIONS} value={item} onChange={(e) => setItem(e.currentTarget.value)} w={320} />
      </Group>
      <QueryState query={search} what="clearance items" />
      {search.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No items match.
        </Text>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Clearance items">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Person</Table.Th>
              <Table.Th>Item</Table.Th>
              <Table.Th>Last working day</Table.Th>
              <Table.Th>Access</Table.Th>
              <Table.Th>State</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => {
              const own = Boolean(user?.staffId) && user.staffId === r.staff.id;
              return (
                <Table.Tr key={r.id}>
                  <Table.Td>{personText(r.staff)}</Table.Td>
                  <Table.Td>{clearanceItemWords(r.item)}</Table.Td>
                  <Table.Td>{formatDay(r.lastWorkingDate)}</Table.Td>
                  <Table.Td>{r.accessEnded ? "Ended" : "Still open"}</Table.Td>
                  <Table.Td>
                    {r.state === "CLEARED"
                      ? `${r.outcome ? clearanceOutcomeWords(r.outcome) : "Cleared"}${r.clearedByName ? ` by ${r.clearedByName}` : ""}${r.clearedAt ? `, ${formatInstant(r.clearedAt)}` : ""}`
                      : "Waiting"}
                  </Table.Td>
                  <Table.Td>
                    {r.state === "WAITING" &&
                      (own ? (
                        <Text size="sm" c="dimmed">
                          Your own exit
                        </Text>
                      ) : (
                        <Button size="xs" variant="default" aria-label={`Clear ${clearanceItemWords(r.item)} of ${r.staff.fullName}`} onClick={() => setClearing({ exitId: r.exitId, itemId: r.id, item: r.item, personName: r.staff.fullName })}>
                          Clear
                        </Button>
                      ))}
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      )}
      {search.hasNextPage && (
        <Group>
          <Button variant="default" loading={search.isFetchingNextPage} onClick={() => search.fetchNextPage()}>
            Show more
          </Button>
        </Group>
      )}
      <ClearItemDialog target={clearing} onClose={() => setClearing(null)} />
    </Stack>
  );
}

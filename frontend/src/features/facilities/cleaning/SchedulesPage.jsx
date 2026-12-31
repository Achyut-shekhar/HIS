// Cleaning schedules (/facilities/cleaning/schedules): the cleaning areas with their slots (GET /facilities/cleaning/areas). A reader sees them; the supervisor
// (facilities.cleaning.manage, hospital-wide) also has Add area, Edit, Make inactive, Add slot and Edit slot. A change to the slots applies from the next day's rounds.
import { useState } from "react";
import { Alert, Badge, Button, Card, Checkbox, Group, NativeSelect, Stack, Table, Text, Title } from "@mantine/core";
import { useAuth } from "../../platform/auth/index.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { FACILITIES_PERMISSIONS } from "../permissions.js";
import { riskLevelWords, slotKindWords } from "../words.js";
import { useCleaningAreas, useCleaningLookups } from "./cleaning.queries.js";
import { AreaActiveDialog, AreaDialog, SlotActiveDialog, SlotDialog } from "./dialogs.jsx";
import { QueryState, weekdaysText } from "./parts.jsx";

export function SchedulesPage() {
  const { can } = useAuth();
  const mayManage = can(FACILITIES_PERMISSIONS.cleaningManage, { hospitalWide: true });
  const [unitId, setUnitId] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [action, setAction] = useState(null); // { kind: "addArea" | "editArea" | "areaActive" | "addSlot" | "editSlot" | "slotActive", area?, slot? }
  const [notice, setNotice] = useState(null);
  const lookups = useCleaningLookups();
  const query = useCleaningAreas({ unitId, includeInactive });
  const units = lookups.data?.units ?? [];
  const areas = query.data?.areas ?? [];
  const close = () => setAction(null);
  const done = (text) => () => {
    setAction(null);
    setNotice(text);
  };
  return (
    <Stack maw={1100}>
      <PageHeader title="Cleaning schedules" action={mayManage ? <Button onClick={() => setAction({ kind: "addArea" })}>Add area</Button> : null}>
        <Text size="sm" c="dimmed">
          The areas to clean and when. Each slot makes a round every day it runs, from the next day on after it is added or changed.
        </Text>
      </PageHeader>
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      <Group align="flex-end">
        <NativeSelect label="Unit" data={[{ value: "", label: "All units" }, ...units.map((u) => ({ value: u.id, label: u.name }))]} value={unitId} onChange={(e) => setUnitId(e.currentTarget.value)} w={240} />
        <Checkbox label="Show inactive areas and slots" checked={includeInactive} onChange={(e) => setIncludeInactive(e.currentTarget.checked)} />
      </Group>
      <QueryState query={query} what="the areas" />
      {query.isSuccess && areas.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No cleaning areas yet.
        </Text>
      )}
      {areas.map((a) => (
        <Card key={a.id} withBorder aria-label={`${a.unit.name}, ${a.name}`}>
          <Stack gap="xs">
            <Group justify="space-between" align="flex-start">
              <div>
                <Title order={4}>{a.name}</Title>
                <Text size="sm" c="dimmed">
                  {a.unit.name}
                </Text>
              </div>
              <Group gap="xs">
                <Badge variant="light" color={a.riskLevel === "HIGH" ? "red" : a.riskLevel === "MODERATE" ? "yellow" : "gray"}>
                  {riskLevelWords(a.riskLevel)} risk
                </Badge>
                {!a.active && <Badge color="gray">Inactive</Badge>}
              </Group>
            </Group>
            {mayManage && (
              <Group gap="xs">
                <Button size="compact-sm" variant="default" onClick={() => setAction({ kind: "editArea", area: a })} aria-label={`Edit area ${a.name}`}>
                  Edit
                </Button>
                <Button size="compact-sm" variant="default" color={a.active ? "red" : undefined} onClick={() => setAction({ kind: "areaActive", area: a })} aria-label={`${a.active ? "Make inactive" : "Make active"}: ${a.name}`}>
                  {a.active ? "Make inactive" : "Make active"}
                </Button>
                {a.active && (
                  <Button size="compact-sm" onClick={() => setAction({ kind: "addSlot", area: a })} aria-label={`Add slot to ${a.name}`}>
                    Add slot
                  </Button>
                )}
              </Group>
            )}
            {a.slots.length === 0 ? (
              <Text size="sm" c="dimmed">
                No slots yet, so this area makes no rounds.
              </Text>
            ) : (
              <Table aria-label={`Slots of ${a.name}`}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Time</Table.Th>
                    <Table.Th>Kind</Table.Th>
                    <Table.Th>Days</Table.Th>
                    <Table.Th>Window</Table.Th>
                    <Table.Th>State</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {a.slots.map((s) => (
                    <Table.Tr key={s.id}>
                      <Table.Td>{s.timeOfDay}</Table.Td>
                      <Table.Td>{slotKindWords(s.kind)}</Table.Td>
                      <Table.Td>{weekdaysText(s.weekdayMask)}</Table.Td>
                      <Table.Td>{s.windowMinutes} minutes</Table.Td>
                      <Table.Td>{s.active ? "Active" : "Inactive"}</Table.Td>
                      <Table.Td>
                        {mayManage && (
                          <Group gap="xs" wrap="nowrap">
                            {s.active && (
                              <Button size="compact-sm" variant="default" onClick={() => setAction({ kind: "editSlot", area: a, slot: s })} aria-label={`Edit slot ${s.timeOfDay} of ${a.name}`}>
                                Edit slot
                              </Button>
                            )}
                            <Button size="compact-sm" variant="subtle" color={s.active ? "red" : undefined} onClick={() => setAction({ kind: "slotActive", area: a, slot: s })} aria-label={`${s.active ? "Make inactive" : "Make active"}: slot ${s.timeOfDay} of ${a.name}`}>
                              {s.active ? "Make inactive" : "Make active"}
                            </Button>
                          </Group>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </Stack>
        </Card>
      ))}
      {action?.kind === "addArea" && <AreaDialog opened units={units} onClose={close} onDone={done("The area is added. Add a slot to make rounds.")} />}
      {action?.kind === "editArea" && <AreaDialog opened area={action.area} units={units} onClose={close} onDone={done("The area is saved.")} />}
      {action?.kind === "areaActive" && <AreaActiveDialog opened area={action.area} onClose={close} onDone={done("The area is changed.")} />}
      {action?.kind === "addSlot" && <SlotDialog opened area={action.area} onClose={close} onDone={done("The slot is added. It makes rounds from tomorrow.")} />}
      {action?.kind === "editSlot" && <SlotDialog opened area={action.area} slot={action.slot} onClose={close} onDone={done("The slot is saved. It applies from tomorrow.")} />}
      {action?.kind === "slotActive" && <SlotActiveDialog opened area={action.area} slot={action.slot} onClose={close} onDone={done("The slot is changed. It applies from tomorrow.")} />}
    </Stack>
  );
}

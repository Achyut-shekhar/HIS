// Maintenance requests (/facilities/requests, facilities.request.read): the queue in tabs New, Assigned, In progress, Waiting for sign-off, Escalated and Closed
// (the counts come from GET /facilities/requests/counts), filtered by unit, kind of work, priority, technician, Repeat fault and Overdue. The search is a POST.
import { useState } from "react";
import { Card, Checkbox, Group, NativeSelect, Stack, Tabs, Text } from "@mantine/core";
import { PRIORITIES, REQUEST_CATEGORIES, REQUEST_TABS } from "@his/shared/contracts/facilities";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { priorityWords, requestCategoryWords, requestTabWords } from "../words.js";
import { ListBody } from "./parts.jsx";
import { useCounts, useLookups, useRequestsSearch } from "./requests.queries.js";

const COUNT_OF = { NEW: "new", ASSIGNED: "assigned", IN_PROGRESS: "inProgress", WAITING_FOR_SIGN_OFF: "waitingForSignOff", ESCALATED: "escalated" };

export function RequestsPage() {
  const [tab, setTab] = useState("NEW");
  const [filters, setFilters] = useState({ unitId: "", category: "", priority: "", assigneeId: "", repeatFault: false, overdue: false });
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setFilters((f) => ({ ...f, [name]: value }));
  };
  const flag = (name) => (e) => {
    const { checked } = e.currentTarget;
    setFilters((f) => ({ ...f, [name]: checked }));
  };
  const lookups = useLookups();
  const counts = useCounts();
  const query = useRequestsSearch({ tab, ...filters });
  const choices = (all, items) => [{ value: "", label: all }, ...items];
  const technicians = lookups.data?.technicians ?? [];
  return (
    <Stack maw={1200}>
      <PageHeader title="Maintenance requests">
        <Text size="sm" c="dimmed">
          Every reported fault, by where it stands. A request past its time limit is marked Overdue, and Escalated once the hospital's check has seen it.
        </Text>
      </PageHeader>
      <Tabs value={tab} onChange={(v) => setTab(v ?? "NEW")}>
        <Tabs.List>
          {REQUEST_TABS.map((t) => {
            const n = COUNT_OF[t] ? counts.data?.[COUNT_OF[t]] : undefined;
            return (
              <Tabs.Tab key={t} value={t}>
                {requestTabWords(t)}
                {n !== undefined ? ` (${n})` : ""}
              </Tabs.Tab>
            );
          })}
        </Tabs.List>
      </Tabs>
      <Card withBorder>
        <Group align="flex-end" gap="sm">
          <NativeSelect label="Unit" data={choices("All units", (lookups.data?.units ?? []).map((u) => ({ value: u.id, label: u.name })))} value={filters.unitId} onChange={set("unitId")} />
          <NativeSelect label="Kind of work" data={choices("All kinds", REQUEST_CATEGORIES.map((c) => ({ value: c, label: requestCategoryWords(c) })))} value={filters.category} onChange={set("category")} />
          <NativeSelect label="Priority" data={choices("All priorities", PRIORITIES.map((p) => ({ value: p, label: priorityWords(p) })))} value={filters.priority} onChange={set("priority")} />
          {technicians.length > 0 && (
            <NativeSelect label="Assigned to" data={choices("Anyone", technicians.map((t) => ({ value: t.id, label: t.fullName })))} value={filters.assigneeId} onChange={set("assigneeId")} />
          )}
          <Checkbox label="Repeat fault" checked={filters.repeatFault} onChange={flag("repeatFault")} />
          <Checkbox label="Overdue" checked={filters.overdue} onChange={flag("overdue")} />
        </Group>
      </Card>
      <ListBody query={query} pick="requests" label="Maintenance requests" what="the requests" empty="No request matches this tab and these filters." />
    </Stack>
  );
}

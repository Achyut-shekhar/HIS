// Statutory duties (/facilities/duties, facilities.licence.read): inspections, drills, tests, returns and audits the hospital must do on a schedule, with the next
// due date and flags (POST /facilities/duties/search). Add duty needs facilities.licence.manage.
import { useState } from "react";
import { Anchor, Button, Group, NativeSelect, Stack, Table, Text, TextInput } from "@mantine/core";
import { Link, useNavigate } from "react-router";
import { DUTY_FLAGS, DUTY_KINDS } from "@his/shared/contracts/facilities-compliance";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { FACILITIES_PERMISSIONS } from "../permissions.js";
import { dutyFlagWords, dutyKindWords } from "../words.js";
import { useDuties } from "./compliance.queries.js";
import { AddDutyDialog } from "./dialogs.jsx";
import { FlagBadges, OwnerSelect, QueryState, ShowMore, UnitSelect, personText } from "./parts.jsx";

/** "Once", "Every month", "Every 6 months". */
export const everyText = (months) => (months === null ? "Once" : months === 1 ? "Every month" : `Every ${months} months`);

export function DutiesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [unitId, setUnitId] = useState("");
  const [flag, setFlag] = useState("");
  const [active, setActive] = useState("ACTIVE");
  const [adding, setAdding] = useState(false);
  const query = useDuties({ q: q.trim(), kind, ownerId, unitId, flag, active });
  const rows = query.data?.items ?? [];
  return (
    <Stack maw={1200}>
      <PageHeader title="Statutory duties" action={can(FACILITIES_PERMISSIONS.licenceManage, { hospitalWide: true }) ? <Button onClick={() => setAdding(true)}>Add duty</Button> : null}>
        <Text size="sm" c="dimmed">
          Inspections, drills, tests, returns and audits the hospital must do on a schedule. Open one to record it done.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <TextInput label="Name" placeholder="Part of the duty's name" value={q} onChange={(e) => setQ(e.currentTarget.value)} w={240} />
        <NativeSelect label="Kind" data={[{ value: "", label: "Every kind" }, ...DUTY_KINDS.map((k) => ({ value: k, label: dutyKindWords(k) }))]} value={kind} onChange={(e) => setKind(e.currentTarget.value)} w={220} />
        <OwnerSelect value={ownerId} onChange={setOwnerId} />
        <UnitSelect value={unitId} onChange={setUnitId} />
        <NativeSelect label="Flag" data={[{ value: "", label: "Every flag" }, ...DUTY_FLAGS.map((f) => ({ value: f, label: dutyFlagWords(f) }))]} value={flag} onChange={(e) => setFlag(e.currentTarget.value)} w={180} />
        <NativeSelect label="State" data={[{ value: "ACTIVE", label: "Active" }, { value: "INACTIVE", label: "Inactive" }, { value: "ALL", label: "Active and inactive" }]} value={active} onChange={(e) => setActive(e.currentTarget.value)} w={200} />
      </Group>
      <QueryState query={query} what="duties" />
      {query.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No duty matches.
        </Text>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Statutory duties">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Duty</Table.Th>
              <Table.Th>Kind</Table.Th>
              <Table.Th>Owner</Table.Th>
              <Table.Th>Repeats</Table.Th>
              <Table.Th>Next due</Table.Th>
              <Table.Th>Flags</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((d) => (
              <Table.Tr key={d.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/facilities/duties/${d.id}`} size="sm">
                    {d.name}
                  </Anchor>
                  {!d.active && <Text size="xs" c="dimmed">Inactive</Text>}
                </Table.Td>
                <Table.Td>{dutyKindWords(d.kind)}</Table.Td>
                <Table.Td>{personText(d.owner)}</Table.Td>
                <Table.Td>{everyText(d.frequencyMonths)}</Table.Td>
                <Table.Td>
                  {d.dueOn ? formatDay(d.dueOn) : d.complete ? "Done" : ""}
                  {d.daysOverdue !== null && d.daysOverdue > 0 && (
                    <Text size="xs" c="red">
                      {d.daysOverdue} {d.daysOverdue === 1 ? "day" : "days"} overdue
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <FlagBadges flags={d.flags} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={query} />
      {adding && <AddDutyDialog opened onClose={() => setAdding(false)} onDone={(a) => { setAdding(false); navigate(`/facilities/duties/${a.duty.id}`); }} />}
    </Stack>
  );
}

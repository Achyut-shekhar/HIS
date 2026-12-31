// Exits (/workforce/exits, POST /hr/exits/search, hr.exit.read): people serving notice with their last working day, days left and clearance progress;
// the status filter shows those who left and withdrawn exits. Never the note. A row opens the exit (Open); people who may read staff also get a link to the staff record.
import { useState } from "react";
import { Anchor, Button, Group, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { EXIT_KINDS, EXIT_STATUSES } from "@his/shared/exit-rules";
import { ADMIN_PERMISSIONS } from "../../admin/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { QueryState, personText } from "../leave/parts.jsx";
import { exitKindWords, exitStatusWords } from "../words.js";
import { useExitsSearch } from "./exits.queries.js";
import { daysLeftText, ExitStatusBadge, progressText } from "./parts.jsx";

const STATUS_OPTIONS = [{ value: "", label: "Every status" }, ...EXIT_STATUSES.map((s) => ({ value: s, label: exitStatusWords(s) }))];
const KIND_OPTIONS = [{ value: "", label: "Every kind" }, ...EXIT_KINDS.map((k) => ({ value: k, label: exitKindWords(k) }))];

export function ExitsPage() {
  const [status, setStatus] = useState("OPEN");
  const [kind, setKind] = useState("");
  const { can } = useAuth();
  const mayOpenStaff = can(ADMIN_PERMISSIONS.staffRead, { hospitalWide: true }); // a second link, to the staff record
  const search = useExitsSearch({ status, kind });
  const rows = (search.data?.pages ?? []).flatMap((p) => p.exits ?? []);
  return (
    <Stack maw={1200}>
      <PageHeader title="Exits">
        <Text size="sm" c="dimmed">
          People who are leaving or have left. Record an exit on the person&apos;s staff record.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <NativeSelect label="Status" data={STATUS_OPTIONS} value={status} onChange={(e) => setStatus(e.currentTarget.value)} w={220} />
        <NativeSelect label="Kind of exit" data={KIND_OPTIONS} value={kind} onChange={(e) => setKind(e.currentTarget.value)} w={220} />
      </Group>
      <QueryState query={search} what="exits" />
      {search.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No exits match.
        </Text>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Exits">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Person</Table.Th>
              <Table.Th>Kind</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Last working day</Table.Th>
              <Table.Th>Days left</Table.Th>
              <Table.Th>Clearance</Table.Th>
              <Table.Th>Access</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((x) => (
              <Table.Tr key={x.id}>
                <Table.Td>{personText(x.staff)}</Table.Td>
                <Table.Td>{exitKindWords(x.kind)}</Table.Td>
                <Table.Td>
                  <ExitStatusBadge status={x.status} />
                </Table.Td>
                <Table.Td>{formatDay(x.lastWorkingDate)}</Table.Td>
                <Table.Td>{daysLeftText(x.daysLeft)}</Table.Td>
                <Table.Td>{progressText(x.clearanceCleared, x.clearanceTotal)}</Table.Td>
                <Table.Td>{x.accessEndedAt ? `Ended ${formatInstant(x.accessEndedAt)}` : x.accessEndsAt ? `Ends ${formatInstant(x.accessEndsAt)}` : "-"}</Table.Td>
                <Table.Td>
                  <Group gap="sm" wrap="nowrap">
                    <Anchor component={Link} to={`/workforce/exits/${x.id}`} size="sm" aria-label={`Open exit of ${x.staff.fullName}`}>
                      Open
                    </Anchor>
                    {mayOpenStaff && (
                      <Anchor component={Link} to={`/admin/staff/${x.staff.id}`} size="sm" aria-label={`Open staff record of ${x.staff.fullName}`}>
                        Staff record
                      </Anchor>
                    )}
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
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
    </Stack>
  );
}

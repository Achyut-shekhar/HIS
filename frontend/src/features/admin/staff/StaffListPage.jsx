// Staff (/admin/staff): every staff record (GET /hr/staff), searched by
// employee number or name as you type (after a short pause, from 2
// characters), filtered by status. The Login column shows only to users who
// may see logins (the server sends login details only to them). HR sees
// "New staff".
import { useState } from "react";
import { Anchor, Badge, Button, Group, Loader, NativeSelect, Stack, Table, Text, TextInput } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { Link } from "react-router";
import { STAFF_STATUSES, staffListQuery } from "@his/shared/contracts/hr";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { useStaffList } from "../admin.queries.js";
import { LoadError } from "../components/LoadError.jsx";
import { ADMIN_PERMISSIONS } from "../permissions.js";
import { loginStatusWords, STAFF_STATUS_WORDS, staffStatusWords } from "../words.js";

const SEARCH_PAUSE_MS = 250;
const STATUS_OPTIONS = [{ value: "", label: "Every status" }, ...STAFF_STATUSES.map((s) => ({ value: s, label: STAFF_STATUS_WORDS[s] }))];

/** The search to send: { q, refused } (q null lists everyone; refused when the text cannot be searched). */
export function staffSearchOf(text) {
  const trimmed = text.trim();
  if (trimmed === "") return { q: null, refused: null };
  const parsed = staffListQuery.safeParse({ q: trimmed });
  if (!parsed.success) return { q: null, refused: parsed.error.issues[0]?.message ?? "This cannot be searched" };
  return { q: parsed.data.q ?? null, refused: null };
}

export function StaffStatusBadge({ status }) {
  const color = status === "ACTIVE" ? "green" : status === "NOTICE" ? "yellow" : status === "SUSPENDED" ? "orange" : "gray";
  return (
    <Badge color={color} variant="light">
      {staffStatusWords(status)}
    </Badge>
  );
}

function LoginCell({ login, mayOpen }) {
  if (!login) return <Text size="sm" c="dimmed">No login</Text>;
  const words = `${login.username}${login.status === "ACTIVE" ? "" : ` (${loginStatusWords(login.status).toLowerCase()})`}`;
  return mayOpen ? (
    <Anchor component={Link} to={`/admin/logins/${login.id}`} size="sm" ff="monospace">
      {words}
    </Anchor>
  ) : (
    <Text size="sm" ff="monospace">
      {words}
    </Text>
  );
}

export function StaffListPage() {
  const { can } = useAuth();
  const mayManage = can(ADMIN_PERMISSIONS.staffManage, { hospitalWide: true });
  const maySeeLogins = can(ADMIN_PERMISSIONS.usersRead, { hospitalWide: true });
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const [debounced] = useDebouncedValue(text, SEARCH_PAUSE_MS);
  const search = staffSearchOf(debounced);
  const list = useStaffList({ q: search.q, status: status || null }, { enabled: search.refused === null });
  const rows = list.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <Stack maw={1200}>
      <PageHeader
        title="Staff"
        action={
          mayManage && (
            <Button component={Link} to="/admin/staff/new">
              New staff
            </Button>
          )
        }
      >
        <Text size="sm" c="dimmed">
          Everyone who works at the hospital. HR keeps these records; IT creates logins for them.
        </Text>
      </PageHeader>

      <Group align="flex-start">
        <TextInput
          label="Search staff"
          description="An employee number, or part of a name"
          name="q"
          autoComplete="off"
          spellCheck={false}
          value={text}
          error={search.refused}
          rightSection={list.isFetching ? <Loader size="xs" /> : null}
          onChange={(e) => {
            const { value } = e.currentTarget;
            setText(value);
          }}
          style={{ flex: "1 1 320px" }}
        />
        <NativeSelect
          label="Status"
          description="Show one status"
          name="status"
          data={STATUS_OPTIONS}
          value={status}
          onChange={(e) => {
            const { value } = e.currentTarget;
            setStatus(value);
          }}
          w={220}
        />
      </Group>

      {list.error && <LoadError error={list.error} onRetry={() => list.refetch()} />}
      {list.isSuccess && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No staff member matches.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Staff">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Employee no.</Table.Th>
              <Table.Th>Name</Table.Th>
              <Table.Th>Designation</Table.Th>
              <Table.Th>Department</Table.Th>
              <Table.Th>Status</Table.Th>
              {maySeeLogins && <Table.Th>Login</Table.Th>}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((s) => (
              <Table.Tr key={s.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/admin/staff/${s.id}`} ff="monospace">
                    {s.employeeNo}
                  </Anchor>
                </Table.Td>
                <Table.Td>{s.fullName}</Table.Td>
                <Table.Td>{s.designation?.name ?? "-"}</Table.Td>
                <Table.Td>{s.department?.name ?? "-"}</Table.Td>
                <Table.Td>
                  <StaffStatusBadge status={s.status} />
                </Table.Td>
                {maySeeLogins && (
                  <Table.Td>
                    <LoginCell login={s.login} mayOpen={maySeeLogins} />
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {list.hasNextPage && (
        <Group>
          <Button variant="default" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
            Show more
          </Button>
        </Group>
      )}
    </Stack>
  );
}

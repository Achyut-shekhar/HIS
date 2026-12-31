// Logins (/admin/logins): every staff login (GET /admin/users; system and
// device logins are never listed), searched by username or name as you type
// (after a short pause, from 2 characters), filtered by status.
import { useState } from "react";
import { Anchor, Badge, Button, Group, Loader, NativeSelect, Stack, Table, Text, TextInput } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { Link } from "react-router";
import { loginListQuery, USER_STATUSES } from "@his/shared/contracts/admin";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useLoginList } from "../admin.queries.js";
import { LoadError } from "../components/LoadError.jsx";
import { LOGIN_STATUS_WORDS, loginStatusWords } from "../words.js";

const SEARCH_PAUSE_MS = 250;
const STATUS_OPTIONS = [{ value: "", label: "Every status" }, ...USER_STATUSES.map((s) => ({ value: s, label: LOGIN_STATUS_WORDS[s] }))];

/** The search to send: { q, refused } (q null lists every login; refused when the text cannot be searched). */
export function loginSearchOf(text) {
  const trimmed = text.trim();
  if (trimmed === "") return { q: null, refused: null };
  const parsed = loginListQuery.safeParse({ q: trimmed });
  if (!parsed.success) return { q: null, refused: parsed.error.issues[0]?.message ?? "This cannot be searched" };
  return { q: parsed.data.q ?? null, refused: null };
}

/** The login's status; a login locked out by failed attempts (lockedOut) shows as locked. */
export function LoginStatusBadge({ login }) {
  const status = login.status === "ACTIVE" && login.lockedOut ? "LOCKED" : login.status;
  const color = status === "ACTIVE" ? "green" : status === "LOCKED" ? "orange" : "gray";
  return (
    <Badge color={color} variant="light">
      {loginStatusWords(status)}
    </Badge>
  );
}

/** Two-step login in words: on, not set up (and needed), or off. */
export function twoStepWords(mfa) {
  if (mfa?.enrolled) return "On";
  return mfa?.required ? "Needed, not set up" : "Off";
}

/**
 * A role held: its name, its unit when it is not hospital-wide ("Doctor (Ward
 * 3)"), and "(not in effect)" for a clinical role the person has no current
 * professional registration for (notInEffect: it gives nothing until one is
 * verified).
 */
function roleWords(r) {
  const named = r.unit ? `${r.name} (${r.unit.name})` : r.name;
  return r.notInEffect ? `${named} (not in effect)` : named;
}

export function LoginsListPage() {
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const [debounced] = useDebouncedValue(text, SEARCH_PAUSE_MS);
  const search = loginSearchOf(debounced);
  const list = useLoginList({ q: search.q, status: status || null }, { enabled: search.refused === null });
  const rows = list.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <Stack maw={1280}>
      <PageHeader title="Logins">
        <Text size="sm" c="dimmed">
          Staff logins: who can log in, with which roles. Create a login from the staff member&apos;s record.
        </Text>
      </PageHeader>

      <Group align="flex-start">
        <TextInput
          label="Search logins"
          description="A username, or part of a name"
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
          No login matches.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Logins">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Username</Table.Th>
              <Table.Th>Name</Table.Th>
              <Table.Th>Designation</Table.Th>
              <Table.Th>Roles</Table.Th>
              <Table.Th>Two-step login</Table.Th>
              <Table.Th>Last login</Table.Th>
              <Table.Th>Status</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((u) => (
              <Table.Tr key={u.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/admin/logins/${u.id}`} ff="monospace">
                    {u.username}
                  </Anchor>
                </Table.Td>
                <Table.Td>{u.staff?.fullName ?? u.displayName ?? "-"}</Table.Td>
                <Table.Td>{u.staff?.designation?.name ?? "-"}</Table.Td>
                <Table.Td>{(u.roles ?? []).length === 0 ? <Text size="sm" c="dimmed">None</Text> : u.roles.map(roleWords).join(", ")}</Table.Td>
                <Table.Td>{twoStepWords(u.mfa)}</Table.Td>
                <Table.Td>{u.lastLoginAt ? formatInstant(u.lastLoginAt) : "Never"}</Table.Td>
                <Table.Td>
                  <LoginStatusBadge login={u} />
                </Table.Td>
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

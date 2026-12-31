// Small pieces the incident screens share (slice 34): the loading and refusal line of a read, the badges, a paged list's Show more, and the person picker for an
// investigator or an action owner. Plain text only: a description or a name is shown on the screen, never put in an address.
import { useEffect, useMemo, useRef, useState } from "react";
import { useDebouncedValue } from "@mantine/hooks";
import { Alert, Badge, Button, Center, Group, Loader, Select, Text } from "@mantine/core";
import { isSeriousHarm } from "@his/shared/incident-rules";
import { incidentRefusalText, harmWords, incidentStatusWords } from "./words.js";
import { usePeople } from "./incidents.queries.js";

/** The loading line, or the refusal in plain words, of a read; nothing once it succeeded. */
export function QueryState({ query, what }) {
  if (query.isPending && query.fetchStatus !== "idle") {
    return (
      <Center py="md" role="status" aria-label={`Loading ${what}`}>
        <Loader size="sm" />
      </Center>
    );
  }
  if (query.isError) {
    return (
      <Alert color="red" role="alert">
        <Group justify="space-between">
          <Text size="sm">{incidentRefusalText(query.error)}</Text>
          {query.refetch && (
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          )}
        </Group>
      </Alert>
    );
  }
  return null;
}

const STATUS_COLOR = { REPORTED: "blue", INVESTIGATING: "yellow", FINDINGS_RECORDED: "orange", CLOSED: "green", DECLINED: "gray" };
export const StatusBadge = ({ status }) => (
  <Badge color={STATUS_COLOR[status] ?? "gray"} variant="light">
    {incidentStatusWords(status)}
  </Badge>
);

export const HarmBadge = ({ harm }) => (
  <Badge color={isSeriousHarm(harm) ? "red" : "gray"} variant="light">
    {harmWords(harm)}
  </Badge>
);

export const OverdueBadge = ({ children = "Overdue" }) => (
  <Badge color="red" variant="filled" data-overdue="true">
    {children}
  </Badge>
);

/** The rows of every page of an infinite query. */
export const rowsOf = (query) => (query.data?.pages ?? []).flatMap((p) => p.rows ?? []);

/** Show more under a paged list. */
export function ShowMore({ query }) {
  if (!query.hasNextPage) return null;
  return (
    <Group>
      <Button variant="default" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
        Show more
      </Button>
    </Group>
  );
}

const labelOf = (p) => `${p.fullName}${p.designation ? `, ${p.designation}` : ""}${p.department ? ` (${p.department})` : ""}`;

/**
 * The picker for an investigator or an action owner: staff on active duty with a login (name, designation, department only). It lists the first 500 by name and,
 * once 2 or more characters are typed, asks the server for the names starting with them. value: a staff id or null. onChange(staffId|null).
 */
export function PersonPicker({ label, description, value, onChange, error, disabled, name }) {
  const [text, setText] = useState("");
  const [debounced] = useDebouncedValue(text, 300);
  const counter = useRef({ q: "", n: 0 });
  const q = debounced.trim().length >= 2 ? debounced.trim() : "";
  if (counter.current.q !== q) counter.current = { q, n: counter.current.n + 1 };
  const base = usePeople();
  const typed = usePeople({ q, n: counter.current.n, enabled: q !== "" });
  const known = useRef(new Map());
  const options = useMemo(() => {
    const merged = new Map();
    for (const p of [...(base.data?.staff ?? []), ...(typed.data?.staff ?? [])]) {
      merged.set(p.staffId, p);
      known.current.set(p.staffId, p);
    }
    if (value && !merged.has(value) && known.current.has(value)) merged.set(value, known.current.get(value));
    return [...merged.values()].map((p) => ({ value: p.staffId, label: labelOf(p) }));
  }, [base.data, typed.data, value]);
  // A loaded list that is cut at 500 must be searched on the server: nothing else to do, the typed query above fills the options.
  useEffect(() => {
    if (!value) setText("");
  }, [value]);
  return (
    <Select
      label={label}
      description={description}
      name={name}
      withAsterisk
      searchable
      clearable
      nothingFoundMessage={base.isPending || typed.isFetching ? "Searching..." : "Nobody found: only staff on active duty with a login can be chosen"}
      placeholder="Type a name"
      data={options}
      value={value}
      onChange={(v) => onChange(v ?? null)}
      onSearchChange={setText}
      error={error ?? (base.isError ? incidentRefusalText(base.error) : null)}
      disabled={disabled}
    />
  );
}

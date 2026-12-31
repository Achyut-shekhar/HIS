// One roster (/workforce/rosters/:rosterId; slice 30, Hospital HR 3): the grid of staff by day with shift codes (M morning, E evening, N night, G general),
// the target row per shift (rostered of required), the warnings, and for the people who keep it: Add shifts, Copy last week, Publish (each shortfall
// acknowledged with a note) and, once published, Amend (with a reason). A unit's nurses see the published roster read-only. Every button follows the
// server's `youCan`; the server checks again. No leave reason is ever on this screen (an entry carries none).
import { useState } from "react";
import { ActionIcon, Alert, Anchor, Badge, Button, Card, Center, Group, List, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { IconPlus, IconX } from "@tabler/icons-react";
import { weekDates } from "@his/shared/roster-rules";
import { Link, useParams } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { entrySourceWords, rosterStatusWords, shiftWords, warningWords, workforceRefusalText } from "../words.js";
import { AddShiftsDialog } from "./AddShiftsDialog.jsx";
import { AmendDialog } from "./AmendDialog.jsx";
import { PublishDialog } from "./PublishDialog.jsx";
import { dayHeading, dayName, SHIFT_CODES, shiftName } from "./roster-format.js";
import { useCopyFromPrevious, useRemoveEntries, useRoster } from "./rosters.queries.js";

function Cell({ roster, staffId, date, draft, onAdd, onRemove, busy }) {
  const entries = roster.entries.filter((e) => e.staff.id === staffId && e.date === date);
  return (
    <Table.Td data-date={date}>
      <Group gap={4} wrap="nowrap">
        {entries.map((e) => (
          <Group key={e.id} gap={2} wrap="nowrap" data-entry={e.id}>
            <Badge
              size="sm"
              radius="sm"
              variant="light"
              color={e.status === "ON_LEAVE" ? "gray" : e.source === "PLANNED" ? "blue" : "grape"}
              title={`${shiftWords(e.shift)}${e.status === "ON_LEAVE" ? ", on leave" : ""}${e.source === "PLANNED" ? "" : `, ${entrySourceWords(e.source).toLowerCase()}`}`}
            >
              {e.status === "ON_LEAVE" ? `${SHIFT_CODES[e.shift]} leave` : SHIFT_CODES[e.shift]}
            </Badge>
            {draft && (
              <ActionIcon size="xs" variant="subtle" color="red" disabled={busy} aria-label={`Take off ${shiftName(e.shift)} on ${dayName(roster.weekStart, date)} for ${e.staff.fullName}`} onClick={() => onRemove(e.id)}>
                <IconX size={12} aria-hidden="true" />
              </ActionIcon>
            )}
          </Group>
        ))}
        {draft && entries.length === 0 && (
          <ActionIcon size="xs" variant="subtle" aria-label={`Add a shift on ${dayName(roster.weekStart, date)} for ${roster.entries.find((e) => e.staff.id === staffId)?.staff.fullName ?? "this person"}`} onClick={() => onAdd({ staffId, date })}>
            <IconPlus size={12} aria-hidden="true" />
          </ActionIcon>
        )}
      </Group>
    </Table.Td>
  );
}

function Grid({ roster, onAdd, onRemove, busy }) {
  const dates = weekDates(roster.weekStart);
  const draft = roster.status === "DRAFT" && roster.youCan.write;
  const people = [...new Map(roster.entries.map((e) => [e.staff.id, e.staff])).values()].sort((a, b) => a.fullName.localeCompare(b.fullName));
  if (people.length === 0) {
    return (
      <Text size="sm" c="dimmed" role="status">
        No shifts on this roster yet.
      </Text>
    );
  }
  return (
    <Table aria-label="Roster grid" withColumnBorders>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Staff</Table.Th>
          {dates.map((d, i) => (
            <Table.Th key={d}>{dayHeading(d, i)}</Table.Th>
          ))}
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {people.map((p) => (
          <Table.Tr key={p.id} data-staff={p.id}>
            <Table.Td>
              <Text size="sm" fw={600}>
                {p.fullName}
              </Text>
              {p.designation && (
                <Text size="xs" c="dimmed">
                  {p.designation}
                </Text>
              )}
            </Table.Td>
            {dates.map((d) => (
              <Cell key={d} roster={roster} staffId={p.id} date={d} draft={draft} onAdd={onAdd} onRemove={onRemove} busy={busy} />
            ))}
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

function Targets({ roster }) {
  const dates = weekDates(roster.weekStart);
  const shifts = [...new Set(roster.coverage.map((c) => c.shift))];
  if (shifts.length === 0) {
    return (
      <Text size="sm" c="dimmed" role="status">
        No target is set for this roster, so nothing is checked. Staffing norms sets it.
      </Text>
    );
  }
  const cover = (d, s) => roster.coverage.find((c) => c.date === d && c.shift === s);
  const shortfall = (d, s) => roster.shortfalls.find((c) => c.date === d && c.shift === s);
  return (
    <Table aria-label="Staff against the target">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Shift</Table.Th>
          {dates.map((d, i) => (
            <Table.Th key={d}>{dayHeading(d, i)}</Table.Th>
          ))}
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {shifts.map((s) => (
          <Table.Tr key={s} data-shift={s}>
            <Table.Td>{shiftName(s)}</Table.Td>
            {dates.map((d) => {
              const c = cover(d, s);
              const short = shortfall(d, s);
              if (!c) return <Table.Td key={d} />;
              return (
                <Table.Td key={d} data-date={d} data-short={short ? "yes" : "no"}>
                  <Text size="sm" c={short ? (short.acknowledged ? "orange.8" : "red") : undefined} fw={short ? 700 : 400}>
                    {c.rostered} of {c.required}
                  </Text>
                  {short && (
                    <Text size="xs" c="dimmed">
                      {short.acknowledged ? "Acknowledged" : "Not acknowledged"}
                      {short.afterPublishing ? ", after publishing" : ""}
                    </Text>
                  )}
                </Table.Td>
              );
            })}
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

function warningText(w, weekStart) {
  const what = warningWords(w.kind);
  const where = w.date && w.shift ? `${dayName(weekStart, w.date)}, ${shiftName(w.shift)}` : w.hours !== null && w.hours !== undefined ? `${w.hours} hours this week` : "";
  return `${w.staffName}: ${what}${where ? ` (${where})` : ""}`;
}

export function RosterPage() {
  const { rosterId } = useParams();
  const query = useRoster(rosterId);
  const remove = useRemoveEntries();
  const copy = useCopyFromPrevious();
  const copyAttempt = useAttemptKey();
  const [dialog, setDialog] = useState(null); // { type: "add", prefill } | "publish" | "amend"
  const [notice, setNotice] = useState(null);
  const [problem, setProblem] = useState(null);
  const roster = query.data?.roster;

  function takeOff(entryId) {
    setProblem(null);
    remove.mutate({ rosterId, body: { version: roster.version, entryIds: [entryId] } }, { onError: (err) => setProblem(workforceRefusalText(err)) });
  }
  function copyLastWeek() {
    setProblem(null);
    const body = { version: roster.version };
    copy.mutate(
      { rosterId, body, idempotencyKey: copyAttempt.keyFor(body) },
      {
        onSuccess: (a) => {
          copyAttempt.renew();
          setNotice(`Copied ${a.copied} ${a.copied === 1 ? "shift" : "shifts"} from last week. ${a.skipped} ${a.skipped === 1 ? "was" : "were"} left out because the person can no longer be rostered.`);
        },
        onError: (err) => setProblem(workforceRefusalText(err)),
      },
    );
  }

  const draft = roster?.status === "DRAFT";
  const unacknowledged = roster ? roster.shortfalls.filter((s) => !s.acknowledged).length : 0;
  return (
    <Stack>
      <PageHeader title={roster ? `Roster: ${roster.scope.name}` : "Roster"} current={roster ? `Week of ${formatDay(roster.weekStart)}` : "Roster"}>
        <Anchor component={Link} to="/workforce/rosters" size="sm">
          Back to rosters
        </Anchor>
      </PageHeader>
      {query.error && !roster && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{workforceRefusalText(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {problem && (
        <Alert color="red" role="alert" withCloseButton onClose={() => setProblem(null)}>
          {problem}
        </Alert>
      )}
      {roster && (
        <>
          <Group justify="space-between" align="flex-end">
            <Group gap="sm">
              <Text fw={600}>Week of {formatDay(roster.weekStart)}</Text>
              <Badge color={draft ? "gray" : "green"} variant="light">
                {rosterStatusWords(roster.status)}
              </Badge>
              {roster.publishedAt && (
                <Text size="xs" c="dimmed">
                  Published {formatInstant(roster.publishedAt)}
                  {roster.publishedByName ? ` by ${roster.publishedByName}` : ""}
                </Text>
              )}
            </Group>
            <Group gap="xs">
              {draft && roster.youCan.write && (
                <Button variant="default" size="xs" onClick={() => setDialog({ type: "add", prefill: {} })}>
                  Add shifts
                </Button>
              )}
              {draft && roster.youCan.write && roster.entries.length === 0 && (
                <Button variant="default" size="xs" loading={copy.isPending} onClick={copyLastWeek}>
                  Copy last week
                </Button>
              )}
              {draft && roster.youCan.publish && (
                <Button size="xs" onClick={() => setDialog({ type: "publish" })}>
                  Publish
                </Button>
              )}
              {!draft && roster.youCan.amend && (
                <Button variant="default" size="xs" onClick={() => setDialog({ type: "amend" })}>
                  Amend
                </Button>
              )}
            </Group>
          </Group>
          {draft && unacknowledged > 0 && (
            <Alert color="orange" role="status">
              {unacknowledged} {unacknowledged === 1 ? "shift has" : "shifts have"} fewer staff than the target. Publishing asks you to write why each is acceptable.
            </Alert>
          )}
          <Card withBorder aria-label="Shifts">
            <Stack gap="sm">
              <Title order={3} size="h4">
                Shifts
              </Title>
              <Text size="xs" c="dimmed">
                M morning (08:00 to 14:00), E evening (14:00 to 20:00), N night (20:00 to 08:00), G general (09:00 to 17:00). A shift belongs to the day it starts.
              </Text>
              <Grid roster={roster} busy={remove.isPending} onAdd={(prefill) => setDialog({ type: "add", prefill })} onRemove={takeOff} />
            </Stack>
          </Card>
          <Card withBorder aria-label="Target">
            <Stack gap="sm">
              <Title order={3} size="h4">
                Staff against the target
              </Title>
              <Targets roster={roster} />
              {roster.activeBeds !== null && roster.activeBeds !== undefined && (
                <Text size="xs" c="dimmed">
                  The target counts the unit&apos;s {roster.activeBeds} active beds.
                </Text>
              )}
            </Stack>
          </Card>
          {roster.warnings.length > 0 && (
            <Card withBorder aria-label="Warnings">
              <Stack gap="xs">
                <Title order={3} size="h4">
                  Warnings
                </Title>
                <Text size="xs" c="dimmed">
                  These do not stop the roster. Check them before you publish.
                </Text>
                <List size="sm" spacing={2}>
                  {roster.warnings.map((w, i) => (
                    <List.Item key={`${w.staffId}:${w.kind}:${w.date ?? ""}:${w.shift ?? ""}:${i}`}>{warningText(w, roster.weekStart)}</List.Item>
                  ))}
                </List>
              </Stack>
            </Card>
          )}
          {roster.acknowledgements.length > 0 && (
            <Card withBorder aria-label="Acknowledged shortfalls">
              <Stack gap="xs">
                <Title order={3} size="h4">
                  Acknowledged shortfalls
                </Title>
                {roster.acknowledgements.map((a) => (
                  <Text size="sm" key={`${a.date}:${a.shift}`}>
                    {dayName(roster.weekStart, a.date)}, {shiftName(a.shift)}: {a.rostered} of {a.required}. {a.note}{" "}
                    <Text span size="xs" c="dimmed" inherit>
                      ({a.byName}, {formatInstant(a.at)})
                    </Text>
                  </Text>
                ))}
              </Stack>
            </Card>
          )}
        </>
      )}
      {roster && dialog?.type === "add" && (
        <AddShiftsDialog
          roster={roster}
          prefill={dialog.prefill}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setNotice("The shifts were added.");
          }}
        />
      )}
      {roster && dialog?.type === "publish" && (
        <PublishDialog
          roster={roster}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setNotice("The roster is published. The unit's nurses can now see it.");
          }}
        />
      )}
      {roster && dialog?.type === "amend" && (
        <AmendDialog
          roster={roster}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setNotice("The roster was amended.");
          }}
        />
      )}
    </Stack>
  );
}

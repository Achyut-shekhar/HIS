// Amend a published roster (the keeper only): shifts to add and shifts to take off, with a reason of 10 to 200 characters. An amendment that makes a new
// shortfall must acknowledge it: the first send goes without notes, and when the server answers 409 roster_shortfall its list is asked for here, then the
// request is sent again with the notes. One Idempotency-Key per attempt, the roster's version in every request.
import { useState } from "react";
import { Button, Checkbox, Group, NativeSelect, Stack, Text, Textarea } from "@mantine/core";
import { amendRosterRequest } from "@his/shared/contracts/workforce";
import { PROBLEM } from "@his/shared/problems";
import { ROSTER_SHIFTS, shiftAllowedInScope, weekDates } from "@his/shared/roster-rules";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { shiftWords } from "../words.js";
import { AckNotes, readAcks } from "./AckNotes.jsx";
import { RosterDialog } from "./RosterDialog.jsx";
import { dayName, shiftName } from "./roster-format.js";
import { rosterRefusalText } from "./refusal.js";
import { useAmendRoster, useCandidates } from "./rosters.queries.js";

const amendRefusalText = (err) => (err?.code === PROBLEM.ROSTER_SHORTFALL ? "This change leaves shifts below the target. Write why each is acceptable, then send again." : rosterRefusalText(err));

export function AmendDialog({ roster, onClose, onDone }) {
  const amend = useAmendRoster();
  const attempt = useAttemptKey();
  const candidates = useCandidates(roster.id, true);
  const shifts = ROSTER_SHIFTS.filter((s) => shiftAllowedInScope(roster.scope.kind, s));
  const dates = weekDates(roster.weekStart);
  const [reason, setReason] = useState("");
  const [add, setAdd] = useState([]); // [{ staffId, date, shift }]
  const [remove, setRemove] = useState([]); // entry ids
  const [pick, setPick] = useState({ staffId: "", date: dates[0], shift: shifts[0] });
  const [notes, setNotes] = useState({});
  const [errors, setErrors] = useState({});
  const people = candidates.data?.staff ?? [];
  const nameOf = (id) => people.find((p) => p.id === id)?.fullName ?? "Chosen person";
  const asked = amend.error?.code === PROBLEM.ROSTER_SHORTFALL && Array.isArray(amend.error.problem?.shortfalls) ? amend.error.problem.shortfalls : [];

  function send(body) {
    amend.mutate(
      { rosterId: roster.id, body, idempotencyKey: attempt.keyFor(body) },
      {
        onSuccess: () => {
          attempt.renew();
          onDone();
        },
      },
    );
  }
  function submit() {
    const found = {};
    const read = asked.length > 0 ? readAcks(asked, notes) : { acknowledgements: [] };
    if (read.errors) return setErrors(read.errors);
    const parsed = amendRosterRequest.safeParse({ version: roster.version, reason: reason.trim(), add, remove, acknowledgements: read.acknowledgements });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) found[String(issue.path[0] ?? "form")] ??= issue.message;
      return setErrors(found);
    }
    setErrors({});
    send(parsed.data);
  }
  function addToList() {
    if (!pick.staffId) return setErrors({ add: "Choose the person" });
    if (add.some((a) => a.staffId === pick.staffId && a.date === pick.date && a.shift === pick.shift)) return setErrors({ add: "That shift is already in the list" });
    setErrors({});
    setAdd([...add, { ...pick }]);
  }
  const toggle = (id) => setRemove((r) => (r.includes(id) ? r.filter((x) => x !== id) : [...r, id]));
  const sorted = [...roster.entries].sort((a, b) => a.staff.fullName.localeCompare(b.staff.fullName) || a.startsAt.localeCompare(b.startsAt));
  return (
    <RosterDialog title="Amend this roster" confirmLabel="Amend" mutation={amend} refusalText={amendRefusalText} onSubmit={submit} onRetry={() => amend.variables && send(amend.variables.body)} onClose={onClose}>
      <Text size="sm">This roster is published. Add shifts and take shifts off, and say why. The change is on record with your name.</Text>
      <Stack gap="xs">
        <Text size="sm" fw={600}>
          Shifts to add
        </Text>
        <Group align="flex-end" gap="xs">
          <NativeSelect
            label="Person"
            disabled={amend.isPending || candidates.isPending}
            value={pick.staffId}
            data={[{ value: "", label: candidates.isPending ? "Loading" : "Choose the person" }, ...people.map((p) => ({ value: p.id, label: p.fullName }))]}
            onChange={(e) => setPick({ ...pick, staffId: e.currentTarget.value })}
          />
          <NativeSelect label="Day" value={pick.date} data={dates.map((d) => ({ value: d, label: dayName(roster.weekStart, d) }))} onChange={(e) => setPick({ ...pick, date: e.currentTarget.value })} />
          <NativeSelect label="Shift" value={pick.shift} data={shifts.map((s) => ({ value: s, label: shiftWords(s) }))} onChange={(e) => setPick({ ...pick, shift: e.currentTarget.value })} />
          <Button variant="default" size="xs" onClick={addToList} disabled={amend.isPending}>
            Add to the list
          </Button>
        </Group>
        {errors.add && (
          <Text size="xs" c="red">
            {errors.add}
          </Text>
        )}
        {add.map((a) => (
          <Group key={`${a.staffId}|${a.date}|${a.shift}`} gap="xs">
            <Text size="sm">
              {nameOf(a.staffId)}, {dayName(roster.weekStart, a.date)}, {shiftName(a.shift)}
            </Text>
            <Button size="compact-xs" variant="subtle" color="red" onClick={() => setAdd(add.filter((x) => x !== a))} disabled={amend.isPending}>
              Remove from the list
            </Button>
          </Group>
        ))}
      </Stack>
      <Stack gap={4}>
        <Text size="sm" fw={600}>
          Shifts to take off
        </Text>
        <div style={{ maxHeight: 180, overflowY: "auto" }}>
          <Stack gap={2}>
            {sorted.map((e) => (
              <Checkbox key={e.id} size="xs" checked={remove.includes(e.id)} disabled={amend.isPending} onChange={() => toggle(e.id)} label={`${e.staff.fullName}, ${dayName(roster.weekStart, e.date)}, ${shiftName(e.shift)}${e.status === "ON_LEAVE" ? " (on leave)" : ""}`} />
            ))}
          </Stack>
        </div>
      </Stack>
      <Textarea label="Why is the roster changed?" description="At least 10 characters" withAsterisk autosize minRows={2} maxLength={200} disabled={amend.isPending} value={reason} error={errors.reason} onChange={(e) => setReason(e.currentTarget.value)} />
      {errors.form && (
        <Text size="xs" c="red">
          {errors.form}
        </Text>
      )}
      {asked.length > 0 && (
        <Stack gap="xs">
          <Text size="sm">This change leaves {asked.length === 1 ? "a shift" : "some shifts"} with fewer staff than the target. Write why each is acceptable, then send again.</Text>
          <AckNotes weekStart={roster.weekStart} shortfalls={asked} notes={notes} errors={errors} disabled={amend.isPending} onChange={setNotes} />
        </Stack>
      )}
    </RosterDialog>
  );
}

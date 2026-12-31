// "Add shifts" on a draft roster: one person, one or more days of the week, one shift. The people offered are those the roster could take (the server's
// candidates). The request is checked with the shared schema and carries the roster's version and one Idempotency-Key per attempt. Warnings (rest, hours)
// are never refusals: they show on the roster afterwards.
import { useState } from "react";
import { Checkbox, NativeSelect } from "@mantine/core";
import { addEntriesRequest } from "@his/shared/contracts/workforce";
import { ROSTER_SHIFTS, shiftAllowedInScope, weekDates } from "@his/shared/roster-rules";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { shiftWords } from "../words.js";
import { RosterDialog } from "./RosterDialog.jsx";
import { dayName } from "./roster-format.js";
import { rosterRefusalText } from "./refusal.js";
import { useAddEntries, useCandidates } from "./rosters.queries.js";

export function AddShiftsDialog({ roster, prefill = {}, onClose, onDone }) {
  const candidates = useCandidates(roster.id, true);
  const add = useAddEntries();
  const attempt = useAttemptKey();
  const shifts = ROSTER_SHIFTS.filter((s) => shiftAllowedInScope(roster.scope.kind, s));
  const [staffId, setStaffId] = useState(prefill.staffId ?? "");
  const [days, setDays] = useState(prefill.date ? [prefill.date] : []);
  const [shift, setShift] = useState(shifts[0]);
  const [errors, setErrors] = useState({});
  const dates = weekDates(roster.weekStart);

  function send(body) {
    add.mutate(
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
    const parsed = addEntriesRequest.safeParse({ version: roster.version, entries: days.map((date) => ({ staffId, date, shift })) });
    if (!staffId) return setErrors({ staffId: "Choose the person" });
    if (!parsed.success) return setErrors({ days: parsed.error.issues[0]?.message ?? "Choose the days" });
    setErrors({});
    send(parsed.data);
  }
  const people = candidates.data?.staff ?? [];
  return (
    <RosterDialog title="Add shifts" confirmLabel="Add shifts" mutation={add} refusalText={rosterRefusalText} onSubmit={submit} onRetry={() => add.variables && send(add.variables.body)} onClose={onClose}>
      <NativeSelect
        label="Person"
        withAsterisk
        disabled={add.isPending || candidates.isPending}
        value={staffId}
        error={errors.staffId ?? (candidates.error ? "The list of people did not load. Close this and try again." : undefined)}
        data={[{ value: "", label: candidates.isPending ? "Loading" : "Choose the person" }, ...people.map((p) => ({ value: p.id, label: p.designation ? `${p.fullName} (${p.designation})` : p.fullName }))]}
        onChange={(e) => setStaffId(e.currentTarget.value)}
      />
      <NativeSelect label="Shift" withAsterisk disabled={add.isPending} value={shift} data={shifts.map((s) => ({ value: s, label: shiftWords(s) }))} onChange={(e) => setShift(e.currentTarget.value)} />
      <Checkbox.Group label="Days" withAsterisk value={days} error={errors.days} onChange={setDays}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))", gap: 6, marginTop: 6 }}>
          {dates.map((d) => (
            <Checkbox key={d} value={d} label={dayName(roster.weekStart, d)} disabled={add.isPending} />
          ))}
        </div>
      </Checkbox.Group>
    </RosterDialog>
  );
}

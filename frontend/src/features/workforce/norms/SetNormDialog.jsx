// "Set a norm": a shift of the unit or department, patients per staff (or empty), the least staff, and the date it applies from. Adds a row; the old row
// stays in the history. Checked with the shared schema; one Idempotency-Key per attempt.
import { useState } from "react";
import { NativeSelect, TextInput } from "@mantine/core";
import { setStaffingNormRequest } from "@his/shared/contracts/workforce";
import { hospitalDate } from "@his/shared/dates";
import { NORM_MINIMUM_STAFF_MAX, NORM_PATIENTS_PER_STAFF_MAX, ROSTER_SHIFTS, shiftAllowedInScope } from "@his/shared/roster-rules";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { RosterDialog } from "../rosters/RosterDialog.jsx";
import { useSetStaffingNorm } from "../rosters/rosters.queries.js";
import { shiftWords, workforceRefusalText } from "../words.js";

const whole = (text) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN);

export function SetNormDialog({ scope, onClose, onDone }) {
  const set = useSetStaffingNorm();
  const attempt = useAttemptKey();
  const shifts = ROSTER_SHIFTS.filter((s) => shiftAllowedInScope(scope.kind, s));
  const [shift, setShift] = useState(shifts[0]);
  const [ratio, setRatio] = useState("");
  const [least, setLeast] = useState("0");
  const [validFrom, setValidFrom] = useState(() => hospitalDate());
  const [errors, setErrors] = useState({});

  function send(body) {
    set.mutate(
      { body, idempotencyKey: attempt.keyFor(body) },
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
    const patientsPerStaff = ratio.trim() === "" ? null : whole(ratio);
    const minimumStaff = whole(least);
    if (Number.isNaN(patientsPerStaff)) found.patientsPerStaff = `Enter whole patients per staff from 1 to ${NORM_PATIENTS_PER_STAFF_MAX}, or leave it empty`;
    if (Number.isNaN(minimumStaff)) found.minimumStaff = `Enter the least staff, 0 to ${NORM_MINIMUM_STAFF_MAX}`;
    if (Object.keys(found).length > 0) return setErrors(found);
    const parsed = setStaffingNormRequest.safeParse({ ...(scope.kind === "UNIT" ? { unitId: scope.id } : { departmentId: scope.id }), shift, patientsPerStaff, minimumStaff, validFrom });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) found[String(issue.path[0] ?? "form")] ??= issue.message;
      return setErrors(found);
    }
    setErrors({});
    send(parsed.data);
  }
  return (
    <RosterDialog title={`Set a norm for ${scope.name}`} confirmLabel="Save the norm" mutation={set} refusalText={workforceRefusalText} onSubmit={submit} onRetry={() => set.variables && send(set.variables.body)} onClose={onClose}>
      <NativeSelect label="Shift" withAsterisk disabled={set.isPending} value={shift} data={shifts.map((s) => ({ value: s, label: shiftWords(s) }))} onChange={(e) => setShift(e.currentTarget.value)} />
      <TextInput label="Patients per staff" description="Leave empty to use the least staff only" inputMode="numeric" autoComplete="off" disabled={set.isPending} value={ratio} error={errors.patientsPerStaff} onChange={(e) => setRatio(e.currentTarget.value)} />
      <TextInput label="Least staff" withAsterisk inputMode="numeric" autoComplete="off" disabled={set.isPending} value={least} error={errors.minimumStaff ?? errors.shift} onChange={(e) => setLeast(e.currentTarget.value)} />
      <TextInput type="date" label="Applies from" withAsterisk disabled={set.isPending} value={validFrom} error={errors.validFrom} onChange={(e) => setValidFrom(e.currentTarget.value)} />
    </RosterDialog>
  );
}

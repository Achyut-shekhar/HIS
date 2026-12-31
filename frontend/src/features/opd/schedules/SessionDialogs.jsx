// The coordinator's schedule changes, each a dialog:
// - Add a session: a weekly session of one doctor (weekday, times, slot length,
//   patients per slot, first day).
// - End a session: the last day it applies. The impact is asked first
//   (POST /opd/schedules/impact) and shown as "N booked appointments will
//   need rebooking" before anything is sent.
// - Add unavailability: a whole day or part of one, with the same impact step.
// Adding a session or unavailability carries one Idempotency-Key per dialog
// (new again when the user goes back to change the form).
import { useRef, useState } from "react";
import { Alert, Button, Checkbox, Group, Modal, NativeSelect, Stack, Text, TextInput } from "@mantine/core";
import { PROBLEM } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { formatDay } from "../../../shared/when.js";
import { useDepartmentOptions, useOpdDepartments } from "../opd.queries.js";
import { checkEnd, checkSession, checkUnavailable, EMPTY_SESSION, EMPTY_UNAVAILABLE, impactOfUnavailable, serverFormErrors } from "./schedule-form.js";
import { useAddSession, useAddUnavailable, useEndSession, useScheduleImpact } from "./schedules.queries.js";
import { impactWords, scheduleRefusalText, weekdayWords } from "./words.js";

const choose = (label) => [{ value: "", label }];

/** Department then doctor of that department (the eligible doctors). */
function DoctorFields({ values, setValues, errors, disabled, onChange }) {
  const departments = useOpdDepartments();
  const options = useDepartmentOptions(values.departmentId || null);
  return (
    <>
      <NativeSelect
        label="Department"
        name="departmentId"
        withAsterisk
        data={[...choose("Choose a department"), ...(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))]}
        value={values.departmentId}
        error={errors.departmentId ?? (departments.error ? scheduleRefusalText(departments.error) : undefined)}
        disabled={disabled}
        onChange={(e) => {
          const { value } = e.currentTarget;
          onChange?.();
          setValues((v) => ({ ...v, departmentId: value, doctorStaffId: "" }));
        }}
      />
      <NativeSelect
        label="Doctor"
        name="doctorStaffId"
        withAsterisk
        data={[...choose("Choose a doctor"), ...(options.data?.doctors ?? []).map((d) => ({ value: d.staffId, label: d.fullName }))]}
        value={values.doctorStaffId}
        error={errors.doctorStaffId ?? (options.error ? scheduleRefusalText(options.error) : undefined)}
        disabled={disabled || !values.departmentId}
        onChange={(e) => {
          const { value } = e.currentTarget;
          onChange?.();
          setValues((v) => ({ ...v, doctorStaffId: value }));
        }}
      />
    </>
  );
}

const field = (setValues, name) => (e) => {
  const { value } = e.currentTarget;
  setValues((v) => ({ ...v, [name]: value }));
};

export function AddSessionDialog({ onClose }) {
  const add = useAddSession();
  const key = useRef(newAttemptKey());
  const [values, setValues] = useState(EMPTY_SESSION);
  const [errors, setErrors] = useState({});
  const serverErrors = add.error?.code === PROBLEM.VALIDATION_FAILED ? serverFormErrors(add.error.errors) : {};
  const shown = { ...serverErrors, ...errors };

  function submit() {
    if (add.isPending) return;
    const result = checkSession(values);
    setErrors(result.errors ?? {});
    if (!result.body) return;
    add.mutate({ body: result.body, idempotencyKey: key.current }, { onSuccess: onClose });
  }
  const edit = (name) => (e) => {
    key.current = newAttemptKey();
    field(setValues, name)(e);
  };

  return (
    <Modal opened onClose={onClose} title="Add a session" closeOnClickOutside={false}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <DoctorFields values={values} setValues={setValues} errors={shown} disabled={add.isPending} onChange={() => { key.current = newAttemptKey(); }} />
          <NativeSelect
            label="Weekday"
            name="weekday"
            withAsterisk
            data={[...choose("Choose a weekday"), ...[1, 2, 3, 4, 5, 6, 7].map((n) => ({ value: String(n), label: weekdayWords(n) }))]}
            value={values.weekday}
            error={shown.weekday}
            disabled={add.isPending}
            onChange={edit("weekday")}
          />
          <Group grow align="flex-start">
            <TextInput type="time" label="Starts" name="start" withAsterisk value={values.start} error={shown.start} disabled={add.isPending} onChange={edit("start")} />
            <TextInput type="time" label="Ends" name="end" withAsterisk value={values.end} error={shown.end} disabled={add.isPending} onChange={edit("end")} />
          </Group>
          <Group grow align="flex-start">
            <TextInput
              label="Slot length (minutes)"
              name="slotMinutes"
              withAsterisk
              inputMode="numeric"
              value={values.slotMinutes}
              error={shown.slotMinutes}
              disabled={add.isPending}
              onChange={edit("slotMinutes")}
            />
            <TextInput
              label="Patients per slot"
              name="perSlot"
              withAsterisk
              inputMode="numeric"
              value={values.perSlot}
              error={shown.perSlot}
              disabled={add.isPending}
              onChange={edit("perSlot")}
            />
          </Group>
          <TextInput type="date" label="First day" name="validFrom" withAsterisk value={values.validFrom} error={shown.validFrom} disabled={add.isPending} onChange={edit("validFrom")} />
          {add.error && add.error.code !== PROBLEM.VALIDATION_FAILED && (
            <Alert color="red" role="alert">
              {scheduleRefusalText(add.error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="subtle" color="gray" disabled={add.isPending} onClick={onClose}>
              Close
            </Button>
            <Button type="submit" loading={add.isPending}>
              Add session
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

/** The impact line, then the confirm step shared by End session and Add unavailability. */
function ImpactStep({ affected, confirmLabel, pending, error, onBack, onConfirm }) {
  return (
    <Stack>
      <Alert color={affected > 0 ? "orange" : "blue"} title="Before you go on" role="status">
        {impactWords(affected)}
        {affected > 0 && " They stay booked; the front office finds them under To rebook and phones each patient."}
      </Alert>
      {error && (
        <Alert color="red" role="alert">
          {scheduleRefusalText(error)}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button variant="subtle" color="gray" disabled={pending} onClick={onBack}>
          Back
        </Button>
        <Button loading={pending} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </Group>
    </Stack>
  );
}

export function EndSessionDialog({ session, onClose }) {
  const end = useEndSession(session.id);
  const impact = useScheduleImpact();
  const [lastDate, setLastDate] = useState("");
  const [errors, setErrors] = useState({});
  const [checked, setChecked] = useState(null); // { body, affected }
  const serverErrors = end.error?.code === PROBLEM.VALIDATION_FAILED ? serverFormErrors(end.error.errors) : {};
  const shown = { ...serverErrors, ...errors };

  function check() {
    if (impact.isPending) return;
    const result = checkEnd({ lastDate, version: session.version, sessionId: session.id });
    setErrors(result.errors ?? {});
    if (!result.body) return;
    impact.mutate(result.impact, { onSuccess: (a) => setChecked({ body: result.body, affected: a.affected }) });
  }

  return (
    <Modal opened onClose={onClose} title="End session" closeOnClickOutside={false}>
      <Stack>
        <Text size="sm">
          {session.doctor.fullName}, {weekdayWords(session.weekday)} {session.start} to {session.end} ({session.department.name}).
        </Text>
        {checked ? (
          <ImpactStep
            affected={checked.affected}
            confirmLabel="End session"
            pending={end.isPending}
            error={end.error?.code === PROBLEM.VALIDATION_FAILED ? null : end.error}
            onBack={() => {
              end.reset();
              setChecked(null);
            }}
            onConfirm={() => end.mutate(checked.body, { onSuccess: onClose })}
          />
        ) : (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              check();
            }}
          >
            <Stack>
              <TextInput
                type="date"
                label="Last day of the session"
                description="The session still runs on this day and stops after it."
                name="lastDate"
                withAsterisk
                value={lastDate}
                error={shown.lastDate}
                onChange={(e) => setLastDate(e.currentTarget.value)}
              />
              {impact.error && (
                <Alert color="red" role="alert">
                  {scheduleRefusalText(impact.error)}
                </Alert>
              )}
              <Group justify="flex-end">
                <Button variant="subtle" color="gray" onClick={onClose}>
                  Close
                </Button>
                <Button type="submit" loading={impact.isPending}>
                  Check and continue
                </Button>
              </Group>
            </Stack>
          </form>
        )}
      </Stack>
    </Modal>
  );
}

export function AddUnavailableDialog({ onClose }) {
  const add = useAddUnavailable();
  const impact = useScheduleImpact();
  const key = useRef(newAttemptKey());
  const [values, setValues] = useState(EMPTY_UNAVAILABLE);
  const [errors, setErrors] = useState({});
  const [checked, setChecked] = useState(null); // { body, affected }
  const serverErrors = add.error?.code === PROBLEM.VALIDATION_FAILED ? serverFormErrors(add.error.errors) : {};
  const shown = { ...serverErrors, ...errors };

  function check() {
    if (impact.isPending) return;
    const result = checkUnavailable(values);
    setErrors(result.errors ?? {});
    if (!result.body) return;
    impact.mutate(impactOfUnavailable(result.body), { onSuccess: (a) => setChecked({ body: result.body, affected: a.affected }) });
  }

  return (
    <Modal opened onClose={onClose} title="Add unavailability" closeOnClickOutside={false}>
      {checked ? (
        <Stack>
          <Text size="sm">
            {formatDay(checked.body.date)}: {checked.body.from ? `${checked.body.from} to ${checked.body.to}` : "the whole day"}. {checked.body.reason}
          </Text>
          <ImpactStep
            affected={checked.affected}
            confirmLabel="Add unavailability"
            pending={add.isPending}
            error={add.error?.code === PROBLEM.VALIDATION_FAILED ? null : add.error}
            onBack={() => {
              add.reset();
              key.current = newAttemptKey();
              setChecked(null);
            }}
            onConfirm={() => add.mutate({ body: checked.body, idempotencyKey: key.current }, { onSuccess: onClose })}
          />
        </Stack>
      ) : (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            check();
          }}
        >
          <Stack>
            <DoctorFields values={values} setValues={setValues} errors={shown} disabled={impact.isPending} />
            <TextInput type="date" label="Date" name="date" withAsterisk value={values.date} error={shown.date} onChange={field(setValues, "date")} />
            <Checkbox
              label="Whole day"
              name="wholeDay"
              checked={values.wholeDay}
              onChange={(e) => {
                const { checked: on } = e.currentTarget;
                setValues((v) => ({ ...v, wholeDay: on }));
              }}
            />
            {!values.wholeDay && (
              <Group grow align="flex-start">
                <TextInput type="time" label="From" name="from" withAsterisk value={values.from} error={shown.from} onChange={field(setValues, "from")} />
                <TextInput type="time" label="To" name="to" withAsterisk value={values.to} error={shown.to} onChange={field(setValues, "to")} />
              </Group>
            )}
            <TextInput label="Reason" description="3 to 200 characters" name="reason" withAsterisk maxLength={200} value={values.reason} error={shown.reason} onChange={field(setValues, "reason")} />
            {impact.error && (
              <Alert color="red" role="alert">
                {scheduleRefusalText(impact.error)}
              </Alert>
            )}
            <Group justify="flex-end">
              <Button variant="subtle" color="gray" onClick={onClose}>
                Close
              </Button>
              <Button type="submit" loading={impact.isPending}>
                Check and continue
              </Button>
            </Group>
          </Stack>
        </form>
      )}
    </Modal>
  );
}

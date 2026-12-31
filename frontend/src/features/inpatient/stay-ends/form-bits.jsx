// Small pieces the stay-end dialogs share: a modal shell, the fields (text, area, choice, tick, date and time, staff), the answers of a
// refused schema as { field: message }, and the clinical-time check against the server clock and the ward arrival (clinicalTimeProblem).
// Times typed are hospital time (Asia/Kolkata), sent as instants with their offset (../times.js). Nothing here prices anything.
import { useState } from "react";
import { Alert, Button, Checkbox, Group, Modal, NativeSelect, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import { STAY_END_TIME_PROBLEM_TEXT, clinicalTimeProblem } from "@his/shared/contracts/stay-ends";
import { fieldErrors } from "../../../shared/errors.js";
import { hospitalLocalNow, localToInstant } from "../times.js";
import { useStayEndStaff } from "./stay-ends.queries.js";
import { stayEndRefusalText } from "./words.js";

export { hospitalLocalNow, localToInstant };

/** The messages of a refused schema, the first message of each field (the key is the first path part). */
export const issuesOf = (error) => Object.fromEntries(error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]).reverse());

/** The words for a time problem of a typed hospital-local value, or undefined. `wardArrivedAt` may be null. */
export function timeError(local, wardArrivedAt) {
  const at = localToInstant(local);
  const problem = clinicalTimeProblem(at === "" ? "x" : at, { wardArrivedAt: wardArrivedAt ?? null, now: new Date() });
  return problem ? STAY_END_TIME_PROBLEM_TEXT[problem] : undefined;
}

/** Form state with its field helpers: const x = useFields(initial, errors, disabled); x.text("name", "Label", {...}). */
export function useFields(initial, errors = {}, disabled = false) {
  const [f, setF] = useState(initial);
  const set = (patch) => setF((s) => ({ ...s, ...patch }));
  const common = (k, label, o) => ({ label, name: k, value: f[k] ?? "", error: o.errorOverride ?? errors[k], disabled, withAsterisk: o.required === true, description: o.hint });
  return {
    f,
    set,
    text: (k, label, o = {}) => <TextInput {...common(k, label, o)} autoComplete="off" maxLength={o.max} onChange={(e) => set({ [k]: e.currentTarget.value })} />,
    area: (k, label, o = {}) => <Textarea {...common(k, label, o)} maxLength={o.max} autosize minRows={o.rows ?? 2} onChange={(e) => set({ [k]: e.currentTarget.value })} />,
    when: (k, label, o = {}) => <TextInput {...common(k, label, o)} type="datetime-local" onChange={(e) => set({ [k]: e.currentTarget.value })} />,
    day: (k, label, o = {}) => <TextInput {...common(k, label, o)} type="date" onChange={(e) => set({ [k]: e.currentTarget.value })} />,
    select: (k, label, data, o = {}) => (
      <NativeSelect {...common(k, label, o)} data={[{ value: "", label: "Choose" }, ...data]} onChange={(e) => set({ [k]: e.currentTarget.value })} />
    ),
    check: (k, label, o = {}) => (
      <Checkbox label={label} name={k} checked={f[k] === true} disabled={disabled} error={errors[k]} description={o.hint} onChange={(e) => set({ [k]: e.currentTarget.checked })} />
    ),
    /** A member of staff (the witness, who counselled, who told the relatives). */
    staff: (k, label, o = {}) => <StaffSelect {...common(k, label, o)} onChange={(e) => set({ [k]: e.currentTarget.value })} />,
  };
}

function StaffSelect(props) {
  const query = useStayEndStaff();
  const staff = query.data?.staff ?? [];
  return (
    <NativeSelect
      {...props}
      data={[{ value: "", label: query.isPending ? "Loading staff" : "Choose" }, ...staff.map((s) => ({ value: s.staffId, label: s.fullName }))]}
      error={props.error ?? (query.error ? "The staff list could not be read. Close this and try again." : undefined)}
    />
  );
}

/** The dialog every record and step uses: a title, the fields, the refusal in words and the buttons. */
export function RecordModal({ title, onClose, onSubmit, pending, error, submitLabel, size = "lg", intro = null, children }) {
  return (
    <Modal opened centered size={size} onClose={() => !pending && onClose()} title={<Title order={4} component="span">{title}</Title>}>
      <form
        noValidate
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          if (!pending) onSubmit();
        }}
      >
        <Stack>
          {intro && <Text size="sm">{intro}</Text>}
          {children}
          {error && (
            <Alert color="red" role="alert">
              {stayEndRefusalText(error)}
            </Alert>
          )}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" loading={pending}>
              {submitLabel ?? title}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

/** Server field errors of a 422 merged under the client ones. */
export const shownErrors = (mutation, client) => ({ ...(mutation.error?.code === "validation_failed" ? fieldErrors(mutation.error) : {}), ...client });

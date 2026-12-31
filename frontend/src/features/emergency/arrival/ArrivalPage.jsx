// New arrival (/ed/arrival, the emergency desk): one short form to register an emergency patient in seconds.
//
// - Known patient: search as at the front office (UHID, mobile, or name and age), choose the patient, and an emergency
//   visit starts for them. A patient who already has an open emergency case is refused, with a link to that case.
// - New patient: name, age (or birth date), sex, mobile (optional).
// - Unknown patient: only the sex (or Unknown) and the estimated age; the server builds the name ("Unknown male, about 35").
// - For all: how the patient arrived, who brought them (optional), the chief complaint (optional), and Cash or a panel.
// Register shows the visit number at once. No price is shown or sent: the consultation is charged and paid later, never
// before care. One Idempotency-Key per attempt: Retry after a lost answer never registers twice.
import { useEffect, useRef, useState } from "react";
import { Alert, Anchor, Button, Card, Group, NativeSelect, Radio, SegmentedControl, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { Link } from "react-router";
import { RETRYABLE, PROBLEM } from "@his/shared/problems";
import { hospitalDate } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { AgeOrDobInput, PatientPicker } from "../../patients/index.js";
import { useEdOptions, useRegisterCase } from "../emergency.queries.js";
import { ARRIVAL_MODE_OPTIONS, edRefusalText } from "../words.js";
import { ARRIVAL_KINDS, checkArrival, EMPTY_ARRIVAL, firstArrivalError, serverArrivalErrors } from "./arrival-form.js";

const CHOOSE = [{ value: "", label: "Choose one" }];
const FOCUS_NAME = Object.freeze({ patient: "patient", unknownSex: "unknownSex" });

export function ArrivalPage() {
  const today = hospitalDate();
  const register = useRegisterCase();
  const keyRef = useRef(newAttemptKey());
  const formRef = useRef(null);
  const [values, setValues] = useState({ ...EMPTY_ARRIVAL });
  const [errors, setErrors] = useState({});
  const [done, setDone] = useState(null);
  const [pickerKey, setPickerKey] = useState(0);

  // The active panels come from GET /ed/options (the emergency desk holds no OPD lookup permission).
  const options = useEdOptions({ enabled: values.payerKind === "PANEL" });
  const panels = options.data?.panels ?? [];

  useEffect(() => {
    if (values.payerKind === "PANEL" && panels.length === 1 && values.priceListId === "") setValues((v) => ({ ...v, priceListId: panels[0].id }));
  }, [values.payerKind, panels, values.priceListId]);

  const set = (patch) => {
    setValues((v) => ({ ...v, ...patch }));
    setErrors({});
    keyRef.current = newAttemptKey(); // a different form is a different attempt
    register.reset();
  };

  function submit() {
    if (register.isPending) return;
    const { body, errors: found } = checkArrival(values, today);
    setErrors(found ?? {});
    if (!body) {
      const first = firstArrivalError(found);
      const target = first ? formRef.current?.querySelector(`[name="${FOCUS_NAME[first] ?? first}"]`) : null;
      target?.focus();
      return;
    }
    send(body);
  }

  function send(body) {
    register.mutate(
      { body, idempotencyKey: keyRef.current },
      {
        onSuccess: (answer) => {
          keyRef.current = newAttemptKey();
          setDone(answer.case);
        },
      },
    );
  }

  function another() {
    setDone(null);
    setValues({ ...EMPTY_ARRIVAL });
    setErrors({});
    setPickerKey((k) => k + 1);
    register.reset();
  }

  if (done) {
    return (
      <Stack maw={720}>
        <PageHeader title="New arrival" parents={[{ label: "Emergency board", to: "/ed/board" }]} />
        <Alert color="green" role="status" title="Registered">
          <Stack gap="xs">
            <Text>
              {done.patient.fullName}, UHID <Text span ff="monospace">{formatUhid(done.patient.uhid)}</Text>
            </Text>
            <Text fw={700} size="lg">
              Visit number <Text span ff="monospace" inherit>{done.visitNo}</Text>
            </Text>
            <Text size="sm">The consultation is charged and is paid at the cashier later: care is never held for payment.</Text>
            <Group>
              <Button component={Link} to={`/ed/cases/${done.encounterId}`}>
                Open the case
              </Button>
              <Button variant="default" onClick={another}>
                Register another arrival
              </Button>
            </Group>
          </Stack>
        </Alert>
      </Stack>
    );
  }

  const err = register.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const serverFields = err?.code === PROBLEM.VALIDATION_FAILED ? serverArrivalErrors(err.errors, values.kind) : { errors: {}, other: [] };
  const fieldError = (f) => errors[f] ?? serverFields.errors[f];
  const refusal = err && !uncertain && !(err.code === PROBLEM.VALIDATION_FAILED && Object.keys(serverFields.errors).length > 0) ? err : null;
  const openCaseId = err?.code === PROBLEM.ED_CASE_OPEN_EXISTS ? err.problem?.encounterId : null;

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Stack maw={720}>
        <PageHeader title="New arrival" parents={[{ label: "Emergency board", to: "/ed/board" }]}>
          <Text size="sm" c="dimmed">
            Register the patient first; everything else can be filled in at triage.
          </Text>
        </PageHeader>
        <SegmentedControl
          aria-label="Kind of patient"
          fullWidth
          value={values.kind}
          data={ARRIVAL_KINDS.map((k) => ({ value: k.value, label: k.label }))}
          disabled={register.isPending}
          onChange={(kind) => set({ kind })}
        />
        <Card withBorder>
          <Stack>
            {values.kind === "EXISTING" && (
              <Stack gap="xs" role="group" aria-label="Known patient">
                {values.patient ? (
                  <Group justify="space-between">
                    <div>
                      <Text fw={700}>{values.patient.fullName}</Text>
                      <Text size="sm" c="dimmed" ff="monospace">
                        {formatUhid(values.patient.uhid)}
                      </Text>
                    </div>
                    <Button variant="subtle" onClick={() => set({ patient: null })}>
                      Choose another patient
                    </Button>
                  </Group>
                ) : (
                  <PatientPicker key={pickerKey} autoFocus label="Search for the patient" onPick={(p) => set({ patient: p })} />
                )}
                {fieldError("patient") && (
                  <Text size="sm" c="red" role="alert" data-field-error>
                    {fieldError("patient")}
                  </Text>
                )}
              </Stack>
            )}

            {values.kind === "NEW" && (
              <Stack gap="sm" role="group" aria-label="New patient">
                <TextInput label="Full name" name="fullName" withAsterisk autoFocus autoComplete="off" spellCheck={false} value={values.fullName} error={fieldError("fullName")} onChange={(e) => set({ fullName: e.currentTarget.value })} />
                <Radio.Group label="Sex" name="sex" withAsterisk value={values.sex} error={fieldError("sex")} onChange={(sex) => set({ sex })}>
                  <Group mt={4}>
                    <Radio value="FEMALE" label="Female" />
                    <Radio value="MALE" label="Male" />
                    <Radio value="OTHER" label="Other" />
                  </Group>
                </Radio.Group>
                <AgeOrDobInput value={values.birthText} today={today} error={fieldError("birthText")} onChange={(birthText) => set({ birthText })} onBlur={() => {}} />
                <TextInput label="Mobile (optional)" name="mobile" inputMode="tel" autoComplete="off" value={values.mobile} error={fieldError("mobile")} onChange={(e) => set({ mobile: e.currentTarget.value })} />
              </Stack>
            )}

            {values.kind === "UNKNOWN" && (
              <Stack gap="sm" role="group" aria-label="Unknown patient">
                <Text size="sm" c="dimmed">
                  Only the sex and an estimated age are asked. The record is named, for example, &quot;Unknown male, about 35&quot;.
                </Text>
                <Radio.Group label="Sex" name="unknownSex" withAsterisk value={values.unknownSex} error={fieldError("unknownSex")} onChange={(unknownSex) => set({ unknownSex })}>
                  <Group mt={4}>
                    <Radio value="MALE" label="Male" />
                    <Radio value="FEMALE" label="Female" />
                    <Radio value="UNKNOWN" label="Unknown" />
                  </Group>
                </Radio.Group>
                <TextInput
                  label="Estimated age (years)"
                  name="unknownAge"
                  withAsterisk
                  inputMode="numeric"
                  autoComplete="off"
                  value={values.unknownAge}
                  error={fieldError("unknownAge")}
                  onChange={(e) => set({ unknownAge: e.currentTarget.value })}
                />
              </Stack>
            )}
          </Stack>
        </Card>

        <Card withBorder>
          <Stack>
            <NativeSelect
              label="How did the patient arrive?"
              name="arrivalMode"
              withAsterisk
              data={[...CHOOSE, ...ARRIVAL_MODE_OPTIONS]}
              value={values.arrivalMode}
              error={fieldError("arrivalMode")}
              onChange={(e) => set({ arrivalMode: e.currentTarget.value })}
            />
            <Textarea label="Chief complaint (optional)" name="chiefComplaint" minRows={2} autosize maxLength={500} value={values.chiefComplaint} error={fieldError("chiefComplaint")} onChange={(e) => set({ chiefComplaint: e.currentTarget.value })} />
            <Stack gap="xs" role="group" aria-label="Brought by">
              <Text size="sm" fw={500}>
                Brought by (optional)
              </Text>
              <Group grow align="flex-start">
                <TextInput label="Name" name="broughtByName" autoComplete="off" value={values.broughtByName} error={fieldError("broughtByName")} onChange={(e) => set({ broughtByName: e.currentTarget.value })} />
                <TextInput label="Phone" name="broughtByPhone" inputMode="tel" autoComplete="off" value={values.broughtByPhone} error={fieldError("broughtByPhone")} onChange={(e) => set({ broughtByPhone: e.currentTarget.value })} />
                <TextInput label="Relation" name="broughtByRelation" autoComplete="off" maxLength={40} value={values.broughtByRelation} error={fieldError("broughtByRelation")} onChange={(e) => set({ broughtByRelation: e.currentTarget.value })} />
              </Group>
            </Stack>
            <Radio.Group label="Payment" name="payerKind" value={values.payerKind} onChange={(payerKind) => set({ payerKind, priceListId: "", reference: "" })}>
              <Group mt={4}>
                <Radio value="CASH" label="Cash" />
                <Radio value="PANEL" label="Panel" />
              </Group>
            </Radio.Group>
            {values.payerKind === "PANEL" && (
              <Stack gap="xs">
                {options.data && panels.length === 0 && (
                  <Alert color="yellow" role="status">
                    No panel is active. Choose Cash, or ask billing.
                  </Alert>
                )}
                <NativeSelect
                  label="Panel name"
                  name="priceListId"
                  withAsterisk
                  data={[...CHOOSE, ...panels.map((p) => ({ value: p.id, label: p.name }))]}
                  value={values.priceListId}
                  error={fieldError("priceListId")}
                  disabled={!options.data || panels.length === 0}
                  onChange={(e) => set({ priceListId: e.currentTarget.value })}
                />
                <TextInput label="Panel reference" name="reference" description="The policy or authorisation number" autoComplete="off" value={values.reference} error={fieldError("reference")} onChange={(e) => set({ reference: e.currentTarget.value })} />
              </Stack>
            )}
            <Text size="xs" c="dimmed">
              The emergency consultation is charged automatically and paid at the cashier later. Nothing is asked for here, and nothing is held for payment.
            </Text>
          </Stack>
        </Card>

        {err && uncertain && (
          <Alert color="orange" title="Not sure this was registered" role="alert">
            <Group>
              <Text size="sm">The answer did not arrive. Retry will not register the patient twice.</Text>
              <Button size="xs" onClick={() => register.variables && send(register.variables.body)}>
                Retry
              </Button>
            </Group>
          </Alert>
        )}
        {refusal && (
          <Alert color="red" role="alert">
            {edRefusalText(refusal)}{" "}
            {openCaseId && (
              <Anchor component={Link} to={`/ed/cases/${openCaseId}`}>
                Open the case
              </Anchor>
            )}
          </Alert>
        )}
        {serverFields.other.length > 0 && (
          <Alert color="red" role="alert">
            {serverFields.other[0]}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button component={Link} to="/ed/board" variant="subtle" color="gray">
            Back to the board
          </Button>
          <Button type="submit" loading={register.isPending}>
            Register arrival
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

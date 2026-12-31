// The Outcome panel of the consultation page (slice 7, workflows step 9): the
// visit's own doctor records how the visit ends: No follow-up needed, a
// Follow-up date, a Referral to another department, or an Admission request.
// Finishing the visit needs it. It can be changed until the visit is finished;
// changing it away from a referral or an admission cancels what it started
// (the panel says so).
//
// - Save outcome sends the outcome's version (0 when none is saved yet); a
//   stale one is a 409, the outcome is read again and the doctor's typed
//   choices stay.
// - Departments and doctors come from the same lists New OPD visit uses.
// - The admission's provisional diagnosis defaults to the note's principal
//   diagnosis; the doctor may search another ICD-10 code or type free text.
// - A visit that is not the doctor's, or is finished, shows the outcome in
//   words only.
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Badge, Button, Card, Group, Loader, NativeSelect, Radio, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { formatInstant } from "../../../shared/when.js";
import { useDepartmentOptions, useOpdDepartments } from "../opd.queries.js";
import { useDiagnosisSearch } from "../consultation/consultation.queries.js";
import { OutcomeSummary } from "./OutcomeSummary.jsx";
import {
  checkOutcomeForm,
  EMPTY_OUTCOME_FORM,
  formFromOutcome,
  outcomeDirty,
  principalDiagnosis,
  serverOutcomeErrors,
  withDepartment,
  withKind,
} from "./outcome-form.js";
import { DIAGNOSIS_TEXT_MAX, OUTCOME_CHOICES, OUTCOME_KINDS, OUTCOME_NOTE_MAX, REASON_MAX, URGENCY_WORDS, WARD_TYPE_WORDS, outcomeRefusalText } from "./outcome-words.js";
import { useSaveOutcome, useVisitOutcome } from "./outcome.queries.js";

const choose = (label) => [{ value: "", label }];

export function DiagnosisField({ form, onPick, onText, error, disabled }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const search = useDiagnosisSearch();

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      return;
    }
    const timer = setTimeout(() => {
      search.mutate(trimmed, { onSuccess: (codes) => setResults(Array.isArray(codes) ? codes : (codes?.codes ?? [])) });
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <Stack gap="xs" role="group" aria-label="Provisional diagnosis">
      <Text size="sm" fw={500}>
        Provisional diagnosis
      </Text>
      {form.diagnosisCode ? (
        <Group gap="xs">
          <Badge variant="light" size="lg" tt="none">
            {form.diagnosisCode}
            {form.diagnosisTitle ? ` ${form.diagnosisTitle}` : ""}
          </Badge>
          <Button size="xs" variant="subtle" color="gray" disabled={disabled} onClick={() => onPick(null)}>
            Remove
          </Button>
        </Group>
      ) : (
        <>
          <TextInput
            label="Search ICD-10 diagnoses"
            placeholder="Type a code or diagnosis (for example J06 or fever)"
            autoComplete="off"
            value={query}
            disabled={disabled}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
          {search.isPending && (
            <Group gap="xs">
              <Loader size="xs" />
              <Text size="xs" c="dimmed">
                Searching ICD-10 list...
              </Text>
            </Group>
          )}
          {results.length > 0 && (
            <Stack gap={4} role="list" aria-label="Diagnosis search results">
              {results.map((item) => (
                <Group key={item.code} justify="space-between" wrap="nowrap" role="listitem">
                  <Text size="sm">
                    <strong>{item.code}</strong> {item.title}
                  </Text>
                  <Button
                    size="xs"
                    variant="light"
                    disabled={disabled}
                    onClick={() => {
                      onPick(item);
                      setQuery("");
                      setResults([]);
                    }}
                  >
                    Use
                  </Button>
                </Group>
              ))}
            </Stack>
          )}
          <TextInput
            label="Or type the diagnosis"
            description="Free text, when the code is not known yet"
            autoComplete="off"
            maxLength={DIAGNOSIS_TEXT_MAX}
            value={form.diagnosisText}
            disabled={disabled}
            onChange={(e) => onText(e.currentTarget.value)}
          />
        </>
      )}
      {error && (
        <Text size="sm" c="red" role="alert">
          {error}
        </Text>
      )}
    </Stack>
  );
}

/**
 * visit: the visit view. canEdit: the signed-in doctor's own visit, with the
 * patient in consultation. note: the visit's note (its principal diagnosis
 * is offered for an admission).
 */
export function OutcomePanel({ visit, canEdit, note }) {
  const outcomeQuery = useVisitOutcome(visit.id);
  const save = useSaveOutcome(visit.id);
  const outcome = outcomeQuery.data?.outcome ?? null;
  const loaded = outcomeQuery.isSuccess;
  const [form, setForm] = useState({ ...EMPTY_OUTCOME_FORM });
  const [errors, setErrors] = useState({});
  const [savedNotice, setSavedNotice] = useState(false);
  const syncedRef = useRef(false);

  // The saved outcome fills the form once, when it is first read (and after a save).
  useEffect(() => {
    if (loaded && !syncedRef.current) {
      syncedRef.current = true;
      setForm(formFromOutcome(outcome));
    }
  }, [loaded, outcome]);

  const needsDepartments = canEdit && (form.kind === OUTCOME_KINDS.REFERRAL || form.kind === OUTCOME_KINDS.ADMISSION);
  const departments = useOpdDepartments({ enabled: needsDepartments });
  const options = useDepartmentOptions(needsDepartments && form.departmentId ? form.departmentId : null);
  const doctors = options.data?.doctors ?? [];
  const principal = useMemo(() => principalDiagnosis(note), [note]);

  const set = (patch) => {
    setSavedNotice(false);
    setForm((f) => ({ ...f, ...patch }));
    setErrors({});
  };

  function chooseKind(kind) {
    setSavedNotice(false);
    setErrors({});
    save.reset();
    setForm((f) => {
      const next = withKind(f, kind);
      if (kind === OUTCOME_KINDS.ADMISSION && !next.diagnosisCode && !next.diagnosisText && principal) {
        return { ...next, diagnosisCode: principal.code, diagnosisTitle: principal.title };
      }
      return next;
    });
  }

  function submit() {
    if (save.isPending) return;
    const { body, errors: found } = checkOutcomeForm(form, {
      version: outcome?.version ?? 0,
      serviceDate: visit.serviceDate,
      visitDepartmentId: visit.department.id,
    });
    setErrors(found ?? {});
    if (!body) return;
    save.mutate(
      { body },
      {
        onSuccess: (answer) => {
          setForm(formFromOutcome(answer?.outcome ?? null));
          setSavedNotice(true);
        },
        onError: (err) => {
          if (err.code === PROBLEM.CONFLICT || err.code === PROBLEM.INVALID_STATE) outcomeQuery.refetch();
        },
      },
    );
  }

  const serverErrors = save.error?.code === PROBLEM.VALIDATION_FAILED ? serverOutcomeErrors(save.error.errors) : {};
  const fieldError = (f) => errors[f] ?? serverErrors[f];
  const dirty = outcomeDirty(form, outcome);
  const refusal = save.isError && !(save.error.code === PROBLEM.VALIDATION_FAILED && Object.keys(serverErrors).length > 0) ? outcomeRefusalText(save.error) : null;
  const wasCancelling =
    outcome && (outcome.kind === OUTCOME_KINDS.REFERRAL || outcome.kind === OUTCOME_KINDS.ADMISSION) && form.kind && form.kind !== outcome.kind;
  const pending = save.isPending;

  if (outcomeQuery.isLoading) {
    return (
      <Card withBorder aria-label="Outcome">
        <Group gap="sm">
          <Loader size="sm" />
          <Text size="sm" c="dimmed">
            Reading the outcome...
          </Text>
        </Group>
      </Card>
    );
  }

  if (outcomeQuery.isError) {
    return (
      <Card withBorder aria-label="Outcome">
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(outcomeQuery.error).message}</Text>
            <Button size="xs" onClick={() => outcomeQuery.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      </Card>
    );
  }

  if (!canEdit) {
    return (
      <Card withBorder aria-label="Outcome">
        <Stack gap="xs">
          <Title order={4} component="h3">
            Outcome
          </Title>
          <OutcomeSummary outcome={outcome} />
        </Stack>
      </Card>
    );
  }

  const departmentData = [...choose("Choose one"), ...(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))];
  const referralDoctorData = [...choose("Any doctor of the department"), ...doctors.map((d) => ({ value: d.staffId, label: d.fullName }))];
  const consultantData = [...choose(form.departmentId ? "Choose one" : "Choose the department first"), ...doctors.map((d) => ({ value: d.staffId, label: d.fullName }))];

  return (
    <Card withBorder aria-label="Outcome">
      <Stack gap="md">
        <Group justify="space-between" wrap="wrap">
          <Title order={4} component="h3">
            Outcome
          </Title>
          <Group gap="xs">
            {outcome && !dirty && (
              <Badge color="blue" variant="light">
                Outcome saved
              </Badge>
            )}
            {savedNotice && !dirty && (
              <Text size="xs" c="teal.9" role="status">
                Saved{outcome?.decidedAt ? ` · ${formatInstant(outcome.decidedAt)}` : ""}
              </Text>
            )}
          </Group>
        </Group>
        <Text size="sm" c="dimmed">
          How does this visit end? The visit cannot be finished until an outcome is saved.
        </Text>

        <Radio.Group label="Outcome of the visit" name="outcomeKind" value={form.kind} error={fieldError("kind")} onChange={chooseKind}>
          <Stack gap={6} mt={4}>
            {OUTCOME_CHOICES.map((c) => (
              <Radio key={c.value} value={c.value} label={c.label} disabled={pending} />
            ))}
          </Stack>
        </Radio.Group>

        {form.kind === OUTCOME_KINDS.FOLLOW_UP && (
          <TextInput
            type="date"
            label="Follow-up date"
            description="After today's visit, at most 365 days ahead"
            name="followUpDate"
            withAsterisk
            value={form.followUpDate}
            error={fieldError("followUpDate")}
            disabled={pending}
            onChange={(e) => set({ followUpDate: e.currentTarget.value })}
          />
        )}

        {(form.kind === OUTCOME_KINDS.REFERRAL || form.kind === OUTCOME_KINDS.ADMISSION) && (
          <Stack gap="sm">
            {departments.error && (
              <Alert color="red" role="alert">
                {describeError(departments.error).message}
              </Alert>
            )}
            <NativeSelect
              label={form.kind === OUTCOME_KINDS.REFERRAL ? "Refer to department" : "Admit under department"}
              name="departmentId"
              withAsterisk
              data={departmentData}
              value={form.departmentId}
              error={fieldError("departmentId")}
              disabled={pending}
              onChange={(e) => {
                const { value } = e.currentTarget;
                setSavedNotice(false);
                setErrors({});
                setForm((f) => withDepartment(f, value));
              }}
            />
            {options.error && form.departmentId && (
              <Alert color="red" role="alert">
                {describeError(options.error).message}
              </Alert>
            )}
          </Stack>
        )}

        {form.kind === OUTCOME_KINDS.REFERRAL && (
          <>
            <NativeSelect
              label="Doctor (optional)"
              name="doctorStaffId"
              data={referralDoctorData}
              value={form.doctorStaffId}
              error={fieldError("doctorStaffId")}
              disabled={pending || !form.departmentId}
              onChange={(e) => set({ doctorStaffId: e.currentTarget.value })}
            />
            <Textarea
              label="Reason for the referral"
              name="reason"
              withAsterisk
              minRows={2}
              autosize
              maxLength={REASON_MAX}
              value={form.reason}
              error={fieldError("reason")}
              disabled={pending}
              onChange={(e) => set({ reason: e.currentTarget.value })}
            />
          </>
        )}

        {form.kind === OUTCOME_KINDS.ADMISSION && (
          <>
            <NativeSelect
              label="Consultant"
              name="consultantStaffId"
              withAsterisk
              data={consultantData}
              value={form.consultantStaffId}
              error={fieldError("consultantStaffId")}
              disabled={pending || !form.departmentId}
              onChange={(e) => set({ consultantStaffId: e.currentTarget.value })}
            />
            <NativeSelect
              label="Ward type"
              name="wardType"
              withAsterisk
              data={[...choose("Choose one"), ...Object.entries(WARD_TYPE_WORDS).map(([value, label]) => ({ value, label }))]}
              value={form.wardType}
              error={fieldError("wardType")}
              disabled={pending}
              onChange={(e) => set({ wardType: e.currentTarget.value })}
            />
            <Radio.Group label="Urgency" name="urgency" withAsterisk value={form.urgency} error={fieldError("urgency")} onChange={(v) => set({ urgency: v })}>
              <Group mt={4}>
                {Object.entries(URGENCY_WORDS).map(([value, label]) => (
                  <Radio key={value} value={value} label={label} disabled={pending} />
                ))}
              </Group>
            </Radio.Group>
            <DiagnosisField
              form={form}
              error={fieldError("diagnosis")}
              disabled={pending}
              onPick={(item) => set(item ? { diagnosisCode: item.code, diagnosisTitle: item.title ?? "", diagnosisText: "" } : { diagnosisCode: "", diagnosisTitle: "" })}
              onText={(text) => set({ diagnosisText: text })}
            />
          </>
        )}

        {form.kind && (
          <Textarea
            label="Note (optional)"
            name="outcomeNote"
            minRows={2}
            autosize
            maxLength={OUTCOME_NOTE_MAX}
            value={form.note}
            error={fieldError("note")}
            disabled={pending}
            onChange={(e) => set({ note: e.currentTarget.value })}
          />
        )}

        {wasCancelling && (
          <Alert color="yellow" role="status">
            {outcome.kind === OUTCOME_KINDS.REFERRAL
              ? "Saving this cancels the referral that was started."
              : "Saving this cancels the admission request that was started."}
          </Alert>
        )}

        {refusal && (
          <Alert color="red" role="alert">
            {refusal}
          </Alert>
        )}

        <Group justify="flex-end">
          <Button loading={pending} disabled={!form.kind || (Boolean(outcome) && !dirty)} onClick={submit}>
            Save outcome
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

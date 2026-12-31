// Propose change (E8): new values for one class from a date (today or later). The medical superintendent approves; past closures keep their dates.
// The form checks what the shared schema and rules check (the same words the server uses); the server checks again (the date, an existing rule,
// a change already waiting). The Idempotency-Key is one per attempt.
import { useState } from "react";
import { Alert, Button, Checkbox, Group, Modal, NativeSelect, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import { RETENTION_CLASSES, RETENTION_CLASS_LABELS, retentionProposalRequest } from "@his/shared/contracts/records";
import { hospitalDate } from "@his/shared/dates";
import { fieldErrors } from "../../../shared/errors.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { useProposeRetention } from "./retention.queries.js";
import { retentionRefusalText } from "./words.js";

const whole = (s) => (/^[0-9]+$/.test(s.trim()) ? Number(s.trim()) : s.trim() === "" ? null : s.trim());

export function ProposeDialog({ initialClass = "", onClose, onDone }) {
  const propose = useProposeRetention();
  const attempt = useAttemptKey();
  const today = hospitalDate();
  const [f, setF] = useState({ class: initialClass, hold: false, years: "", minorUntilAge: "", effectiveFrom: today, reason: "" });
  const [client, setClient] = useState({});
  const set = (patch) => setF((s) => ({ ...s, ...patch }));
  const errors = { ...(propose.error?.code === "validation_failed" ? fieldErrors(propose.error) : {}), ...client };
  const showError = propose.error && propose.error.code !== "validation_failed" ? propose.error : null;

  function submit() {
    propose.reset();
    const raw = {
      class: f.class,
      hold: f.hold,
      years: f.hold ? null : whole(f.years),
      minorUntilAge: f.hold || f.class !== "MINOR" ? null : whole(f.minorUntilAge),
      effectiveFrom: f.effectiveFrom,
      reason: f.reason.trim(),
    };
    const parsed = retentionProposalRequest.safeParse(raw);
    const problems = parsed.success ? {} : Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]).reverse());
    if (parsed.success && parsed.data.effectiveFrom < today) problems.effectiveFrom = "The rule starts today or later. A past closure keeps its date.";
    setClient(problems);
    if (Object.keys(problems).length > 0 || !parsed.success) return;
    propose.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: (a) => (attempt.renew(), onDone(a.approvalRequest)) });
  }

  return (
    <Modal opened centered size="md" onClose={() => !propose.isPending && onClose()} title={<Title order={4} component="span">Propose change</Title>}>
      <form
        noValidate
        aria-label="Propose change"
        onSubmit={(e) => {
          e.preventDefault();
          if (!propose.isPending) submit();
        }}
      >
        <Stack>
          <Text size="sm">The medical superintendent decides. Records already closed keep the date they were given.</Text>
          <NativeSelect
            label="Class"
            withAsterisk
            value={f.class}
            error={errors.class}
            data={[{ value: "", label: "Choose" }, ...RETENTION_CLASSES.map((c) => ({ value: c, label: RETENTION_CLASS_LABELS[c] }))]}
            onChange={(e) => set({ class: e.currentTarget.value })}
          />
          <Checkbox label="Hold with no end date" checked={f.hold} error={errors.hold} onChange={(e) => set({ hold: e.currentTarget.checked })} />
          {!f.hold && (
            <TextInput label="Years after the end" withAsterisk inputMode="numeric" value={f.years} error={errors.years} onChange={(e) => set({ years: e.currentTarget.value })} />
          )}
          {!f.hold && f.class === "MINOR" && (
            <TextInput
              label="Keep a minor's record until the age of"
              withAsterisk
              inputMode="numeric"
              description="The later of this birthday and the years after the end applies."
              value={f.minorUntilAge}
              error={errors.minorUntilAge}
              onChange={(e) => set({ minorUntilAge: e.currentTarget.value })}
            />
          )}
          <TextInput label="Starts on" type="date" withAsterisk value={f.effectiveFrom} min={today} error={errors.effectiveFrom} onChange={(e) => set({ effectiveFrom: e.currentTarget.value })} />
          <Textarea label="Reason" withAsterisk maxLength={300} autosize minRows={2} value={f.reason} error={errors.reason} onChange={(e) => set({ reason: e.currentTarget.value })} />
          {showError && (
            <Alert color="red" role="alert">
              {retentionRefusalText(showError)}
            </Alert>
          )}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={propose.isPending}>
              Close
            </Button>
            <Button type="submit" loading={propose.isPending}>
              Send proposal
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

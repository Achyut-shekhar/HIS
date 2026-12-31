// Receive patient (Admission 6): for an ALLOTTED admission of the nurse's ward. The nurse confirms the wristband was
// checked against the patient (required), then records the initial nursing assessment: vitals (at least one; the
// pressure as a pair), consciousness, mobility, fall and pressure-area risk, diet, belongings and the allergy review.
// Saving sets the admission In ward. No money is shown here.
import { useState } from "react";
import { Alert, Checkbox, Group, Modal, NumberInput, Select, SimpleGrid, Stack, Text, Textarea, Title, Button, SegmentedControl } from "@mantine/core";
import { CONSCIOUSNESS_LEVELS, MOBILITY_LEVELS, RISK_LEVELS, DIET_KINDS, receivePatientRequest } from "@his/shared/contracts/inpatient";
import { useAttemptKey } from "../attempt.js";
import { useAdmissionPost } from "../inpatient.queries.js";
import { CONSCIOUSNESS_WORDS, DIET_WORDS, MOBILITY_WORDS, RISK_WORDS, admissionRefusalText } from "../words.js";

const options = (list, words) => list.map((value) => ({ value, label: words[value] }));
const BLANK = () => ({
  temperature: "",
  unit: "C",
  pulse: "",
  systolic: "",
  diastolic: "",
  respiratoryRate: "",
  spo2: "",
  pain: "",
  consciousness: "ALERT",
  mobility: "INDEPENDENT",
  fallRisk: "LOW",
  pressureRisk: "LOW",
  diet: "NORMAL",
  dietNote: "",
  belongings: "",
  identityChecked: false,
  allergiesReviewed: false,
});
const num = (v) => (v === "" || v === null || v === undefined ? null : Number(v));

/** The assessment the form stands for (the server's schema checks it again). */
export function assessmentBody(f) {
  return {
    temperature: f.temperature === "" ? null : { value: Number(f.temperature), unit: f.unit },
    pulse: num(f.pulse),
    systolic: num(f.systolic),
    diastolic: num(f.diastolic),
    respiratoryRate: num(f.respiratoryRate),
    spo2: num(f.spo2),
    pain: num(f.pain),
    consciousness: f.consciousness,
    mobility: f.mobility,
    fallRisk: f.fallRisk,
    pressureRisk: f.pressureRisk,
    diet: f.diet,
    dietNote: f.diet === "SPECIAL" && f.dietNote.trim() ? f.dietNote.trim() : null,
    belongings: f.belongings.trim() || null,
    identityChecked: f.identityChecked,
    allergiesReviewed: f.allergiesReviewed,
  };
}

export function ReceiveDialog({ admission, opened, onClose }) {
  const post = useAdmissionPost(admission.id);
  const attempt = useAttemptKey();
  const [form, setForm] = useState(BLANK);
  const [errors, setErrors] = useState({});
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const number = (key, label, props = {}) => (
    <NumberInput label={label} allowNegative={false} value={form[key]} error={errors[key]} disabled={post.isPending} onChange={(v) => set({ [key]: v })} {...props} />
  );

  function save() {
    if (!form.identityChecked) {
      setErrors({ identityChecked: "Check the wristband against the patient and tick the box" });
      return;
    }
    const body = { version: admission.version, assessment: assessmentBody(form) };
    const parsed = receivePatientRequest.safeParse(body);
    if (!parsed.success) {
      const next = {};
      for (const issue of parsed.error.issues) next[issue.path.length > 1 ? issue.path.at(-1) : "general"] = issue.message;
      setErrors(next);
      return;
    }
    setErrors({});
    post.mutate(
      { path: "receive", body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          setForm(BLANK());
          onClose();
        },
      },
    );
  }
  function close() {
    if (post.isPending) return;
    post.reset();
    setErrors({});
    onClose();
  }

  return (
    <Modal
      opened={opened}
      onClose={close}
      size="xl"
      title={
        <Title order={4} component="span">
          Receive {admission.patient.fullName}
        </Title>
      }
    >
      <Stack gap="md">
        <Text size="sm">
          IP number {admission.admissionNo}
          {admission.bed ? `, bed ${admission.bed.code}` : ""}.
        </Text>
        <Checkbox
          label="Wristband checked against the patient"
          checked={form.identityChecked}
          error={errors.identityChecked}
          disabled={post.isPending}
          onChange={(e) => set({ identityChecked: e.currentTarget.checked })}
        />
        <Title order={5}>Vital signs</Title>
        {errors.general && (
          <Text size="sm" c="red" role="alert">
            {errors.general}
          </Text>
        )}
        <SimpleGrid cols={{ base: 2, sm: 4 }}>
          <Stack gap={4}>
            {number("temperature", "Temperature", { decimalScale: 1, allowDecimal: true })}
            <SegmentedControl size="xs" aria-label="Temperature unit" data={[{ value: "C", label: "°C" }, { value: "F", label: "°F" }]} value={form.unit} onChange={(v) => set({ unit: v })} />
          </Stack>
          {number("pulse", "Pulse (per minute)")}
          {number("systolic", "Systolic pressure (mmHg)")}
          {number("diastolic", "Diastolic pressure (mmHg)")}
          {number("respiratoryRate", "Respiratory rate (per minute)")}
          {number("spo2", "SpO2 (%)")}
          {number("pain", "Pain (0 to 10)")}
        </SimpleGrid>
        <Title order={5}>Assessment</Title>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Select label="Consciousness" data={options(CONSCIOUSNESS_LEVELS, CONSCIOUSNESS_WORDS)} allowDeselect={false} value={form.consciousness} onChange={(v) => set({ consciousness: v })} />
          <Select label="Mobility" data={options(MOBILITY_LEVELS, MOBILITY_WORDS)} allowDeselect={false} value={form.mobility} onChange={(v) => set({ mobility: v })} />
          <Select label="Fall risk" data={options(RISK_LEVELS, RISK_WORDS)} allowDeselect={false} value={form.fallRisk} onChange={(v) => set({ fallRisk: v })} />
          <Select label="Pressure-area risk" data={options(RISK_LEVELS, RISK_WORDS)} allowDeselect={false} value={form.pressureRisk} onChange={(v) => set({ pressureRisk: v })} />
          <Select label="Diet" data={options(DIET_KINDS, DIET_WORDS)} allowDeselect={false} value={form.diet} onChange={(v) => set({ diet: v })} />
          {form.diet === "SPECIAL" && (
            <Textarea label="Describe the special diet" autosize minRows={1} maxLength={200} value={form.dietNote} error={errors.dietNote} onChange={(e) => set({ dietNote: e.currentTarget.value })} />
          )}
        </SimpleGrid>
        <Textarea label="Belongings (optional)" autosize minRows={1} maxLength={300} value={form.belongings} onChange={(e) => set({ belongings: e.currentTarget.value })} />
        <Checkbox label="Allergies reviewed" checked={form.allergiesReviewed} onChange={(e) => set({ allergiesReviewed: e.currentTarget.checked })} />
        {post.isError && (
          <Alert color="red" role="alert">
            {admissionRefusalText(post.error)}
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" disabled={post.isPending} onClick={close}>
            Cancel
          </Button>
          <Button loading={post.isPending} onClick={save}>
            Save and receive
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

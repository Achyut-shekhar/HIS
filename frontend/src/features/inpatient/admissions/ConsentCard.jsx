// General consent (Admission 3): recorded from the signed paper form: its number, who signed (the patient, or a
// relative with name, relationship and phone), the language it was explained in and when it was signed. The person
// recording it is the witness. A wrong record is voided with a reason and a new one recorded.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, SegmentedControl, Select, Stack, Text, TextInput, Title } from "@mantine/core";
import { consentRequest } from "@his/shared/contracts/inpatient";
import { formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { useAdmissionPost } from "../inpatient.queries.js";
import { hospitalLocalNow, localToInstant } from "../times.js";
import { CONSENT_LANGUAGE_WORDS, FORM_NO_MAX, admissionRefusalText } from "../words.js";
import { ReasonDialog } from "./ReasonDialog.jsx";

const LANGUAGES = Object.entries(CONSENT_LANGUAGE_WORDS).map(([value, label]) => ({ value, label }));
const BLANK = () => ({ formNo: "", signerKind: "PATIENT", name: "", relationship: "", phone: "", language: "ENGLISH", signedAt: hospitalLocalNow() });

/** The request body the form stands for (the server's schema checks it again). */
export function consentBody(f) {
  const signer = f.signerKind === "PATIENT" ? { kind: "PATIENT" } : { kind: "RELATIVE", name: f.name.trim(), relationship: f.relationship.trim(), phone: f.phone.trim() };
  return { formNo: f.formNo.trim(), signer, language: f.language, signedAt: localToInstant(f.signedAt) };
}

function signerWords(c) {
  return c.signer.kind === "PATIENT" ? "The patient" : `${c.signer.name} (${c.signer.relationship}, ${c.signer.phone})`;
}

export function ConsentCard({ admission, mayEdit }) {
  const post = useAdmissionPost(admission.id);
  const attempt = useAttemptKey();
  const [form, setForm] = useState(BLANK);
  const [errors, setErrors] = useState({});
  const [voiding, setVoiding] = useState(null);
  const live = admission.consent;
  const set = (patch) => {
    attempt.renew();
    setForm((f) => ({ ...f, ...patch }));
  };

  function save() {
    const parsed = consentRequest.safeParse(consentBody(form));
    if (!parsed.success) {
      const next = {};
      for (const issue of parsed.error.issues) next[issue.path.at(-1) ?? "form"] = issue.message;
      setErrors(next);
      return;
    }
    setErrors({});
    post.mutate(
      { path: "consents", body: parsed.data, idempotencyKey: attempt.key() },
      {
        onSuccess: () => {
          attempt.renew();
          setForm(BLANK());
        },
      },
    );
  }

  return (
    <Card withBorder aria-label="Consent">
      <Stack gap="sm">
        <Title order={3} size="h4">
          General consent
        </Title>
        {live ? (
          <Stack gap={4}>
            <Group gap="xs">
              <Badge color="green" variant="light">
                Recorded
              </Badge>
              <Text size="sm">Form {live.formNo}</Text>
            </Group>
            <Text size="sm">
              Signed by {signerWords(live)} on {formatInstant(live.signedAt)}, explained in {CONSENT_LANGUAGE_WORDS[live.language] ?? live.language}. Witness: {live.recordedBy.fullName}.
            </Text>
            {mayEdit && (
              <Group>
                <Button size="xs" variant="default" color="red" onClick={() => setVoiding(live)}>
                  Void consent
                </Button>
              </Group>
            )}
          </Stack>
        ) : (
          <Text size="sm" c={admission.status === "CANCELLED" ? "dimmed" : "orange.9"}>
            No consent is recorded. A bed cannot be allotted without one.
          </Text>
        )}
        {mayEdit && !live && admission.status !== "CANCELLED" && (
          <Stack gap="xs">
            <TextInput label="Form number (from the paper form)" maxLength={FORM_NO_MAX} autoComplete="off" value={form.formNo} error={errors.formNo} disabled={post.isPending} onChange={(e) => set({ formNo: e.currentTarget.value })} />
            <SegmentedControl
              aria-label="Who signed"
              data={[
                { value: "PATIENT", label: "The patient" },
                { value: "RELATIVE", label: "A relative" },
              ]}
              value={form.signerKind}
              onChange={(v) => set({ signerKind: v })}
            />
            {form.signerKind === "RELATIVE" && (
              <Group align="flex-start">
                <TextInput label="Relative's name" autoComplete="off" value={form.name} error={errors.name} disabled={post.isPending} onChange={(e) => set({ name: e.currentTarget.value })} />
                <TextInput label="Relationship to the patient" autoComplete="off" value={form.relationship} error={errors.relationship} disabled={post.isPending} onChange={(e) => set({ relationship: e.currentTarget.value })} />
                <TextInput label="Relative's mobile number" inputMode="tel" autoComplete="off" value={form.phone} error={errors.phone} disabled={post.isPending} onChange={(e) => set({ phone: e.currentTarget.value })} />
              </Group>
            )}
            <Group align="flex-start">
              <Select label="Language it was explained in" data={LANGUAGES} allowDeselect={false} value={form.language} disabled={post.isPending} onChange={(v) => set({ language: v })} />
              <TextInput label="Signed on" type="datetime-local" value={form.signedAt} error={errors.signedAt} disabled={post.isPending} onChange={(e) => set({ signedAt: e.currentTarget.value })} />
            </Group>
            {post.isError && (
              <Alert color="red" role="alert">
                {admissionRefusalText(post.error)}
              </Alert>
            )}
            <Group>
              <Button size="xs" loading={post.isPending} onClick={save}>
                Record consent
              </Button>
            </Group>
          </Stack>
        )}
        {admission.consents.filter((c) => c.voided).length > 0 && (
          <Stack gap={2} aria-label="Voided consents">
            {admission.consents
              .filter((c) => c.voided)
              .map((c) => (
                <Text key={c.id} size="xs" c="dimmed">
                  Voided: form {c.formNo}, {formatInstant(c.voided.at)} by {c.voided.by.fullName}: {c.voided.reason}
                </Text>
              ))}
          </Stack>
        )}
      </Stack>
      <ReasonDialog
        opened={voiding !== null}
        title="Void this consent?"
        description="The record stays, marked void, and a new consent must be recorded before a bed is allotted."
        label="Why is it voided?"
        confirmLabel="Void consent"
        cancelLabel="Keep it"
        tone="danger"
        pending={post.isPending}
        error={post.isError ? admissionRefusalText(post.error) : null}
        onCancel={() => {
          setVoiding(null);
          post.reset();
        }}
        onConfirm={(reason) => post.mutate({ path: `consents/${encodeURIComponent(voiding.id)}/void`, body: { reason } }, { onSuccess: () => setVoiding(null) })}
      />
    </Card>
  );
}

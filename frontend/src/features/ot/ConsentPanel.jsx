// The procedure consent of a booking (Inpatient care 8): recorded from the signed paper form by a doctor of the department: its
// number, who signed (the patient, or a relative with name, relationship and phone), the language it was explained in, when it
// was signed (not in the future, at most 7 days ago) and whether it includes anaesthesia. A wrong record is voided with a
// reason, which returns the booking to Booked, and a new one is recorded.
import { useState } from "react";
import { Alert, Button, Card, Checkbox, Group, SegmentedControl, Select, Stack, TextInput, Title } from "@mantine/core";
import { procedureConsentRequest } from "@his/shared/contracts/ot";
import { RETRYABLE } from "@his/shared/problems";
import { fieldErrors } from "../../shared/errors.js";
import { ReasonDialog } from "../inpatient/admissions/ReasonDialog.jsx";
import { useAttemptKey } from "../inpatient/attempt.js";
import { issuesByField } from "../inpatient/chart/nursing-forms.js";
import { CONSENT_LANGUAGE_WORDS, FORM_NO_MAX } from "../inpatient/words.js";
import { OT_REASON_MAX } from "@his/shared/contracts/ot";
import { EMPTY_CONSENT, consentBody } from "./ot-forms.js";
import { useBookingPost } from "./ot.queries.js";
import { otRefusalText } from "./words.js";

const LANGUAGES = Object.entries(CONSENT_LANGUAGE_WORDS).map(([value, label]) => ({ value, label }));

/** booking: the booking; shows Record consent (no live consent) or Void consent (a live one), by booking.youCan. */
export function ConsentPanel({ booking }) {
  const post = useBookingPost(booking.id);
  const attempt = useAttemptKey();
  const [form, setForm] = useState(EMPTY_CONSENT);
  const [errors, setErrors] = useState({});
  const [voiding, setVoiding] = useState(false);
  const set = (patch) => {
    attempt.renew();
    setForm((f) => ({ ...f, ...patch }));
  };
  const may = booking.youCan.recordConsent && !booking.consent;
  const mayVoid = booking.youCan.voidConsent && booking.consent;
  if (!may && !mayVoid) return null;

  function save() {
    post.reset();
    const parsed = procedureConsentRequest.safeParse(consentBody(form));
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error));
      return;
    }
    setErrors({});
    post.mutate(
      { path: "consents", body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          setForm(EMPTY_CONSENT());
        },
      },
    );
  }

  const err = post.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const shown = { ...(err?.status === 422 ? fieldErrors(err) : {}), ...errors };
  return (
    <Card withBorder aria-label="Record procedure consent">
      <Stack gap="sm">
        <Title order={3} size="h4">
          Procedure consent
        </Title>
        {mayVoid && (
          <Group>
            <Button size="xs" variant="default" color="red" onClick={() => setVoiding(true)}>
              Void consent
            </Button>
          </Group>
        )}
        {may && (
          <Stack gap="xs">
            <TextInput label="Form number (from the paper form)" maxLength={FORM_NO_MAX} autoComplete="off" value={form.formNo} error={shown.formNo} disabled={post.isPending} onChange={(e) => set({ formNo: e.currentTarget.value })} />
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
                <TextInput label="Relative's name" autoComplete="off" value={form.name} error={shown.signer} disabled={post.isPending} onChange={(e) => set({ name: e.currentTarget.value })} />
                <TextInput label="Relationship to the patient" autoComplete="off" value={form.relationship} disabled={post.isPending} onChange={(e) => set({ relationship: e.currentTarget.value })} />
                <TextInput label="Relative's mobile number" inputMode="tel" autoComplete="off" value={form.phone} disabled={post.isPending} onChange={(e) => set({ phone: e.currentTarget.value })} />
              </Group>
            )}
            <Group align="flex-start">
              <Select label="Language it was explained in" data={LANGUAGES} allowDeselect={false} value={form.language} disabled={post.isPending} onChange={(v) => set({ language: v })} />
              <TextInput label="Signed on" type="datetime-local" value={form.signedAt} error={shown.signedAt} disabled={post.isPending} onChange={(e) => set({ signedAt: e.currentTarget.value })} />
            </Group>
            <Checkbox label="The consent includes anaesthesia" checked={form.anaesthesiaIncluded} disabled={post.isPending} onChange={(e) => set({ anaesthesiaIncluded: e.currentTarget.checked })} />
            {err && !voiding && (
              <Alert color="red" role="alert">
                {uncertain ? "Not sure this was saved. Press Record consent again: it will not be saved twice." : otRefusalText(err)}
              </Alert>
            )}
            <Group>
              <Button size="xs" loading={post.isPending} onClick={save}>
                Record consent
              </Button>
            </Group>
          </Stack>
        )}
      </Stack>
      <ReasonDialog
        opened={voiding}
        title="Void this consent?"
        description="The record stays, marked void. The booking goes back to Booked until a new consent is recorded."
        label="Why is it voided?"
        confirmLabel="Void consent"
        cancelLabel="Keep it"
        tone="danger"
        max={OT_REASON_MAX}
        pending={post.isPending}
        error={post.isError && voiding ? otRefusalText(post.error) : null}
        onCancel={() => {
          setVoiding(false);
          post.reset();
        }}
        onConfirm={(reason) => post.mutate({ path: `consents/${encodeURIComponent(booking.consent.id)}/void`, body: { reason } }, { onSuccess: () => setVoiding(false) })}
      />
    </Card>
  );
}

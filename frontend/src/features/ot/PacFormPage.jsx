// The pre-anaesthetic check form (Inpatient care 8; POST /ot/bookings/:id/pac): ASA class and emergency flag, airway, history and
// findings, investigations reviewed, fitness, conditions (required for "Fit with conditions"), fasting advice and the planned
// anaesthesia. Saving signs it as the anaesthetist, now; a check is never changed, a new one replaces it. The booking is
// confirmed in the same step when the check is fit, valid for the operation date, and the consent is recorded.
import { useState } from "react";
import { Alert, Button, Center, Checkbox, Group, Loader, NativeSelect, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { Link, useParams } from "react-router";
import {
  ANAESTHESIA_TYPES,
  ASA_CLASSES,
  FITNESS_VALUES,
  MALLAMPATI_CLASSES,
  PAC_AIRWAY_NOTES_MAX,
  PAC_CONDITIONS_MAX,
  PAC_FASTING_MAX,
  PAC_HISTORY_MAX,
  PAC_INVESTIGATIONS_MAX,
  createPacRequest,
} from "@his/shared/contracts/ot";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { fieldErrors } from "../../shared/errors.js";
import { isUuid } from "../../shared/ids.js";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { useAttemptKey } from "../inpatient/attempt.js";
import { issuesByField } from "../inpatient/chart/nursing-forms.js";
import { BookingDetails } from "./BookingDetails.jsx";
import { EMPTY_PAC, pacBody } from "./ot-forms.js";
import { useBooking, useBookingPost } from "./ot.queries.js";
import { MALLAMPATI_WORDS, anaesthesiaWords, asaWords, fitnessWords, otRefusalText } from "./words.js";

function PacForm({ booking }) {
  const post = useBookingPost(booking.id);
  const attempt = useAttemptKey();
  const [fields, setFields] = useState({ ...EMPTY_PAC, plannedAnaesthesia: booking.plannedAnaesthesia ?? "" });
  const [errors, setErrors] = useState({});
  const [saved, setSaved] = useState(null);
  const set = (patch) => {
    attempt.renew();
    setFields((f) => ({ ...f, ...patch }));
  };
  const text = (name) => (e) => set({ [name]: e.currentTarget.value });

  function submit() {
    post.reset();
    const parsed = createPacRequest.safeParse(pacBody(fields));
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error));
      return;
    }
    setErrors({});
    post.mutate(
      { path: "pac", body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: (answer) => {
          attempt.renew();
          setSaved(answer.booking);
        },
      },
    );
  }

  if (saved) {
    return (
      <Alert color="green" role="status" title="Check recorded">
        <Stack gap="xs">
          <Text size="sm">{saved.status === "CONFIRMED" ? "The booking is now confirmed." : `The booking is ${saved.statusText.toLowerCase()}`}</Text>
          {saved.status !== "CONFIRMED" && saved.confirmationMissing.length > 0 && <Text size="sm">Still needed: {saved.confirmationMissing.map((m) => m.text).join("; ")}</Text>}
          <Group>
            <Button component={Link} to="/ot/pre-anaesthetic" size="xs">
              Back to the list
            </Button>
          </Group>
        </Stack>
      </Alert>
    );
  }

  const err = post.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const shown = { ...(err?.status === 422 ? fieldErrors(err) : {}), ...errors };
  const busy = post.isPending;
  const pick = (label) => ({ value: "", label });
  return (
    <Stack gap="sm" aria-label="Pre-anaesthetic check">
      <Group align="flex-start" grow>
        <NativeSelect label="ASA class" withAsterisk data={[pick("Choose the class"), ...ASA_CLASSES.map((c) => ({ value: c, label: asaWords(c) }))]} value={fields.asaClass} error={shown.asaClass} disabled={busy} onChange={text("asaClass")} />
        <NativeSelect
          label="Mallampati class"
          withAsterisk
          data={[pick("Choose the class"), ...MALLAMPATI_CLASSES.map((c) => ({ value: String(c), label: MALLAMPATI_WORDS[c] }))]}
          value={fields.mallampati}
          error={shown.mallampati}
          disabled={busy}
          onChange={text("mallampati")}
        />
      </Group>
      <Checkbox label="Emergency operation" checked={fields.emergency} disabled={busy} onChange={(e) => set({ emergency: e.currentTarget.checked })} />
      <TextInput label="Airway notes (optional)" maxLength={PAC_AIRWAY_NOTES_MAX} autoComplete="off" value={fields.airwayNotes} error={shown.airwayNotes} disabled={busy} onChange={text("airwayNotes")} />
      <Textarea label="Relevant history and findings" withAsterisk autosize minRows={3} maxLength={PAC_HISTORY_MAX} value={fields.history} error={shown.history} disabled={busy} onChange={text("history")} />
      <Textarea label="Investigations reviewed (optional)" autosize minRows={2} maxLength={PAC_INVESTIGATIONS_MAX} value={fields.investigations} error={shown.investigations} disabled={busy} onChange={text("investigations")} />
      <NativeSelect label="Fitness" withAsterisk data={[pick("Choose the fitness"), ...FITNESS_VALUES.map((f) => ({ value: f, label: fitnessWords(f) }))]} value={fields.fitness} error={shown.fitness} disabled={busy} onChange={text("fitness")} />
      <Textarea
        label={fields.fitness === "FIT_WITH_CONDITIONS" ? "Conditions" : "Conditions (required for Fit with conditions)"}
        withAsterisk={fields.fitness === "FIT_WITH_CONDITIONS"}
        autosize
        minRows={2}
        maxLength={PAC_CONDITIONS_MAX}
        value={fields.conditions}
        error={shown.conditions}
        disabled={busy}
        onChange={text("conditions")}
      />
      <TextInput label="Fasting advice (optional)" description="For example: Nil by mouth from 22:00. The ward sets the diet itself." maxLength={PAC_FASTING_MAX} autoComplete="off" value={fields.fastingAdvice} error={shown.fastingAdvice} disabled={busy} onChange={text("fastingAdvice")} />
      <NativeSelect
        label="Planned anaesthesia"
        withAsterisk
        data={[pick("Choose the anaesthesia"), ...ANAESTHESIA_TYPES.map((t) => ({ value: t, label: anaesthesiaWords(t) }))]}
        value={fields.plannedAnaesthesia}
        error={shown.plannedAnaesthesia}
        disabled={busy}
        onChange={text("plannedAnaesthesia")}
      />
      <Text size="xs" c="dimmed">
        The check is signed in your name, now. It cannot be changed afterwards: a new check replaces it. It is valid for operations in the 7 days after it.
      </Text>
      {err && (
        <Alert color="red" role="alert">
          {uncertain ? "Not sure this was saved. Press Save check again: it will not be saved twice." : otRefusalText(err)}
        </Alert>
      )}
      <Group>
        <Button loading={busy} onClick={submit}>
          Save check
        </Button>
      </Group>
    </Stack>
  );
}

export function PacFormPage() {
  const { bookingId } = useParams();
  const valid = isUuid(bookingId);
  const query = useBooking(bookingId, { enabled: valid });
  const booking = query.data?.booking;
  const parents = [{ label: "Pre-anaesthetic checks", to: "/ot/pre-anaesthetic" }];
  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        <PageHeader title="Pre-anaesthetic check" parents={parents} />
        <Alert color="gray" role="status" maw={520}>
          There is no booking at this address. Open it from the list.
        </Alert>
      </Stack>
    );
  }
  if (!booking) {
    return (
      <Stack maw={900}>
        <PageHeader title="Pre-anaesthetic check" parents={parents} />
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            {otRefusalText(query.error)}
          </Alert>
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }
  const open = booking.status === "BOOKED" || booking.status === "CONFIRMED";
  return (
    <Stack maw={1000}>
      <PageHeader title={`Check for ${booking.patient.fullName}`} current="Pre-anaesthetic check" parents={parents} />
      <BookingDetails booking={booking} />
      {booking.youCan.recordPac && open ? (
        <PacForm booking={booking} />
      ) : (
        <Alert color="gray" role="status">
          {open ? "You may not record a check for this booking." : "A check can be recorded only for a booked or confirmed operation."}
        </Alert>
      )}
    </Stack>
  );
}

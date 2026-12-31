// Register a patient (POST /patients) and issue a UHID.
//
// - The form starts from the draft in the query cache (carried over from
//   search with Alt+N, or kept by Esc), then forgets the draft: a later Alt+N
//   starts blank.
// - Checks run as the API runs them (patient-form.js): shown for a field once
//   it has been left, and for every field on submit; focus goes to the first
//   invalid one. A server 422 shows on the same fields.
// - One Idempotency-Key per attempt (attempt.js), reused by every send of it.
// - The outcome is the mutation's: 201 opens the patient, 409 the duplicate
//   review, network trouble a persistent "Not sure this was saved" with Retry
//   (same key, same body).
//
// Keys: Enter next field, Ctrl+Enter submit, Esc back to search (keeping the
// draft), Alt+M "No mobile", Alt+N start a new registration.
import { useEffect, useReducer, useRef, useState } from "react";
import { Alert, Button, Code, Group, Paper, Stack, Text } from "@mantine/core";
import { getHotkeyHandler } from "@mantine/hooks";
import { useLocation, useNavigate } from "react-router";
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { enterMovesToNextField, focusField } from "../../../shared/keyboard.js";
import { FIND_A_PATIENT } from "../crumbs.js";
import { waitMessage } from "../messages.js";
import { firstErrorField, formFromDraft, isBlankForm, mapErrors, readPatientForm } from "../patient-form.js";
import { useDraft, useRegisterPatient } from "../patients.queries.js";
import { newAttempt, nextAttempt } from "./attempt.js";
import { DuplicateReview } from "./DuplicateReview.jsx";
import { PatientForm } from "./PatientForm.jsx";
import { initReview, reviewDecisions, reviewReducer } from "./review-state.js";

const REVIEW_CODES = new Set([PROBLEM.DUPLICATE_REVIEW_REQUIRED, PROBLEM.IDENTIFIER_IN_USE]);

/** focusAfterSend target for the Retry button (field names are the other targets). */
const RETRY = Symbol("retry");

const isNewRegistrationKey = (e) => e.altKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyN" || e.key === "n" || e.key === "N");

export function RegisterPatientPage() {
  const navigate = useNavigate();
  // Opened from an appointment's check-in: after registering, go back to it with the new patient (ids only).
  const fromState = useLocation().state?.checkInAppointmentId;
  const checkInAppointmentId = isUuid(fromState) ? fromState : null;
  const today = hospitalDate();
  const draft = useDraft();
  const register = useRegisterPatient();
  const formRef = useRef(null);
  const retryRef = useRef(null);
  // Where focus goes once a send has ended. The fields are disabled while a
  // send is pending, and the mutation's callbacks run before React has
  // re-rendered them enabled, so focus() there would do nothing: the effect
  // below moves focus after the render that ends the send.
  const focusAfterSend = useRef(null);
  const [values, setValues] = useState(() => formFromDraft(draft.read()));
  const [touched, setTouched] = useState(() => new Set());
  const [submitted, setSubmitted] = useState(false);
  const [editedSinceSend, setEditedSinceSend] = useState(() => new Set());
  const [attempt, setAttempt] = useState(() => newAttempt());
  const [review, dispatchReview] = useReducer(reviewReducer, [], initReview);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewCode, setReviewCode] = useState(null);

  // The draft has been read into the form: forget it, so the next Alt+N starts blank.
  useEffect(() => {
    draft.clear();
  }, []);

  useEffect(() => {
    if (register.isPending || focusAfterSend.current === null) return;
    const target = focusAfterSend.current;
    focusAfterSend.current = null;
    if (target === RETRY) retryRef.current?.focus();
    else focusField(formRef.current, target);
  });

  const check = readPatientForm(values, today);
  const error = register.error;
  const serverFields = error?.code === PROBLEM.VALIDATION_FAILED ? mapErrors(error.errors) : { fields: {}, other: [] };
  const errors = {};
  for (const [f, m] of Object.entries(serverFields.fields)) if (!editedSinceSend.has(f)) errors[f] = m;
  for (const [f, m] of Object.entries(check.errors)) if (submitted || touched.has(f)) errors[f] = m;

  function change(field, value) {
    setValues((v) => ({ ...v, [field]: value }));
    setEditedSinceSend((s) => (s.has(field) ? s : new Set(s).add(field)));
  }
  function blur(field) {
    setTouched((s) => (s.has(field) ? s : new Set(s).add(field)));
  }

  /** Sends one registration request; every send of this attempt carries attempt.key. */
  function send(variables, { resubmit = false } = {}) {
    setEditedSinceSend(new Set());
    register.mutate(variables, {
      onSuccess: ({ patient }) => {
        setAttempt((a) => nextAttempt(a, "registered"));
        if (checkInAppointmentId) navigate(`/opd/appointments/${checkInAppointmentId}/check-in`, { replace: true, state: { patientId: patient.id } });
        else navigate(`/patients/${patient.id}`, { replace: true, state: { justRegistered: true } });
      },
      onError: (err) => {
        if (REVIEW_CODES.has(err.code)) {
          dispatchReview({ type: "init", candidates: err.problem.candidates ?? [], keep: resubmit });
          setReviewCode(err.code);
          setReviewOpen(true);
          return;
        }
        setReviewOpen(false);
        if (err.code === PROBLEM.VALIDATION_FAILED) {
          focusAfterSend.current = firstErrorField(mapErrors(err.errors).fields);
        } else if (RETRYABLE.includes(err.code)) {
          focusAfterSend.current = RETRY;
        }
      },
    });
  }

  function submit() {
    if (register.isPending) return;
    setSubmitted(true);
    const read = readPatientForm(values, today);
    if (!read.patient) {
      focusField(formRef.current, firstErrorField(read.errors));
      return;
    }
    send({ body: { patient: read.patient, duplicateReview: { seen: false, decisions: [] } }, idempotencyKey: attempt.key });
  }

  function retry() {
    if (register.isPending || !register.variables) return;
    send(register.variables); // the same key and the same body
  }

  function registerAsNew() {
    if (register.isPending || !register.variables) return;
    const { body } = register.variables;
    send(
      { body: { ...body, duplicateReview: { seen: true, decisions: reviewDecisions(review) } }, idempotencyKey: attempt.key },
      { resubmit: true },
    );
  }

  function openPatient(id) {
    draft.clear();
    setAttempt((a) => nextAttempt(a, "open"));
    setReviewOpen(false);
    navigate(`/patients/${id}`);
  }

  function startNew() {
    draft.clear();
    setAttempt((a) => nextAttempt(a, "new"));
    navigate("/patients/new"); // a new location: the page mounts afresh, blank, with a new key
  }

  function removeOldNumber() {
    change("legacyMrn", "");
    setReviewOpen(false);
    register.reset();
    focusAfterSend.current = "legacyMrn";
  }

  function backToSearch() {
    if (isBlankForm(values)) draft.clear();
    else draft.save(values);
    navigate("/patients");
  }

  const hotkeys = getHotkeyHandler([
    ["ctrl+Enter", submit],
    ["alt+M", () => change("noMobile", !values.noMobile), { usePhysicalKeys: true }],
  ]);
  function onFormKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      backToSearch();
      return;
    }
    hotkeys(event);
    if (!event.defaultPrevented) enterMovesToNextField(event);
  }

  // Alt+N here starts a new registration (the layout's global Alt+N would
  // reopen the form with the same draft): handled before it, and stopped.
  function onPageKeyDown(event) {
    if (!isNewRegistrationKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
    startNew();
  }

  const retryable = Boolean(error) && RETRYABLE.includes(error.code);
  const reused = error?.code === PROBLEM.IDEMPOTENCY_KEY_REUSED;
  const limited = error?.code === PROBLEM.RATE_LIMITED;
  const inReview = Boolean(error) && REVIEW_CODES.has(error.code);
  const otherError = Boolean(error) && !retryable && !reused && !limited && !inReview && error.code !== PROBLEM.VALIDATION_FAILED;
  const described = otherError ? describeError(error) : null;

  return (
    <Stack maw={760} onKeyDown={onPageKeyDown}>
      <PageHeader title="Register a patient" parents={[FIND_A_PATIENT]} />

      {retryable && (
        <Alert color="orange" title="Not sure this was saved" role="alert">
          <Stack gap="xs">
            <Text size="sm">{describeError(error).message}</Text>
            <Text size="sm">Retry will not create a second patient.</Text>
            <Group>
              <Button ref={retryRef} onClick={retry} loading={register.isPending}>
                Retry
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
      {reused && (
        <Alert color="blue" title="Your earlier attempt was already saved" role="alert">
          <Group>
            {error.problem.resourceId && (
              <Button autoFocus onClick={() => openPatient(error.problem.resourceId)}>
                Open it
              </Button>
            )}
            <Button variant="default" onClick={startNew}>
              Start a new registration (Alt+N)
            </Button>
          </Group>
        </Alert>
      )}
      {inReview && !reviewOpen && (
        <Alert color="orange" role="status">
          <Group justify="space-between">
            <Text size="sm">Possible matches were found. Review them before registering.</Text>
            <Button size="xs" onClick={() => setReviewOpen(true)}>
              Review matches
            </Button>
          </Group>
        </Alert>
      )}
      {limited && (
        <Alert color="red" role="alert">
          {waitMessage(error)}
        </Alert>
      )}
      {otherError && (
        <Alert color="red" role="alert">
          {described.message}
          {described.reference && (
            <Text size="xs" mt={4}>
              Reference for IT: <Code>{described.reference}</Code>
            </Text>
          )}
        </Alert>
      )}
      {serverFields.other.length > 0 && (
        <Alert color="red" role="alert">
          {serverFields.other.join(" ")}
        </Alert>
      )}

      <Paper withBorder p="md">
        <form
          ref={formRef}
          noValidate
          autoComplete="off"
          aria-label="Register a patient"
          onKeyDown={onFormKeyDown}
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Stack>
            <PatientForm values={values} errors={errors} onChange={change} onBlur={blur} today={today} disabled={register.isPending} />
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                Enter: next field. Ctrl+Enter: register. Esc: back to search.
              </Text>
              <Button type="submit" loading={register.isPending}>
                Register (Ctrl+Enter)
              </Button>
            </Group>
          </Stack>
        </form>
      </Paper>

      {/* Stays mounted and open while "Register as new patient" resends; a further
          409 replaces the list, and DuplicateReview moves focus to its first undecided card. */}
      {reviewOpen && register.variables && (
        <DuplicateReview
          opened
          review={review}
          dispatch={dispatchReview}
          typed={register.variables.body.patient}
          today={today}
          code={reviewCode}
          pending={register.isPending}
          onOpen={openPatient}
          onRemoveOldNumber={removeOldNumber}
          onRegister={registerAsNew}
          onClose={() => setReviewOpen(false)}
        />
      )}
    </Stack>
  );
}

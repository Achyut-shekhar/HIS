// Recording how a stay ends (slice 25, E3 to E6): Record LAMA, Refer out, Record absconding and Record death. Each form checks what the shared
// schema and rules can check (the same words the server uses); the server checks again and has the last word (the time against its own clock,
// the age from the date of birth, the witness not being the recorder). The dues, the stored age, the underlying cause, the medico-legal mark taken from
// the emergency case and the recorder are the server's: nothing money or computed is typed here. The Idempotency-Key is one per attempt.
import { useState } from "react";
import { Alert, Stack, Text } from "@mantine/core";
import {
  LAMA_REASONS,
  LAMA_REASON_LABELS,
  LAMA_SIGNERS,
  LAMA_SIGNER_LABELS,
  LAMA_RELATIVE_REQUIRED_TEXT,
  MANNERS_OF_DEATH,
  MANNER_OF_DEATH_LABELS,
  REFERRAL_CONDITIONS,
  REFERRAL_CONDITION_LABELS,
  REFERRAL_ESCORTS,
  REFERRAL_ESCORT_LABELS,
  REFERRAL_REASONS,
  REFERRAL_REASON_LABELS,
  REFERRAL_TRANSPORTS,
  REFERRAL_TRANSPORT_LABELS,
  STAY_END_LIMITS as L,
  SUMMARY_SENT_VIA,
  SUMMARY_SENT_VIA_LABELS,
  lamaRelativeRequired,
  recordAbscondingRequest,
  recordDeathRequest,
  recordLamaRequest,
  recordReferralRequest,
  underlyingCause,
} from "@his/shared/contracts/stay-ends";
import { useAttemptKey } from "../attempt.js";
import { RecordModal, hospitalLocalNow, issuesOf, localToInstant, shownErrors, timeError, useFields } from "./form-bits.jsx";
import { useRecordAbsconding, useRecordDeath, useRecordLama, useRecordReferral } from "./stay-ends.queries.js";

const choices = (values, labels) => values.map((v) => ({ value: v, label: labels[v] }));
const orNull = (s) => (typeof s === "string" && s.trim() !== "" ? s.trim() : null);
const nullableInstant = (local) => (local ? localToInstant(local) : null);

/** The shared submit: parse, check the times, send with the attempt's key. `build` returns { body, errors } where errors is a client-side map. */
function useSubmit({ mutation, schema, onDone, setErrors }) {
  const attempt = useAttemptKey();
  return ({ raw, extraErrors = {} }) => {
    mutation.reset();
    const parsed = schema.safeParse(raw);
    const errors = { ...(parsed.success ? {} : issuesOf(parsed.error)), ...extraErrors };
    setErrors(errors);
    if (Object.keys(errors).length > 0 || !parsed.success) return;
    mutation.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: (answer) => (attempt.renew(), onDone?.(answer)) });
  };
}


// ---- E3 Record LAMA
export function LamaDialog({ admissionId, chart, onClose }) {
  const record = useRecordLama(admissionId);
  const [client, setClient] = useState({});
  const x = useFields(
    { counsellingDone: false, counselledById: "", risksExplained: "", reasonCategory: "", reasonText: "", formSignedBy: "RELATIVE", patientUnableToSign: false, signerName: "", signerRelation: "", witnessStaffId: "", formSignedAt: hospitalLocalNow(), paperFormNo: "" },
    shownErrors(record, client),
    record.isPending,
  );
  const f = x.f;
  const submit = useSubmit({ mutation: record, schema: recordLamaRequest, onDone: onClose, setErrors: setClient });
  const ageYears = chart?.patient?.ageYears;
  function go() {
    const extra = {};
    const timeProblem = timeError(f.formSignedAt, chart?.wardArrivedAt);
    if (timeProblem) extra.formSignedAt = timeProblem;
    const needs = lamaRelativeRequired({ under18: typeof ageYears === "number" && ageYears < 18, unableToSign: f.patientUnableToSign });
    if (needs && f.formSignedBy === "PATIENT") extra.formSignedBy = LAMA_RELATIVE_REQUIRED_TEXT[needs];
    submit({
      raw: {
        counsellingDone: f.counsellingDone,
        counselledById: f.counselledById || null,
        risksExplained: f.risksExplained.trim(),
        reasonCategory: f.reasonCategory,
        reasonText: f.reasonText.trim(),
        formSignedBy: f.formSignedBy,
        patientUnableToSign: f.patientUnableToSign,
        signerName: f.formSignedBy === "RELATIVE" ? orNull(f.signerName) : null,
        signerRelation: f.formSignedBy === "RELATIVE" ? orNull(f.signerRelation) : null,
        witnessStaffId: f.witnessStaffId,
        formSignedAt: localToInstant(f.formSignedAt),
        paperFormNo: orNull(f.paperFormNo),
      },
      extraErrors: extra,
    });
  }
  return (
    <RecordModal title="Record LAMA" onClose={onClose} onSubmit={go} pending={record.isPending} error={record.error?.code === "validation_failed" ? null : record.error} submitLabel="Record LAMA" intro="The patient or the relatives want to leave against medical advice. Recording this does not end the stay: the nurse records Patient left when they go.">
      <Stack gap="sm">
        {x.check("counsellingDone", "The patient or relatives were counselled about the risks of leaving", { required: true })}
        {x.staff("counselledById", "Counselled by", { hint: "Leave empty if you counselled them", clearable: true })}
        {x.area("risksExplained", "Risks explained", { required: true, hint: `At least ${L.risksMin} characters`, max: L.risksMax, rows: 3 })}
        {x.select("reasonCategory", "Reason for leaving", choices(LAMA_REASONS, LAMA_REASON_LABELS), { required: true })}
        {x.area("reasonText", "Reason in words", { required: true, max: L.reasonTextMax })}
        {x.select("formSignedBy", "Who signed the LAMA form", choices(LAMA_SIGNERS, LAMA_SIGNER_LABELS), { required: true })}
        {x.check("patientUnableToSign", "The patient is not able to sign (a relative signs)")}
        {f.formSignedBy === "RELATIVE" && (
          <>
            {x.text("signerName", "Relative's name", { required: true, max: L.personNameMax })}
            {x.text("signerRelation", "Relation to the patient", { required: true, max: L.relationMax })}
          </>
        )}
        {x.staff("witnessStaffId", "Witness", { required: true, hint: "A member of staff other than you" })}
        {x.when("formSignedAt", "Form signed at", { required: true })}
        {x.text("paperFormNo", "Paper form number (optional)", { max: L.paperFormNoMax })}
        {record.error?.code === "validation_failed" && <Alert color="red" role="alert">Check the form: something was refused. The fields show what.</Alert>}
      </Stack>
    </RecordModal>
  );
}

// ---- E4 Refer out
export function ReferralDialog({ admissionId, onClose }) {
  const record = useRecordReferral(admissionId);
  const [client, setClient] = useState({});
  const x = useFields(
    { reasonCategory: "", reasonText: "", receivingHospital: "", acceptedByName: "", acceptedByDepartment: "", acceptedByPhone: "", acceptanceConfirmed: false, acceptanceConfirmedAt: "", summarySentVia: "", transport: "", escort: "", condition: "" },
    shownErrors(record, client),
    record.isPending,
  );
  const f = x.f;
  const submit = useSubmit({ mutation: record, schema: recordReferralRequest, onDone: onClose, setErrors: setClient });
  function go() {
    const extra = {};
    if (f.acceptanceConfirmed && f.acceptanceConfirmedAt) {
      const p = timeError(f.acceptanceConfirmedAt, null);
      if (p) extra.acceptanceConfirmedAt = p;
    }
    submit({
      raw: {
        reasonCategory: f.reasonCategory,
        reasonText: f.reasonText.trim(),
        receivingHospital: f.receivingHospital.trim(),
        acceptedByName: f.acceptedByName.trim(),
        acceptedByDepartment: f.acceptedByDepartment.trim(),
        acceptedByPhone: orNull(f.acceptedByPhone),
        acceptanceConfirmed: f.acceptanceConfirmed,
        acceptanceConfirmedAt: f.acceptanceConfirmed ? nullableInstant(f.acceptanceConfirmedAt) : null,
        summarySentVia: f.summarySentVia,
        transport: f.transport,
        escort: f.escort,
        condition: f.condition,
      },
      extraErrors: extra,
    });
  }
  return (
    <RecordModal title="Refer out" onClose={onClose} onSubmit={go} pending={record.isPending} error={record.error?.code === "validation_failed" ? null : record.error} submitLabel="Refer out" intro="Refer the patient to another hospital. The referral summary must be signed before Patient left can be recorded.">
      <Stack gap="sm">
        {x.select("reasonCategory", "Reason for referral", choices(REFERRAL_REASONS, REFERRAL_REASON_LABELS), { required: true })}
        {x.area("reasonText", "Reason in words", { required: true, max: L.reasonTextMax })}
        {x.text("receivingHospital", "Receiving hospital", { required: true, max: L.hospitalNameMax })}
        {x.text("acceptedByName", "Accepted by (name)", { required: true, max: L.personNameMax })}
        {x.text("acceptedByDepartment", "Accepting department", { required: true, max: L.departmentMax })}
        {x.text("acceptedByPhone", "Their phone (optional)", { max: L.phoneMax })}
        {x.check("acceptanceConfirmed", "Acceptance is confirmed")}
        {f.acceptanceConfirmed && x.when("acceptanceConfirmedAt", "Acceptance confirmed at", { required: true })}
        {x.select("summarySentVia", "How the summary is sent", choices(SUMMARY_SENT_VIA, SUMMARY_SENT_VIA_LABELS), { required: true })}
        {x.select("transport", "Transport", choices(REFERRAL_TRANSPORTS, REFERRAL_TRANSPORT_LABELS), { required: true })}
        {x.select("escort", "Escort", choices(REFERRAL_ESCORTS, REFERRAL_ESCORT_LABELS), { required: true })}
        {x.select("condition", "Condition at referral", choices(REFERRAL_CONDITIONS, REFERRAL_CONDITION_LABELS), { required: true })}
        {record.error?.code === "validation_failed" && <Alert color="red" role="alert">Check the form: something was refused. The fields show what.</Alert>}
      </Stack>
    </RecordModal>
  );
}

// ---- E5 Record absconding (the ward nurse)
export function AbscondingDialog({ admissionId, chart, onClose }) {
  const record = useRecordAbsconding(admissionId);
  const [client, setClient] = useState({});
  const now = hospitalLocalNow();
  const x = useFields(
    { noticedAt: now, lastSeenAt: "", searchDone: "", msInformedAt: now, relativesInformed: false, relativeName: "", relativeRelation: "", relativeInformedAt: "", securityInformed: false, policeInformed: false, policeStation: "", policeReference: "", policeNotInformedReason: "" },
    shownErrors(record, client),
    record.isPending,
  );
  const f = x.f;
  const submit = useSubmit({ mutation: record, schema: recordAbscondingRequest, onDone: onClose, setErrors: setClient });
  function go() {
    const extra = {};
    for (const k of ["noticedAt", "lastSeenAt", "msInformedAt"]) {
      const p = f[k] ? timeError(f[k], chart?.wardArrivedAt) : undefined;
      if (p) extra[k] = p;
    }
    if (f.relativesInformed && f.relativeInformedAt) {
      const p = timeError(f.relativeInformedAt, null);
      if (p) extra.relativeInformedAt = p;
    }
    submit({
      raw: {
        noticedAt: localToInstant(f.noticedAt),
        lastSeenAt: localToInstant(f.lastSeenAt),
        searchDone: f.searchDone.trim(),
        msInformedAt: localToInstant(f.msInformedAt),
        relativesInformed: f.relativesInformed,
        relativeName: f.relativesInformed ? orNull(f.relativeName) : null,
        relativeRelation: f.relativesInformed ? orNull(f.relativeRelation) : null,
        relativeInformedAt: f.relativesInformed ? nullableInstant(f.relativeInformedAt) : null,
        securityInformed: f.securityInformed,
        policeInformed: f.policeInformed,
        policeStation: f.policeInformed ? orNull(f.policeStation) : null,
        policeReference: f.policeInformed ? orNull(f.policeReference) : null,
        policeNotInformedReason: f.policeInformed ? null : orNull(f.policeNotInformedReason),
      },
      extraErrors: extra,
    });
  }
  return (
    <RecordModal title="Record absconding" onClose={onClose} onSubmit={go} pending={record.isPending} error={record.error?.code === "validation_failed" ? null : record.error} submitLabel="Record absconding" intro="The patient has left the ward without telling anyone. Recording this ends the stay at once.">
      <Stack gap="sm">
        {x.when("noticedAt", "Noticed at", { required: true })}
        {x.when("lastSeenAt", "Last seen at", { required: true, hint: "At or before it was noticed" })}
        {x.area("searchDone", "Search done", { required: true, hint: `Where and by whom, at least ${L.searchMin} characters`, max: L.searchMax, rows: 3 })}
        {x.when("msInformedAt", "Medical superintendent told at", { required: true })}
        {x.check("relativesInformed", "Relatives were told")}
        {f.relativesInformed && (
          <>
            {x.text("relativeName", "Relative's name", { required: true, max: L.personNameMax })}
            {x.text("relativeRelation", "Relation", { required: true, max: L.relationMax })}
            {x.when("relativeInformedAt", "Told at", { required: true })}
          </>
        )}
        {x.check("securityInformed", "Security was told")}
        {x.check("policeInformed", "The police were told")}
        {f.policeInformed ? (
          <>
            {x.text("policeStation", "Police station", { required: true, max: L.policeStationMax })}
            {x.text("policeReference", "Their reference (optional)", { max: L.policeReferenceMax })}
          </>
        ) : (
          x.area("policeNotInformedReason", "Why the police were not told", { required: true, hint: `At least ${L.policeReasonMin} characters`, max: L.policeReasonMax })
        )}
        {record.error?.code === "validation_failed" && <Alert color="red" role="alert">Check the form: something was refused. The fields show what.</Alert>}
      </Stack>
    </RecordModal>
  );
}

// ---- E6 Record death (the doctor)
const causeOf = (text, interval) => (orNull(text) ? { text: text.trim(), interval: orNull(interval) } : null);

/** The cause lines (a), (b), (c), other conditions and the manner: shared by Record death and Amend certificate. */
export function CauseFields({ x }) {
  const f = x.f;
  const underlying = underlyingCause({ immediate: causeOf(f.immediate, ""), antecedentB: causeOf(f.antecedentB, ""), antecedentC: causeOf(f.antecedentC, "") });
  return (
    <Stack gap="sm">
      <Text fw={600} size="sm">
        Cause of death
      </Text>
      {x.text("immediate", "(a) Immediate cause", { required: true, max: L.causeMax })}
      {x.text("immediateInterval", "Approximate interval (a)", { max: L.intervalMax })}
      {x.text("antecedentB", "(b) Due to (antecedent cause)", { max: L.causeMax })}
      {x.text("antecedentBInterval", "Approximate interval (b)", { max: L.intervalMax })}
      {x.text("antecedentC", "(c) Due to (antecedent cause)", { max: L.causeMax })}
      {x.text("antecedentCInterval", "Approximate interval (c)", { max: L.intervalMax })}
      <Text size="sm" aria-label="Underlying cause">
        Underlying cause (the last line filled): {underlying ? `${underlying.text} (line ${underlying.line.toLowerCase()})` : "not yet"}
      </Text>
      {x.area("otherConditions", "Other significant conditions (optional)", { max: L.otherConditionsMax })}
      {x.select("mannerOfDeath", "Manner of death", choices(MANNERS_OF_DEATH, MANNER_OF_DEATH_LABELS), { required: true })}
    </Stack>
  );
}
export const CAUSE_INITIAL = Object.freeze({ immediate: "", immediateInterval: "", antecedentB: "", antecedentBInterval: "", antecedentC: "", antecedentCInterval: "", otherConditions: "", mannerOfDeath: "" });
/** The `cause` of a request from the form state (null lines when empty: the schema then says what is missing). */
export const causeBody = (f) => ({
  immediate: { text: f.immediate.trim(), interval: orNull(f.immediateInterval) },
  antecedentB: causeOf(f.antecedentB, f.antecedentBInterval),
  antecedentC: causeOf(f.antecedentC, f.antecedentCInterval),
  otherConditions: orNull(f.otherConditions),
  mannerOfDeath: f.mannerOfDeath,
});
/** Field errors of the nested cause, flattened onto the form's field names (the schema paths start with "cause"). */
export function causeIssues(error) {
  const out = {};
  for (const i of error.issues) {
    if (i.path[0] !== "cause") continue;
    const [, a, b] = i.path;
    const field = a === "immediate" ? (b === "interval" ? "immediateInterval" : "immediate") : a === "antecedentB" ? (b === "interval" ? "antecedentBInterval" : "antecedentB") : a === "antecedentC" ? (b === "interval" ? "antecedentCInterval" : "antecedentC") : a;
    out[field] ??= i.message;
  }
  return out;
}

export function DeathDialog({ admissionId, chart, onClose }) {
  const record = useRecordDeath(admissionId);
  const [client, setClient] = useState({});
  const x = useFields(
    { timeOfDeath: hospitalLocalNow(), resuscitationAttempted: false, resuscitationNote: "", ...CAUSE_INITIAL, medicoLegal: false, medicoLegalNote: "" },
    shownErrors(record, client),
    record.isPending,
  );
  const f = x.f;
  const attempt = useAttemptKey();
  function go() {
    record.reset();
    const raw = {
      timeOfDeath: localToInstant(f.timeOfDeath),
      resuscitationAttempted: f.resuscitationAttempted,
      resuscitationNote: f.resuscitationAttempted ? orNull(f.resuscitationNote) : null,
      cause: causeBody(f),
      medicoLegal: f.medicoLegal,
      medicoLegalNote: f.medicoLegal ? orNull(f.medicoLegalNote) : null,
    };
    const parsed = recordDeathRequest.safeParse(raw);
    const errors = parsed.success ? {} : { ...issuesOf(parsed.error), ...causeIssues(parsed.error) };
    delete errors.cause;
    const problem = timeError(f.timeOfDeath, chart?.wardArrivedAt);
    if (problem) errors.timeOfDeath = problem;
    setClient(errors);
    if (!parsed.success || Object.keys(errors).length > 0) return;
    record.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => (attempt.renew(), onClose()) });
  }
  return (
    <RecordModal title="Record death" onClose={onClose} onSubmit={go} pending={record.isPending} error={record.error?.code === "validation_failed" ? null : record.error} submitLabel="Record death" intro="This records that the patient has died. The patient is then marked Deceased and nothing more can be ordered or charted for them. If it was recorded on the wrong patient, use Propose correction before the body leaves the ward.">
      <Stack gap="sm">
        {x.when("timeOfDeath", "Time of death", { required: true })}
        {x.check("resuscitationAttempted", "Resuscitation was attempted")}
        {f.resuscitationAttempted && x.area("resuscitationNote", "Resuscitation note", { required: true, max: L.resuscitationNoteMax })}
        <CauseFields x={x} />
        {x.check("medicoLegal", "This is a medico-legal death", { hint: "A medico-legal case already marked in the emergency department stays marked" })}
        {f.medicoLegal && x.area("medicoLegalNote", "Medico-legal note (optional)", { max: L.medicoLegalNoteMax })}
        {record.error?.code === "validation_failed" && <Alert color="red" role="alert">Check the form: something was refused. The fields show what.</Alert>}
      </Stack>
    </RecordModal>
  );
}

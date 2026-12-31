// The steps after a record (slice 25): Withdraw, Patient left, Acknowledge, Sign certificate, Amend certificate, Relatives informed, Body left the
// ward, Body handover and Propose correction. Each sends the record's `version` (a record changed on another screen is refused and read again).
// The body is never held for dues, so no money is on any of them. A medico-legal death goes only to the police (checked here with bodyMayGoTo and
// again by the server, 409 body_release_mlc). Times are checked against the server clock and the death time (the server has the last word).
import { useState } from "react";
import { Alert, List, Stack, Text } from "@mantine/core";
import {
  BODY_DESTINATIONS,
  BODY_DESTINATION_LABELS,
  HANDOVER_TO,
  HANDOVER_TO_LABELS,
  ID_PROOF_TYPES,
  ID_PROOF_TYPE_LABELS,
  STAY_END_LIMITS as L,
  acknowledgeAbscondingRequest,
  amendCertificateRequest,
  bodyHandoverRequest,
  bodyLeftRequest,
  bodyMayGoTo,
  deathVoidProposalRequest,
  endDepartureRequest,
  registrarReportRequest,
  relativesInformedRequest,
  signCertificateRequest,
  withdrawEndRequest,
} from "@his/shared/contracts/stay-ends";
import { formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { CAUSE_INITIAL, CauseFields, causeBody, causeIssues } from "./RecordDialogs.jsx";
import { RecordModal, hospitalLocalNow, issuesOf, localToInstant, shownErrors, timeError, useFields } from "./form-bits.jsx";
import {
  useAcknowledgeAbsconding,
  useAmendCertificate,
  useBodyHandover,
  useBodyLeft,
  useEndDeparture,
  useProposeDeathVoid,
  useRegistrarReport,
  useRelativesInformed,
  useSignCertificate,
  useWithdrawEnd,
} from "./stay-ends.queries.js";

const choices = (values, labels) => values.map((v) => ({ value: v, label: labels[v] }));
const orNull = (s) => (typeof s === "string" && s.trim() !== "" ? s.trim() : null);

/** A step that needs only the record's version (and maybe one text): a small confirmation. */
function Confirm({ title, intro, mutation, buildBody, schema, onClose, submitLabel, keyed = false, children = null, fields = null }) {
  const attempt = useAttemptKey();
  const [client, setClient] = useState({});
  function go() {
    mutation.reset();
    const parsed = schema.safeParse(buildBody());
    if (!parsed.success) return setClient(issuesOf(parsed.error));
    setClient({});
    mutation.mutate(keyed ? { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) } : { body: parsed.data }, { onSuccess: () => (keyed && attempt.renew(), onClose()) });
  }
  return (
    <RecordModal title={title} size="md" intro={intro} onClose={onClose} onSubmit={go} pending={mutation.isPending} error={mutation.error} submitLabel={submitLabel ?? title}>
      {fields?.(shownErrors(mutation, client))}
      {children}
    </RecordModal>
  );
}

/** Withdraw (LAMA and referral): the patient stays. */
export function WithdrawDialog({ record, onClose }) {
  const mutation = useWithdrawEnd(record.id);
  const x = useFields({ reason: "" });
  return (
    <Confirm
      title="Withdraw"
      intro={`Withdraw this ${record.kind === "LAMA" ? "LAMA" : "referral"}: the patient stays. The record is kept, marked Withdrawn.`}
      mutation={mutation}
      schema={withdrawEndRequest}
      buildBody={() => ({ version: record.version, reason: x.f.reason.trim() })}
      onClose={onClose}
      fields={(errors) => x.area("reason", "Why (at least 10 characters)", { required: true, max: L.withdrawReasonMax, errorOverride: errors.reason })}
    />
  );
}
/** Patient left, for a LAMA or a referral. */
export function EndDepartureDialog({ record, onClose }) {
  const mutation = useEndDeparture(record.id);
  return (
    <Confirm
      title="Patient left"
      intro={`${record.patient.fullName}, IP number ${record.ipNo}${record.bed ? `, bed ${record.bed.code}` : ""}. Recording this ends the stay and sends the bed to cleaning. No gate pass is needed.`}
      mutation={mutation}
      schema={endDepartureRequest}
      buildBody={() => ({ version: record.version })}
      onClose={onClose}
    >
      {record.kind === "REFERRED" && !record.referral?.summarySigned && (
        <Alert color="yellow" role="status">
          The referral summary is not signed yet. Sign it on the Summary part first.
        </Alert>
      )}
    </Confirm>
  );
}

/** The medical superintendent acknowledges an absconding. */
export function AcknowledgeDialog({ record, onClose }) {
  const mutation = useAcknowledgeAbsconding(record.id);
  const x = useFields({ note: "" });
  return (
    <Confirm
      title="Acknowledge"
      intro="Record that you have been told about this absconding."
      mutation={mutation}
      schema={acknowledgeAbscondingRequest}
      buildBody={() => ({ version: record.version, note: orNull(x.f.note) })}
      onClose={onClose}
      fields={(errors) => x.area("note", "Note (optional)", { max: L.acknowledgeNoteMax, errorOverride: errors.note })}
    />
  );
}

/** Sign certificate: the certificate copies the recorded cause as version 1. */
export function SignCertificateDialog({ record, onClose }) {
  const mutation = useSignCertificate(record.id);
  const cause = record.death?.cause;
  return (
    <Confirm
      title="Sign certificate"
      intro="Signing records you as certifying this cause of death. It cannot be changed afterwards, only amended with a reason."
      mutation={mutation}
      schema={signCertificateRequest}
      buildBody={() => ({ version: record.version })}
      onClose={onClose}
      keyed
    >
      {cause && (
        <List size="sm" aria-label="Cause of death to sign">
          <List.Item>Immediate cause: {cause.immediate.text}</List.Item>
          {cause.antecedentB && <List.Item>Due to: {cause.antecedentB.text}</List.Item>}
          {cause.antecedentC && <List.Item>Due to: {cause.antecedentC.text}</List.Item>}
          <List.Item>Underlying cause: {cause.underlying.text}</List.Item>
        </List>
      )}
    </Confirm>
  );
}

/** Amend a signed certificate as a new signed version, with a reason and the whole cause again. */
export function AmendCertificateDialog({ record, onClose }) {
  const mutation = useAmendCertificate(record.id);
  const attempt = useAttemptKey();
  const [client, setClient] = useState({});
  const latest = record.death?.certificate?.versions?.[0];
  const c = latest?.cause ?? record.death?.cause;
  const x = useFields(
    {
      reason: "",
      ...CAUSE_INITIAL,
      immediate: c?.immediate?.text ?? "",
      immediateInterval: c?.immediate?.interval ?? "",
      antecedentB: c?.antecedentB?.text ?? "",
      antecedentBInterval: c?.antecedentB?.interval ?? "",
      antecedentC: c?.antecedentC?.text ?? "",
      antecedentCInterval: c?.antecedentC?.interval ?? "",
      otherConditions: c?.otherConditions ?? "",
      mannerOfDeath: c?.mannerOfDeath ?? "",
    },
    shownErrors(mutation, client),
    mutation.isPending,
  );
  function go() {
    mutation.reset();
    const parsed = amendCertificateRequest.safeParse({ basedOnVersionNo: latest?.versionNo ?? 1, reason: x.f.reason.trim(), cause: causeBody(x.f) });
    if (!parsed.success) {
      const e = { ...issuesOf(parsed.error), ...causeIssues(parsed.error) };
      delete e.cause;
      return setClient(e);
    }
    setClient({});
    mutation.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => (attempt.renew(), onClose()) });
  }
  return (
    <RecordModal title="Amend certificate" onClose={onClose} onSubmit={go} pending={mutation.isPending} error={mutation.error?.code === "validation_failed" ? null : mutation.error} intro="The signed version stays on record. The amendment is signed as the next version.">
      <Stack gap="sm">
        {x.area("reason", "Why the certificate is amended (at least 10 characters)", { required: true, max: L.amendReasonMax })}
        <CauseFields x={x} />
      </Stack>
    </RecordModal>
  );
}

/** Relatives informed, or "No relative known". */
export function RelativesInformedDialog({ record, onClose }) {
  const mutation = useRelativesInformed(record.id);
  const x = useFields({ noRelativeKnown: false, name: "", relation: "", phone: "", informedAt: hospitalLocalNow(), note: "" });
  const f = x.f;
  return (
    <Confirm
      title="Relatives informed"
      intro="Record who told the relatives of the death, or that no relative is known."
      mutation={mutation}
      schema={relativesInformedRequest}
      keyed
      onClose={onClose}
      buildBody={() =>
        f.noRelativeKnown
          ? { noRelativeKnown: true, note: orNull(f.note) }
          : { noRelativeKnown: false, name: orNull(f.name), relation: orNull(f.relation), phone: orNull(f.phone), informedAt: f.informedAt ? localToInstant(f.informedAt) : null }
      }
      fields={(errors) => (
        <Stack gap="sm">
          {x.check("noRelativeKnown", "No relative is known")}
          {f.noRelativeKnown ? (
            x.area("note", "Note (what was tried, at least 10 characters)", { required: true, max: L.noRelativeNoteMax, errorOverride: errors.note })
          ) : (
            <>
              {x.text("name", "Relative's name", { required: true, max: L.personNameMax, errorOverride: errors.name })}
              {x.text("relation", "Relation", { required: true, max: L.relationMax, errorOverride: errors.relation })}
              {x.text("phone", "Phone (optional)", { max: L.phoneMax, errorOverride: errors.phone })}
              {x.when("informedAt", "Told at", { required: true, errorOverride: errors.informedAt })}
            </>
          )}
        </Stack>
      )}
    />
  );
}

/** The handover fields: relatives or the police, when, and the staff witness. */
function HandoverFields({ x, medicoLegal, errors }) {
  const f = x.f;
  const options = HANDOVER_TO.filter((h) => bodyMayGoTo({ medicoLegal, handedTo: h }));
  return (
    <Stack gap="sm">
      {x.select("handedTo", "Handed over to", choices(options, HANDOVER_TO_LABELS), { required: true, errorOverride: errors.handedTo })}
      {medicoLegal && (
        <Text size="sm" c="dimmed">
          A medico-legal death: the body goes only to the police.
        </Text>
      )}
      {f.handedTo === "RELATIVES" && (
        <>
          {x.text("relativeName", "Relative's name", { required: true, max: L.personNameMax, errorOverride: errors.relativeName })}
          {x.text("relativeRelation", "Relation", { required: true, max: L.relationMax, errorOverride: errors.relativeRelation })}
          {x.select("idProofType", "ID proof", choices(ID_PROOF_TYPES, ID_PROOF_TYPE_LABELS), { required: true, errorOverride: errors.idProofType })}
          {x.text("idProofLast4", "Last 4 characters of the ID", { required: true, max: L.idProofLast4, errorOverride: errors.idProofLast4 })}
          {x.text("relativePhone", "Relative's phone", { required: true, max: L.phoneMax, errorOverride: errors.relativePhone })}
        </>
      )}
      {f.handedTo === "POLICE" && (
        <>
          {x.text("officerName", "Officer's name", { required: true, max: L.personNameMax, errorOverride: errors.officerName })}
          {x.text("officerRank", "Rank", { required: true, max: L.rankMax, errorOverride: errors.officerRank })}
          {x.text("badgeNo", "Badge number", { required: true, max: L.badgeMax, errorOverride: errors.badgeNo })}
          {x.text("policeStation", "Police station", { required: true, max: L.policeStationMax, errorOverride: errors.policeStation })}
          {x.text("policeReference", "Inquest or diary number", { required: true, max: L.policeReferenceMax, errorOverride: errors.policeReference })}
        </>
      )}
      {x.when("handedAt", "Handed over at", { required: true, errorOverride: errors.handedAt })}
      {x.staff("witnessStaffId", "Staff witness", { required: true, errorOverride: errors.witnessStaffId })}
    </Stack>
  );
}
const HANDOVER_INITIAL = Object.freeze({ handedTo: "", relativeName: "", relativeRelation: "", idProofType: "", idProofLast4: "", relativePhone: "", officerName: "", officerRank: "", badgeNo: "", policeStation: "", policeReference: "", handedAt: "", witnessStaffId: "" });
const handoverBody = (f) =>
  f.handedTo === "RELATIVES"
    ? { handedTo: "RELATIVES", relativeName: f.relativeName.trim(), relativeRelation: f.relativeRelation.trim(), idProofType: f.idProofType, idProofLast4: f.idProofLast4.trim(), relativePhone: f.relativePhone.trim(), handedAt: f.handedAt ? localToInstant(f.handedAt) : "", witnessStaffId: f.witnessStaffId }
    : f.handedTo === "POLICE"
      ? { handedTo: "POLICE", officerName: f.officerName.trim(), officerRank: f.officerRank.trim(), badgeNo: f.badgeNo.trim(), policeStation: f.policeStation.trim(), policeReference: f.policeReference.trim(), handedAt: f.handedAt ? localToInstant(f.handedAt) : "", witnessStaffId: f.witnessStaffId }
      : { handedTo: f.handedTo };

/** Body left the ward: ends the stay. Mortuary, or handed over at the same time. */
export function BodyLeftDialog({ record, chart, onClose }) {
  const mutation = useBodyLeft(record.id);
  const medicoLegal = record.death?.medicoLegal === true;
  const x = useFields({ leftAt: hospitalLocalNow(), destination: "", ...HANDOVER_INITIAL, handedAt: hospitalLocalNow() });
  const f = x.f;
  const attempt = useAttemptKey();
  const [client, setClient] = useState({});
  const errors = shownErrors(mutation, client);
  function go() {
    mutation.reset();
    const handedOver = f.destination === "HANDED_OVER";
    const raw = { version: record.version, leftAt: localToInstant(f.leftAt), destination: f.destination, handover: handedOver ? handoverBody(f) : null };
    const parsed = bodyLeftRequest.safeParse(raw);
    const e = parsed.success ? {} : issuesOf(parsed.error);
    const flat = {};
    for (const i of parsed.success ? [] : parsed.error.issues) if (i.path[0] === "handover" && i.path.length > 1) flat[String(i.path[1])] ??= i.message;
    const t = timeError(f.leftAt, chart?.wardArrivedAt);
    const deathAt = record.death?.timeOfDeath;
    const merged = { ...e, ...flat };
    if (t) merged.leftAt = t;
    else if (deathAt && localToInstant(f.leftAt) && Date.parse(localToInstant(f.leftAt)) < Date.parse(deathAt)) merged.leftAt = "The body cannot leave before the time of death";
    if (handedOver && f.handedAt) {
      const h = timeError(f.handedAt, chart?.wardArrivedAt);
      if (h) merged.handedAt = h;
    }
    setClient(merged);
    if (!parsed.success || Object.keys(merged).length > 0) return;
    mutation.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => (attempt.renew(), onClose()) });
  }
  return (
    <RecordModal title="Body left the ward" onClose={onClose} onSubmit={go} pending={mutation.isPending} error={mutation.error?.code === "validation_failed" ? null : mutation.error} submitLabel="Record body left" intro="Recording this ends the stay and sends the bed to cleaning. A body is never held for dues.">
      <Stack gap="sm">
        {x.when("leftAt", "Left the ward at", { required: true, errorOverride: errors.leftAt })}
        {x.select("destination", "Where did the body go", choices(BODY_DESTINATIONS, BODY_DESTINATION_LABELS), { required: true, errorOverride: errors.destination })}
        {f.destination === "HANDED_OVER" && <HandoverFields x={x} medicoLegal={medicoLegal} errors={errors} />}
      </Stack>
    </RecordModal>
  );
}

/** Body handover from the mortuary, after the body left the ward. */
export function BodyHandoverDialog({ record, chart, onClose }) {
  const mutation = useBodyHandover(record.id);
  const medicoLegal = record.death?.medicoLegal === true;
  const x = useFields({ ...HANDOVER_INITIAL, handedAt: hospitalLocalNow() });
  const f = x.f;
  const attempt = useAttemptKey();
  const [client, setClient] = useState({});
  const errors = shownErrors(mutation, client);
  function go() {
    mutation.reset();
    const parsed = bodyHandoverRequest.safeParse({ version: record.version, handover: handoverBody(f) });
    const flat = {};
    for (const i of parsed.success ? [] : parsed.error.issues) flat[String(i.path[0] === "handover" && i.path.length > 1 ? i.path[1] : i.path[0])] ??= i.message;
    const h = f.handedAt ? timeError(f.handedAt, chart?.wardArrivedAt) : undefined;
    if (h) flat.handedAt = h;
    setClient(flat);
    if (!parsed.success || Object.keys(flat).length > 0) return;
    mutation.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => (attempt.renew(), onClose()) });
  }
  return (
    <RecordModal title="Body handover" onClose={onClose} onSubmit={go} pending={mutation.isPending} error={mutation.error?.code === "validation_failed" ? null : mutation.error} submitLabel="Record handover" intro="The body is handed over from the mortuary. A body is never held for dues.">
      <HandoverFields x={x} medicoLegal={medicoLegal} errors={errors} />
    </RecordModal>
  );
}

/** Propose correction: a death recorded in error goes to a second person (the medical superintendent) for approval. */
export function ProposeVoidDialog({ record, onClose }) {
  const mutation = useProposeDeathVoid(record.id);
  const x = useFields({ reason: "" });
  return (
    <Confirm
      title="Propose correction"
      intro={`Use this only if the death was recorded in error (for example on the wrong patient). A second person must approve it. Time of death recorded: ${record.death ? formatInstant(record.death.timeOfDeath) : ""}.`}
      mutation={mutation}
      schema={deathVoidProposalRequest}
      keyed
      buildBody={() => ({ version: record.version, reason: x.f.reason.trim() })}
      onClose={onClose}
      submitLabel="Send for approval"
      fields={(errors) => x.area("reason", "Why the death was recorded in error (at least 20 characters)", { required: true, max: L.voidReasonMax, errorOverride: errors.reason })}
    />
  );
}

/** Registrar report (the medical records officer): the date reported, the registration reference and whether the certificate copy was sent. */
export function RegistrarReportDialog({ record, onClose }) {
  const mutation = useRegistrarReport(record.id);
  const x = useFields({ reportedOn: "", registrationReference: "", certificateCopySent: false });
  const f = x.f;
  return (
    <Confirm
      title="Registrar report"
      intro="Record that the death was reported to the registrar of births and deaths."
      mutation={mutation}
      schema={registrarReportRequest}
      keyed
      onClose={onClose}
      submitLabel="Record registrar report"
      buildBody={() => ({ version: record.version, reportedOn: f.reportedOn, registrationReference: f.registrationReference.trim(), certificateCopySent: f.certificateCopySent })}
      fields={(errors) => (
        <Stack gap="sm">
          {x.day("reportedOn", "Reported on", { required: true, errorOverride: errors.reportedOn })}
          {x.text("registrationReference", "Registration reference", { required: true, max: L.registrationRefMax, errorOverride: errors.registrationReference })}
          {x.check("certificateCopySent", "The certificate copy was sent")}
        </Stack>
      )}
    />
  );
}

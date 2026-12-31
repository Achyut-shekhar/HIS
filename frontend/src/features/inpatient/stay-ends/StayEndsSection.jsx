// "Other ways the stay ends" (slice 25, E3 to E6, E11): on the chart's Discharge tab. With no record it offers Record LAMA, Refer out, Record death
// (the doctor) and Record absconding (the nurse), each only when the server's `youCan` says so. Once a way is recorded it shows the record, its steps
// and the buttons the caller may use (Withdraw, Patient left, Acknowledge, Sign certificate, Amend certificate, Relatives informed, Body left the
// ward, Body handover, Propose correction) and the prints. Every button follows the server's flags; the server checks again.
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import {
  BODY_DESTINATION_LABELS,
  DUES_STATUS_LABELS,
  END_RECORD_KIND_LABELS,
  END_RECORD_STATUS_LABELS,
  HANDOVER_TO_LABELS,
  LAMA_REASON_LABELS,
  MANNER_OF_DEATH_LABELS,
  REFERRAL_CONDITION_LABELS,
  REFERRAL_ESCORT_LABELS,
  REFERRAL_REASON_LABELS,
  REFERRAL_TRANSPORT_LABELS,
  REGISTRAR_STATE_LABELS,
  SUMMARY_SENT_VIA_LABELS,
  SUMMARY_TITLE_BY_END,
} from "@his/shared/contracts/stay-ends";
import { Money } from "../../../shared/Money.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { usePrintSummaryData } from "../discharge/discharge.queries.js";
import { SummarySlip } from "../discharge/SummarySlip.jsx";
import { AbscondingDialog, DeathDialog, LamaDialog, ReferralDialog } from "./RecordDialogs.jsx";
import { CertificateSlip, LamaFormSlip, ReferralLetterSlip } from "./Slips.jsx";
import {
  AcknowledgeDialog,
  AmendCertificateDialog,
  BodyHandoverDialog,
  BodyLeftDialog,
  EndDepartureDialog,
  ProposeVoidDialog,
  RelativesInformedDialog,
  SignCertificateDialog,
  WithdrawDialog,
} from "./StepDialogs.jsx";
import { useAdmissionEndRecord, usePrintCertificateData, usePrintLamaFormData, usePrintReferralLetterData } from "./stay-ends.queries.js";
import { stayEndRefusalText } from "./words.js";

const Fact = ({ label, children }) => (
  <Stack gap={0}>
    <Text size="xs" c="dimmed">
      {label}
    </Text>
    <Text size="sm" component="div">
      {children}
    </Text>
  </Stack>
);
const yesNo = (v) => (v ? "Yes" : "No");
const who = (p) => p?.fullName ?? "";

function Details({ record }) {
  const { lama, referral, abscond, death } = record;
  if (lama) {
    return (
      <Stack gap={6} aria-label="LAMA details">
        <Fact label="Reason">{LAMA_REASON_LABELS[lama.reasonCategory]}: {lama.reasonText}</Fact>
        <Fact label="Risks explained">{lama.risksExplained} (by {who(lama.counselledBy)})</Fact>
        <Fact label="Form signed">
          {lama.formSignedBy === "RELATIVE" ? `${lama.signerName} (${lama.signerRelation})` : "The patient"} on {formatInstant(lama.formSignedAt)}, witness {who(lama.witness)}
          {lama.paperFormNo ? `, paper form ${lama.paperFormNo}` : ""}
        </Fact>
      </Stack>
    );
  }
  if (referral) {
    return (
      <Stack gap={6} aria-label="Referral details">
        <Fact label="Reason">{REFERRAL_REASON_LABELS[referral.reasonCategory]}: {referral.reasonText}</Fact>
        <Fact label="Receiving hospital">
          {referral.receivingHospital}, accepted by {referral.acceptedBy.name} ({referral.acceptedBy.department}){referral.acceptanceConfirmed ? `, confirmed ${formatInstant(referral.acceptanceConfirmedAt)}` : ", acceptance not confirmed"}
        </Fact>
        <Fact label="How">
          Summary {SUMMARY_SENT_VIA_LABELS[referral.summarySentVia].toLowerCase()}; {REFERRAL_TRANSPORT_LABELS[referral.transport].toLowerCase()}; escort: {REFERRAL_ESCORT_LABELS[referral.escort].toLowerCase()}; condition {REFERRAL_CONDITION_LABELS[referral.condition].toLowerCase()}
        </Fact>
      </Stack>
    );
  }
  if (abscond) {
    return (
      <Stack gap={6} aria-label="Absconding details">
        <Fact label="Noticed">{formatInstant(abscond.noticedAt)}, last seen {formatInstant(abscond.lastSeenAt)}</Fact>
        <Fact label="Search done">{abscond.searchDone}</Fact>
        <Fact label="Informed">
          Medical superintendent {formatInstant(abscond.msInformedAt)}; relatives: {abscond.relatives?.informed ? `${abscond.relatives.name} (${abscond.relatives.relation})` : "no"}; security: {yesNo(abscond.securityInformed)}; police:{" "}
          {abscond.police.informed ? `${abscond.police.station}${abscond.police.reference ? `, ${abscond.police.reference}` : ""}` : `not told (${abscond.police.reason})`}
        </Fact>
        <Fact label="Medical superintendent">
          {abscond.acknowledgement ? `Acknowledged by ${who(abscond.acknowledgement.by)} ${formatInstant(abscond.acknowledgement.at)}` : "Not yet acknowledged"}
        </Fact>
      </Stack>
    );
  }
  if (death) {
    const cert = death.certificate;
    return (
      <Stack gap={6} aria-label="Death details">
        <Fact label="Time of death">
          {formatInstant(death.timeOfDeath)}; resuscitation {death.resuscitationAttempted ? `attempted (${death.resuscitationNote})` : "not attempted"}
        </Fact>
        <Fact label="Cause of death">
          {death.cause.immediate.text}
          {death.cause.antecedentB ? `, due to ${death.cause.antecedentB.text}` : ""}
          {death.cause.antecedentC ? `, due to ${death.cause.antecedentC.text}` : ""}. Underlying cause: {death.cause.underlying.text}. {MANNER_OF_DEATH_LABELS[death.cause.mannerOfDeath]}.
        </Fact>
        {death.medicoLegal && <Fact label="Medico-legal">Yes{death.medicoLegalNote ? `: ${death.medicoLegalNote}` : ""}</Fact>}
        <Fact label="Certificate">{cert.latestVersionNo ? `Signed, version ${cert.latestVersionNo}` : "Not signed yet"}</Fact>
        {death.bodyLeft && (
          <Fact label="Body">
            Left the ward {formatInstant(death.bodyLeft.at)} ({BODY_DESTINATION_LABELS[death.bodyLeft.destination].toLowerCase()})
            {death.handover ? `; handed to ${HANDOVER_TO_LABELS[death.handover.handedTo].toLowerCase()} ${formatInstant(death.handover.handedAt)}` : ""}
          </Fact>
        )}
        <Fact label="Registrar">
          {REGISTRAR_STATE_LABELS[death.registrarState]}, due {formatDay(death.registrarDueDate)}
        </Fact>
      </Stack>
    );
  }
  return null;
}

function Steps({ record }) {
  if (record.steps.length === 0) return null;
  return (
    <Table withTableBorder aria-label="Steps">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Step</Table.Th>
          <Table.Th>Done</Table.Th>
          <Table.Th>When and by whom</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {record.steps.map((s) => (
          <Table.Tr key={s.code}>
            <Table.Td>{s.label}</Table.Td>
            <Table.Td>{s.done ? <Badge color="teal">Done</Badge> : <Badge color={s.overdue ? "red" : "gray"} variant="light">{s.overdue ? "Overdue" : "Not yet"}</Badge>}</Table.Td>
            <Table.Td>
              {s.done ? [s.at ? formatInstant(s.at) : null, s.by ? who(s.by) : null].filter(Boolean).join(", ") : s.dueDate ? `Due ${formatDay(s.dueDate)}` : ""}
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

function RecordView({ record, onOpen, onPrint, printing }) {
  const can = record.youCan;
  const live = record.status === "RECORDED" || record.status === "ENDED";
  const eventLabel = { LAMA: "Form signed", REFERRED: "Recorded", ABSCONDED: "Noticed", DEATH: "Time of death" }[record.kind];
  return (
    <Stack gap="sm" aria-label="Record of how the stay ended">
      <Group gap="xs">
        <Badge color={record.kind === "DEATH" ? "dark" : "orange"}>{END_RECORD_KIND_LABELS[record.kind]}</Badge>
        <Badge variant="light" color={live ? "green" : "gray"}>{END_RECORD_STATUS_LABELS[record.status]}</Badge>
        <Text size="sm">
          {eventLabel} {formatInstant(record.eventAt)}. Recorded by {who(record.recordedBy)} {formatInstant(record.recordedAt)}.
        </Text>
      </Group>
      <Text size="sm">
        Dues when recorded: {DUES_STATUS_LABELS[record.dues.status]}
        {record.dues.status === "OUTSTANDING" && (
          <>
            {" "}
            (<Money paise={-record.dues.balancePaise} />)
          </>
        )}
      </Text>
      {record.withdrawal && <Alert color="gray" role="status">Withdrawn by {who(record.withdrawal.by)} {formatInstant(record.withdrawal.at)}: {record.withdrawal.reason}</Alert>}
      {record.voided && <Alert color="gray" role="status">Recorded in error. Voided by approval {formatInstant(record.voided.at)}: {record.voided.reason}</Alert>}
      {record.death?.voidProposal && record.status !== "VOIDED" && (
        <Alert color="yellow" role="status">
          A correction of this death is waiting for approval.
        </Alert>
      )}
      <Details record={record} />
      <Steps record={record} />
      <Group gap="xs">
        {can.withdraw && <Button variant="default" onClick={() => onOpen("withdraw")}>Withdraw</Button>}
        {can.patientLeft && <Button onClick={() => onOpen("left")}>Patient left</Button>}
        {can.acknowledge && <Button onClick={() => onOpen("acknowledge")}>Acknowledge</Button>}
        {can.signCertificate && <Button onClick={() => onOpen("sign")}>Sign certificate</Button>}
        {can.amendCertificate && <Button variant="default" onClick={() => onOpen("amend")}>Amend certificate</Button>}
        {can.recordRelativesInformed && <Button variant="default" onClick={() => onOpen("relatives")}>Relatives informed</Button>}
        {can.recordBodyLeft && <Button variant="default" onClick={() => onOpen("bodyLeft")}>Body left the ward</Button>}
        {can.recordBodyHandover && <Button variant="default" onClick={() => onOpen("handover")}>Body handover</Button>}
        {can.proposeVoid && <Button variant="default" color="red" onClick={() => onOpen("void")}>Propose correction</Button>}
        {can.printLamaForm && <Button variant="default" loading={printing === "lama"} onClick={() => onPrint("lama")}>Print LAMA form</Button>}
        {can.printReferralLetter && <Button variant="default" loading={printing === "referral"} onClick={() => onPrint("referral")}>Print referral letter</Button>}
        {can.printCertificate && <Button variant="default" loading={printing === "certificate"} onClick={() => onPrint("certificate")}>Print certificate</Button>}
        {can.printDeathSummary && <Button variant="default" loading={printing === "summary"} onClick={() => onPrint("summary")}>Print death summary</Button>}
      </Group>
    </Stack>
  );
}

export function StayEndsSection({ chart }) {
  const admissionId = chart.admissionId;
  const query = useAdmissionEndRecord(admissionId);
  const [dialog, setDialog] = useState(null);
  const [printed, setPrinted] = useState(null);
  const [printError, setPrintError] = useState(null);
  const { printing, print } = usePrint();
  const certificate = usePrintCertificateData();
  const lama = usePrintLamaFormData();
  const referral = usePrintReferralLetterData();
  const summary = usePrintSummaryData();
  const data = query.data;
  const record = data?.endRecord ?? null;
  const close = () => setDialog(null);

  function onPrint(what) {
    setPrintError(null);
    const done = (slip) => (data) => {
      setPrinted({ slip, data });
      queueMicrotask(() => print("stay-end"));
    };
    const failed = (err) => setPrintError(err);
    if (what === "summary") return summary.mutate({ versionId: record.death.summaryVersionId }, { onSuccess: done("summary"), onError: failed });
    const mutation = { lama, referral, certificate }[what];
    mutation.mutate(record.id, { onSuccess: done(what), onError: failed });
  }
  const busy = lama.isPending ? "lama" : referral.isPending ? "referral" : certificate.isPending ? "certificate" : summary.isPending ? "summary" : null;

  if (!data) {
    return (
      <Card withBorder aria-label="Other ways the stay ends">
        <Title order={4} component="h3">Other ways the stay ends</Title>
        {query.error ? (
          <Alert color="red" role="alert" mt="xs">
            <Stack gap="xs">
              <Text size="sm">{stayEndRefusalText(query.error)}</Text>
              <Group>
                <Button size="xs" onClick={() => query.refetch()}>Try again</Button>
              </Group>
            </Stack>
          </Alert>
        ) : (
          <Center mt="md"><Loader /></Center>
        )}
      </Card>
    );
  }
  const top = data.youCan;
  const mayRecord = top.recordLama || top.referOut || top.recordDeath || top.recordAbsconding;
  const mayRecordNow = mayRecord && (record === null || record.status === "WITHDRAWN" || record.status === "VOIDED");
  return (
    <Card withBorder aria-label="Other ways the stay ends">
      <Stack gap="sm">
        <Title order={4} component="h3">Other ways the stay ends</Title>
        {record ? (
          <RecordView record={record} onOpen={setDialog} onPrint={onPrint} printing={busy} />
        ) : (
          <Text size="sm" c="dimmed">
            Nothing is recorded: the stay has not ended in any other way (LAMA, referral out, absconding or death).
          </Text>
        )}
        {mayRecordNow && (
          <Group gap="xs">
            {top.recordLama && <Button variant="default" onClick={() => setDialog("lama-new")}>Record LAMA</Button>}
            {top.referOut && <Button variant="default" onClick={() => setDialog("referral-new")}>Refer out</Button>}
            {top.recordDeath && <Button variant="default" color="dark" onClick={() => setDialog("death-new")}>Record death</Button>}
            {top.recordAbsconding && <Button variant="default" onClick={() => setDialog("abscond-new")}>Record absconding</Button>}
          </Group>
        )}
        {printError && <Alert color="red" role="alert">{stayEndRefusalText(printError)}</Alert>}
      </Stack>
      {dialog === "lama-new" && <LamaDialog admissionId={admissionId} chart={chart} onClose={close} />}
      {dialog === "referral-new" && <ReferralDialog admissionId={admissionId} onClose={close} />}
      {dialog === "death-new" && <DeathDialog admissionId={admissionId} chart={chart} onClose={close} />}
      {dialog === "abscond-new" && <AbscondingDialog admissionId={admissionId} chart={chart} onClose={close} />}
      {record && dialog === "withdraw" && <WithdrawDialog record={record} onClose={close} />}
      {record && dialog === "left" && <EndDepartureDialog record={record} onClose={close} />}
      {record && dialog === "acknowledge" && <AcknowledgeDialog record={record} onClose={close} />}
      {record && dialog === "sign" && <SignCertificateDialog record={record} onClose={close} />}
      {record && dialog === "amend" && <AmendCertificateDialog record={record} onClose={close} />}
      {record && dialog === "relatives" && <RelativesInformedDialog record={record} onClose={close} />}
      {record && dialog === "bodyLeft" && <BodyLeftDialog record={record} chart={chart} onClose={close} />}
      {record && dialog === "handover" && <BodyHandoverDialog record={record} chart={chart} onClose={close} />}
      {record && dialog === "void" && <ProposeVoidDialog record={record} onClose={close} />}
      {printing === "stay-end" && printed && (
        <PrintRoot>
          {printed.slip === "lama" && <LamaFormSlip print={printed.data} />}
          {printed.slip === "referral" && <ReferralLetterSlip print={printed.data} />}
          {printed.slip === "certificate" && <CertificateSlip print={printed.data} />}
          {printed.slip === "summary" && <SummarySlip print={printed.data} title={SUMMARY_TITLE_BY_END.DEATH} />}
        </PrintRoot>
      )}
    </Card>
  );
}

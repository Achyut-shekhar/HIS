// One insurance case (/billing/insurance/:caseId; Cashless insurance 1 to 6): the status and next step, the amounts (requested, approved, running bill,
// final approval, patient's and payer's part, credit, payments, deductions, outstanding), Eligibility, the next step's buttons (one form per step), the
// steps recorded so far as cards (with the documents sent and the release number of each copy that left), Print pre-authorisation form, and Close claim
// (directly only with nothing outstanding and nothing deducted, otherwise Propose closing for approval). Every button follows the server's `youCan` and `allowedSteps`; the
// server checks again. The policy number is shown only when the server sends it (billing.insurance.read). Nothing sensitive is in the address.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { CASE_FLAG_LABELS, CASE_ENDED_STATUSES, EVENT_KIND_LABELS, HOW_SENT_LABELS, POLICY_RELATIONSHIP_LABELS, DEDUCTION_REASON_LABELS, PAYER_DOCUMENT_LABELS, closable, eligibilityEditable } from "@his/shared/insurance-rules";
import { DOCUMENT_KIND_LABELS } from "@his/shared/records-rules";
import { PROBLEM } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { Link, useParams } from "react-router";
import { isUuid } from "../../../shared/ids.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { CloseDialog, closesDirectly, EligibilityDialog, PayerCreditDialog } from "./CaseDialogs.jsx";
import { PreauthFormSlip } from "./PreauthFormSlip.jsx";
import { StepDialog } from "./StepDialog.jsx";
import { useInsuranceCase, usePreauthFormData } from "./insurance.queries.js";
import { STATUS_COLORS, WARNING_FLAGS, insuranceWords } from "./words.js";

const DOC_LABELS = { ...DOCUMENT_KIND_LABELS, ...PAYER_DOCUMENT_LABELS };

function Fact({ label, children }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      {children}
    </div>
  );
}

function Amounts({ a }) {
  const rows = [
    ["Requested", a.requestedPaise],
    ["Approved", a.approvedPaise],
    ["Running bill", a.runningBillPaise],
    ["Final approved", a.finalApprovedPaise],
    ["Co-pay", a.coPayPaise],
    ["Non-payable items", a.nonPayablePaise],
    ["Final bill", a.finalBillPaise],
    ["Patient pays", a.patientPartPaise],
    ["Payer pays", a.payerPartPaise],
    ["Credit (Payer will pay)", a.creditPaise],
    ["Payments received", a.paymentsPaise],
    ["Deductions", a.deductionsPaise],
    ["Written off", a.writtenOffPaise],
  ].filter(([, p]) => p !== null && p !== undefined);
  return (
    <Group gap="xl" align="flex-end">
      {rows.map(([label, p]) => (
        <Fact key={label} label={label}>
          <Money paise={p} />
        </Fact>
      ))}
      <Fact label="Outstanding">
        <Money paise={a.outstandingPaise} fz={20} fw={800} />
      </Fact>
    </Group>
  );
}

function EventCard({ e }) {
  const d = e.details ?? {};
  const lines = [];
  if (e.amountPaise !== null) lines.push(["Amount", <Money key="a" paise={e.amountPaise} />]);
  if (e.reference) lines.push(["Reference", e.reference]);
  if (e.howSent) lines.push(["Sent by", HOW_SENT_LABELS[e.howSent]]);
  if (e.receivedOn) lines.push(["Received on", formatDay(e.receivedOn)]);
  if (e.deductionReason) lines.push(["Reason", DEDUCTION_REASON_LABELS[e.deductionReason]]);
  if (d.claimNumber) lines.push(["Claim number", d.claimNumber]);
  if (d.paymentReference) lines.push(["Payment reference", d.paymentReference]);
  if (d.provisionalDiagnosis) lines.push(["Diagnosis", `${d.provisionalDiagnosis}${d.diagnosisCode ? ` (${d.diagnosisCode})` : ""}`]);
  if (d.plannedTreatment) lines.push(["Planned treatment", d.plannedTreatment]);
  if (d.expectedDays) lines.push(["Expected days", d.expectedDays]);
  if (d.coPayPaise) lines.push(["Co-pay", <Money key="c" paise={d.coPayPaise} />]);
  if (d.nonPayablePaise) lines.push(["Non-payable items", <Money key="n" paise={d.nonPayablePaise} />]);
  return (
    <Card withBorder padding="sm" aria-label={EVENT_KIND_LABELS[e.kind]} data-event={e.id}>
      <Stack gap={4}>
        <Group justify="space-between">
          <Text fw={700}>{EVENT_KIND_LABELS[e.kind]}</Text>
          <Text size="xs" c="dimmed">
            {formatInstant(e.occurredAt)}
          </Text>
        </Group>
        {lines.map(([k, val]) => (
          <Text size="sm" key={k}>
            <Text span fw={600} inherit>
              {k}:
            </Text>{" "}
            {val}
          </Text>
        ))}
        {e.note && (
          <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
            {e.note}
          </Text>
        )}
        {e.documents.length > 0 && (
          <Text size="sm">
            <Text span fw={600} inherit>
              Documents sent:
            </Text>{" "}
            {e.documents.map((x) => DOC_LABELS[x] ?? x).join(", ")}
            {e.releaseNumber ? ` (release ${e.releaseNumber})` : ""}
          </Text>
        )}
        <Text size="xs" c="dimmed">
          Recorded {formatInstant(e.recordedAt)} by {e.recordedBy.fullName}
        </Text>
      </Stack>
    </Card>
  );
}

export function InsuranceCasePage() {
  const { caseId } = useParams();
  const valid = isUuid(caseId);
  const query = useInsuranceCase(caseId, { enabled: valid });
  const c = query.data?.case;
  const preauth = usePreauthFormData();
  const { printing, print } = usePrint();
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState(null);
  const [printed, setPrinted] = useState(null);

  const header = <PageHeader title={c ? `Claim ${c.ipNo}` : "Insurance case"} parents={[{ label: "Insurance cases", to: "/billing/insurance" }]} current="Claim" />;
  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        {header}
        <Alert color="gray" role="status" maw={520}>
          There is no insurance case at this address.
        </Alert>
      </Stack>
    );
  }
  if (!c) {
    return (
      <Stack maw={900}>
        {header}
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            <Group justify="space-between">
              <Text size="sm">{insuranceWords(query.error)}</Text>
              <Button size="xs" onClick={() => query.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }

  const ended = CASE_ENDED_STATUSES.includes(c.status);
  const canWrite = c.youCan.write && !ended;
  const e = c.eligibility;
  // E7: a direct Close claim only when nothing is outstanding and nothing was deducted or written off; every other close is a proposal (Propose closing).
  const closeDirect = closesDirectly(c.amounts);
  const closeOffered = !ended && c.youCan.close !== null && closable(c.status) && !c.closePending && (closeDirect ? c.youCan.close === "DIRECT" : true);
  const closeLabel = closeDirect ? "Close claim" : "Propose closing";
  const creditLive = c.credit && (c.credit.status === "PENDING" || c.credit.status === "APPROVED");
  const creditOffered = c.youCan.proposeCredit && !ended && c.finalBill?.current === true && c.amounts.payerPartPaise !== null && !creditLive && c.finalBill.duePaise > 0;

  function printForm() {
    preauth.mutate(
      { caseId: c.id },
      {
        onSuccess: (data) => {
          setPrinted(data.form);
          queueMicrotask(() => print("preauth"));
        },
      },
    );
  }

  return (
    <Stack maw={1100}>
      {header}
      <Group gap="xs">
        <Text size="sm">
          <Text span fw={700} inherit>
            {c.patient.fullName}
          </Text>
          , UHID{" "}
          <Text span ff="monospace" inherit>
            {formatUhid(c.patient.uhid)}
          </Text>
          . {c.payer.name}.
        </Text>
        <Badge variant="light" color={STATUS_COLORS[c.status] ?? "gray"}>
          {c.statusText}
        </Badge>
        {c.flags.map((f) => (
          <Badge key={f} size="sm" variant="light" color={WARNING_FLAGS.includes(f) ? "orange" : "gray"}>
            {CASE_FLAG_LABELS[f] ?? f}
          </Badge>
        ))}
        <Anchor component={Link} to={`/billing/inpatient-bills/${c.admissionId}`} size="sm">
          Open the inpatient bill
        </Anchor>
      </Group>
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {c.uploadOverdue && (
        <Alert color="orange" role="status" title="Upload overdue">
          The claim should have been submitted by {formatDay(c.uploadDeadline)} ({c.uploadDays} days after the gate pass).
        </Alert>
      )}
      {c.medicoLegal && (
        <Alert color="gray" role="note" title="Medico-legal stay">
          Documents go to the payer only with a release approved by the medical superintendent for the insurer.
        </Alert>
      )}
      {c.closePending && (
        <Alert color="blue" role="status" title="Closing proposed">
          {c.closePending.writeOffPaise > 0 ? (
            <>
              Write-off of <Money paise={c.closePending.writeOffPaise} />
            </>
          ) : (
            "Closing with the deductions"
          )}{" "}
          proposed by {c.closePending.proposedBy.fullName} on {formatInstant(c.closePending.proposedAt)}: {c.closePending.reason}. It waits for approval: the billing head, or the medical superintendent above the head's limit.
        </Alert>
      )}

      <Card withBorder aria-label="Next step">
        <Stack gap="sm">
          <Title order={3} size="h4">
            Next step
          </Title>
          <Text size="sm">{c.nextStep.text}</Text>
          <Text size="xs" c="dimmed">
            Waiting {c.waitedText} in this status. Admitted {formatInstant(c.admission.admittedAt)}, {c.admission.department.name}
            {c.admission.ward ? `, ${c.admission.ward.name}` : ""}
            {c.admission.bed ? `, bed ${c.admission.bed.code}` : ""}.
          </Text>
          {canWrite && (
            <Group>
              {c.allowedSteps.map((k) => (
                <Button key={k} variant={c.nextStep.kind === k ? "filled" : "default"} onClick={() => setDialog({ step: k })}>
                  {EVENT_KIND_LABELS[k]}
                </Button>
              ))}
              {creditOffered && <Button variant={c.nextStep.code === "PAYER_PART_TO_COLLECT" ? "filled" : "default"} onClick={() => setDialog({ credit: true })}>Propose Payer will pay</Button>}
              {closeOffered && (
                <Button variant="default" onClick={() => setDialog({ close: true })}>
                  {closeLabel}
                </Button>
              )}
            </Group>
          )}
          {!canWrite && (c.youCan.proposeCredit || closeOffered) && !ended && (
            <Group>
              {creditOffered && <Button variant="default" onClick={() => setDialog({ credit: true })}>Propose Payer will pay</Button>}
              {closeOffered && <Button variant="default" onClick={() => setDialog({ close: true })}>{closeLabel}</Button>}
            </Group>
          )}
          {creditLive && (
            <Text size="sm" aria-label="Credit">
              Payer will pay <Money paise={c.credit.amountPaise} />
              {c.credit.payerReference ? ` (reference ${c.credit.payerReference})` : ""}: {c.credit.status === "APPROVED" ? "approved" : c.credit.status === "PENDING" ? "waiting for the billing head" : c.credit.status.toLowerCase()}
            </Text>
          )}
        </Stack>
      </Card>

      <Card withBorder aria-label="Amounts">
        <Stack gap="sm">
          <Title order={3} size="h4">
            Amounts
          </Title>
          <Amounts a={c.amounts} />
        </Stack>
      </Card>

      <Card withBorder aria-label="Eligibility">
        <Stack gap="sm">
          <Group justify="space-between">
            <Title order={3} size="h4">
              Eligibility
            </Title>
            <Group gap="xs">
              {e && (
                <Button variant="default" size="xs" leftSection={<IconPrinter size={14} aria-hidden="true" />} loading={preauth.isPending} onClick={printForm}>
                  Print pre-authorisation form
                </Button>
              )}
              {canWrite && eligibilityEditable(c.status) && (
                <Button size="xs" variant={e ? "default" : "filled"} onClick={() => setDialog({ eligibility: true })}>
                  {e ? "Correct eligibility" : "Check eligibility"}
                </Button>
              )}
            </Group>
          </Group>
          {preauth.error && (
            <Alert color="red" role="alert">
              {insuranceWords(preauth.error)}
            </Alert>
          )}
          {!e ? (
            <Text size="sm" c="dimmed">
              Eligibility is not recorded yet.
            </Text>
          ) : (
            <Stack gap="xs">
              <SimpleGrid cols={{ base: 1, sm: 3 }}>
                {e.policyNumber !== null && (
                  <Fact label="Policy or card number">
                    <Text size="sm" ff="monospace">
                      {e.policyNumber}
                    </Text>
                  </Fact>
                )}
                <Fact label="Member">
                  <Text size="sm">
                    {e.memberName} ({POLICY_RELATIONSHIP_LABELS[e.relationship]})
                  </Text>
                </Fact>
                <Fact label="Valid until">
                  <Text size="sm">{formatDay(e.policyValidUntil)}</Text>
                </Fact>
                <Fact label="ID proof, last 4">
                  <Text size="sm">
                    {e.idProof.type} ...{e.idProof.last4}
                  </Text>
                </Fact>
                <Fact label="Sum insured">
                  <Money paise={e.sumInsuredPaise} empty="Not stated" />
                </Fact>
                <Fact label="Co-pay">
                  <Text size="sm">{e.coPayPercent === null ? "Not stated" : `${e.coPayPercent}%`}</Text>
                </Fact>
                <Fact label="Eligible bed class or room rent">
                  <Text size="sm">{e.eligibleBedClass ?? (e.eligibleRoomRentPaise !== null ? <Money paise={e.eligibleRoomRentPaise} /> : "Not stated")}</Text>
                </Fact>
                <Fact label="Consent to share records signed on">
                  <Text size="sm">{e.consentSignedOn ? formatDay(e.consentSignedOn) : "Not recorded"}</Text>
                </Fact>
              </SimpleGrid>
              <Group gap="xs">
                <Badge color={e.checks.payerMatches ? "green" : "red"} variant="light">
                  {e.checks.payerMatches ? "Payer matches" : "Payer does not match"}
                </Badge>
                <Badge color={e.checks.policyValid ? "green" : "orange"} variant="light">
                  {e.checks.policyValid ? "Policy valid on admission" : "Policy not valid on admission"}
                </Badge>
                {e.checks.patientMayPayDifference && (
                  <Badge color="orange" variant="light">
                    Patient may pay the difference
                  </Badge>
                )}
              </Group>
              <Text size="xs" c="dimmed">
                Recorded {formatInstant(e.recordedAt)} by {e.recordedBy.fullName}
              </Text>
            </Stack>
          )}
        </Stack>
      </Card>

      <Card withBorder aria-label="Steps recorded">
        <Stack gap="sm">
          <Title order={3} size="h4">
            Steps recorded
          </Title>
          {c.events.length === 0 ? (
            <Text size="sm" c="dimmed">
              Nothing is recorded yet.
            </Text>
          ) : (
            [...c.events].reverse().map((ev) => <EventCard key={ev.id} e={ev} />)
          )}
        </Stack>
      </Card>

      {dialog?.step && <StepDialog kind={dialog.step} caseView={c} onClose={() => setDialog(null)} />}
      {dialog?.eligibility && <EligibilityDialog caseView={c} onClose={() => setDialog(null)} />}
      {dialog?.close && (
        <CloseDialog
          caseView={c}
          onClose={() => setDialog(null)}
          onDone={(what) => setNotice(what === "PROPOSED" ? "Closing is proposed. It is decided in Approvals: the billing head, or the medical superintendent above the head's limit." : "The claim is closed.")}
        />
      )}
      {dialog?.credit && (
        <PayerCreditDialog
          caseId={c.id}
          finalBillId={c.finalBill.id}
          payerPartPaise={c.amounts.payerPartPaise}
          duePaise={c.finalBill.duePaise}
          onClose={() => setDialog(null)}
          onDone={() => setNotice("Payer will pay is proposed. The billing head approves it in Approvals.")}
        />
      )}
      {printing === "preauth" && printed && (
        <PrintRoot>
          <PreauthFormSlip form={printed} />
        </PrintRoot>
      )}
    </Stack>
  );
}

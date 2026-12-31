// The insurance card of the inpatient bill page (slice 27): for an admission whose payer is an insurer, a TPA or a scheme, the claim's status and next step
// with a link to the case, the approved amounts, and after the payer's final approval Payer pays and Patient pays. "Payer will pay" is proposed from here
// once the patient's part has been collected (the amount still due then equals the payer's part); the amount is the server's. It reads
// GET /billing/admissions/:id/insurance and shows nothing for a cash admission or for a reader without billing.insurance.read.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Group, Stack, Text, Title } from "@mantine/core";
import { CASE_FLAG_LABELS } from "@his/shared/insurance-rules";
import { Link } from "react-router";
import { Money } from "../../../shared/Money.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { PayerCreditDialog } from "./CaseDialogs.jsx";
import { useAdmissionInsurance } from "./insurance.queries.js";
import { STATUS_COLORS, WARNING_FLAGS } from "./words.js";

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

/** Props: the admission, the live final bill ({ id } or null), whether it is current, whether the caller may propose a credit, whether one is live, and the amount due now. */
export function InsuranceCard({ admissionId, finalBill, current, mayProposeCredit, creditLive, duePaise }) {
  const { can } = useAuth();
  const mayRead = can(BILLING_PERMISSIONS.insuranceRead, { hospitalWide: true });
  const query = useAdmissionInsurance(admissionId, { enabled: mayRead });
  const [dialog, setDialog] = useState(false);
  const [notice, setNotice] = useState(null);
  const b = query.data?.insurance;
  if (!mayRead || !b) return null;
  const hasFinal = b.finalApprovedPaise !== null;
  const patientFirst = hasFinal && duePaise > 0 && duePaise !== b.payerPaysPaise;
  const offer = hasFinal && mayProposeCredit && current && !creditLive && duePaise > 0 && duePaise === b.payerPaysPaise;
  return (
    <Card withBorder aria-label="Insurance">
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={3} size="h4">
            Insurance claim
          </Title>
          <Anchor component={Link} to={`/billing/insurance/${b.caseId}`} size="sm">
            Open the claim
          </Anchor>
        </Group>
        <Group gap="xs">
          <Text size="sm">{b.payer.name}</Text>
          <Badge variant="light" color={STATUS_COLORS[b.status] ?? "gray"}>
            {b.statusText}
          </Badge>
          {b.flags.map((f) => (
            <Badge key={f} size="sm" variant="light" color={WARNING_FLAGS.includes(f) ? "orange" : "gray"}>
              {CASE_FLAG_LABELS[f] ?? f}
            </Badge>
          ))}
        </Group>
        <Text size="sm">Next: {b.nextStep.text}</Text>
        <Group gap="xl">
          {b.approvedPaise !== null && (
            <Fact label="Pre-authorisation approved">
              <Money paise={b.approvedPaise} />
            </Fact>
          )}
          {hasFinal && (
            <>
              <Fact label="Final approved">
                <Money paise={b.finalApprovedPaise} />
              </Fact>
              <Fact label="Payer pays">
                <Money paise={b.payerPaysPaise} fw={700} />
              </Fact>
              <Fact label="Patient pays">
                <Money paise={b.patientPaysPaise} fw={700} />
              </Fact>
            </>
          )}
          {b.finalApprovalReference && (
            <Fact label="Final approval reference">
              <Text size="sm">{b.finalApprovalReference}</Text>
            </Fact>
          )}
        </Group>
        {notice && (
          <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
            {notice}
          </Alert>
        )}
        {patientFirst && (
          <Text size="xs" c="dimmed">
            Collect the patient's part first as a settlement. Then Payer will pay can be proposed for the payer's part.
          </Text>
        )}
        {offer && (
          <Group>
            <Button variant="default" onClick={() => setDialog(true)}>
              Propose Payer will pay
            </Button>
          </Group>
        )}
      </Stack>
      {dialog && (
        <PayerCreditDialog
          caseId={b.caseId}
          finalBillId={finalBill.id}
          payerPartPaise={b.payerPaysPaise}
          duePaise={duePaise}
          onClose={() => setDialog(false)}
          onDone={() => setNotice("Payer will pay is proposed. The billing head approves it in Approvals.")}
        />
      )}
    </Card>
  );
}

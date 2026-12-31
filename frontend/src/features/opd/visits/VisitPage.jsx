// One OPD visit (GET /opd/visits/:id): its status, the token (with Print
// token), the fee, and Cancel visit (front office: while the fee is due, or
// waiting for the doctor with no fee paid; never once called in).
//
// - The fee says what happens to it (due at the cashier, paid, billed to the
//   panel, no fee, no price set, cancelled). The amount shows only when the
//   API sends it (users who may collect fees or see charges); nothing here
//   works one out. A cancelled visit has no fee to collect.
// - A cancelled visit's token is not printed again.
// - Just after it was made, a box says what to do next: print the token, or
//   send the patient to the cashier.
// - The token slip prints from this screen (shared/print.jsx): nothing about
//   the patient goes in the address.
import { useState } from "react";
import { Alert, Anchor, Button, Card, Center, Group, Loader, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { Link, useLocation, useParams } from "react-router";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { FIND_A_PATIENT, patientRecordCrumb } from "../crumbs.js";
import { useVisit } from "../opd.queries.js";
import { OPD_PERMISSIONS } from "../permissions.js";
import { TokenSlip } from "../print/TokenSlip.jsx";
import { feeStatusWords, payerWords, visitTypeWords } from "../words.js";
import { CancelVisitDialog } from "./CancelVisitDialog.jsx";
import { StatusBadge, VisitPatientLine } from "./parts.jsx";
import { VitalsSetView } from "../vitals/parts.jsx";
import { useVisitVitals } from "../vitals/vitals.queries.js";
import { SignedNote } from "../consultation/SignedNote.jsx";
import { useVisitNote } from "../consultation/consultation.queries.js";
import { OrderItemsList } from "../orders/OrderItemsList.jsx";
import { useVisitOrders } from "../orders/orders.queries.js";
import { PrescriptionsList } from "../prescriptions/PrescriptionsList.jsx";
import { useVisitPrescriptions } from "../prescriptions/prescriptions.queries.js";
import { LabResultsCard } from "../../lab/index.js";
import { ImagingCard } from "../../radiology/index.js";
import { FeedbackActions } from "../../quality/index.js";
import { OutcomeSummary } from "../outcome/OutcomeSummary.jsx";
import { useVisitOutcome } from "../outcome/outcome.queries.js";

const PATIENT_READ = "patients.patient.read";
const PAYMENT_COLLECT = "billing.payment.collect";
const CHARGE_READ = "billing.charge.read";

function Field({ label, children }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text component="div">{children}</Text>
    </div>
  );
}

/**
 * Front office may cancel a visit with the fee due, or one waiting for the
 * doctor with no fee paid (a panel visit, no fee, no price set): never once
 * a receipt exists or the doctor has called it in. The server checks the
 * same (409 invalid_state).
 */
const mayBeCancelled = (visit) => (visit?.status === "REGISTERED" || visit?.status === "WAITING") && visit.fee?.status !== "PAID";

function FeeCard({ fee, cancelled, mayCollect }) {
  const amount = typeof fee?.amountPaise === "number" && !cancelled ? fee.amountPaise : null;
  return (
    <Card withBorder>
      <Stack gap="xs">
        <Title order={3} size="h4">
          Fee
        </Title>
        <Text>{feeStatusWords(fee?.status)}</Text>
        {amount !== null && (
          <Text>
            Amount: <Money paise={amount} fw={700} />
          </Text>
        )}
        {fee?.status === "PAID" && mayCollect && isUuid(fee.receiptId) && (
          <Anchor component={Link} to={`/billing/cashier/receipts/${fee.receiptId}`}>
            Open the receipt
          </Anchor>
        )}
        {fee?.status === "DUE" && !cancelled && mayCollect && (
          <Anchor component={Link} to="/billing/cashier">
            Collect it at Cashier
          </Anchor>
        )}
      </Stack>
    </Card>
  );
}

function NextStep({ visit }) {
  if (visit.token) {
    return (
      <Alert color="green" title="Visit created" role="status">
        Token {visit.token.no}. Print the token and send the patient to {visit.doctor.fullName}.
      </Alert>
    );
  }
  if (visit.status === "REGISTERED") {
    return (
      <Alert color="blue" title="Visit created" role="status">
        Send the patient to the cashier to pay the consultation fee. The token is given there.
      </Alert>
    );
  }
  return null;
}

export function VisitPage() {
  const { visitId } = useParams();
  const valid = isUuid(visitId);
  const query = useVisit(visitId, { enabled: valid });
  const location = useLocation();
  const { can } = useAuth();
  const [cancelling, setCancelling] = useState(false);
  const { printing, print } = usePrint();
  const visit = query.data;
  const mayCancel = can(OPD_PERMISSIONS.visitCancel, { hospitalWide: true }) && mayBeCancelled(visit);
  const cancelled = visit?.status === "CANCELLED";
  const printable = Boolean(visit?.token) && !cancelled;
  const mayCollect = can(PAYMENT_COLLECT, { hospitalWide: true });
  const mayReadVitals = can("opd.vitals.read", { hospitalWide: true }) || can("opd.vitals.record", { hospitalWide: true });
  const mayRecordVitals = can("opd.vitals.record", { hospitalWide: true });
  const mayReadNote = can("opd.note.read", { hospitalWide: true });
  const mayConsultNote = can("opd.consult.note");
  const mayReadOrders = can(OPD_PERMISSIONS.orderRead, { hospitalWide: true });
  const mayReadPrescriptions = can(OPD_PERMISSIONS.prescriptionRead, { hospitalWide: true });
  const mayReadOutcome = can(OPD_PERMISSIONS.outcomeRead, { hospitalWide: true });
  const mayReadBill = mayCollect || can(CHARGE_READ, { hospitalWide: true });
  const ordersQuery = useVisitOrders(visitId, { enabled: valid && Boolean(visit) && mayReadOrders });
  const prescriptionsQuery = useVisitPrescriptions(visitId, { enabled: valid && Boolean(visit) && mayReadPrescriptions });
  const outcomeQuery = useVisitOutcome(visitId, { enabled: valid && Boolean(visit) && mayReadOutcome && (visit.status === "IN_CONSULTATION" || visit.status === "COMPLETED") });
  const vitalsQuery = useVisitVitals(visitId, { enabled: valid && Boolean(visit) && mayReadVitals });
  const noteQuery = useVisitNote(visitId, { enabled: valid && Boolean(visit) && mayReadNote });
  const parents = visit && can(PATIENT_READ, { hospitalWide: true }) ? [FIND_A_PATIENT, patientRecordCrumb(visit.patient.id)] : [];

  const header = (
    <PageHeader
      title="OPD visit"
      parents={parents}
      action={
        visit && (
          <>
            {mayRecordVitals && (visit.status === "WAITING" || visit.status === "IN_CONSULTATION") && (
              <Button component={Link} to={`/opd/visits/${visit.id}/vitals`} variant="light">
                Record vitals
              </Button>
            )}
            {mayConsultNote && noteQuery.data?.mine && (visit.status === "IN_CONSULTATION" || visit.status === "COMPLETED") && (
              <Button component={Link} to={`/opd/visits/${visit.id}/consultation`}>
                Consultation
              </Button>
            )}
            {mayReadBill && visit.status !== "CANCELLED" && (
              <Button component={Link} to={`/opd/visits/${visit.id}/bill`} variant="default">
                OPD bill
              </Button>
            )}
            {printable && (
              <Button leftSection={<IconPrinter size={16} aria-hidden="true" />} onClick={() => print("token")}>
                Print token
              </Button>
            )}
            {mayCancel && (
              <Button variant="default" color="red" onClick={() => setCancelling(true)}>
                Cancel visit
              </Button>
            )}
          </>
        )
      }
    />
  );

  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        {header}
        <Alert color="gray" role="status" maw={520}>
          There is no visit at this address. Open it from the patient&apos;s record.
        </Alert>
      </Stack>
    );
  }
  if (!visit) {
    return (
      <Stack maw={900}>
        {header}
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            <Stack gap="xs">
              <Text size="sm">{describeError(query.error).message}</Text>
              <Group>
                <Button size="xs" onClick={() => query.refetch()}>
                  Try again
                </Button>
              </Group>
            </Stack>
          </Alert>
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }

  const justCreated = location.state?.justCreated === true;
  return (
    <Stack maw={900}>
      {header}
      <Card withBorder>
        <VisitPatientLine patient={visit.patient} />
      </Card>
      {justCreated && <NextStep visit={visit} />}
      <Card withBorder>
        <Stack gap="sm">
          <Group justify="space-between">
            <Group gap="sm">
              <StatusBadge status={visit.status} dayState={visit.dayState} />
              <Text>
                Visit no.{" "}
                <Text span ff="monospace" inherit>
                  {visit.visitNo}
                </Text>
              </Text>
            </Group>
            <Text>{formatDay(visit.serviceDate)}</Text>
          </Group>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Field label="Department">{visit.department.name}</Field>
            <Field label="Doctor">{visit.doctor.fullName}</Field>
            <Field label="Visit type">{visitTypeWords(visit.visitType)}</Field>
            <Field label="Consultation">{visit.service.name}</Field>
            <Field label="Payer">{payerWords(visit.payer)}</Field>
            <Field label="Token">
              {printable && (
                <Text fw={800} fz={28} component="span">
                  {visit.token.no}
                </Text>
              )}
              {cancelled && visit.token && `${visit.token.no} (cancelled)`}
              {!visit.token && "Not given yet"}
            </Field>
          </SimpleGrid>
        </Stack>
      </Card>
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <FeeCard fee={visit.fee} cancelled={cancelled} mayCollect={mayCollect} />
        <Card withBorder>
          <Stack gap="xs">
            <Title order={3} size="h4">
              Times
            </Title>
            <Text size="sm">Created: {formatInstant(visit.times.createdAt)}</Text>
            {visit.token && <Text size="sm">Token given: {formatInstant(visit.token.issuedAt)}</Text>}
            {visit.times.calledAt && <Text size="sm">Called in: {formatInstant(visit.times.calledAt)}</Text>}
            {visit.times.completedAt && <Text size="sm">Finished: {formatInstant(visit.times.completedAt)}</Text>}
            {visit.times.cancelledAt && <Text size="sm">Cancelled: {formatInstant(visit.times.cancelledAt)}</Text>}
            {visit.notSeenAt && <Text size="sm">Closed as not seen: {formatInstant(visit.notSeenAt)}</Text>}
            {visit.notSeenBy?.fullName && <Text size="sm">Closed by: {visit.notSeenBy.fullName}</Text>}
            {visit.notSeenReason && <Text size="sm">Why it was closed as not seen: {visit.notSeenReason}</Text>}
            {visit.cancelReason && <Text size="sm">Why it was cancelled: {visit.cancelReason}</Text>}
          </Stack>
        </Card>
      </SimpleGrid>
      {printable ? (
        <Card withBorder>
          <Stack gap="xs">
            <Title order={3} size="h4">
              Token slip
            </Title>
            <TokenSlip visit={visit} />
          </Stack>
        </Card>
      ) : (
        visit.status === "REGISTERED" && (
          <Text c="dimmed" size="sm">
            No token yet: the fee is due at the cashier, who gives the token.
          </Text>
        )
      )}
      {mayReadVitals && (
        <Card withBorder aria-label="Vitals">
          <Stack gap="sm">
            <Title order={3} size="h4">
              Vitals
            </Title>
            {vitalsQuery.isLoading ? (
              <Text size="sm" c="dimmed">
                Reading vitals...
              </Text>
            ) : vitalsQuery.data?.sets?.length > 0 ? (
              vitalsQuery.data.sets.map((s) => <VitalsSetView key={s.id} set={s} />)
            ) : (
              <Text size="sm" c="dimmed">
                No vitals recorded for this visit yet.
              </Text>
            )}
          </Stack>
        </Card>
      )}
      {mayReadOrders && (
        <Card withBorder aria-label="Orders">
          <Stack gap="sm">
            <Title order={3} size="h4">
              Orders
            </Title>
            {ordersQuery.isLoading ? (
              <Text size="sm" c="dimmed">
                Reading orders...
              </Text>
            ) : ordersQuery.data?.items?.length > 0 ? (
              <OrderItemsList items={ordersQuery.data.items} />
            ) : (
              <Text size="sm" c="dimmed">
                Nothing ordered in this visit.
              </Text>
            )}
          </Stack>
        </Card>
      )}
      {mayReadOrders && visit && <LabResultsCard visitId={visit.id} />}
      {mayReadOrders && visit && <ImagingCard visitId={visit.id} />}
      {mayReadPrescriptions && (
        <Card withBorder aria-label="Prescriptions">
          <Stack gap="sm">
            <Title order={3} size="h4">
              Prescriptions
            </Title>
            {prescriptionsQuery.isLoading ? (
              <Text size="sm" c="dimmed">
                Reading prescriptions...
              </Text>
            ) : prescriptionsQuery.data?.prescriptions?.length > 0 ? (
              <PrescriptionsList prescriptions={prescriptionsQuery.data.prescriptions} />
            ) : (
              <Text size="sm" c="dimmed">
                Nothing prescribed in this visit.
              </Text>
            )}
          </Stack>
        </Card>
      )}
      {mayReadOutcome && (visit.status === "IN_CONSULTATION" || visit.status === "COMPLETED") && (
        <Card withBorder aria-label="Outcome">
          <Stack gap="sm">
            <Title order={3} size="h4">
              Outcome
            </Title>
            {outcomeQuery.isLoading ? (
              <Text size="sm" c="dimmed">
                Reading outcome...
              </Text>
            ) : outcomeQuery.isError ? (
              <Text size="sm" c="red" role="alert">
                {describeError(outcomeQuery.error).message}
              </Text>
            ) : (
              <OutcomeSummary outcome={outcomeQuery.data?.outcome ?? null} />
            )}
          </Stack>
        </Card>
      )}
      {mayReadNote && (
        <Card withBorder aria-label="Consultation note">
          <Stack gap="sm">
            <Title order={3} size="h4">
              Consultation note
            </Title>
            {noteQuery.isLoading ? (
              <Text size="sm" c="dimmed">
                Reading consultation note...
              </Text>
            ) : noteQuery.data?.note?.versions?.length > 0 ? (
              <SignedNote note={noteQuery.data.note} />
            ) : (
              <Text size="sm" c="dimmed">
                No signed consultation note yet.
              </Text>
            )}
          </Stack>
        </Card>
      )}
      {visit.status === "COMPLETED" && <FeedbackActions source={{ kind: "OPD_VISIT", encounterId: visit.id }} />}
      {printing === "token" && printable && (
        <PrintRoot>
          <TokenSlip visit={visit} />
        </PrintRoot>
      )}
      {mayCancel && <CancelVisitDialog visit={visit} opened={cancelling} onClose={() => setCancelling(false)} onRefused={() => query.refetch()} />}
    </Stack>
  );
}

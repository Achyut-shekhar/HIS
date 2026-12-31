// One admission (Admission 2 to 7), GET /inpatient/admissions/:id: who and where, the estimate, the deposit status,
// the consent, the bed with its wristband, and the live transfer. What each user may do comes from the server's
// `youCan` (and their permissions); a ward nurse's copy carries no money. Cards stay on one page so the desk sees
// what still blocks an allotment.
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, SimpleGrid, Stack, Text } from "@mantine/core";
import { Link, useParams } from "react-router";
import { PROBLEM } from "@his/shared/problems";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { AdmissionInsuranceLine, ChangePayerButton } from "../../billing/index.js";
import { PatientBanner } from "../../patients/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { useAdmission } from "../inpatient.queries.js";
import { INPATIENT_PERMISSIONS } from "../permissions.js";
import { ReceiveDialog } from "../ward/ReceiveDialog.jsx";
import { admissionRefusalText, admissionStatusWords, urgencyWords, wardTypeWords } from "../words.js";
import { BedCard } from "./BedCard.jsx";
import { ConsentCard } from "./ConsentCard.jsx";
import { DepositCard } from "./DepositCard.jsx";
import { EstimateCard } from "./EstimateCard.jsx";
import { TransferCard } from "./TransferCard.jsx";

// Written out here: the colour contrast check reads the names in the file.
const ADMISSION_STATUS_COLOR = Object.freeze({ STARTED: "blue", ALLOTTED: "orange", IN_WARD: "green", CANCELLED: "gray" });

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

const payerWords = (payer) => (payer.kind === "CASH" ? "Cash" : `Panel: ${payer.priceListName}, reference ${payer.reference}`);

export function AdmissionPage({ parents = [{ label: "Admissions", to: "/inpatient/admissions" }] }) {
  const { admissionId } = useParams();
  const valid = isUuid(admissionId);
  const { can } = useAuth();
  const query = useAdmission(admissionId, { enabled: valid });
  const [receiving, setReceiving] = useState(false);
  const admission = query.data?.admission;
  const header = <PageHeader title="Admission" parents={parents} />;

  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        {header}
        <Alert color="gray" role="status" maw={520}>
          There is no admission at this address, or it is not in your ward. Open it from the list.
        </Alert>
      </Stack>
    );
  }
  if (!admission) {
    return (
      <Stack maw={900}>
        {header}
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            <Stack gap="xs">
              <Text size="sm">{admissionRefusalText(query.error)}</Text>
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

  const mayManage = admission.youCan?.manage === true;
  const live = admission.status !== "CANCELLED";
  return (
    <Stack maw={1000}>
      <PageHeader
        title={`Admission ${admission.admissionNo}`}
        parents={parents}
        action={
          <Group gap="xs">
            {can(INPATIENT_PERMISSIONS.chartRead) && admission.status !== "STARTED" && (
              <Button component={Link} to={`/inpatient/admissions/${admission.id}/chart`} variant="light">
                Open chart
              </Button>
            )}
            {admission.youCan?.receive && admission.status === "ALLOTTED" && <Button onClick={() => setReceiving(true)}>Receive patient</Button>}
          </Group>
        }
      />
      <PatientBanner patient={admission.patient}>
        <Group gap="xs" aria-label="Stay">
          <Badge color={ADMISSION_STATUS_COLOR[admission.status] ?? "gray"} variant="light">
            {admissionStatusWords(admission.status)}
          </Badge>
          {admission.bed && (
            <Badge variant="outline">
              {admission.bed.unitName}, bed {admission.bed.code}
            </Badge>
          )}
          {admission.hasAllergy && (
            <Badge color="red" variant="filled">
              ALLERGY
            </Badge>
          )}
          {admission.isMlc && (
            <Badge color="violet" variant="filled">
              MLC
            </Badge>
          )}
          {admission.isEmergency && (
            <Badge color="red" variant="light">
              Emergency
            </Badge>
          )}
        </Group>
      </PatientBanner>
      <Card withBorder>
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <Field label="IP number">
            <span style={{ fontFamily: "monospace" }}>{admission.admissionNo}</span>
          </Field>
          <Field label="Department">{admission.department.name}</Field>
          <Field label="Consultant">{admission.consultant.fullName}</Field>
          <Field label="Ward type asked for">{wardTypeWords(admission.requestedWardType)}</Field>
          <Field label="Urgency">{urgencyWords(admission.urgency)}</Field>
          <Field label="Payer">
            {payerWords(admission.payer)}
            <Group gap="xs" mt={4}>
              <ChangePayerButton admissionId={admission.id} status={admission.status} currentPriceListId={admission.payer.priceListId ?? null} currentPayerType={admission.payer.kind === "CASH" ? "CASH" : null} />
            </Group>
            <AdmissionInsuranceLine admissionId={admission.id} />
          </Field>
          <Field label="Started">{formatInstant(admission.startedAt)}</Field>
          {admission.allottedAt && <Field label="Bed allotted">{formatInstant(admission.allottedAt)}</Field>}
          {admission.wardArrivedAt && <Field label="Reached the ward">{formatInstant(admission.wardArrivedAt)}</Field>}
          {admission.cancelledAt && <Field label="Cancelled">{formatInstant(admission.cancelledAt)}</Field>}
        </SimpleGrid>
        {admission.cancelReason && (
          <Text size="sm" mt="xs">
            Why it was cancelled: {admission.cancelReason}
          </Text>
        )}
      </Card>
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <BedCard admission={admission} mayManage={mayManage} />
        <ConsentCard admission={admission} mayEdit={mayManage && live} />
        <DepositCard admission={admission} mayAskWaiver={mayManage && can(INPATIENT_PERMISSIONS.depositWaiverPropose, { hospitalWide: true })} />
        <TransferCard admission={admission} />
      </SimpleGrid>
      {(admission.estimate || mayManage) && <EstimateCard admission={admission} mayEdit={mayManage && live} />}
      {admission.youCan?.receive && <ReceiveDialog admission={admission} opened={receiving} onClose={() => setReceiving(false)} />}
    </Stack>
  );
}

// One admission request (admission desk, GET /inpatient/admission-requests/:id):
// who, for which department, consultant, ward type and urgency, the
// provisional diagnosis and the doctor's note. While the request is waiting
// the desk records one of two things (on the current process the patient is
// admitted outside this system):
// - Admitted: the patient was admitted; the old system's IP number is optional.
// - Cancel: the request ends with a reason (for example the patient declined).
// Both send the request's version and stop the waiting clock; a request moves
// only once. Opening a request is logged by the server as an access.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, SimpleGrid, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import { Link, useNavigate, useParams } from "react-router";
import { PROBLEM } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { useAttemptKey } from "../attempt.js";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { BILLING_PERMISSIONS, NO_PAYER_CHOSEN, PayerField, payerFromChoice } from "../../billing/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { useAdmissionRequest, useCancelAdmission, useMarkAdmitted, useStartAdmission } from "../inpatient.queries.js";
import { INPATIENT_PERMISSIONS } from "../permissions.js";
import {
  admissionRefusalText,
  CANCEL_REASON_MAX,
  CANCEL_REASON_MIN,
  IP_NUMBER_MAX,
  SEX_SHORT,
  diagnosisWords,
  handleRefusalText,
  readRefusalText,
  requestStatusWords,
  sourceWords,
  urgencyWords,
  waitingWords,
  wardTypeWords,
} from "../words.js";

const PARENTS = [{ label: "Admission requests", to: "/inpatient/admission-requests" }];
const STATUS_COLOR = Object.freeze({ REQUESTED: "orange", ADMITTED: "green", ADMITTED_EXTERNALLY: "gray", CANCELLED: "gray" });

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

export function AdmissionRequestPage() {
  const { requestId } = useParams();
  const valid = isUuid(requestId);
  const { can } = useAuth();
  const mayHandle = can(INPATIENT_PERMISSIONS.admissionRequestHandle, { hospitalWide: true });
  const mayStart = can(INPATIENT_PERMISSIONS.admissionManage, { hospitalWide: true });
  const mayChoosePayer = can(BILLING_PERMISSIONS.payerRead, { hospitalWide: true });
  const navigate = useNavigate();
  const start = useStartAdmission();
  const attempt = useAttemptKey();
  const query = useAdmissionRequest(requestId, { enabled: valid });
  const admitted = useMarkAdmitted(requestId);
  const cancel = useCancelAdmission(requestId);
  const [dialog, setDialog] = useState(null); // "admitted" | "cancel" | "start" | null
  const [ipNumber, setIpNumber] = useState("");
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState(null);
  const [payerChoice, setPayerChoice] = useState(NO_PAYER_CHOSEN);
  const [payerError, setPayerError] = useState(null);
  const request = query.data?.request;
  const header = <PageHeader title="Admission request" parents={PARENTS} />;

  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        {header}
        <Alert color="gray" role="status" maw={520}>
          There is no admission request at this address. Open it from the list.
        </Alert>
      </Stack>
    );
  }
  if (!request) {
    return (
      <Stack maw={900}>
        {header}
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            <Stack gap="xs">
              <Text size="sm">{readRefusalText(query.error)}</Text>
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

  const waiting = request.status === "REQUESTED";
  const handled = dialog === "admitted" ? admitted : dialog === "start" ? start : cancel;
  const refusal = dialog && handled.isError ? (dialog === "start" ? admissionRefusalText(handled.error) : handleRefusalText(handled.error)) : null;

  function close() {
    if (admitted.isPending || cancel.isPending || start.isPending) return;
    setDialog(null);
    setReasonError(null);
    admitted.reset();
    cancel.reset();
    start.reset();
    setPayerChoice(NO_PAYER_CHOSEN);
    setPayerError(null);
  }
  function confirmStart() {
    // The payer is sent only when the desk chose one; otherwise the admission keeps the visit's payer.
    const chosen = payerFromChoice(payerChoice);
    if (chosen.error) return setPayerError(chosen.error);
    setPayerError(null);
    const body = { admissionRequestId: requestId, ...(chosen.payer ? { payer: chosen.payer } : {}) };
    start.mutate(
      { body, idempotencyKey: attempt.keyFor(body) },
      {
        onSuccess: (answer) => {
          attempt.renew();
          setDialog(null);
          navigate(`/inpatient/admissions/${answer.admission.id}`);
        },
        onError: (err) => {
          // The refusal can carry the live admission's id: go there instead of showing a dead end.
          const live = err.problem?.admissionId;
          if (err.code === PROBLEM.ADMISSION_LIVE_EXISTS && isUuid(live)) {
            setDialog(null);
            navigate(`/inpatient/admissions/${live}`);
            return;
          }
          afterRefusal(err);
        },
      },
    );
  }
  function afterRefusal(err) {
    if (err.code === PROBLEM.CONFLICT || err.code === PROBLEM.INVALID_STATE || err.code === PROBLEM.NOT_FOUND || err.code === PROBLEM.ADMISSION_NOT_STARTABLE) query.refetch();
  }
  function confirmAdmitted() {
    admitted.mutate(
      { version: request.version, externalIpNumber: ipNumber.trim() },
      {
        onSuccess: () => {
          setDialog(null);
          setIpNumber("");
        },
        onError: afterRefusal,
      },
    );
  }
  function confirmCancel() {
    const trimmed = reason.trim();
    if (trimmed.length < CANCEL_REASON_MIN) {
      setReasonError("Say why the request is cancelled (at least 3 characters)");
      return;
    }
    setReasonError(null);
    cancel.mutate(
      { version: request.version, reason: trimmed },
      {
        onSuccess: () => {
          setDialog(null);
          setReason("");
        },
        onError: afterRefusal,
      },
    );
  }

  return (
    <Stack maw={900}>
      <PageHeader
        title="Admission request"
        parents={PARENTS}
        action={
          waiting &&
          (mayHandle || mayStart) && (
            <>
              {mayStart &&
                (isUuid(request.liveAdmissionId) ? (
                  <Button component={Link} to={`/inpatient/admissions/${request.liveAdmissionId}`}>
                    Open admission
                  </Button>
                ) : (
                  <Button onClick={() => setDialog("start")}>Start admission</Button>
                ))}
              {mayHandle && (
                <>
              <Button variant={mayStart ? "default" : "filled"} onClick={() => setDialog("admitted")}>Admitted</Button>
              <Button variant="default" color="red" onClick={() => setDialog("cancel")}>
                Cancel request
              </Button>
                </>
              )}
            </>
          )
        }
      />
      <Card withBorder>
        <Group gap="md" wrap="wrap" aria-label="Patient">
          <Text fw={700} size="lg">
            {request.patient.fullName}
          </Text>
          <Text ff="monospace" size="lg">
            {formatUhid(request.patient.uhid)}
          </Text>
          <Text>{[request.patient.ageText, SEX_SHORT[request.patient.sex]].filter(Boolean).join(" · ")}</Text>
        </Group>
      </Card>
      <Card withBorder>
        <Stack gap="sm">
          <Group gap="sm">
            <Badge color={STATUS_COLOR[request.status] ?? "gray"} variant="light" size="lg">
              {requestStatusWords(request.status)}
            </Badge>
            {request.source === "EMERGENCY" && (
              <Badge color="red" variant="filled" size="lg">
                Emergency
              </Badge>
            )}
            {request.urgency === "URGENT" && (
              <Badge color="red" variant="light" size="lg">
                Urgent
              </Badge>
            )}
          </Group>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Field label="Department">{request.department?.name}</Field>
            <Field label="Consultant">{request.consultant?.fullName}</Field>
            <Field label="Ward type">{wardTypeWords(request.wardType)}</Field>
            <Field label="Urgency">{urgencyWords(request.urgency)}</Field>
            <Field label="Source">{sourceWords(request.source)}</Field>
            <Field label="Provisional diagnosis">{diagnosisWords(request.diagnosis)}</Field>
            <Field label="Requested">{formatInstant(request.requestedAt)}</Field>
            {waiting && <Field label="Waiting">{waitingWords(request.waitingMinutes)}</Field>}
          </SimpleGrid>
          {request.note && <Field label="Doctor's note">{request.note}</Field>}
        </Stack>
      </Card>
      {!waiting && (
        <Card withBorder aria-label="Handled">
          <Stack gap="xs">
            <Title order={3} size="h4">
              {requestStatusWords(request.status)}
            </Title>
            {request.handledAt && <Text size="sm">Recorded {formatInstant(request.handledAt)}</Text>}
            {request.status === "ADMITTED" && (
              <Text size="sm">
                Admitted in this system.{" "}
                <Anchor component={Link} to={isUuid(request.liveAdmissionId) ? `/inpatient/admissions/${request.liveAdmissionId}` : "/inpatient/admissions"}>
                  {isUuid(request.liveAdmissionId) ? "Open the admission" : "Open the admissions list"}
                </Anchor>
              </Text>
            )}
            {request.status === "ADMITTED_EXTERNALLY" && (
              <Text size="sm">IP number from the current system: {request.externalIpNumber ? request.externalIpNumber : "not given"}</Text>
            )}
            {request.status === "CANCELLED" && request.cancelReason && <Text size="sm">Why it was cancelled: {request.cancelReason}</Text>}
          </Stack>
        </Card>
      )}

      <ConfirmDialog
        opened={dialog === "start"}
        title="Start an admission for this patient?"
        confirmLabel="Start admission"
        cancelLabel="Not now"
        pending={start.isPending}
        error={refusal}
        onConfirm={confirmStart}
        onCancel={close}
      >
        <Text size="sm">
          This gives the patient an IP number. The payer is taken from the visit{mayChoosePayer ? " unless you choose another below" : ""}, and the consultant and department from this request. A bed is allotted next, once the consent and any deposit are in.
        </Text>
        <PayerField value={payerChoice} onChange={setPayerChoice} disabled={start.isPending} error={payerError} />
      </ConfirmDialog>
      <ConfirmDialog
        opened={dialog === "admitted"}
        title="Record this patient as admitted?"
        confirmLabel="Admitted"
        cancelLabel="Keep waiting"
        pending={admitted.isPending}
        error={refusal}
        onConfirm={confirmAdmitted}
        onCancel={close}
      >
        <Stack gap="sm">
          <Text size="sm">The patient was admitted on the current system. This stops the waiting time. It cannot be undone here.</Text>
          <TextInput
            label="IP number from the current system (optional)"
            name="externalIpNumber"
            autoComplete="off"
            maxLength={IP_NUMBER_MAX}
            value={ipNumber}
            disabled={admitted.isPending}
            onChange={(e) => setIpNumber(e.currentTarget.value)}
          />
        </Stack>
      </ConfirmDialog>
      <ConfirmDialog
        opened={dialog === "cancel"}
        title="Cancel this admission request?"
        confirmLabel="Cancel request"
        cancelLabel="Keep the request"
        tone="danger"
        pending={cancel.isPending}
        error={refusal}
        onConfirm={confirmCancel}
        onCancel={close}
      >
        <Stack gap="sm">
          <Text size="sm">The request ends and the waiting time stops. It cannot be undone here.</Text>
          <Textarea
            label="Why is it cancelled?"
            placeholder="For example the patient declined"
            name="cancelReason"
            withAsterisk
            minRows={2}
            autosize
            maxLength={CANCEL_REASON_MAX}
            value={reason}
            error={reasonError}
            disabled={cancel.isPending}
            onChange={(e) => {
              setReason(e.currentTarget.value);
              if (reasonError) setReasonError(null);
            }}
          />
        </Stack>
      </ConfirmDialog>
    </Stack>
  );
}

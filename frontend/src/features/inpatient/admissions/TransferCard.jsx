// The live transfer of an admission (Admission 7), and for the doctor of the admission's department Request transfer
// (ward type, optional ward, reason, urgency) and Cancel transfer with a reason while it is waiting or a bed is held.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, Modal, Select, Stack, Text, Textarea, Title } from "@mantine/core";
import { BED_CLASSES, BED_CLASS_LABELS, requestTransferRequest } from "@his/shared/contracts/inpatient";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useAttemptKey } from "../attempt.js";
import { useAdmissionPost, useBedBoard, useTransferAction } from "../inpatient.queries.js";
import { INPATIENT_PERMISSIONS } from "../permissions.js";
import { REASON_MAX, admissionRefusalText, transferStatusWords, urgencyWords } from "../words.js";
import { ReasonDialog } from "./ReasonDialog.jsx";

const CLASS_OPTIONS = BED_CLASSES.map((c) => ({ value: c, label: BED_CLASS_LABELS[c] }));

function RequestDialog({ admission, opened, onClose }) {
  const post = useAdmissionPost(admission.id);
  const attempt = useAttemptKey();
  const board = useBedBoard({});
  const wards = (board.data?.wards ?? []).map((w) => ({ value: w.unitId, label: w.name }));
  const [wardType, setWardType] = useState(admission.bed?.bedClass ?? admission.requestedWardType);
  const [unitId, setUnitId] = useState(null);
  const [urgency, setUrgency] = useState("ROUTINE");
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(null);

  function save() {
    const parsed = requestTransferRequest.safeParse({ wardType, unitId, reason: reason.trim(), urgency });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0].message);
      return;
    }
    setProblem(null);
    post.mutate(
      { path: "transfers", body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          setReason("");
          onClose();
        },
      },
    );
  }
  function close() {
    if (post.isPending) return;
    post.reset();
    setProblem(null);
    onClose();
  }
  return (
    <Modal
      opened={opened}
      onClose={close}
      centered
      title={
        <Title order={4} component="span">
          Request a transfer
        </Title>
      }
    >
      <Stack gap="sm">
        <Select label="Ward type" data={CLASS_OPTIONS} allowDeselect={false} value={wardType} onChange={setWardType} />
        <Select label="Ward (optional)" placeholder="Any ward of that type" data={wards} clearable value={unitId} onChange={setUnitId} />
        <Select
          label="Urgency"
          data={[
            { value: "ROUTINE", label: "Routine" },
            { value: "URGENT", label: "Urgent" },
          ]}
          allowDeselect={false}
          value={urgency}
          onChange={setUrgency}
        />
        <Textarea label="Why is the patient moved?" withAsterisk autosize minRows={2} maxLength={REASON_MAX} value={reason} error={problem} disabled={post.isPending} onChange={(e) => setReason(e.currentTarget.value)} />
        {post.isError && (
          <Alert color="red" role="alert">
            {admissionRefusalText(post.error)}
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" disabled={post.isPending} onClick={close}>
            Cancel
          </Button>
          <Button loading={post.isPending} onClick={save}>
            Request transfer
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export function TransferCard({ admission }) {
  const { transfer } = admission;
  const action = useTransferAction();
  const [asking, setAsking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const { can } = useAuth();
  // requestTransfer is false while a transfer is live, so Cancel is decided by the permissions themselves
  // (the doctor who asks, or the admission desk); the server still checks the department and the state.
  const mayAsk = admission.youCan?.requestTransfer === true;
  const mayCancel = can(INPATIENT_PERMISSIONS.transferRequest) || admission.youCan?.manage === true;
  if (!transfer && !(mayAsk && admission.status === "IN_WARD")) return null;
  return (
    <Card withBorder aria-label="Transfer">
      <Stack gap="sm">
        <Title order={3} size="h4">
          Transfer
        </Title>
        {transfer ? (
          <Stack gap={4}>
            <Group gap="xs">
              <Badge variant="light" color={transfer.status === "BED_HELD" ? "green" : "orange"}>
                {transferStatusWords(transfer.status)}
              </Badge>
              {transfer.urgency === "URGENT" && (
                <Badge color="red" variant="light">
                  Urgent
                </Badge>
              )}
            </Group>
            <Text size="sm">
              {BED_CLASS_LABELS[transfer.requestedWardType]}
              {transfer.requestedUnit ? `, ${transfer.requestedUnit.name}` : ""}. Asked {formatInstant(transfer.requestedAt)} by {transfer.requestedBy.fullName}. Urgency: {urgencyWords(transfer.urgency)}.
            </Text>
            <Text size="sm">Reason: {transfer.reason}</Text>
            {transfer.heldBed && (
              <Text size="sm">
                Bed held: {transfer.heldBed.code}, {transfer.heldBed.unitName}.
              </Text>
            )}
            {mayCancel && (
              <Group>
                <Button size="xs" variant="default" color="red" onClick={() => setCancelling(true)}>
                  Cancel transfer
                </Button>
              </Group>
            )}
          </Stack>
        ) : (
          <Group>
            <Button size="xs" onClick={() => setAsking(true)}>
              Request transfer
            </Button>
          </Group>
        )}
      </Stack>
      {asking && <RequestDialog admission={admission} opened onClose={() => setAsking(false)} />}
      <ReasonDialog
        opened={cancelling}
        title="Cancel this transfer?"
        description="A held bed is released."
        label="Why is it cancelled?"
        confirmLabel="Cancel transfer"
        cancelLabel="Keep the transfer"
        tone="danger"
        pending={action.isPending}
        error={action.isError ? admissionRefusalText(action.error) : null}
        onCancel={() => {
          setCancelling(false);
          action.reset();
        }}
        onConfirm={(reason) => action.mutate({ transferId: transfer.id, action: "cancel", body: { version: transfer.version, reason } }, { onSuccess: () => setCancelling(false) })}
      />
    </Card>
  );
}

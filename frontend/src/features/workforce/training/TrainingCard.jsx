// The Training card of the staff page (GET /hr/staff/:id/training, hr.training.read) and the body of My training: the person's mandatory courses with
// status, their completions (a voided one stays, marked) and their booked sessions. With the server's youCan.recordCertificate: Record a certificate
// (a certificate obtained outside; never for yourself) and Void on a wrong completion, with a reason. The card is not shown to someone without
// hr.training.read.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, NativeSelect, Stack, Table, Text, Textarea, TextInput, Title } from "@mantine/core";
import { externalCompletionRequest, voidCompletionRequest } from "@his/shared/contracts/hr-lifecycle";
import { hospitalDate } from "@his/shared/dates";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { WORKFORCE_PERMISSIONS } from "../permissions.js";
import { workforceRefusalText } from "../words.js";
import { BookedSessionsTable, DueTable, QueryState } from "./parts.jsx";
import { useCourses, useRecordCompletion, useStaffTraining, useVoidCompletion } from "./training.queries.js";

function RecordCertificateDialog({ staffId, onClose }) {
  const courses = useCourses(false);
  const record = useRecordCompletion();
  const attempt = useAttemptKey();
  const [courseId, setCourseId] = useState("");
  const [completedOn, setCompletedOn] = useState("");
  const [issuer, setIssuer] = useState("");
  const [certificateNo, setCertificateNo] = useState("");
  const [problem, setProblem] = useState(null);

  function confirm() {
    record.reset();
    const parsed = externalCompletionRequest.safeParse({ staffId, courseId, completedOn, issuer: issuer.trim(), certificateNo: certificateNo.trim() });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Check the form");
      return;
    }
    if (parsed.data.completedOn > hospitalDate(new Date())) {
      setProblem("The certificate cannot be dated in the future.");
      return;
    }
    setProblem(null);
    record.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => { attempt.renew(); onClose(); } });
  }
  const pending = record.isPending;
  return (
    <ConfirmDialog
      opened
      title="Record a certificate"
      confirmLabel="Record certificate"
      pending={pending}
      error={problem ?? (record.isError ? workforceRefusalText(record.error) : null)}
      onConfirm={confirm}
      onCancel={() => !pending && onClose()}
    >
      <Stack gap="sm">
        <Text size="sm">A certificate the person obtained outside the hospital. The valid-until date follows from the course.</Text>
        <NativeSelect label="Course" name="courseId" data={[{ value: "", label: "Choose the course" }, ...(courses.data?.courses ?? []).map((c) => ({ value: c.id, label: c.name }))]} value={courseId} onChange={(e) => setCourseId(e.currentTarget.value)} disabled={pending} />
        <TextInput type="date" label="Completed on" name="completedOn" value={completedOn} onChange={(e) => setCompletedOn(e.currentTarget.value)} disabled={pending} />
        <TextInput label="Issued by" name="issuer" value={issuer} onChange={(e) => setIssuer(e.currentTarget.value)} maxLength={120} disabled={pending} />
        <TextInput label="Certificate number" name="certificateNo" value={certificateNo} onChange={(e) => setCertificateNo(e.currentTarget.value)} maxLength={60} disabled={pending} />
      </Stack>
    </ConfirmDialog>
  );
}

function VoidDialog({ completion, onClose }) {
  const voiding = useVoidCompletion();
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(null);
  function confirm() {
    voiding.reset();
    const parsed = voidCompletionRequest.safeParse({ reason });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Write the reason");
      return;
    }
    setProblem(null);
    voiding.mutate({ id: completion.id, body: parsed.data }, { onSuccess: onClose });
  }
  return (
    <ConfirmDialog
      opened
      title="Void this completion?"
      confirmLabel="Void completion"
      tone="danger"
      pending={voiding.isPending}
      error={problem ?? (voiding.isError ? workforceRefusalText(voiding.error) : null)}
      onConfirm={confirm}
      onCancel={() => !voiding.isPending && onClose()}
    >
      <Stack gap="sm">
        <Text size="sm">
          {completion.course.name}, completed {formatDay(completion.completedOn)}. A voided completion is kept, marked Voided, and no longer counts.
        </Text>
        <Textarea label="Reason" name="reason" withAsterisk autosize minRows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.currentTarget.value)} disabled={voiding.isPending} />
      </Stack>
    </ConfirmDialog>
  );
}

function CompletionsTable({ completions, onVoid }) {
  if (completions.length === 0) {
    return (
      <Text size="sm" c="dimmed" role="status">
        No completions recorded.
      </Text>
    );
  }
  return (
    <Table withTableBorder aria-label="Completions">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Course</Table.Th>
          <Table.Th>Completed</Table.Th>
          <Table.Th>Valid until</Table.Th>
          <Table.Th>How</Table.Th>
          {onVoid && <Table.Th />}
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {completions.map((c) => (
          <Table.Tr key={c.id}>
            <Table.Td>
              {c.course.name}{" "}
              {c.voided && (
                <Badge color="gray" variant="light">
                  Voided
                </Badge>
              )}
            </Table.Td>
            <Table.Td>{formatDay(c.completedOn)}</Table.Td>
            <Table.Td>{c.validUntil ? formatDay(c.validUntil) : "Never expires"}</Table.Td>
            <Table.Td>{c.source === "SESSION" ? "Training session" : `Certificate from ${c.issuer ?? "outside"}${c.certificateNo ? `, number ${c.certificateNo}` : ""}`}</Table.Td>
            {onVoid && (
              <Table.Td>
                {!c.voided && (
                  <Button size="xs" variant="subtle" color="red" aria-label={`Void ${c.course.name} of ${formatDay(c.completedOn)}`} onClick={() => onVoid(c)}>
                    Void
                  </Button>
                )}
              </Table.Td>
            )}
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

/** The body: a StaffTrainingAnswer. canAct(staff answer's youCan) adds Record a certificate and Void; own record never does. */
export function TrainingBody({ answer, staffId = null }) {
  const [dialog, setDialog] = useState(null); // "record" | { completion }
  const may = staffId !== null && answer.youCan.recordCertificate;
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Title order={5}>Mandatory courses</Title>
        <DueTable due={answer.due} />
      </Stack>
      <Stack gap="xs">
        <Group justify="space-between">
          <Title order={5}>Completions</Title>
          {may && (
            <Button size="xs" variant="default" onClick={() => setDialog("record")}>
              Record a certificate
            </Button>
          )}
        </Group>
        <CompletionsTable completions={answer.completions} onVoid={may ? (c) => setDialog({ completion: c }) : null} />
      </Stack>
      <Stack gap="xs">
        <Title order={5}>Booked sessions</Title>
        <BookedSessionsTable sessions={answer.sessions} />
      </Stack>
      {dialog === "record" && <RecordCertificateDialog staffId={staffId} onClose={() => setDialog(null)} />}
      {dialog?.completion && <VoidDialog completion={dialog.completion} onClose={() => setDialog(null)} />}
    </Stack>
  );
}

/** The card on the staff page. ownRecord: nobody records or voids on their own record (the server refuses it too). */
export function TrainingCard({ staff, ownRecord = false }) {
  const { can } = useAuth();
  const mayRead = can(WORKFORCE_PERMISSIONS.trainingRead);
  const query = useStaffTraining(staff.id, { enabled: mayRead });
  if (!mayRead) return null;
  const answer = query.data;
  return (
    <Card withBorder aria-label="Training">
      <Stack gap="sm">
        <Title order={4}>Training</Title>
        <QueryState query={query} what="training" />
        {answer && ownRecord && (
          <Alert color="gray" role="note">
            This is your own record. Someone else records your certificates.
          </Alert>
        )}
        {answer && <TrainingBody answer={ownRecord ? { ...answer, youCan: { recordCertificate: false } } : answer} staffId={staff.id} />}
      </Stack>
    </Card>
  );
}

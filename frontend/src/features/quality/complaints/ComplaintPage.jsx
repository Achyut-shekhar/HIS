// One complaint (/quality/complaints/:id), as the signed-in person may see it (the server decides: anyone who may not read it gets "not found"). The patient block
// is shown only when the server sends it; the phone only when the patient wanted to be contacted. Each step is a button shown only when the complaint's youCan says
// so; the dialogs are in ./dialogs.jsx.
import { useState } from "react";
import { Button, Card, Divider, Group, List, Stack, Text, Title } from "@mantine/core";
import { useParams } from "react-router";
import { formatUhid } from "@his/shared/uhid";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { COMPLAINT_PATHS } from "./complaint-paths.js";
import { CloseDialog, DueDateDialog, NoteDialog, ReassignDialog, ReplyDialog, WithdrawDialog } from "./dialogs.jsx";
import { useComplaint } from "./complaints.queries.js";
import { OverdueBadge, QueryState, StatusBadge } from "./parts.jsx";
import { complaintCategoryWords, complaintEventWords, complaintSourceWords, complaintViaWords, outcomeWords, replyMethodWords } from "./words.js";

function Field({ label, children }) {
  if (children === undefined || children === null || children === "") return null;
  return (
    <div>
      <Text size="xs" c="dimmed" fw={600}>
        {label}
      </Text>
      <Text size="sm" style={{ whiteSpace: "pre-wrap" }} component="div">
        {children}
      </Text>
    </div>
  );
}

function Timeline({ events }) {
  return (
    <Stack gap="xs">
      <Title order={4}>Timeline</Title>
      <List listStyleType="none" spacing="xs" aria-label="Timeline">
        {events.map((e) => (
          <List.Item key={e.id}>
            <Text size="sm" component="span" fw={600}>
              {complaintEventWords(e.kind)}
            </Text>{" "}
            <Text size="sm" component="span" c="dimmed">
              {formatInstant(e.at)}
              {e.by ? `, ${e.by.fullName}` : ""}
            </Text>
            {e.note && (
              <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
                {e.note}
              </Text>
            )}
          </List.Item>
        ))}
      </List>
    </Stack>
  );
}

export function ComplaintPage() {
  const { id } = useParams();
  const query = useComplaint(id);
  const [dialog, setDialog] = useState(null);
  const c = query.data?.complaint;
  const close = () => setDialog(null);
  const can = c?.youCan;
  return (
    <Stack maw={960}>
      <PageHeader title={c ? `Complaint ${c.number}` : "Complaint"} parents={[{ label: "Complaints", to: COMPLAINT_PATHS.list }]}>
        {c && (
          <Group gap="xs">
            <StatusBadge status={c.status} />
            {c.overdue && <OverdueBadge days={c.daysOverdue} />}
          </Group>
        )}
      </PageHeader>
      <QueryState query={query} what="the complaint" />
      {c && (
        <>
          <Card withBorder>
            <Stack gap="sm">
              <Group gap="xl" align="flex-start">
                <Field label="Department">{c.department.name}</Field>
                <Field label="Kind of complaint">{complaintCategoryWords(c.category)}</Field>
                <Field label="Source">{complaintSourceWords(c.source)}</Field>
                <Field label="Received via">{complaintViaWords(c.receivedVia)}</Field>
                <Field label="Received on">{formatDay(c.receivedOn)}</Field>
                <Field label="Reply due">{formatDay(c.replyDueOn)}</Field>
              </Group>
              <Field label="What the complaint says">{c.text}</Field>
              <Field label="Wants to be contacted">{c.wantsContact ? "Yes" : "No"}</Field>
              {c.visit && <Field label="About">{c.visit.kind === "OPD_VISIT" ? "An OPD visit" : "An inpatient stay"}</Field>}
              {c.response && <Field label="Score given on the feedback form">{`${c.response.overall} out of 5, ${c.response.channel === "PAPER" ? "paper form" : "online"}, ${formatDay(c.response.receivedOn)}`}</Field>}
            </Stack>
          </Card>

          {c.patient && (
            <Card withBorder aria-label="Patient">
              <Stack gap="sm">
                <Title order={4}>Patient</Title>
                <Group gap="xl" align="flex-start">
                  <Field label="Name">{c.patient.fullName}</Field>
                  <Field label="UHID">{formatUhid(c.patient.uhid)}</Field>
                  {c.patient.phone !== undefined && <Field label="Phone">{c.patient.phone ?? "No phone on record"}</Field>}
                  <Field label="Contact number given">{c.contactNumber}</Field>
                </Group>
              </Stack>
            </Card>
          )}
          {!c.patient && c.contactNumber && (
            <Card withBorder aria-label="Contact">
              <Field label="Contact number given">{c.contactNumber}</Field>
            </Card>
          )}

          {c.reply && (
            <Card withBorder aria-label="Reply">
              <Stack gap="sm">
                <Title order={4}>Reply</Title>
                <Field label="How">{replyMethodWords(c.reply.method)}</Field>
                <Field label="What was said">{c.reply.text}</Field>
                <Field label="Replied by">{`${c.reply.repliedBy.fullName}, ${formatInstant(c.reply.repliedAt)}`}</Field>
              </Stack>
            </Card>
          )}
          {c.close && (
            <Card withBorder aria-label="Closure">
              <Stack gap="sm">
                <Title order={4}>Closure</Title>
                <Field label="Outcome">{outcomeWords(c.close.outcome)}</Field>
                <Field label="Closing note">{c.close.note}</Field>
                <Field label="Closed by">{`${c.close.closedBy.fullName}, ${formatInstant(c.close.closedAt)}`}</Field>
              </Stack>
            </Card>
          )}
          {c.withdrawnReason && (
            <Card withBorder aria-label="Withdrawal">
              <Field label="Withdrawn because">{c.withdrawnReason}</Field>
            </Card>
          )}

          <Divider />
          <Group gap="xs">
            {can.reply && <Button onClick={() => setDialog("reply")}>Reply</Button>}
            {can.close && <Button onClick={() => setDialog("close")}>Close</Button>}
            {can.reassign && (
              <Button variant="default" onClick={() => setDialog("reassign")}>
                Reassign
              </Button>
            )}
            {can.changeDueDate && (
              <Button variant="default" onClick={() => setDialog("dueDate")}>
                Change due date
              </Button>
            )}
            {can.addNote && (
              <Button variant="default" onClick={() => setDialog("note")}>
                Add note
              </Button>
            )}
            {can.withdraw && (
              <Button color="red" variant="outline" onClick={() => setDialog("withdraw")}>
                Withdraw
              </Button>
            )}
          </Group>

          <Timeline events={c.timeline} />

          {dialog === "reply" && <ReplyDialog complaint={c} onClose={close} />}
          {dialog === "close" && <CloseDialog complaint={c} onClose={close} />}
          {dialog === "reassign" && <ReassignDialog complaint={c} onClose={close} />}
          {dialog === "dueDate" && <DueDateDialog complaint={c} onClose={close} />}
          {dialog === "withdraw" && <WithdrawDialog complaint={c} onClose={close} />}
          {dialog === "note" && <NoteDialog complaint={c} onClose={close} />}
        </>
      )}
    </Stack>
  );
}

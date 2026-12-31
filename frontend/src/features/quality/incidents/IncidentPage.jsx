// One incident (/quality/incidents/:id), as the signed-in person may see it (the server decides; a field the viewer may not see is absent). The quality team and
// the medical superintendent see everything with the reporter's name; the investigator sees everything but the reporter, shown as "Confidential"; an action's owner
// sees the incident's number, category, unit and status and their own actions; the reporter sees their report, the status and the closure note once it is closed.
// Each step is a button shown only when the incident's youCan says so; the dialogs are in ./dialogs.jsx.
import { useState } from "react";
import { Alert, Badge, Button, Card, Divider, Group, List, Stack, Table, Text, Title } from "@mantine/core";
import { useParams } from "react-router";
import { INCIDENT_VIEW_KIND_LABELS } from "@his/shared/contracts/incidents";
import { formatUhid } from "@his/shared/uhid";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { INCIDENT_PATHS } from "./incident-paths.js";
import {
  ActionDoneDialog,
  AddActionDialog,
  CloseDialog,
  DeclineDialog,
  DropActionDialog,
  DueDateDialog,
  FindingsDialog,
  GradeDialog,
  InvestigatorDialog,
  NoteDialog,
} from "./dialogs.jsx";
import { useIncident } from "./incidents.queries.js";
import { HarmBadge, OverdueBadge, QueryState, StatusBadge } from "./parts.jsx";
import { actionStatusWords, contributingFactorWords, incidentCategoryWords, incidentEventWords } from "./words.js";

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

function ActionsTable({ actions, label, onDone, onDrop }) {
  if (!actions) return null;
  return (
    <Stack gap="xs">
      <Title order={4}>{label}</Title>
      {actions.length === 0 ? (
        <Text size="sm" c="dimmed">
          No actions yet.
        </Text>
      ) : (
        <Table striped aria-label={label}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Action</Table.Th>
              <Table.Th>Owner</Table.Th>
              <Table.Th>Due</Table.Th>
              <Table.Th>State</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {actions.map((a) => (
              <Table.Tr key={a.id}>
                <Table.Td style={{ whiteSpace: "pre-wrap" }}>
                  {a.description}
                  {a.doneNote && (
                    <Text size="xs" c="dimmed">
                      Done: {a.doneNote}
                    </Text>
                  )}
                  {a.droppedReason && (
                    <Text size="xs" c="dimmed">
                      Dropped: {a.droppedReason}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>{a.owner.fullName}</Table.Td>
                <Table.Td>
                  {formatDay(a.dueOn)} {a.overdue && <OverdueBadge />}
                </Table.Td>
                <Table.Td>{actionStatusWords(a.status)}</Table.Td>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    {a.youCan.done && (
                      <Button size="xs" onClick={() => onDone(a)} aria-label={`Mark done: ${a.description}`}>
                        Mark done
                      </Button>
                    )}
                    {a.youCan.drop && (
                      <Button size="xs" variant="default" onClick={() => onDrop(a)} aria-label={`Drop action: ${a.description}`}>
                        Drop action
                      </Button>
                    )}
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}

function Timeline({ events }) {
  if (!events) return null;
  return (
    <Stack gap="xs">
      <Title order={4}>Timeline</Title>
      <List listStyleType="none" spacing="xs" aria-label="Timeline">
        {events.map((e) => (
          <List.Item key={e.id}>
            <Text size="sm" component="span" fw={600}>
              {incidentEventWords(e.kind)}
            </Text>{" "}
            <Text size="sm" component="span" c="dimmed">
              {formatInstant(e.at)}, {e.by.fullName}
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

export function IncidentPage() {
  const { incidentId } = useParams();
  const { user } = useAuth();
  const query = useIncident(incidentId);
  const [dialog, setDialog] = useState(null);
  const incident = query.data?.incident;
  const close = () => setDialog(null);

  const can = incident?.youCan;
  const reporterOnly = incident && incident.viewKinds.length === 1 && incident.viewKinds[0] === "REPORTER";
  const kind = incident?.viewKinds?.[0];
  return (
    <Stack maw={960}>
      <PageHeader title={incident ? `Incident ${incident.number}` : "Incident"} parents={[{ label: "My incidents", to: INCIDENT_PATHS.mine }]}>
        {incident && (
          <Group gap="xs">
            <StatusBadge status={incident.status} />
            {incident.serious && (
              <Badge color="red" variant="light">
                Serious
              </Badge>
            )}
            {incident.overdue && <OverdueBadge>Investigation overdue</OverdueBadge>}
            <Text size="sm" c="dimmed">
              You see this as: {INCIDENT_VIEW_KIND_LABELS[kind]}
            </Text>
          </Group>
        )}
      </PageHeader>
      {!user.staffId && (
        <Alert color="gray" role="status">
          Your login is not linked to a staff record, so incidents cannot be shown. Ask HR.
        </Alert>
      )}
      <QueryState query={query} what="the incident" />
      {incident && (
        <>
          <Card withBorder>
            <Stack gap="sm">
              <Group gap="xl" align="flex-start">
                <Field label="Kind of incident">{incidentCategoryWords(incident.category)}</Field>
                <Field label="Where">{incident.unit.name}</Field>
                <Field label="When it happened">{incident.occurredAt ? formatInstant(incident.occurredAt) : null}</Field>
                <Field label="Reported">{incident.reportedAt ? formatInstant(incident.reportedAt) : null}</Field>
                <Field label="Harm as reported">{incident.reporterHarm ? <HarmBadge harm={incident.reporterHarm} /> : null}</Field>
              </Group>
              {incident.reporter !== undefined && (
                <Field label="Reported by">
                  {incident.reporter === "Confidential" ? (
                    <Badge color="gray" variant="light">
                      Confidential
                    </Badge>
                  ) : (
                    incident.reporter.fullName
                  )}
                </Field>
              )}
              <Field label="What happened">{incident.description}</Field>
              <Field label="What was done at once">{incident.immediateAction}</Field>
              {incident.patient && (
                <Field label="Patient">
                  {incident.patient.fullName} <Text component="span" ff="monospace" size="sm">{formatUhid(incident.patient.uhid)}</Text>
                </Field>
              )}
              {incident.patientUhidEntered && <Field label="UHID as typed by the reporter">{incident.patientUhidEntered}</Field>}
              {reporterOnly && incident.status === "CLOSED" && incident.closureNote && (
                <Alert color="green" title="Closed by the quality team">
                  {incident.closureNote}
                </Alert>
              )}
            </Stack>
          </Card>

          {incident.grading !== undefined && (
            <Card withBorder>
              <Stack gap="sm">
                <Title order={4}>Grading and investigation</Title>
                {incident.grading ? (
                  <Group gap="xl" align="flex-start">
                    <Field label="Graded harm">
                      <HarmBadge harm={incident.grading.harm} />
                    </Field>
                    <Field label="Graded category">{incidentCategoryWords(incident.grading.category)}</Field>
                    <Field label="Graded by">{`${incident.grading.gradedBy.fullName}, ${formatInstant(incident.grading.gradedAt)}`}</Field>
                  </Group>
                ) : (
                  <Text size="sm" c="dimmed">
                    Not graded yet.
                  </Text>
                )}
                <Group gap="xl" align="flex-start">
                  <Field label="Investigator">{incident.investigator?.fullName ?? (incident.grading ? "Nobody" : null)}</Field>
                  <Field label="Investigation due">{incident.investigationDueOn ? formatDay(incident.investigationDueOn) : null}</Field>
                </Group>
                {incident.findings && (
                  <>
                    <Divider />
                    <Field label="Findings">{incident.findings}</Field>
                    <Field label="Contributing factors">{(incident.contributingFactors ?? []).map(contributingFactorWords).join(", ")}</Field>
                    <Field label="Findings recorded by">{incident.findingsBy ? `${incident.findingsBy.fullName}, ${formatInstant(incident.findingsAt)}` : null}</Field>
                  </>
                )}
                {incident.status === "CLOSED" && (
                  <>
                    <Divider />
                    <Field label="Closure note">{incident.closureNote}</Field>
                    <Field label="Closed by">{incident.closedBy ? `${incident.closedBy.fullName}, ${formatInstant(incident.closedAt)}` : null}</Field>
                  </>
                )}
                {incident.status === "DECLINED" && (
                  <>
                    <Divider />
                    <Field label="Declined because">{incident.declinedReason}</Field>
                    <Field label="Duplicate of">{incident.duplicateOf?.number}</Field>
                  </>
                )}
              </Stack>
            </Card>
          )}

          <ActionsTable actions={incident.actions} label="Actions" onDone={(a) => setDialog({ kind: "done", action: a })} onDrop={(a) => setDialog({ kind: "drop", action: a })} />
          {incident.myActions && !incident.actions && <ActionsTable actions={incident.myActions} label="My actions" onDone={(a) => setDialog({ kind: "done", action: a })} onDrop={() => {}} />}

          <Group gap="xs">
            {can.grade && <Button onClick={() => setDialog({ kind: "grade" })}>Grade</Button>}
            {can.changeInvestigator && (
              <Button variant="default" onClick={() => setDialog({ kind: "investigator" })}>
                Change investigator
              </Button>
            )}
            {can.changeDueDate && (
              <Button variant="default" onClick={() => setDialog({ kind: "dueDate" })}>
                Change due date
              </Button>
            )}
            {can.recordFindings && <Button onClick={() => setDialog({ kind: "findings" })}>Record findings</Button>}
            {can.addAction && (
              <Button variant="default" onClick={() => setDialog({ kind: "addAction" })}>
                Add action
              </Button>
            )}
            {can.addNote && (
              <Button variant="default" onClick={() => setDialog({ kind: "note" })}>
                Add note
              </Button>
            )}
            {can.close && <Button onClick={() => setDialog({ kind: "close" })}>Close</Button>}
            {can.decline && (
              <Button color="red" variant="outline" onClick={() => setDialog({ kind: "decline" })}>
                Decline
              </Button>
            )}
          </Group>

          <Timeline events={incident.timeline} />

          {dialog?.kind === "grade" && <GradeDialog incident={incident} onClose={close} />}
          {dialog?.kind === "investigator" && <InvestigatorDialog incident={incident} onClose={close} />}
          {dialog?.kind === "dueDate" && <DueDateDialog incident={incident} onClose={close} />}
          {dialog?.kind === "findings" && <FindingsDialog incident={incident} onClose={close} />}
          {dialog?.kind === "addAction" && <AddActionDialog incident={incident} onClose={close} />}
          {dialog?.kind === "note" && <NoteDialog incident={incident} onClose={close} />}
          {dialog?.kind === "close" && <CloseDialog incident={incident} onClose={close} />}
          {dialog?.kind === "decline" && <DeclineDialog incident={incident} onClose={close} />}
          {dialog?.kind === "done" && <ActionDoneDialog action={dialog.action} onClose={close} />}
          {dialog?.kind === "drop" && <DropActionDialog action={dialog.action} onClose={close} />}
        </>
      )}
    </Stack>
  );
}

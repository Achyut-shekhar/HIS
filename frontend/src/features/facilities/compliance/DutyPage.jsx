// One statutory duty (/facilities/duties/:dutyId): details, the history of what was recorded done and its alerts. Record done, Edit, Change owner and Make
// inactive follow the server's youCan flags. Opens for facilities.licence.read, or for the owner with facilities.compliance.work.
import { useState } from "react";
import { Alert, Anchor, Button, Group, Stack, Table, Text, Title } from "@mantine/core";
import { Link, useParams } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { alertWords, dutyKindWords, dutyModeWords } from "../words.js";
import { useDuty } from "./compliance.queries.js";
import { ChangeOwnerDialog, DeactivateDutyDialog, EditDutyDialog, RecordDutyDoneDialog } from "./dialogs.jsx";
import { everyText } from "./DutiesPage.jsx";
import { FlagBadges, QueryState, personText } from "./parts.jsx";

export function DutyPage() {
  const { dutyId } = useParams();
  const query = useDuty(dutyId);
  const [dialog, setDialog] = useState(null);
  const duty = query.data?.duty;
  if (!duty) return <QueryState query={query} what="the duty" />;
  const can = duty.youCan;
  const close = () => setDialog(null);
  return (
    <Stack maw={1000}>
      <Anchor component={Link} to="/facilities/duties" size="sm">
        Back to statutory duties
      </Anchor>
      <PageHeader title={duty.name}>
        <Group gap="xs">
          <Text size="sm" c="dimmed">{dutyKindWords(duty.kind)}</Text>
          <FlagBadges flags={duty.flags} />
        </Group>
      </PageHeader>
      {!duty.active && (
        <Alert color="gray" role="status">
          Inactive. Reason: {duty.deactivatedReason}
        </Alert>
      )}
      {duty.active && duty.complete && (
        <Alert color="green" role="status">
          This duty was due once and is done.
        </Alert>
      )}
      <Table withTableBorder aria-label="Duty details">
        <Table.Tbody>
          <Table.Tr>
            <Table.Th w={240}>Owner</Table.Th>
            <Table.Td>{personText(duty.owner)}</Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Th>Next due</Table.Th>
            <Table.Td>
              {duty.dueOn ? formatDay(duty.dueOn) : "None"}
              {duty.daysOverdue !== null && duty.daysOverdue > 0 && (
                <Text size="xs" c="red">
                  {duty.daysOverdue} {duty.daysOverdue === 1 ? "day" : "days"} overdue
                </Text>
              )}
            </Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Th>Repeats</Table.Th>
            <Table.Td>
              {everyText(duty.frequencyMonths)}
              {duty.frequencyMonths !== null && `, ${dutyModeWords(duty.mode)}`}
            </Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Th>Last done</Table.Th>
            <Table.Td>{duty.lastDoneOn ? formatDay(duty.lastDoneOn) : "Never"}</Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Th>Unit</Table.Th>
            <Table.Td>{duty.unit?.name ?? "Whole hospital"}</Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Th>Asset</Table.Th>
            <Table.Td>{duty.asset ? `${duty.asset.code} ${duty.asset.name}` : "None"}</Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Th>Warn</Table.Th>
            <Table.Td>{duty.leadDays} days before it is due</Table.Td>
          </Table.Tr>
        </Table.Tbody>
      </Table>
      <Group>
        {can.recordDone && <Button onClick={() => setDialog("done")}>Record done</Button>}
        {can.edit && <Button variant="default" onClick={() => setDialog("edit")}>Edit</Button>}
        {can.changeOwner && <Button variant="default" onClick={() => setDialog("owner")}>Change owner</Button>}
        {can.deactivate && <Button color="red" variant="light" onClick={() => setDialog("deactivate")}>Make inactive</Button>}
      </Group>

      <Title order={4}>History</Title>
      {duty.history.length === 0 ? (
        <Text size="sm" c="dimmed">Nothing was recorded done yet.</Text>
      ) : (
        <Table withTableBorder aria-label="History">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Done on</Table.Th>
              <Table.Th>Certificate or acknowledgement number</Table.Th>
              <Table.Th>Was due</Table.Th>
              <Table.Th>Next due</Table.Th>
              <Table.Th>Recorded</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {duty.history.map((h) => (
              <Table.Tr key={h.id}>
                <Table.Td>{formatDay(h.doneOn)}</Table.Td>
                <Table.Td>
                  {h.reference}
                  {h.filedAt && <Text size="xs" c="dimmed">Filed at {h.filedAt}</Text>}
                  {h.note && <Text size="xs" c="dimmed">{h.note}</Text>}
                </Table.Td>
                <Table.Td>{formatDay(h.dueOnBefore)}</Table.Td>
                <Table.Td>{h.dueOnAfter ? formatDay(h.dueOnAfter) : "None"}</Table.Td>
                <Table.Td>
                  {formatInstant(h.recordedAt)}
                  <Text size="xs" c="dimmed">{h.recordedBy.fullName}</Text>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}

      <Title order={4}>Alerts</Title>
      {duty.alerts.length === 0 ? (
        <Text size="sm" c="dimmed">No alert was raised.</Text>
      ) : (
        <Table withTableBorder aria-label="Alerts">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Alert</Table.Th>
              <Table.Th>Due on</Table.Th>
              <Table.Th>Raised on</Table.Th>
              <Table.Th>Now</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {duty.alerts.map((a) => (
              <Table.Tr key={a.id}>
                <Table.Td>{alertWords(a.subjectKind, a.threshold)}</Table.Td>
                <Table.Td>{formatDay(a.dueOn)}</Table.Td>
                <Table.Td>{formatDay(a.raisedOn)}</Table.Td>
                <Table.Td>{a.open ? "Open" : "Closed"}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}

      {dialog === "done" && <RecordDutyDoneDialog opened duty={duty} onClose={close} onDone={close} />}
      {dialog === "edit" && <EditDutyDialog opened duty={duty} onClose={close} onDone={close} />}
      {dialog === "owner" && <ChangeOwnerDialog opened kind="duty" subject={duty} currentOwnerId={duty.owner?.id} onClose={close} onDone={close} />}
      {dialog === "deactivate" && <DeactivateDutyDialog opened duty={duty} onClose={close} onDone={close} />}
    </Stack>
  );
}

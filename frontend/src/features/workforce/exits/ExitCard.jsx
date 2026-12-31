// The Exit card of the staff page (GET /hr/staff/:id/exit, hr.exit.read): the open exit (else the latest) with its kind, dates, access end, the warnings
// about what the last working day leaves behind, the clearance items and their state, and earlier exits. People who manage exits (hr.exit.manage) see the
// private note and the buttons the server's youCan flags allow: Record exit, Change last working day, Withdraw exit, End access now; a function's head
// clears its item. Nobody acts on their own record, so there are no buttons on it.
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { WORKFORCE_PERMISSIONS } from "../permissions.js";
import { clearanceFunctionWords, clearanceItemWords, clearanceOutcomeWords, exitKindWords, exitWarningWords, workforceRefusalText } from "../words.js";
import { ChangeDateDialog, ClearItemDialog, EndAccessDialog, RecordExitDialog, ReopenDialog, WithdrawDialog } from "./ExitDialogs.jsx";
import { useStaffExit } from "./exits.queries.js";
import { daysLeftText, Dim, ExitStatusBadge, progressText } from "./parts.jsx";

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

/** An exit with its fields, warnings, clearance and the buttons the server's youCan flags allow (the Exit card and the exit page). ownRecord: no buttons. */
export function ExitBody({ exit, ownRecord = false }) {
  const [dialog, setDialog] = useState(null); // "date" | "withdraw" | "end"
  const [reopening, setReopening] = useState(null);
  const [clearing, setClearing] = useState(null);
  const open = exit.status === "OPEN";
  return (
    <>
      <Group gap="xl">
        <Field label="Kind of exit">{exitKindWords(exit.kind)}</Field>
        <Field label="Status">
          <ExitStatusBadge status={exit.status} />
        </Field>
        <Field label="Notice given on">{formatDay(exit.noticeGivenOn)}</Field>
        <Field label="Last working day">
          {formatDay(exit.lastWorkingDate)}
          {daysLeftText(exit.daysLeft) && ` (${daysLeftText(exit.daysLeft)})`}
        </Field>
        <Field label="Access ends">{exit.accessEndedAt ? `Ended ${formatInstant(exit.accessEndedAt)}` : exit.accessEndsAt ? formatInstant(exit.accessEndsAt) : "-"}</Field>
        {exit.recordedByName && <Field label="Recorded by">{exit.recordedByName}</Field>}
      </Group>
      {exit.note !== null && exit.note !== undefined && (
        <Field label="Note (private to people who manage exits)">
          <Text component="span" style={{ whiteSpace: "pre-wrap" }}>
            {exit.note}
          </Text>
        </Field>
      )}
      {exit.endedNowReason && <Field label="Why access was ended now">{exit.endedNowReason}</Field>}
      {open && !ownRecord && (
        <Group>
          {exit.youCan.changeDate && (
            <Button variant="default" onClick={() => setDialog("date")}>
              Change last working day
            </Button>
          )}
          {exit.youCan.withdraw && (
            <Button variant="default" onClick={() => setDialog("withdraw")}>
              Withdraw exit
            </Button>
          )}
          {exit.youCan.endAccess && (
            <Button color="red" variant="light" onClick={() => setDialog("end")}>
              End access now
            </Button>
          )}
        </Group>
      )}
      {open && exit.warnings.length > 0 && (
        <Alert color="yellow" title="After the last working day" role="status">
          <Stack gap={4}>
            {exit.warnings.map((w) => (
              <Text size="sm" key={w.kind}>
                {exitWarningWords(w.kind)}: {w.count}
                {w.firstDate ? `, the first on ${formatDay(w.firstDate)}` : ""}
              </Text>
            ))}
          </Stack>
        </Alert>
      )}
      <Group gap="xs">
        <Text fw={600}>Clearance</Text>
        <Badge color={exit.clearanceComplete ? "green" : "gray"} variant="light">
          {exit.clearanceComplete ? "Clearance complete" : progressText(exit.clearanceCleared, exit.clearanceTotal)}
        </Badge>
      </Group>
      <Table withTableBorder aria-label="Clearance items">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Item</Table.Th>
            <Table.Th>Function</Table.Th>
            <Table.Th>State</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {exit.clearance.map((i) => (
            <Table.Tr key={i.id}>
              <Table.Td>{clearanceItemWords(i.item)}</Table.Td>
              <Table.Td>{clearanceFunctionWords(i.item)}</Table.Td>
              <Table.Td>
                {i.state === "CLEARED" ? (
                  <>
                    {i.outcome ? clearanceOutcomeWords(i.outcome) : "Cleared"}
                    {i.clearedByName ? ` by ${i.clearedByName}` : ""}
                    {i.clearedAt ? `, ${formatInstant(i.clearedAt)}` : ""}
                    {i.note ? <Text size="sm">{i.note}</Text> : null}
                  </>
                ) : (
                  "Waiting"
                )}
              </Table.Td>
              <Table.Td>
                <Group gap="xs" wrap="nowrap">
                  {!ownRecord && i.youCanClear && (
                    <Button size="xs" variant="default" aria-label={`Clear ${clearanceItemWords(i.item)}`} onClick={() => setClearing({ exitId: exit.id, itemId: i.id, item: i.item, personName: exit.staff.fullName })}>
                      Clear
                    </Button>
                  )}
                  {!ownRecord && i.youCanReopen && (
                    <Button size="xs" variant="subtle" aria-label={`Reopen ${clearanceItemWords(i.item)}`} onClick={() => setReopening(i)}>
                      Reopen
                    </Button>
                  )}
                </Group>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {open && (
        <>
          <ChangeDateDialog exit={exit} opened={dialog === "date"} onClose={() => setDialog(null)} />
          <WithdrawDialog exit={exit} opened={dialog === "withdraw"} onClose={() => setDialog(null)} />
          <EndAccessDialog exit={exit} opened={dialog === "end"} onClose={() => setDialog(null)} />
        </>
      )}
      <ReopenDialog exit={exit} item={reopening} onClose={() => setReopening(null)} />
      <ClearItemDialog target={clearing} onClose={() => setClearing(null)} />
    </>
  );
}

/** staff: the staff record (id, fullName, status). ownRecord: it is the signed-in person's own record. */
export function ExitCard({ staff, ownRecord }) {
  const { can } = useAuth();
  const mayRead = can(WORKFORCE_PERMISSIONS.exitRead, { hospitalWide: true });
  const query = useStaffExit(staff.id, { enabled: mayRead });
  const [recording, setRecording] = useState(false);
  if (!mayRead) return null;

  if (!query.data) {
    return (
      <Card withBorder aria-label="Exit">
        <Title order={4} mb="xs">
          Exit
        </Title>
        {query.error ? (
          <Alert color="red" role="alert">
            {workforceRefusalText(query.error)}
          </Alert>
        ) : (
          <Center role="status" aria-label="Loading the exit">
            <Loader size="sm" />
          </Center>
        )}
      </Card>
    );
  }

  const { exit, history, youCan } = query.data;
  const mayRecord = youCan.record && !ownRecord && staff.status !== "EXITED" && exit?.status !== "OPEN";
  const earlier = history.filter((h) => h.id !== exit?.id);

  return (
    <Card withBorder aria-label="Exit">
      <Stack>
        <Group justify="space-between">
          <Title order={4}>Exit</Title>
          {mayRecord && <Button onClick={() => setRecording(true)}>Record exit</Button>}
        </Group>
        {ownRecord && <Dim>This is your own record: you cannot record or change your own exit.</Dim>}
        {!exit && <Dim>No exit has been recorded for this person.</Dim>}
        {exit && <ExitBody exit={exit} ownRecord={ownRecord} />}
        {earlier.length > 0 && (
          <>
            <Text fw={600}>Earlier exits</Text>
            <Table withTableBorder aria-label="Earlier exits">
              <Table.Tbody>
                {earlier.map((h) => (
                  <Table.Tr key={h.id}>
                    <Table.Td>{exitKindWords(h.kind)}</Table.Td>
                    <Table.Td>{formatDay(h.lastWorkingDate)}</Table.Td>
                    <Table.Td>
                      <ExitStatusBadge status={h.status} />
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </>
        )}
      </Stack>
      {mayRecord && <RecordExitDialog staff={staff} opened={recording} onClose={() => setRecording(false)} />}
    </Card>
  );
}

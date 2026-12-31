// Cleaning rounds (/facilities/cleaning/rounds): today's rounds in the caller's units (POST /facilities/cleaning/rounds/search), with a Yesterday tab, filters for
// unit, area and state, the Late badge, Done, Inspect and Cancel round (each only when the server's youCan flag says this caller may, now), the supervisor's
// inspection queue and Ask for cleaning. The server narrows the rows to the caller's units.
import { useState } from "react";
import { Alert, Badge, Button, Group, NativeSelect, SegmentedControl, Stack, Table, Text } from "@mantine/core";
import { ROUND_STATES } from "@his/shared/facilities-compliance-rules";
import { useAuth } from "../../platform/auth/index.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant, formatTime } from "../../../shared/when.js";
import { FACILITIES_PERMISSIONS } from "../permissions.js";
import { extraUrgencyWords, roundKindWords, roundStateWords } from "../words.js";
import { useCleaningLookups, useCleaningRounds } from "./cleaning.queries.js";
import { AskDialog, CancelRoundDialog, DoneDialog, InspectDialog } from "./dialogs.jsx";
import { QueryState, RoundStateBadges, ShowMore } from "./parts.jsx";

const DAYS = [
  { value: "TODAY", label: "Today" },
  { value: "YESTERDAY", label: "Yesterday" },
  { value: "LAST_7_DAYS", label: "Last 7 days" },
];

export function RoundsPage() {
  const { can } = useAuth();
  const mayManage = can(FACILITIES_PERMISSIONS.cleaningManage, { hospitalWide: true });
  const [day, setDay] = useState("TODAY");
  const [queue, setQueue] = useState("ALL");
  const [unitId, setUnitId] = useState("");
  const [areaId, setAreaId] = useState("");
  const [state, setState] = useState("");
  const [action, setAction] = useState(null); // { kind: "done" | "inspect" | "cancel" | "ask", round }
  const [notice, setNotice] = useState(null);
  const lookups = useCleaningLookups();
  const query = useCleaningRounds({ day, queue: queue === "ALL" ? "" : queue, unitId, areaId, state });
  const rounds = query.data?.items ?? [];
  const units = lookups.data?.units ?? [];
  const areas = (lookups.data?.areas ?? []).filter((a) => !unitId || a.unit.id === unitId);
  const askUnits = units.filter((u) => u.mayRequest || mayManage);
  const showDay = day !== "TODAY";
  const closeAction = () => setAction(null);
  const done = (text) => (answer) => {
    setAction(null);
    setNotice(typeof text === "function" ? text(answer) : text);
  };
  return (
    <Stack maw={1300}>
      <PageHeader
        title="Cleaning rounds"
        action={
          askUnits.length > 0 ? (
            <Button onClick={() => setAction({ kind: "ask" })}>Ask for cleaning</Button>
          ) : null
        }
      >
        <Text size="sm" c="dimmed">
          The area cleaning rounds of your units. A round can be marked done from 30 minutes before it is due; after its window it still can, and it shows Late.
        </Text>
      </PageHeader>
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      <Group align="flex-end">
        <SegmentedControl aria-label="Day" data={DAYS} value={day} onChange={(v) => { setDay(v); if (v !== "TODAY" && queue === "LATE") setQueue("ALL"); }} />
        {mayManage && (
          <NativeSelect
            label="Show"
            data={[
              { value: "ALL", label: "All rounds" },
              { value: "LATE", label: "Late rounds" },
              { value: "TO_INSPECT", label: "Waiting for inspection" },
            ]}
            value={queue}
            onChange={(e) => setQueue(e.currentTarget.value)}
            w={220}
          />
        )}
        <NativeSelect label="Unit" data={[{ value: "", label: "All my units" }, ...units.map((u) => ({ value: u.id, label: u.name }))]} value={unitId} onChange={(e) => { setUnitId(e.currentTarget.value); setAreaId(""); }} w={220} />
        <NativeSelect label="Area" data={[{ value: "", label: "All areas" }, ...areas.map((a) => ({ value: a.id, label: unitId ? a.name : `${a.unit.name}, ${a.name}` }))]} value={areaId} onChange={(e) => setAreaId(e.currentTarget.value)} w={240} />
        <NativeSelect label="State" data={[{ value: "", label: "Every state" }, ...ROUND_STATES.map((s) => ({ value: s, label: roundStateWords(s) }))]} value={state} onChange={(e) => setState(e.currentTarget.value)} w={220} />
      </Group>
      <QueryState query={query} what="the rounds" />
      {query.isSuccess && rounds.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          {day === "YESTERDAY" ? "No rounds were due yesterday." : showDay ? "No rounds were due in the last 7 days." : "No rounds to show."}
        </Text>
      )}
      {rounds.length > 0 && (
        <Table withTableBorder aria-label="Cleaning rounds">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Area</Table.Th>
              <Table.Th>Kind</Table.Th>
              <Table.Th>Due</Table.Th>
              <Table.Th>State</Table.Th>
              <Table.Th>Done</Table.Th>
              <Table.Th>Inspection</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rounds.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>
                  {r.area.name}
                  <Text size="xs" c="dimmed">
                    {r.area.unit.name}
                  </Text>
                </Table.Td>
                <Table.Td>
                  {roundKindWords(r.kind)}
                  {r.kind === "EXTRA" && r.urgency && (
                    <Text size="xs" c="dimmed">
                      {extraUrgencyWords(r.urgency)}
                      {r.requestReason ? `: ${r.requestReason}` : ""}
                    </Text>
                  )}
                  {r.redoOfId && (
                    <Text size="xs" c="dimmed">
                      After a failed inspection
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>{showDay ? formatInstant(r.dueAt) : formatTime(r.dueAt)}</Table.Td>
                <Table.Td>
                  <RoundStateBadges round={r} />
                  {r.state === "CANCELLED" && r.cancelReason && (
                    <Text size="xs" c="dimmed">
                      {r.cancelReason}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  {r.doneAt ? (
                    <>
                      {formatTime(r.doneAt)}
                      <Text size="xs" c="dimmed">
                        {r.doneBy?.fullName}
                        {r.doneNote ? `: ${r.doneNote}` : ""}
                      </Text>
                    </>
                  ) : (
                    ""
                  )}
                </Table.Td>
                <Table.Td>
                  {r.inspectedAt ? (
                    <>
                      {r.inspectedBy?.fullName}
                      {r.inspectionReason && (
                        <Text size="xs" c="dimmed">
                          {r.inspectionReason}
                        </Text>
                      )}
                      {r.redoRoundId && <Badge variant="light">Redo made</Badge>}
                    </>
                  ) : (
                    ""
                  )}
                </Table.Td>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    {r.youCan.done && (
                      <Button size="compact-sm" onClick={() => setAction({ kind: "done", round: r })} aria-label={`Done: ${r.area.name}, ${formatTime(r.dueAt)}`}>
                        Done
                      </Button>
                    )}
                    {r.youCan.inspect && (
                      <Button size="compact-sm" variant="default" onClick={() => setAction({ kind: "inspect", round: r })} aria-label={`Inspect: ${r.area.name}, ${formatTime(r.dueAt)}`}>
                        Inspect
                      </Button>
                    )}
                    {r.youCan.cancel && (
                      <Button size="compact-sm" variant="subtle" color="red" onClick={() => setAction({ kind: "cancel", round: r })} aria-label={`Cancel round: ${r.area.name}, ${formatTime(r.dueAt)}`}>
                        Cancel round
                      </Button>
                    )}
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={query} />
      {action?.kind === "done" && <DoneDialog opened round={action.round} onClose={closeAction} onDone={done("The round is marked done.")} />}
      {action?.kind === "inspect" && (
        <InspectDialog opened round={action.round} onClose={closeAction} onDone={done((a) => (a.redo ? "The inspection is recorded. A redo round is due now." : "The inspection is recorded."))} />
      )}
      {action?.kind === "cancel" && <CancelRoundDialog opened round={action.round} onClose={closeAction} onDone={done("The round is cancelled.")} />}
      {action?.kind === "ask" && <AskDialog opened units={askUnits} onClose={closeAction} onDone={done("Cleaning is asked for. It is due now.")} />}
    </Stack>
  );
}

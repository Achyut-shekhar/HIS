// The ICU tab of the chart (ICU2, ICU3): the 24-hour flowsheet, one row for each hourly entry (oldest first), with MAP and the GCS total
// as the server worked them out, ventilation, pupils, infusions, intake and output and the early-warning score. "Show the 24 hours
// before" adds the window before. Add hourly entry opens the form. An entry is never edited: it is marked as entered in error.
import { useState } from "react";
import { Alert, Badge, Button, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { formatInstant, formatTime } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { BandBadge } from "../chart/BandBadge.jsx";
import { scoreWords } from "../chart/chart-words.js";
import { FLUID_ROUTE_LABELS } from "@his/shared/contracts/ward-care";
import { ICU_FLOWSHEET_MAX_HOURS_BACK } from "@his/shared/icu-rules";
import { IcuEntryForm } from "./IcuEntryForm.jsx";
import { InErrorDialog } from "./InErrorDialog.jsx";
import { useIcuEntryInError, useIcuFlowsheet } from "./icu.queries.js";
import { ICU_PERMISSIONS } from "./permissions.js";
import { HOURLY_RULE_WORDS, NOT_IN_ICU_WORDS, icuRefusalText, nextDueWords, overdueWords, pupilWords, ventWords } from "./words.js";

const struck = { textDecoration: "line-through" };
const has = (v) => v !== null && v !== undefined;
const dash = (v) => (has(v) ? v : "-");

function MarkEntry({ entry, onClose }) {
  const mutation = useIcuEntryInError(entry.id);
  return <InErrorDialog mutation={mutation} row={entry} what="The hourly entry" onClose={onClose} />;
}

function EntryRow({ e, canMark, onMark }) {
  const inError = e.status === "ENTERED_IN_ERROR";
  const cell = { style: inError ? struck : undefined };
  const bp = has(e.systolicBp) ? `${e.systolicBp}${has(e.diastolicBp) ? `/${e.diastolicBp}` : ""}` : null;
  const fluids = e.fluids ?? [];
  return (
    <Table.Tr data-entry-id={e.id}>
      <Table.Td {...cell}>
        <Text size="sm" fw={600}>
          {formatTime(e.observedAt)}
        </Text>
        <Group gap={4}>
          {e.late && (
            <Badge size="xs" color="gray" variant="light">
              Late entry
            </Badge>
          )}
          {inError && (
            <Badge size="xs" color="gray" variant="filled">
              Entered in error
            </Badge>
          )}
        </Group>
      </Table.Td>
      <Table.Td {...cell}>
        <Text size="sm">{[has(e.pulse) ? `Pulse ${e.pulse}` : null, has(e.respiratoryRate) ? `RR ${e.respiratoryRate}` : null, has(e.spo2) ? `SpO2 ${e.spo2}%${e.onOxygen ? " on oxygen" : ""}` : null].filter(Boolean).join(", ") || "-"}</Text>
      </Table.Td>
      <Table.Td {...cell}>
        <Text size="sm">{dash(bp)}</Text>
        {has(e.meanArterialPressure) && <Text size="xs" c="dimmed">MAP {e.meanArterialPressure}</Text>}
        {has(e.cvpCmH2o) && <Text size="xs" c="dimmed">CVP {e.cvpCmH2o}</Text>}
      </Table.Td>
      <Table.Td {...cell}>
        <Text size="sm">{has(e.temperatureTenths) ? (e.temperatureTenths / 10).toFixed(1) : "-"}</Text>
      </Table.Td>
      <Table.Td {...cell}>
        <Text size="sm">{e.gcs ? `GCS ${e.gcs.text}` : "-"}</Text>
        {e.gcs && <Text size="xs" c="dimmed">{`E${e.gcs.eye} V${e.gcs.verbal} M${e.gcs.motor}`}</Text>}
        {has(e.rass) && <Text size="xs" c="dimmed">RASS {e.rass > 0 ? `+${e.rass}` : e.rass}</Text>}
        {e.pupils && <Text size="xs" c="dimmed">{pupilWords(e.pupils)}</Text>}
      </Table.Td>
      <Table.Td {...cell}>
        <Text size="sm">{ventWords(e.vent) || "-"}</Text>
      </Table.Td>
      <Table.Td {...cell}>
        <Text size="sm">{has(e.glucoseMgDl) ? `${e.glucoseMgDl} mg/dL` : "-"}</Text>
        {(e.infusions ?? []).map((t, i) => (
          <Text key={i} size="xs" c="dimmed">
            {t}
          </Text>
        ))}
      </Table.Td>
      <Table.Td {...cell}>
        {fluids.length === 0 && <Text size="sm">-</Text>}
        {fluids.map((f) => (
          <Text key={f.id} size="xs" style={f.status === "ENTERED_IN_ERROR" ? struck : undefined}>
            {f.direction === "IN" ? "In" : "Out"} {f.volumeMl} mL, {FLUID_ROUTE_LABELS[f.route] ?? f.route}
          </Text>
        ))}
      </Table.Td>
      <Table.Td>
        <Group gap={4} wrap="nowrap">
          <BandBadge band={e.score?.band} />
          <Text size="sm" style={inError ? struck : undefined}>
            {e.score?.calculated ? e.score.total : ""}
          </Text>
        </Group>
        {!e.score?.calculated && !inError && (
          <Text size="xs" c="dimmed">
            {scoreWords(e.score)}
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        <Text size="xs" c="dimmed">
          {e.recordedBy.fullName}, {formatInstant(e.recordedAt)}
        </Text>
        {e.note && <Text size="xs">{e.note}</Text>}
        {inError && e.enteredInError && (
          <Text size="xs" c="dimmed">
            Entered in error: {e.enteredInError.reason} · {e.enteredInError.by.fullName}, {formatInstant(e.enteredInError.at)}
          </Text>
        )}
      </Table.Td>
      <Table.Td ta="right">
        {canMark && !inError && (
          <Button size="compact-xs" color="gray" variant="subtle" aria-label={`Mark the hourly entry of ${formatInstant(e.observedAt)} as entered in error`} onClick={() => onMark(e)}>
            Mark as entered in error
          </Button>
        )}
      </Table.Td>
    </Table.Tr>
  );
}

function Totals({ entries }) {
  let inMl = 0;
  let outMl = 0;
  for (const e of entries) {
    if (e.status === "ENTERED_IN_ERROR") continue;
    for (const f of e.fluids ?? []) {
      if (f.status === "ENTERED_IN_ERROR") continue;
      if (f.direction === "IN") inMl += f.volumeMl;
      else outMl += f.volumeMl;
    }
  }
  if (inMl === 0 && outMl === 0) return null;
  const balance = inMl - outMl;
  return (
    <Text size="sm" role="status" aria-label="Intake and output of the window">
      In {inMl} mL · Out {outMl} mL · Balance {balance > 0 ? "+" : balance < 0 ? "-" : ""}
      {Math.abs(balance)} mL
    </Text>
  );
}

const tooOld = (from) => Date.now() - Date.parse(from) > ICU_FLOWSHEET_MAX_HOURS_BACK * 3_600_000;

/**
 * One 24-hour window: its table and, above it, the window before once asked for. The window before always ends at THIS window's
 * current start, so while the live window moves on every minute the two stay contiguous (no hour is lost between them).
 * The server does not go back past 14 days, so the button is not offered for a window that already starts that far back.
 */
function Window({ admissionId, to, canMark, onMark }) {
  const query = useIcuFlowsheet(admissionId, to);
  const [showEarlier, setShowEarlier] = useState(false);
  const data = query.data;
  if (query.error && !data) {
    return (
      <Alert color="red" role="alert">
        <Group justify="space-between">
          <Text size="sm">{icuRefusalText(query.error)}</Text>
          <Button size="xs" onClick={() => query.refetch()}>
            Try again
          </Button>
        </Group>
      </Alert>
    );
  }
  if (!data) {
    return (
      <Center>
        <Loader size="sm" />
      </Center>
    );
  }
  const rows = data.entries;
  const old = tooOld(data.from);
  return (
    <>
      {showEarlier && !old && <Window admissionId={admissionId} to={data.from} canMark={canMark} onMark={onMark} />}
      <Stack gap="xs" aria-label={`Flowsheet ${formatInstant(data.from)} to ${formatInstant(data.to)}`}>
      {!showEarlier && data.hasEarlier && !old && (
        <Group>
          <Button variant="light" size="xs" onClick={() => setShowEarlier(true)}>
            Show the 24 hours before
          </Button>
        </Group>
      )}
      {data.hasEarlier && old && (
        <Text size="xs" c="dimmed" role="status">
          Earlier entries are not shown here (the flowsheet goes back 14 days).
        </Text>
      )}
      <Text size="sm" c="dimmed">
        {formatInstant(data.from)} to {formatInstant(data.to)}
      </Text>
      {rows.length === 0 ? (
        <Text c="dimmed" role="status">
          No hourly entry in these 24 hours.
        </Text>
      ) : (
        <Table.ScrollContainer minWidth={1100}>
          <Table aria-label={to === null ? "ICU flowsheet" : `ICU flowsheet before ${formatInstant(data.to)}`} verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Time</Table.Th>
                <Table.Th>Pulse, breathing, SpO2</Table.Th>
                <Table.Th>BP</Table.Th>
                <Table.Th>Temperature</Table.Th>
                <Table.Th>Neuro</Table.Th>
                <Table.Th>Ventilation</Table.Th>
                <Table.Th>Glucose and infusions</Table.Th>
                <Table.Th>Intake and output</Table.Th>
                <Table.Th>Score</Table.Th>
                <Table.Th>Recorded</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((e) => (
                <EntryRow key={e.id} e={e} canMark={canMark} onMark={onMark} />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <Totals entries={rows} />
      </Stack>
    </>
  );
}

/** chart: the chart answer. The tab is shown by ChartPage when the patient is in an ICU bed or has ICU entries. */
export function IcuTab({ chart }) {
  const { can } = useAuth();
  const admissionId = chart.admissionId;
  const latest = useIcuFlowsheet(admissionId, null);
  const [adding, setAdding] = useState(false);
  const [marking, setMarking] = useState(null);
  const data = latest.data;
  const canRecord = Boolean(data?.youCan?.record) && can(ICU_PERMISSIONS.record);
  const hourly = data?.hourly;

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center">
        <Group gap="xs">
          <Title order={3} size="h4">
            ICU{data?.unit ? ` · ${data.unit.name}` : ""}
          </Title>
          {data?.scale?.provisional && (
            <Badge color="gray" variant="light">
              Provisional scale
            </Badge>
          )}
        </Group>
        {canRecord && data.inIcuBed && !adding && <Button onClick={() => setAdding(true)}>Add hourly entry</Button>}
      </Group>
      {data && !data.inIcuBed && (
        <Alert color="gray" role="status">
          {NOT_IN_ICU_WORDS}
        </Alert>
      )}
      {data && data.inIcuBed && hourly?.overdue && (
        <Alert color="red" role="alert" title={overdueWords(hourly.overdueSince)}>
          {HOURLY_RULE_WORDS}
        </Alert>
      )}
      {data && data.inIcuBed && !hourly?.overdue && hourly?.dueAt && (
        <Text size="sm" c="dimmed" role="status">
          {nextDueWords(hourly.dueAt)}
        </Text>
      )}
      {adding && <IcuEntryForm admissionId={admissionId} onDone={() => setAdding(false)} />}
      <Window admissionId={admissionId} to={null} canMark={canRecord} onMark={setMarking} />
      {marking && <MarkEntry entry={marking} onClose={() => setMarking(null)} />}
      {data && (
        <Text size="xs" c="dimmed">
          MAP and the Glasgow coma score total are worked out by the system. It updates every minute.
        </Text>
      )}
    </Stack>
  );
}

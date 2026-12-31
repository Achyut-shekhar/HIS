// The Stay ends page (slice 25, E11): every LAMA, referral, absconding and death of the last 30 days and every one with an open step, for the
// medical records officer, the medical superintendent and the wards. A death shows its steps as ticks (certificate signed, summary signed,
// relatives informed, body left the ward, body handed over, registrar reported with its due date, Overdue in red); an absconding shows the
// medical superintendent's acknowledgement with Acknowledge for the one who may. The page is read again every 60 seconds. No money is on it.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, SegmentedControl, Select, Stack, Table, Text } from "@mantine/core";
import { IconCheck, IconX } from "@tabler/icons-react";
import { Link } from "react-router";
import {
  END_RECORD_KINDS,
  END_RECORD_KIND_LABELS,
  END_RECORD_STATUS_LABELS,
  STAY_END_REFRESH_SECONDS,
  STAY_END_VIEWS,
  STAY_END_VIEW_LABELS,
} from "@his/shared/contracts/stay-ends";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { StepOnRecord } from "./StepOnRecord.jsx";
import { useStayEnds } from "./stay-ends.queries.js";

function StepTick({ step }) {
  const late = !step.done && step.overdue;
  const state = step.done ? "done" : late ? "overdue" : "not yet";
  const due = step.dueDate ? ` (due ${formatDay(step.dueDate)})` : "";
  return (
    <Group gap={4} wrap="nowrap" aria-label={`${step.label}: ${state}${due}`} data-step={step.code} data-done={step.done ? "true" : "false"}>
      <Text span inherit c={step.done ? "green.9" : late ? "red.9" : "gray.7"} lh={0}>
        {step.done ? <IconCheck size={14} aria-hidden="true" /> : <IconX size={14} aria-hidden="true" />}
      </Text>
      <Text size="xs" c={step.done ? undefined : late ? "red.9" : "dimmed"} fw={late ? 700 : undefined}>
        {step.label}
        {step.dueDate && !step.done ? `, due ${formatDay(step.dueDate)}` : ""}
        {late ? ", overdue" : ""}
      </Text>
    </Group>
  );
}

export function StayEndsPage() {
  const [view, setView] = useState("RECENT");
  const [kind, setKind] = useState(null);
  const [unitId, setUnitId] = useState(null);
  const [departmentId, setDepartmentId] = useState(null);
  const [acting, setActing] = useState(null);
  const query = useStayEnds({ view, kind, unitId, departmentId });
  const data = query.data;
  const rows = data?.rows ?? [];
  return (
    <Stack maw={1400}>
      <PageHeader title="Stay ends">
        <Text size="sm" c="dimmed">
          Patients who left against medical advice, were referred out, absconded or died. The page updates every {STAY_END_REFRESH_SECONDS} seconds.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <SegmentedControl aria-label="Show" value={view} onChange={setView} data={STAY_END_VIEWS.map((v) => ({ value: v, label: STAY_END_VIEW_LABELS[v] }))} />
        <Select label="How the stay ended" placeholder="All" clearable value={kind} onChange={setKind} data={END_RECORD_KINDS.map((k) => ({ value: k, label: END_RECORD_KIND_LABELS[k] }))} w={230} />
        {(data?.units?.length ?? 0) > 0 && <Select label="Ward" placeholder="All" clearable value={unitId} onChange={setUnitId} data={data.units.map((u) => ({ value: u.id, label: u.name }))} w={200} />}
        {(data?.departments?.length ?? 0) > 0 && (
          <Select label="Department" placeholder="All" clearable value={departmentId} onChange={setDepartmentId} data={data.departments.map((d) => ({ value: d.id, label: d.name }))} w={200} />
        )}
      </Group>
      {query.error && !data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(query.error).message}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          {view === "OPEN" ? "No stay end has a step still open." : "No stay has ended in these ways in the last 30 days."}
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped aria-label="Stay ends" verticalSpacing="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Patient</Table.Th>
              <Table.Th>How</Table.Th>
              <Table.Th>When</Table.Th>
              <Table.Th>Where</Table.Th>
              <Table.Th>Steps</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.endRecordId} data-record={r.endRecordId}>
                <Table.Td>
                  <Text fw={600}>{r.patient.fullName}</Text>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(r.patient.uhid)}, {r.ipNo}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Stack gap={4} align="flex-start">
                    <Badge color={r.kind === "DEATH" ? "dark" : "orange"}>{END_RECORD_KIND_LABELS[r.kind]}</Badge>
                    <Badge variant="light" color={r.status === "WITHDRAWN" || r.status === "VOIDED" ? "gray" : "green"}>
                      {END_RECORD_STATUS_LABELS[r.status]}
                    </Badge>
                    {r.medicoLegal && (
                      <Badge color="red" variant="light">
                        Medico-legal
                      </Badge>
                    )}
                  </Stack>
                </Table.Td>
                <Table.Td>
                  {formatInstant(r.eventAt)}
                  <Text size="xs" c="dimmed">
                    Recorded {formatInstant(r.recordedAt)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  {r.ward?.name ?? "-"}
                  {r.bed ? `, ${r.bed.code}` : ""}
                  <Text size="xs" c="dimmed">
                    {r.department.name}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Stack gap={2}>
                    {r.steps.map((s) => (
                      <StepTick key={s.code} step={s} />
                    ))}
                    {r.kind === "ABSCONDED" && r.acknowledged === false && (
                      <Text size="xs" c="red.9" fw={600}>
                        Not yet acknowledged
                      </Text>
                    )}
                  </Stack>
                </Table.Td>
                <Table.Td>
                  <Stack gap={4}>
                    {r.youCan.acknowledge && r.acknowledged === false && (
                      <Button size="xs" onClick={() => setActing({ id: r.endRecordId, step: "acknowledge" })} aria-label={`Acknowledge: ${r.patient.fullName}`}>
                        Acknowledge
                      </Button>
                    )}
                    {r.kind === "DEATH" && ["RECORDED", "ENDED"].includes(r.status) && r.steps.some((t) => t.code === "REGISTRAR_REPORTED" && !t.done) && (
                      <Button size="xs" variant="light" onClick={() => setActing({ id: r.endRecordId, step: "registrar" })} aria-label={`Registrar report: ${r.patient.fullName}`}>
                        Registrar report
                      </Button>
                    )}
                    {r.kind === "DEATH" && ["RECORDED", "ENDED"].includes(r.status) && r.steps.some((t) => t.code === "BODY_LEFT_WARD" && t.done) && r.steps.some((t) => t.code === "BODY_HANDED_OVER" && !t.done) && (
                      <Button size="xs" variant="light" onClick={() => setActing({ id: r.endRecordId, step: "handover" })} aria-label={`Body handover: ${r.patient.fullName}`}>
                        Body handover
                      </Button>
                    )}
                    {r.youCan.openChart && (
                      <Anchor component={Link} to={`/inpatient/admissions/${r.admissionId}/chart`} size="sm" aria-label={`Open the chart of ${r.patient.fullName}`}>
                        Open chart
                      </Anchor>
                    )}
                  </Stack>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {acting && <StepOnRecord key={acting.id} endRecordId={acting.id} step={acting.step} onClose={() => setActing(null)} />}
    </Stack>
  );
}

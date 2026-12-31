// Discharges (/inpatient/discharges; D11): every admission with a live discharge advice and those that left today, scoped to what the reader
// may see (the server narrows: a ward nurse sees her units, a doctor his department, billing and the cashier all). For each: the patient,
// where, the consultant, advised at, the expected departure, the clock since advice, and the steps as ticks (Summary signed, Nursing clearance,
// Pharmacy clearance, Final bill, Settled or credit approved, Gate pass, Left), each linking to where it is done for those allowed. Patient left
// records the departure with the gate pass number. The board is read again every 60 seconds. Opening it writes access records on the server.
// No money is on it: the amounts are on the bill page.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, Select, SegmentedControl, Stack, Table, Text } from "@mantine/core";
import { IconCheck, IconX } from "@tabler/icons-react";
import { Link } from "react-router";
import {
  DISCHARGE_BOARD_REFRESH_SECONDS,
  DISCHARGE_BOARD_VIEWS,
  DISCHARGE_BOARD_VIEW_LABELS,
  DISCHARGE_STEPS,
  DISCHARGE_STEP_LABELS,
  GATE_PASS_STATUS_LABELS,
} from "@his/shared/contracts/discharge";
import { END_RECORD_KIND_LABELS } from "@his/shared/contracts/stay-ends";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { StepOnRecord } from "../stay-ends/StepOnRecord.jsx";
import { useDischargeBoard } from "./discharge.queries.js";
import { PatientLeftDialog } from "./PatientLeftDialog.jsx";

// Slice 27: an insured stay whose final bill is made and whose final approval from the payer is not received (the server sends row.insurance).
const PAYER_FINAL_WAIT_TEXT = "Waiting for payer’s final approval";
const CHART_STEPS = new Set(["SUMMARY_SIGNED", "NURSING_CLEARANCE", "PHARMACY_CLEARANCE"]);
const BILL_STEPS = new Set(["FINAL_BILL", "SETTLED", "GATE_PASS"]);

/** Whether a step is done, and the words the tick carries. */
export function stepState(step, value) {
  switch (step) {
    case "FINAL_BILL":
      return { done: value === "CURRENT", text: value === "CURRENT" ? "current" : value === "NOT_CURRENT" ? "not current" : "not yet" };
    case "GATE_PASS":
      return { done: value === "VALID" || value === "USED", text: value === "NONE" ? "not yet" : GATE_PASS_STATUS_LABELS[value].toLowerCase() };
    default:
      return { done: value === true, text: value === true ? "done" : "not yet" };
  }
}

function Step({ step, value, href }) {
  const { done, text } = stepState(step, value);
  const warn = step === "FINAL_BILL" && value === "NOT_CURRENT";
  const body = (
    <Group gap={4} wrap="nowrap" title={`${DISCHARGE_STEP_LABELS[step]}: ${text}`} aria-label={`${DISCHARGE_STEP_LABELS[step]}: ${text}`} data-step={step} data-done={done ? "true" : "false"}>
      <Text span inherit c={done ? "green.9" : warn ? "orange.9" : "gray.7"} lh={0}>
        {done ? <IconCheck size={14} aria-hidden="true" /> : <IconX size={14} aria-hidden="true" />}
      </Text>
      <Text size="xs" c={done ? undefined : warn ? "orange.8" : "dimmed"}>
        {DISCHARGE_STEP_LABELS[step]}
        {warn ? " (not current)" : ""}
      </Text>
    </Group>
  );
  return href ? (
    <Anchor component={Link} to={href} underline="hover" c="inherit">
      {body}
    </Anchor>
  ) : (
    body
  );
}

export function DischargesPage() {
  const [view, setView] = useState("ADVISED");
  const [unitId, setUnitId] = useState(null);
  const [departmentId, setDepartmentId] = useState(null);
  const [leaving, setLeaving] = useState(null);
  const [leavingEnd, setLeavingEnd] = useState(null);
  const [notice, setNotice] = useState(null);
  const query = useDischargeBoard({ view, unitId, departmentId });
  const board = query.data;
  const rows = board?.rows ?? [];
  return (
    <Stack maw={1400}>
      <PageHeader title="Discharges">
        <Text size="sm" c="dimmed">
          Patients advised for discharge, and those who left today. The board updates every {DISCHARGE_BOARD_REFRESH_SECONDS} seconds.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <SegmentedControl
          aria-label="Show"
          value={view}
          onChange={setView}
          data={DISCHARGE_BOARD_VIEWS.map((v) => ({ value: v, label: DISCHARGE_BOARD_VIEW_LABELS[v] }))}
        />
        {(board?.units?.length ?? 0) > 0 && (
          <Select label="Ward" placeholder="All my wards" clearable value={unitId} onChange={setUnitId} data={board.units.map((u) => ({ value: u.id, label: u.name }))} w={200} />
        )}
        {(board?.departments?.length ?? 0) > 0 && (
          <Select label="Department" placeholder="All" clearable value={departmentId} onChange={setDepartmentId} data={board.departments.map((d) => ({ value: d.id, label: d.name }))} w={200} />
        )}
      </Group>
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {query.error && !board && (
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
      {board && rows.length === 0 && (
        <Text c="dimmed" role="status">
          {view === "LEFT_TODAY" ? "No patient has left today." : "No patient is advised for discharge."}
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped aria-label="Discharges" verticalSpacing="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Where</Table.Th>
              <Table.Th>Consultant</Table.Th>
              <Table.Th>Advised</Table.Th>
              <Table.Th>Expected departure</Table.Th>
              <Table.Th>Steps</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => {
              const chart = r.youCan.openDischarge && r.youCan.openChart ? `/inpatient/admissions/${r.admissionId}/chart` : null;
              // A reader who may open the discharge but not the chart (the pharmacist) goes to the Discharge page, for the pharmacy clearance.
              const page = r.youCan.openDischarge && !r.youCan.openChart ? `/inpatient/discharges/${r.admissionId}` : null;
              const otherEnd = r.endKind && r.endKind !== "DISCHARGED";
              const bill = r.youCan.openBill ? `/billing/inpatient-bills/${r.admissionId}` : null;
              return (
                <Table.Tr key={r.admissionId} data-admission={r.admissionId}>
                  <Table.Td>
                    <Text fw={600}>{r.patient.fullName}</Text>
                    {otherEnd && (
                      <Badge color="orange" mt={2}>
                        {END_RECORD_KIND_LABELS[r.endKind]}
                      </Badge>
                    )}
                    <Text size="xs" c="dimmed" ff="monospace">
                      {formatUhid(r.patient.uhid)}, {r.ipNo}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {r.ward?.name ?? "-"}
                    {r.bed ? `, ${r.bed.code}` : ""}
                  </Table.Td>
                  <Table.Td>
                    {r.consultant.fullName}
                    <Text size="xs" c="dimmed">
                      {r.department.name}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {formatInstant(r.adviceAt)}
                    <Text size="xs" c="dimmed">
                      {r.left ? `Advice to departure: ${r.clock.text}` : `Advice to now: ${r.clock.text}`}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {formatInstant(r.expectedDepartureAt)}
                    {r.left && (
                      <Text size="xs" c="dimmed">
                        Left {formatInstant(r.left.at)}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Stack gap={2}>
                      {DISCHARGE_STEPS.map((s) => (
                        <Step key={s} step={s} value={r.steps[s]} href={CHART_STEPS.has(s) ? (chart ?? (s === "PHARMACY_CLEARANCE" ? page : null)) : BILL_STEPS.has(s) ? bill : null} />
                      ))}
                      {r.insurance?.waitingFinalApproval === true && (
                        <Badge color="orange" variant="light" w="fit-content" data-flag="payer-final-approval">
                          {bill ? (
                            <Anchor component={Link} to={bill} underline="hover" c="inherit" size="xs">
                              {PAYER_FINAL_WAIT_TEXT}
                            </Anchor>
                          ) : (
                            PAYER_FINAL_WAIT_TEXT
                          )}
                        </Badge>
                      )}
                    </Stack>
                  </Table.Td>
                  <Table.Td>
                    <Stack gap={4}>
                      {otherEnd && r.endRecordId && r.youCan.recordLeft && !r.left && (
                        <Button size="xs" onClick={() => setLeavingEnd(r)} aria-label={`Patient left: ${r.patient.fullName}`}>
                          Patient left
                        </Button>
                      )}
                      {!otherEnd && r.youCan.recordDeparture && !r.left && (
                        <Button size="xs" onClick={() => setLeaving(r)} aria-label={`Patient left: ${r.patient.fullName}`}>
                          Patient left
                        </Button>
                      )}
                      {page && (
                        <Anchor component={Link} to={page} size="sm" aria-label={`Open the discharge of ${r.patient.fullName}`}>
                          Open discharge
                        </Anchor>
                      )}
                      {chart && (
                        <Anchor component={Link} to={chart} size="sm" aria-label={`Open the chart of ${r.patient.fullName}`}>
                          Open chart
                        </Anchor>
                      )}
                      {bill && (
                        <Anchor component={Link} to={bill} size="sm" aria-label={`Open the bill of ${r.patient.fullName}`}>
                          Open bill
                        </Anchor>
                      )}
                    </Stack>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      )}
      {leavingEnd && <StepOnRecord key={leavingEnd.endRecordId} endRecordId={leavingEnd.endRecordId} step="left" onClose={() => setLeavingEnd(null)} />}
      {leaving && (
        <PatientLeftDialog
          key={leaving.admissionId}
          row={leaving}
          onClose={() => setLeaving(null)}
          onDone={() => {
            setNotice(`${leaving.patient.fullName} has left. The bed goes to cleaning.`);
            setLeaving(null);
          }}
        />
      )}
    </Stack>
  );
}

// My ward (Admission 6 to 8; GET /inpatient/wards/:unitId/census): the live census of a ward the nurse is granted:
// each bed with its patient (name, UHID, age and sex, consultant, admitted on, day of stay, ALLERGY and MLC markers),
// Arriving (allotted, not yet received), Transfers in (a bed held here) and Transfers out (a bed held elsewhere for a
// patient here). Receive patient and Receive transfer are done here, and a bed is blocked or unblocked from its row.
// It updates every 20 seconds. This screen never shows money, and links to nothing outside the ward.
import { useRef, useState } from "react";
import { PROBLEM } from "@his/shared/problems";
import { Alert, Anchor, Badge, Button, Card, Center, Checkbox, Group, Loader, Select, Stack, Table, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { BLOCKABLE_BED_STATES } from "@his/shared/contracts/inpatient";
import { RISK_KIND_LABELS } from "@his/shared/contracts/ward-care";
import { formatUhid } from "@his/shared/uhid";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { StaffThisShiftCard } from "../../workforce/index.js";
import { BedModal } from "../beds/BedBoardPage.jsx";
import { BandBadge } from "../chart/BandBadge.jsx";
import { SINGLE_SIGN_WORDS } from "../chart/chart-words.js";
import { BOARD_POLL_MS, useAdmission, useBedBoard, useCensus, useTransferAction } from "../inpatient.queries.js";
import { INPATIENT_PERMISSIONS } from "../permissions.js";
import { SEX_SHORT, admissionRefusalText, bedStateWords, dayWords, readRefusalText, transferStatusWords, wardTypeWords } from "../words.js";
import { HandoverCard } from "./HandoverCard.jsx";
import { MedicineLists } from "./MedicineLists.jsx";
import { ReceiveDialog } from "./ReceiveDialog.jsx";

// Written out here: the colour contrast check reads the names in the file.
const BED_STATE_COLOR = Object.freeze({ VACANT_CLEAN: "green", RESERVED: "blue", OCCUPIED: "red", VACANT_DIRTY: "orange", CLEANING: "yellow", BLOCKED: "gray" });

function Markers({ p }) {
  return (
    <Group gap={4}>
      {p.hasAllergy && (
        <Badge color="red" variant="filled" size="sm">
          ALLERGY
        </Badge>
      )}
      {p.isMlc && (
        <Badge color="violet" variant="filled" size="sm">
          MLC
        </Badge>
      )}
    </Group>
  );
}

/** The ward-care flags of a patient of the ward (slice 19): latest score and band, needs review, observations due or overdue, risks due. */
function WardCare({ p }) {
  const medicines = "dosesDue" in p || "dosesOverdue" in p || "dosesMissedThisShift" in p;
  if (!("band" in p) && !("needsReview" in p) && !medicines) return null;
  return (
    <Stack gap={2} aria-label="Ward care">
      <Group gap={4}>
        {p.needsReview && (
          <Badge color="red" variant="filled" size="sm">
            Needs review
          </Badge>
        )}
        {p.band ? (
          <>
            <Text size="xs">Score {p.latestScore}</Text>
            <BandBadge band={p.band} />
          </>
        ) : (
          <Text size="xs" c="dimmed">
            No score yet
          </Text>
        )}
      </Group>
      {p.band === "LOW_MEDIUM" && (
        <Text size="xs" c="orange.8">
          {SINGLE_SIGN_WORDS}
        </Text>
      )}
      {p.scoredAt && (
        <Text size="xs" c="dimmed">
          Scored {formatInstant(p.scoredAt)}
        </Text>
      )}
      {p.observationsDueAt && (
        <Text size="xs" c={p.observationsOverdue ? "red.8" : "dimmed"} fw={p.observationsOverdue ? 600 : undefined}>
          {p.observationsOverdue ? "Observations overdue since " : "Observations due "}
          {formatInstant(p.observationsDueAt)}
        </Text>
      )}
      {medicines && (p.dosesDue > 0 || p.dosesOverdue > 0 || p.dosesMissedThisShift > 0) && (
        <Group gap={4} aria-label="Medicine doses">
          {p.dosesDue > 0 && (
            <Badge color="blue" variant="light" size="sm" tt="none">
              Doses due: {p.dosesDue}
            </Badge>
          )}
          {p.dosesOverdue > 0 && (
            <Badge color="orange" variant="light" size="sm" tt="none">
              Doses overdue: {p.dosesOverdue}
            </Badge>
          )}
          {p.dosesMissedThisShift > 0 && (
            <Badge color="red" variant="light" size="sm" tt="none">
              Missed this shift: {p.dosesMissedThisShift}
            </Badge>
          )}
        </Group>
      )}
      {p.risksDue?.length > 0 && (
        <Text size="xs" c="orange.8">
          To reassess: {p.risksDue.map((k) => RISK_KIND_LABELS[k] ?? k).join(", ")}
        </Text>
      )}
    </Stack>
  );
}

/** The diet in words (slice 21) with a Nil by mouth badge and the flags No diet order and Diet to confirm. */
function DietCell({ p }) {
  if (!p.diet) return null;
  return (
    <Stack gap={2} aria-label="Diet">
      <Text size="xs">{p.diet.words}</Text>
      <Group gap={4}>
        {p.diet.nilByMouth && (
          <Badge color="red" variant="filled" size="sm">
            Nil by mouth
          </Badge>
        )}
        {p.diet.flag === "NO_DIET_ORDER" && (
          <Badge color="orange" variant="light" size="sm" tt="none">
            No diet order
          </Badge>
        )}
        {p.diet.flag === "DIET_TO_CONFIRM" && (
          <Badge color="orange" variant="light" size="sm" tt="none">
            Diet to confirm
          </Badge>
        )}
      </Group>
    </Stack>
  );
}

const patientLine = (p) => [p.ageText, SEX_SHORT[p.sex]].filter(Boolean).join(" · ");

/** Opens the receive form once the admission (its version) has been read. */
function ReceivePatient({ admissionId, onClose }) {
  const query = useAdmission(admissionId);
  const admission = query.data?.admission;
  if (query.error) {
    return (
      <ConfirmDialog opened title="Receive patient" confirmLabel="Try again" error={admissionRefusalText(query.error)} onConfirm={() => query.refetch()} onCancel={onClose}>
        <Text size="sm">The admission could not be read.</Text>
      </ConfirmDialog>
    );
  }
  if (!admission) return null;
  return <ReceiveDialog admission={admission} opened onClose={onClose} />;
}

function ReceiveTransfer({ transfer, onClose }) {
  const action = useTransferAction();
  const tried = useRef(false);
  const [checked, setChecked] = useState(false);
  const [problem, setProblem] = useState(null);
  function confirm() {
    if (!checked) {
      setProblem("Check the wristband against the patient and tick the box");
      return;
    }
    const body = { version: transfer.version, wristbandChecked: true };
    action.mutate(
      // The server does not replay a receive, so no key is sent: if an answer was lost and Retry finds the transfer
      // already received (409 transfer_state_changed), the receive happened and the dialog just closes.
      { transferId: transfer.id, action: "receive", body },
      {
        onSuccess: () => onClose(),
        onError: (err) => {
          if (tried.current && err.code === PROBLEM.TRANSFER_STATE_CHANGED) onClose();
          tried.current = true;
        },
      },
    );
  }
  return (
    <ConfirmDialog
      opened
      title={`Receive ${transfer.patient.fullName} from ${transfer.fromBed?.code ?? "the old bed"}?`}
      confirmLabel="Receive transfer"
      pending={action.isPending}
      error={action.isError ? admissionRefusalText(action.error) : null}
      onConfirm={confirm}
      onCancel={() => {
        if (!action.isPending) onClose();
      }}
    >
      <Stack gap="sm">
        <Text size="sm">
          The patient moves into bed {transfer.heldBed?.code}. The old bed goes to To clean.
        </Text>
        <Checkbox label="Wristband checked against the patient" checked={checked} error={problem} onChange={(e) => setChecked(e.currentTarget.checked)} />
      </Stack>
    </ConfirmDialog>
  );
}

function Census({ unitId }) {
  const { can } = useAuth();
  const canChart = can(INPATIENT_PERMISSIONS.chartRead);
  const mayChartMedicines = can(INPATIENT_PERMISSIONS.medicationAdminister);
  const census = useCensus(unitId);
  const board = useBedBoard({});
  const [receiving, setReceiving] = useState(null); // an admission id
  const [receivingTransfer, setReceivingTransfer] = useState(null);
  const [bedId, setBedId] = useState(null);
  const data = census.data;
  const tiles = (board.data?.wards ?? []).flatMap((w) => w.beds);
  const tile = bedId ? tiles.find((b) => b.id === bedId) : null;
  if (census.error && !data) {
    return (
      <Alert color="red" role="alert">
        <Group justify="space-between">
          <Text size="sm">{readRefusalText(census.error)}</Text>
          <Button size="xs" onClick={() => census.refetch()}>
            Try again
          </Button>
        </Group>
      </Alert>
    );
  }
  if (!data) {
    return (
      <Center mt="xl">
        <Loader />
      </Center>
    );
  }
  return (
    <Stack>
      <HandoverCard unitId={unitId} handover={can(INPATIENT_PERMISSIONS.handoverWrite) ? (data.unit.handover ?? null) : null} />
      <StaffThisShiftCard unitId={unitId} />
      {mayChartMedicines && <MedicineLists unitId={unitId} />}
      <Card withBorder aria-label="Arriving">
        <Stack gap="xs">
          <Title order={3} size="h4">
            Arriving
          </Title>
          {data.arriving.length === 0 ? (
            <Text size="sm" c="dimmed">
              Nobody is on the way.
            </Text>
          ) : (
            <Table aria-label="Arriving patients">
              <Table.Tbody>
                {data.arriving.map((a) => (
                  <Table.Tr key={a.admissionId}>
                    <Table.Td>
                      <Anchor component={Link} to={`/inpatient/ward/admissions/${a.admissionId}`} fw={600}>
                        {a.patient.fullName}
                      </Anchor>
                      <Text size="xs" c="dimmed">
                        {patientLine(a.patient)} · {formatUhid(a.patient.uhid)} · {a.admissionNo}
                      </Text>
                    </Table.Td>
                    <Table.Td>{a.consultant.fullName}</Table.Td>
                    <Table.Td>
                      <Markers p={a} />
                    </Table.Td>
                    <Table.Td ta="right">
                      <Button size="xs" onClick={() => setReceiving(a.admissionId)}>
                        Receive patient
                      </Button>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      </Card>
      <Card withBorder aria-label="Transfers in">
        <Stack gap="xs">
          <Title order={3} size="h4">
            Transfers in
          </Title>
          {data.transfersIn.length === 0 ? (
            <Text size="sm" c="dimmed">
              No transfer is waiting for this ward.
            </Text>
          ) : (
            <Table aria-label="Transfers into this ward">
              <Table.Tbody>
                {data.transfersIn.map((t) => (
                  <Table.Tr key={t.id}>
                    <Table.Td>
                      <Text fw={600}>{t.patient.fullName}</Text>
                      <Text size="xs" c="dimmed">
                        {patientLine(t.patient)} · {t.admissionNo}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      From {t.fromBed ? `${t.fromBed.unitName}, ${t.fromBed.code}` : "-"} to bed {t.heldBed?.code}
                    </Table.Td>
                    <Table.Td>{t.urgency === "URGENT" && <Badge color="red" variant="light">Urgent</Badge>}</Table.Td>
                    <Table.Td ta="right">
                      <Button size="xs" onClick={() => setReceivingTransfer(t)}>
                        Receive transfer
                      </Button>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      </Card>
      <Card withBorder aria-label="Transfers out">
        <Stack gap="xs">
          <Title order={3} size="h4">
            Transfers out
          </Title>
          {data.transfersOut.length === 0 ? (
            <Text size="sm" c="dimmed">
              No patient of this ward is waiting to move.
            </Text>
          ) : (
            <Table aria-label="Transfers out of this ward">
              <Table.Tbody>
                {data.transfersOut.map((t) => (
                  <Table.Tr key={t.id}>
                    <Table.Td>
                      <Text fw={600}>{t.patient.fullName}</Text>
                      <Text size="xs" c="dimmed">
                        {patientLine(t.patient)} · {t.admissionNo}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {t.heldBed ? `Bed held in ${t.heldBed.unitName}: ${t.heldBed.code}` : `Waiting for a ${wardTypeWords(t.requestedWardType)} bed`}
                    </Table.Td>
                    <Table.Td>{transferStatusWords(t.status)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      </Card>
      <Card withBorder aria-label="Beds">
        <Stack gap="xs">
          <Title order={3} size="h4">
            Beds of {data.unit.name}
          </Title>
          <Table striped aria-label="Beds of the ward">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Bed</Table.Th>
                <Table.Th>State</Table.Th>
                <Table.Th>Patient</Table.Th>
                <Table.Th>Consultant</Table.Th>
                <Table.Th>Ward care</Table.Th>
                <Table.Th>Diet</Table.Th>
                <Table.Th>Admitted</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.beds.map((c) => (
                <Table.Tr key={c.bed.id}>
                  <Table.Td>
                    <Text fw={600}>{c.bed.code}</Text>
                    <Text size="xs" c="dimmed">
                      {c.bed.className}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Badge color={BED_STATE_COLOR[c.state] ?? "gray"} variant="light">
                      {bedStateWords(c.state)}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    {c.patient ? (
                      <>
                        <Group gap="xs">
                          <Anchor component={Link} to={`/inpatient/ward/admissions/${c.patient.admissionId}`} fw={600}>
                            {c.patient.patient.fullName}
                          </Anchor>
                          <Markers p={c.patient} />
                        </Group>
                        <Text size="xs" c="dimmed">
                          {patientLine(c.patient.patient)} · {formatUhid(c.patient.patient.uhid)} · {c.patient.admissionNo} · {dayWords(c.patient.dayOfStay)}
                        </Text>
                      </>
                    ) : (
                      "-"
                    )}
                  </Table.Td>
                  <Table.Td>{c.patient?.consultant.fullName ?? ""}</Table.Td>
                  <Table.Td>{c.patient && <WardCare p={c.patient} />}</Table.Td>
                  <Table.Td>{c.patient && <DietCell p={c.patient} />}</Table.Td>
                  <Table.Td>{c.patient ? formatDay(c.patient.admittedOn) : ""}</Table.Td>
                  <Table.Td ta="right">
                    {c.patient && canChart && (
                      <Anchor component={Link} size="sm" to={`/inpatient/admissions/${c.patient.admissionId}/chart`} aria-label={`Open the chart of ${c.patient.patient.fullName}`}>
                        Chart
                      </Anchor>
                    )}
                    {tiles.some((b) => b.id === c.bed.id) && (BLOCKABLE_BED_STATES.includes(c.state) || c.state === "BLOCKED") && (
                      <Button size="compact-xs" variant="default" onClick={() => setBedId(c.bed.id)}>
                        {c.state === "BLOCKED" ? "Unblock" : "Block"}
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Text size="xs" c="dimmed">
            Read {formatInstant(data.now)}. It updates every {BOARD_POLL_MS / 1000} seconds.
          </Text>
        </Stack>
      </Card>
      {receiving && <ReceivePatient admissionId={receiving} onClose={() => setReceiving(null)} />}
      {receivingTransfer && <ReceiveTransfer transfer={receivingTransfer} onClose={() => setReceivingTransfer(null)} />}
      {tile && <BedModal bed={tile} opened startBlocking={tile.state !== "BLOCKED"} onClose={() => setBedId(null)} />}
    </Stack>
  );
}

export function MyWardPage() {
  const board = useBedBoard({});
  const wards = board.data?.wards ?? [];
  const [chosen, setChosen] = useState(null);
  const unitId = chosen && wards.some((w) => w.unitId === chosen) ? chosen : (wards[0]?.unitId ?? null);
  return (
    <Stack maw={1200}>
      <PageHeader title="My ward">
        <Text size="sm" c="dimmed">
          Your patients, who is arriving, transfers and the beds of the ward.
        </Text>
      </PageHeader>
      {board.error && !board.data && (
        <Alert color="red" role="alert">
          {readRefusalText(board.error)}
        </Alert>
      )}
      {board.isPending && !board.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {board.data && wards.length === 0 && (
        <Text c="dimmed" role="status">
          No ward is set up for you. Ask IT if you need one.
        </Text>
      )}
      {wards.length > 1 && <Select aria-label="Ward" data={wards.map((w) => ({ value: w.unitId, label: w.name }))} allowDeselect={false} value={unitId} onChange={setChosen} maw={320} />}
      {unitId && <Census key={unitId} unitId={unitId} />}
    </Stack>
  );
}

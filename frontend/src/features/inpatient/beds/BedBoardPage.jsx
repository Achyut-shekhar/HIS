// The bed board (Admission 4, 6, 8; GET /inpatient/beds/board): wards as sections, each bed a tile with its code,
// class, state (colour and word) and, for occupied or reserved beds, the patient, IP number and day of stay. Ward
// summary: total, occupied, available (vacant plus expired reservations; blocked excluded), to clean, blocked. It
// updates every 20 seconds. The filters (ward, class, state) narrow what is shown; the summaries stay whole-ward.
//
// "Choose a bed" mode (from an admission or a transfer): only allottable beds can be picked. For an admission:
// Allot this bed (a class other than the one asked for needs a reason), or Reserve it for 4 hours. For a transfer:
// Hold this bed. Outside that mode a ward nurse may Block or Unblock a bed. No money is ever on this screen.
import { useEffect, useMemo, useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, Modal, Select, SimpleGrid, Stack, Text, Textarea, Title, UnstyledButton } from "@mantine/core";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { BED_CLASSES, BED_CLASS_LABELS, BED_STATES, BLOCKABLE_BED_STATES } from "@his/shared/contracts/inpatient";
import { formatUhid } from "@his/shared/uhid";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { ReasonDialog } from "../admissions/ReasonDialog.jsx";
import { useAttemptKey } from "../attempt.js";
import { BOARD_POLL_MS, useAdmission, useAdmissionPost, useBedAction, useBedBoard, useTransferAction, useTransferList } from "../inpatient.queries.js";
import { INPATIENT_PERMISSIONS } from "../permissions.js";
import { BLOCK_REASON_MAX, REASON_MAX, admissionRefusalText, bedStateWords, dayWords, readRefusalText, wardTypeWords } from "../words.js";

// Written out here: the colour contrast check reads the names in the file.
const BED_STATE_COLOR = Object.freeze({ VACANT_CLEAN: "green", RESERVED: "blue", OCCUPIED: "red", VACANT_DIRTY: "orange", CLEANING: "yellow", BLOCKED: "gray" });

const CLASS_OPTIONS = BED_CLASSES.map((c) => ({ value: c, label: BED_CLASS_LABELS[c] }));
const STATE_OPTIONS = BED_STATES.map((s) => ({ value: s, label: bedStateWords(s) }));

function Summary({ summary }) {
  const items = [
    ["Total", summary.total],
    ["Occupied", summary.occupied],
    ["Available", summary.available],
    ["To clean", summary.toClean],
    ["Blocked", summary.blocked],
  ];
  return (
    <Group gap="md" aria-label="Ward summary">
      {items.map(([label, n]) => (
        <Text key={label} size="sm">
          {label}: <b>{n}</b>
        </Text>
      ))}
    </Group>
  );
}

function Tile({ bed, choosing, onPick }) {
  const pickable = choosing ? bed.allottable === true : true;
  // A reservation past its time is still RESERVED in the data but the bed can be allotted again.
  const holdExpired = bed.state === "RESERVED" && bed.reservation?.state === "EXPIRED";
  const stateLabel = holdExpired ? "Hold expired" : bedStateWords(bed.state);
  return (
    <UnstyledButton
      onClick={() => onPick(bed)}
      disabled={!pickable}
      aria-label={`Bed ${bed.code}, ${stateLabel}`}
      style={{ opacity: pickable ? 1 : 0.45, textAlign: "left" }}
    >
      <Card withBorder p="xs" style={{ borderColor: `var(--mantine-color-${BED_STATE_COLOR[bed.state] ?? "gray"}-6)`, borderWidth: 2, minHeight: 92 }}>
        <Group justify="space-between" gap={4} wrap="nowrap">
          <Text fw={700}>{bed.code}</Text>
          <Badge size="xs" color={holdExpired ? "green" : (BED_STATE_COLOR[bed.state] ?? "gray")} variant="light">
            {stateLabel}
          </Badge>
        </Group>
        <Text size="xs" c="dimmed">
          {BED_CLASS_LABELS[bed.bedClass] ?? bed.className}
        </Text>
        {bed.occupant && (
          <>
            <Text size="sm" fw={600} lineClamp={1}>
              {bed.occupant.patient.fullName}
            </Text>
            <Text size="xs" c="dimmed">
              {[bed.occupant.patient.uhid ? formatUhid(bed.occupant.patient.uhid) : null, bed.occupant.admissionNo, bed.state === "OCCUPIED" ? dayWords(bed.occupant.dayOfStay) : null].filter(Boolean).join(" · ")}
            </Text>
          </>
        )}
        {bed.state === "RESERVED" && !holdExpired && bed.reservation?.expiresAt && (
          <Text size="xs" c="dimmed">
            Until {formatInstant(bed.reservation.expiresAt)}
          </Text>
        )}
        {bed.state === "BLOCKED" && bed.blockedReason && (
          <Text size="xs" c="dimmed" lineClamp={2}>
            {bed.blockedReason}
          </Text>
        )}
      </Card>
    </UnstyledButton>
  );
}

/** The bed's own actions outside choose mode: open its admission, Block, Unblock. */
/** `startBlocking`: open straight at the reason (a "Block" button on a ward row). */
export function BedModal({ bed, opened, onClose, startBlocking = false }) {
  const { can } = useAuth();
  const action = useBedAction();
  const [blocking, setBlocking] = useState(startBlocking);
  const mayCare = can(INPATIENT_PERMISSIONS.wardCare);
  const mayRead = can(INPATIENT_PERMISSIONS.admissionRead);
  // The admission opens under the role's own path so its breadcrumb leads to a list the role may open.
  const admissionBase = can(INPATIENT_PERMISSIONS.admissionManage, { hospitalWide: true }) ? "/inpatient/admissions" : mayCare ? "/inpatient/ward/admissions" : "/inpatient/inpatients";
  const error = action.isError ? admissionRefusalText(action.error) : null;
  function done() {
    setBlocking(false);
    action.reset();
    onClose();
  }
  return (
    <>
      <Modal
        opened={opened && !blocking}
        onClose={done}
        centered
        title={
          <Title order={4} component="span">
            Bed {bed.code}
          </Title>
        }
      >
        <Stack gap="sm">
          <Text size="sm">
            {BED_CLASS_LABELS[bed.bedClass]}. {bedStateWords(bed.state)} since {formatInstant(bed.stateSince)}.
          </Text>
          {bed.occupant && (
            <Text size="sm">
              {bed.occupant.patient.fullName}, {bed.occupant.admissionNo}.{" "}
              {mayRead && (
                <Anchor component={Link} to={`${admissionBase}/${bed.occupant.admissionId}`}>
                  Open the admission
                </Anchor>
              )}
            </Text>
          )}
          {bed.blockedReason && <Text size="sm">Blocked because: {bed.blockedReason}</Text>}
          {error && (
            <Alert color="red" role="alert">
              {error}
            </Alert>
          )}
          <Group>
            {mayCare && BLOCKABLE_BED_STATES.includes(bed.state) && (
              <Button variant="default" color="red" onClick={() => setBlocking(true)}>
                Block bed
              </Button>
            )}
            {mayCare && bed.state === "BLOCKED" && (
              <Button loading={action.isPending} onClick={() => action.mutate({ bedId: bed.id, action: "unblock", body: { version: bed.version } }, { onSuccess: done })}>
                Unblock bed
              </Button>
            )}
          </Group>
        </Stack>
      </Modal>
      <ReasonDialog
        opened={opened && blocking}
        title={`Block bed ${bed.code}?`}
        description="A blocked bed is not offered for a patient. Unblocking sends it to To clean."
        label="Why is it blocked?"
        placeholder="For example maintenance"
        confirmLabel="Block bed"
        max={BLOCK_REASON_MAX}
        pending={action.isPending}
        error={error}
        onCancel={() => {
          setBlocking(false);
          action.reset();
        }}
        onConfirm={(reason) => action.mutate({ bedId: bed.id, action: "block", body: { version: bed.version, reason } }, { onSuccess: done })}
      />
    </>
  );
}

/** Choose mode: what to do with the picked bed. `target`: { kind, id, version, wardType, canAllot, blockers, label }. */
function PickModal({ bed, target, opened, onClose }) {
  const navigate = useNavigate();
  const post = useAdmissionPost(target.kind === "admission" ? target.id : "none");
  const transfer = useTransferAction();
  const attempt = useAttemptKey();
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(null);
  const differs = bed.bedClass !== target.wardType;
  const pending = post.isPending || transfer.isPending;
  const failure = post.isError ? post.error : transfer.isError ? transfer.error : null;

  function needReason() {
    const trimmed = reason.trim();
    if (differs && trimmed.length < 3) {
      setProblem("Say why a bed of another class is used (at least 3 characters)");
      return false;
    }
    setProblem(null);
    return true;
  }
  const reasonOrNull = () => (differs ? reason.trim() : null);
  function allot() {
    if (!needReason()) return;
    const body = { bedId: bed.id, version: target.version, classDifferenceReason: reasonOrNull() };
    post.mutate(
      { path: "allotment", body, idempotencyKey: attempt.keyFor(body) },
      {
        onSuccess: () => {
          attempt.renew();
          navigate(`/inpatient/admissions/${target.id}`);
        },
      },
    );
  }
  function reserve() {
    const body = { bedId: bed.id };
    post.mutate(
      { path: "reservations", body, idempotencyKey: attempt.keyFor(body) },
      {
        onSuccess: () => {
          attempt.renew();
          navigate(`/inpatient/admissions/${target.id}`);
        },
      },
    );
  }
  function hold() {
    if (!needReason()) return;
    transfer.mutate(
      { transferId: target.id, action: "hold", body: { bedId: bed.id, version: target.version, classDifferenceReason: reasonOrNull() } },
      { onSuccess: () => navigate("/inpatient/transfers") },
    );
  }
  function close() {
    if (pending) return;
    post.reset();
    transfer.reset();
    setProblem(null);
    onClose();
  }
  return (
    <Modal
      opened={opened}
      onClose={close}
      centered
      title={
        <Title order={4} component="span">
          Bed {bed.code} for {target.label}
        </Title>
      }
    >
      <Stack gap="sm">
        <Text size="sm">
          {BED_CLASS_LABELS[bed.bedClass]}, {bedStateWords(bed.state)}. Asked for: {wardTypeWords(target.wardType)}.
        </Text>
        {differs && (
          <Textarea
            label="This bed is of another class than was asked for. Why is it used?"
            placeholder="For example private room not available; the patient agreed to a general ward"
            withAsterisk
            autosize
            minRows={2}
            maxLength={REASON_MAX}
            value={reason}
            error={problem}
            disabled={pending}
            onChange={(e) => {
              setReason(e.currentTarget.value);
              if (problem) setProblem(null);
            }}
          />
        )}
        {target.kind === "admission" && target.canAllot === false && (
          <Alert color="orange" role="status">
            This bed cannot be allotted yet: {target.blockers.includes("CONSENT_REQUIRED") ? "no consent is recorded" : ""}
            {target.blockers.length === 2 ? " and " : ""}
            {target.blockers.includes("DEPOSIT_SHORT") ? "the deposit is short" : ""}. You can still reserve it.
          </Alert>
        )}
        {failure && (
          <Alert color="red" role="alert">
            {admissionRefusalText(failure)}
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" disabled={pending} onClick={close}>
            Cancel
          </Button>
          <Group gap="xs">
            {target.kind === "admission" && bed.state === "VACANT_CLEAN" && (
              <Button variant="default" disabled={pending} onClick={reserve}>
                Reserve for 4 hours
              </Button>
            )}
            {target.kind === "admission" ? (
              <Button loading={pending} disabled={target.canAllot === false} onClick={allot}>
                Allot this bed
              </Button>
            ) : (
              <Button loading={pending} onClick={hold}>
                Hold this bed
              </Button>
            )}
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}

function Board({ target = null, title, parents }) {
  const choosing = target !== null;
  const chooseFor = choosing ? `${target.kind}:${target.id}` : undefined;
  const query = useBedBoard(chooseFor ? { chooseFor } : {});
  const [unitId, setUnitId] = useState(null);
  const [bedClass, setBedClass] = useState(null);
  const [state, setState] = useState(null);
  const [picked, setPicked] = useState(null);
  const wards = query.data?.wards ?? [];
  const shown = useMemo(
    () =>
      wards
        .filter((w) => !unitId || w.unitId === unitId)
        .map((w) => ({ ...w, tiles: w.beds.filter((b) => (!bedClass || b.bedClass === bedClass) && (!state || b.state === state)) })),
    [wards, unitId, bedClass, state],
  );
  // The picked tile is read again with every refresh, so its version is never stale.
  const pickedBed = picked ? wards.flatMap((w) => w.beds).find((b) => b.id === picked) : null;
  return (
    <Stack maw={1300}>
      <PageHeader title={title} parents={parents}>
        <Text size="sm" c="dimmed">
          {choosing ? "Pick a bed that is available (the others are greyed). " : ""}The board updates every {BOARD_POLL_MS / 1000} seconds.
        </Text>
      </PageHeader>
      <Group>
        <Select aria-label="Ward" placeholder="All wards" clearable data={wards.map((w) => ({ value: w.unitId, label: w.name }))} value={unitId} onChange={setUnitId} />
        <Select aria-label="Bed class" placeholder="All classes" clearable data={CLASS_OPTIONS} value={bedClass} onChange={setBedClass} />
        <Select aria-label="State" placeholder="All states" clearable data={STATE_OPTIONS} value={state} onChange={setState} />
      </Group>
      {query.error && !query.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{readRefusalText(query.error)}</Text>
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
      {query.data && wards.length === 0 && (
        <Text c="dimmed" role="status">
          There are no beds to show.
        </Text>
      )}
      {shown.map((w) => (
        <Stack key={w.unitId} gap="xs" component="section" aria-label={`Ward ${w.name}`}>
          <Group justify="space-between">
            <Title order={3} size="h4">
              {w.name}
            </Title>
            <Summary summary={w.summary} />
          </Group>
          {w.tiles.length === 0 ? (
            <Text size="sm" c="dimmed">
              No bed matches the filters.
            </Text>
          ) : (
            <SimpleGrid cols={{ base: 2, sm: 3, md: 4, lg: 6 }} spacing="xs">
              {w.tiles.map((b) => (
                <Tile key={b.id} bed={b} choosing={choosing} onPick={(bed) => setPicked(bed.id)} />
              ))}
            </SimpleGrid>
          )}
        </Stack>
      ))}
      {pickedBed && (choosing ? <PickModal bed={pickedBed} target={target} opened onClose={() => setPicked(null)} /> : <BedModal bed={pickedBed} opened onClose={() => setPicked(null)} />)}
    </Stack>
  );
}

/** /inpatient/beds */
export function BedBoardPage() {
  return <Board title="Bed board" />;
}

/** /inpatient/admissions/:admissionId/choose-bed */
export function ChooseBedForAdmissionPage() {
  const { admissionId } = useParams();
  const valid = isUuid(admissionId);
  const query = useAdmission(admissionId, { enabled: valid });
  const a = query.data?.admission;
  const parents = [
    { label: "Admissions", to: "/inpatient/admissions" },
    ...(valid ? [{ label: a ? `Admission ${a.admissionNo}` : "Admission", to: `/inpatient/admissions/${admissionId}` }] : []),
  ];
  if (!valid || query.error) {
    return (
      <Stack maw={900}>
        <PageHeader title="Choose a bed" parents={parents} />
        <Alert color="gray" role="status" maw={520}>
          {query.error && query.error.code !== "not_found" ? admissionRefusalText(query.error) : "There is no admission at this address. Open it from the list."}
        </Alert>
      </Stack>
    );
  }
  if (!a) {
    return (
      <Center mt="xl">
        <Loader />
      </Center>
    );
  }
  // Allotting a bed changes the admission under this page, which unmounts the board before its own redirect can run:
  // the admission page is where the person goes next.
  if (a.status === "ALLOTTED" || a.status === "IN_WARD") return <Navigate to={`/inpatient/admissions/${admissionId}`} replace />;
  if (a.status !== "STARTED") {
    return (
      <Stack maw={900}>
        <PageHeader title="Choose a bed" parents={parents} />
        <Alert color="gray" role="status" maw={520}>
          A bed is chosen only for a started admission.
        </Alert>
      </Stack>
    );
  }
  const target = { kind: "admission", id: a.id, version: a.version, wardType: a.requestedWardType, canAllot: a.canAllot, blockers: a.blockers ?? [], label: a.patient.fullName };
  return <Board title="Choose a bed" parents={parents} target={target} />;
}

/** /inpatient/transfers/:transferId/choose-bed */
export function ChooseBedForTransferPage() {
  const { transferId } = useParams();
  const valid = isUuid(transferId);
  const list = useTransferList({ enabled: valid });
  const parents = [{ label: "Transfers", to: "/inpatient/transfers" }];
  const row = (list.data?.pages ?? []).flatMap((p) => p.entries ?? []).find((t) => t.id === transferId);
  // The transfer may be beyond the first page: read on until it is found or the list ends.
  // `data` is a dependency too: a page can arrive in the same render that the fetch ends, leaving the other values unchanged.
  const { data, hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  useEffect(() => {
    if (valid && !row && hasNextPage && !isFetchingNextPage) fetchNextPage();
  }, [valid, row, data, hasNextPage, isFetchingNextPage, fetchNextPage]);
  const searching = !row && (hasNextPage || isFetchingNextPage);
  if (!valid || (list.data && !row && !searching)) {
    return (
      <Stack maw={900}>
        <PageHeader title="Hold a bed" parents={parents} />
        <Alert color="gray" role="status" maw={520}>
          This transfer is not waiting for a bed any more. Open Transfers.
        </Alert>
      </Stack>
    );
  }
  if (!row) {
    return (
      <Center mt="xl">
        <Loader />
      </Center>
    );
  }
  const target = { kind: "transfer", id: row.id, version: row.version, wardType: row.requestedWardType, label: row.patient.fullName };
  return <Board title="Hold a bed" parents={parents} target={target} />;
}

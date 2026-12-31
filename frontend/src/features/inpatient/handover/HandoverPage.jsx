// The ward's Handover page (slice 21, Inpatient care 6; GET /inpatient/wards/:unitId/handover). The outgoing nurse writes a
// note per patient in a bed (Situation, Background, Assessment, Recommendation) beside the facts the system already knows
// (score, missed doses, diet, new orders), then Hand over. A handed-over handover is read-only with Accept handover for a
// nurse of the next shift. The previous shift's handover is shown below. It reads again every 60 seconds. No price is shown.
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, Stack, Text, Textarea, TextInput, Title } from "@mantine/core";
import { useParams } from "react-router";
import { SBAR_FIELDS, SBAR_LABELS, SBAR_OPTIONAL_MAX, SITUATION_MAX, saveHandoverNoteRequest, submitHandoverRequest } from "@his/shared/contracts/handover-diet";
import { formatUhid } from "@his/shared/uhid";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant, formatTime } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { BandBadge } from "../chart/BandBadge.jsx";
import { readRefusalText } from "../words.js";
import { FlagList } from "./FlagList.jsx";
import { NoteCard, patientLine } from "./HandoverNotes.jsx";
import { HandoverView, StatusBadge } from "./HandoverView.jsx";
import { useSaveHandoverNote, useSubmitHandover, useWardHandover } from "./handover.queries.js";
import { handoverRefusalText, shiftName, shiftWords } from "./handover-words.js";

const FIELD_MAX = Object.freeze({ situation: SITUATION_MAX, background: SBAR_OPTIONAL_MAX, assessment: SBAR_OPTIONAL_MAX, recommendation: SBAR_OPTIONAL_MAX });
const HINTS = Object.freeze({
  situation: "What is happening now (required)",
  background: "Why the patient is here, what has happened",
  assessment: "What you think the problem is",
  recommendation: "What the next shift should do",
});

/** The facts the system knows about a patient, shown beside the note being written. */
function KnownFacts({ p }) {
  return (
    <Group gap="xs" aria-label="What the system knows">
      {(p.ews?.score ?? null) !== null ? (
        <>
          <Text size="xs">Score {p.ews.score}</Text>
          <BandBadge band={p.ews.band} />
          {p.ews.scoredAt && (
            <Text size="xs" c="dimmed">
              scored {formatInstant(p.ews.scoredAt)}
            </Text>
          )}
        </>
      ) : (
        <Text size="xs" c="dimmed">
          No score yet
        </Text>
      )}
      <Text size="xs">Missed doses this shift: {p.missedDoses}</Text>
      <Text size="xs">Diet: {p.diet?.words ?? "No diet order"}</Text>
      <Text size="xs">New orders since the shift began: {p.newOrders}</Text>
    </Group>
  );
}

function NoteEditor({ unitId, shift, p, canWrite, showFacts = true }) {
  const save = useSaveHandoverNote(unitId);
  const [values, setValues] = useState(() => Object.fromEntries(SBAR_FIELDS.map((f) => [f, p.note?.[f] ?? ""])));
  const [problem, setProblem] = useState(null);
  const [saved, setSaved] = useState(false);
  const set = (f) => (e) => {
    const value = e.currentTarget.value;
    setSaved(false);
    setValues((v) => ({ ...v, [f]: value }));
  };
  function submit() {
    save.reset();
    setSaved(false);
    const parsed = saveHandoverNoteRequest.safeParse({ shiftDate: shift.date, shift: shift.shift, version: p.note?.version ?? 0, ...values });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Check the note");
      return;
    }
    setProblem(null);
    save.mutate({ admissionId: p.admissionId, body: parsed.data }, { onSuccess: () => setSaved(true) });
  }
  const name = p.patient.fullName;
  return (
    <Card withBorder aria-label={`Note for ${name}`}>
      <Stack gap="xs">
        <div>
          <Group gap="xs">
            <Badge variant="light" color="gray" tt="none">
              Bed {p.bed?.code}
            </Badge>
            <Text fw={600}>{name}</Text>
            {p.note ? (
              <Badge color="green" variant="light" size="sm">
                Note written
              </Badge>
            ) : (
              <Badge color="orange" variant="light" size="sm">
                No note yet
              </Badge>
            )}
          </Group>
          <Text size="xs" c="dimmed">
            {patientLine(p.patient)} · {formatUhid(p.patient.uhid)}
            {p.ipNo ? ` · ${p.ipNo}` : ""}
          </Text>
        </div>
        {showFacts && <KnownFacts p={p} />}
        {SBAR_FIELDS.map((f) =>
          f === "situation" ? (
            <TextInput key={f} label={SBAR_LABELS[f]} description={HINTS[f]} value={values[f]} onChange={set(f)} maxLength={FIELD_MAX[f]} disabled={!canWrite} />
          ) : (
            <Textarea key={f} label={SBAR_LABELS[f]} description={HINTS[f]} value={values[f]} onChange={set(f)} maxLength={FIELD_MAX[f]} autosize minRows={2} disabled={!canWrite} />
          ),
        )}
        {problem && (
          <Text size="sm" c="red.8" role="alert">
            {problem}
          </Text>
        )}
        {save.isError && (
          <Alert color="red" role="alert">
            {handoverRefusalText(save.error)}
          </Alert>
        )}
        {p.note && (
          <Text size="xs" c="dimmed">
            Last saved by {p.note.writtenBy.fullName}, {formatInstant(p.note.writtenAt)}
          </Text>
        )}
        <Group>
          <Button size="xs" onClick={submit} loading={save.isPending} disabled={!canWrite} aria-label={`Save note for ${name}`}>
            Save note
          </Button>
          {saved && (
            <Text size="sm" fw={600} role="status">
              Saved
            </Text>
          )}
        </Group>
      </Stack>
    </Card>
  );
}

function HandOverDialog({ unitId, data, onClose, late = false }) {
  const shift = late ? data.previousShift : data.currentShift;
  const handover = late ? data.previous : data.current;
  const submit = useSubmitHandover(unitId);
  const attempt = useAttemptKey();
  function confirm() {
    submit.reset();
    const parsed = submitHandoverRequest.parse({ shiftDate: shift.date, shift: shift.shift, version: handover?.version ?? null });
    submit.mutate({ body: parsed, idempotencyKey: attempt.keyFor(parsed) }, { onSuccess: () => { attempt.renew(); onClose(); } });
  }
  return (
    <ConfirmDialog
      opened
      title={`Hand over the ${shiftName(shift.shift)} shift?`}
      confirmLabel="Hand over"
      pending={submit.isPending}
      error={submit.isError ? handoverRefusalText(submit.error) : null}
      onConfirm={confirm}
      onCancel={() => {
        if (!submit.isPending) onClose();
      }}
    >
      Once handed over, the notes cannot be changed. You can add an addendum under a note afterwards.
    </ConfirmDialog>
  );
}

function CurrentShift({ unitId, data }) {
  const isWaiting = Boolean(data.current) && data.current.id === data.waiting?.handoverId;
  const [confirming, setConfirming] = useState(false);
  const { current, currentShift, patients, youCan } = data;
  const editable = !current || current.status === "DRAFT";
  const written = patients.filter((p) => p.note).length;
  const left = patients.length - written;
  return (
    <Stack gap="sm">
      <Group gap="sm">
        <Title order={3} size="h4">
          This shift: {shiftWords(currentShift)}
        </Title>
        <StatusBadge status={current?.status ?? null} />
      </Group>
      {editable ? (
        <>
          <Text size="sm" role="status">
            Notes written: {written} of {patients.length}. Patients left: {left}.
          </Text>
          {patients.length === 0 && <Text size="sm" c="dimmed">No patient is in a bed of this ward. You can hand over an empty handover.</Text>}
          {patients.map((p) => (
            <NoteEditor key={`${currentShift.date}|${currentShift.shift}|${p.admissionId}|${p.note?.version ?? 0}`} unitId={unitId} shift={currentShift} p={p} canWrite={youCan.write} />
          ))}
          {youCan.write && (
            <Group>
              <Button onClick={() => setConfirming(true)} disabled={!youCan.submit}>
                Hand over
              </Button>
              {!youCan.submit && (
                <Text size="sm" c="dimmed">
                  You can hand over from {formatTime(youCan.submitOpensAt)}.
                </Text>
              )}
            </Group>
          )}
        </>
      ) : (
        <HandoverView handover={current} youCan={youCan} title={shiftWords(currentShift)} waiting={isWaiting} />
      )}
      {confirming && <HandOverDialog unitId={unitId} data={data} onClose={() => setConfirming(false)} />}
    </Stack>
  );
}

/** The previous shift's draft, handed over late (spec H3.1) by a nurse of the unit. */
function LateHandOver({ unitId, data }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <Group>
      <Button variant="light" onClick={() => setConfirming(true)}>
        Hand over the previous shift
      </Button>
      {confirming && <HandOverDialog unitId={unitId} data={data} late onClose={() => setConfirming(false)} />}
    </Group>
  );
}

export function WardHandoverPage() {
  const { unitId } = useParams();
  const valid = isUuid(unitId);
  const query = useWardHandover(valid ? unitId : null);
  const data = query.data;
  const parents = [{ label: "My ward", to: "/inpatient/ward" }];
  if (!valid) {
    return (
      <Stack maw={900}>
        <PageHeader title="Handover" parents={parents} />
        <Alert color="gray" role="status" maw={520}>
          There is no ward at this address. Open the handover from My ward.
        </Alert>
      </Stack>
    );
  }
  const previousEditable = Boolean(data && (!data.previous || data.previous.status === "DRAFT") && data.youCan.writePrevious);
  return (
    <Stack maw={1000}>
      <PageHeader title={data ? `Handover of ${data.unitName}` : "Handover"} current="Handover" parents={parents}>
        <Text size="sm" c="dimmed">
          Write a note for each patient, hand over at the end of the shift, and accept the handover of the shift before.
        </Text>
      </PageHeader>
      {query.error && !data && (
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
      {data && (
        <>
          <FlagList flags={data.flags} />
          {data.previous && data.previous.status === "SUBMITTED" && data.waiting?.handoverId === data.previous.id && (
            <Card withBorder aria-label="Handover to accept">
              <Title order={3} size="h4" mb="xs">
                Handover waiting for acceptance
              </Title>
              <HandoverView handover={data.previous} youCan={data.youCan} title={shiftWords(data.previousShift)} />
            </Card>
          )}
          <Card withBorder aria-label="This shift">
            <CurrentShift unitId={unitId} data={data} />
          </Card>
          {((data.previous && (data.previous.status !== "SUBMITTED" || data.waiting?.handoverId !== data.previous.id)) || (!data.previous && previousEditable)) && (
            <Card withBorder aria-label="Previous shift">
              <Title order={3} size="h4" mb="xs">
                Previous shift: {shiftWords(data.previousShift)}
              </Title>
              {data.previous && <HandoverView handover={data.previous} youCan={data.youCan} title={shiftWords(data.previousShift)} waiting={false} showNotes={!previousEditable} />}
              {previousEditable && (
                <Stack gap="sm" my="sm">
                  {data.patients.map((p) => (
                    <NoteEditor
                      key={`${data.previousShift.date}|${data.previousShift.shift}|${p.admissionId}|${p.previousNote?.version ?? 0}`}
                      unitId={unitId}
                      shift={data.previousShift}
                      p={{ ...p, note: p.previousNote }}
                      canWrite
                      showFacts={false}
                    />
                  ))}
                  {(data.previous?.notes ?? [])
                    .filter((n) => !data.patients.some((p) => p.admissionId === n.admissionId))
                    .map((n) => (
                      <NoteCard key={n.id} note={n} canAddendum={false} />
                    ))}
                </Stack>
              )}
              {previousEditable && <LateHandOver unitId={unitId} data={data} />}
            </Card>
          )}
          {!data.previous && !previousEditable && (
            <Text size="sm" c="dimmed">
              Nothing was written for the previous shift ({shiftWords(data.previousShift)}).
            </Text>
          )}
          <Text size="xs" c="dimmed">
            Read {formatInstant(data.asOf)}. It updates every 60 seconds.
          </Text>
        </>
      )}
    </Stack>
  );
}

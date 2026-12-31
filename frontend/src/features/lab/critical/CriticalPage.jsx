// Critical values (/lab/critical): for the technician, the pathologist, the
// radiologist and the medical superintendent. "Needs action" lists every open
// entry, with overdue ones first in red and their age; "Closed" lists those
// already told or acknowledged. Read again every minute; the menu shows the
// overdue count.
//
// - Lab values and radiology findings are listed together, each marked "Lab" or
//   "Radiology" (slice 12, R7). The modules stay separate: this page reads both
//   lists and Record who was told calls the module the entry belongs to. A user
//   reads the lists they may: the technician the lab's, the radiologist
//   radiology's, the medical superintendent both. A radiology entry has no value
//   (the finding is in the report, never here).
//
// - An entry is Overdue 30 minutes after it opened and nobody was told: the
//   server works it out from the times (nothing runs on a timer). Nobody is
//   sent a message: the medical superintendent has to look at this screen.
// - Record who was told (the technician): name, role, how and a confirmed
//   read-back; the time told is now. The ordering doctor can also Acknowledge
//   on their own screen, which closes the entry too.
import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Card, Center, Checkbox, Group, Loader, Modal, SegmentedControl, Select, Stack, Text, TextInput } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { InpatientPlace } from "../../../shared/InpatientPlace.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useCriticalList, useRecordCommunication } from "../lab.queries.js";
import { LAB_PERMISSIONS } from "../permissions.js";
import { RADIOLOGY_PERMISSIONS } from "../../radiology/permissions.js";
import { radiologyRefusalText, sourceWords, useMayReadRadiologyCritical, useRadiologyCriticalList, useRecordRadiologyCommunication } from "../../radiology/index.js";
import { CLOSED_HOW_WORDS, CRITICAL_ESCALATION_MINUTES, flagWords, howWords, labRefusalText, minutesWords } from "../words.js";
import { communicationBody, communicationProblems } from "./critical-form.js";

const HW = Object.freeze({ hospitalWide: true });
const isRadiology = (entry) => entry?.source === "RADIOLOGY";

const VIEWS = Object.freeze([
  { value: "action", label: "Needs action" },
  { value: "closed", label: "Closed" },
]);

/** Overdue first (oldest first), then open (oldest first). Pure. */
export const byUrgency = (entries) =>
  [...entries].sort((a, b) => (a.status === "overdue" ? 0 : 1) - (b.status === "overdue" ? 0 : 1) || b.ageMinutes - a.ageMinutes);

function RecordDialog({ entry, onClose }) {
  const [form, setForm] = useState({ toName: "", toRole: "", how: null, readBack: false });
  const [shown, setShown] = useState(false);
  const labRecord = useRecordCommunication(entry?.id);
  const radiologyRecord = useRecordRadiologyCommunication(entry?.id);
  // The entry's own module records who was told.
  const record = isRadiology(entry) ? radiologyRecord : labRecord;
  const keyRef = useRef(newAttemptKey());
  useEffect(() => {
    if (entry) {
      setForm({ toName: "", toRole: "", how: null, readBack: false });
      setShown(false);
      labRecord.reset();
      radiologyRecord.reset();
      keyRef.current = newAttemptKey();
    }
  }, [entry?.id]);
  const problems = communicationProblems(form);
  const set = (patch) => {
    record.reset();
    setForm({ ...form, ...patch });
  };
  function submit() {
    setShown(true);
    if (Object.keys(problems).length > 0) return;
    record.mutate({ body: communicationBody(form), idempotencyKey: keyRef.current }, { onSuccess: onClose });
  }
  const err = (field) => (shown ? problems[field] : undefined);
  return (
    <Modal opened={Boolean(entry)} onClose={onClose} title="Record who was told">
      {entry && (
        <Stack>
          <Text size="sm">
            {isRadiology(entry)
              ? `${entry.testName}: critical finding for ${entry.patient.fullName}. Tell the doctor, ask them to read the finding back, then record it here. The time told is now.`
              : `${entry.testName}: ${entry.parameter} ${entry.value} (${flagWords(entry.flag).toLowerCase()}) for ${entry.patient.fullName}. Tell the doctor or ward, ask them to read the value back, then record it here. The time told is now.`}
          </Text>
          <TextInput label="Name of the person told" autoComplete="off" value={form.toName} error={err("toName")} onChange={(e) => set({ toName: e.currentTarget.value })} />
          <TextInput label="Their role" placeholder="Ordering doctor, ward nurse..." autoComplete="off" value={form.toRole} error={err("toRole")} onChange={(e) => set({ toRole: e.currentTarget.value })} />
          <Select
            label="How they were told"
            placeholder="Choose"
            data={[
              { value: "PHONE", label: howWords("PHONE") },
              { value: "IN_PERSON", label: howWords("IN_PERSON") },
            ]}
            value={form.how}
            error={err("how")}
            allowDeselect={false}
            onChange={(v) => set({ how: v })}
          />
          <Checkbox label={isRadiology(entry) ? "They read the finding back to me" : "They read the value back to me"} checked={form.readBack} error={err("readBack")} onChange={(e) => set({ readBack: e.currentTarget.checked })} />
          {record.isError && (
            <Alert color="red" role="alert">
              {isRadiology(entry) ? radiologyRefusalText(record.error) : labRefusalText(record.error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button loading={record.isPending} onClick={submit}>
              Record
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

function EntryCard({ entry, canRecord, onRecord }) {
  const overdue = entry.status === "overdue";
  const closed = entry.status === "closed";
  return (
    <Card withBorder style={overdue ? { borderColor: "var(--mantine-color-red-6)", borderWidth: 2 } : undefined} aria-label={`Critical value of ${entry.patient.fullName}`}>
      <Stack gap={6}>
        <Group justify="space-between" wrap="wrap">
          <Group gap="xs">
            <Badge variant="default" aria-label={`Source: ${sourceWords(entry.source)}`}>
              {sourceWords(entry.source)}
            </Badge>
            <Text fw={700}>{isRadiology(entry) ? entry.testName : `${entry.testName}: ${entry.parameter} ${entry.value}`}</Text>
            <Badge color="red" variant="light">
              {isRadiology(entry) ? "Critical finding" : flagWords(entry.flag)}
            </Badge>
            {overdue && (
              <Badge color="red" variant="filled">
                Overdue
              </Badge>
            )}
            {entry.status === "open" && <Badge variant="light">Open</Badge>}
            {closed && <Badge color="gray">Closed</Badge>}
          </Group>
          {!closed && (
            <Text size="sm" c={overdue ? "red" : "dimmed"} fw={overdue ? 700 : 400}>
              Open for {minutesWords(entry.ageMinutes)}
            </Text>
          )}
        </Group>
        <Text size="sm">
          {entry.patient.fullName} · <span className="his-mono">{formatUhid(entry.patient.uhid)}</span> · {entry.patient.ageText}, {entry.patient.sex}
        </Text>
        <InpatientPlace inpatient={entry.inpatient} />
        <Text size="xs" c="dimmed">
          Ordered by {entry.doctor?.fullName} · {isRadiology(entry) ? "released" : "verified"} by {entry.verifiedBy?.fullName} · opened {formatInstant(entry.openedAt)}
        </Text>
        {closed && (
          <Text size="sm" role="status">
            {CLOSED_HOW_WORDS[entry.closedHow] ?? "Closed"} {formatInstant(entry.closedAt)}
            {entry.recipient
              ? `: ${entry.recipient.name} (${entry.recipient.role}), ${howWords(entry.recipient.how).toLowerCase()}, told ${formatInstant(entry.recipient.toldAt)}${entry.recipient.readBack ? ", read back" : ""}`
              : ""}
          </Text>
        )}
        {!closed && canRecord && (
          <Group>
            <Button size="xs" color="red" onClick={() => onRecord(entry)} aria-label={`Record who was told about ${entry.testName} of ${entry.patient.fullName}`}>
              Record who was told
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}

export function CriticalPage() {
  const { can } = useAuth();
  const [view, setView] = useState("action");
  const [recording, setRecording] = useState(null);
  const mayReadLab = can(LAB_PERMISSIONS.criticalRecord, HW) || can(LAB_PERMISSIONS.criticalOversee, HW);
  const mayReadRadiology = useMayReadRadiologyCritical();
  const canRecordLab = can(LAB_PERMISSIONS.criticalRecord, HW);
  const canRecordRadiology = can(RADIOLOGY_PERMISSIONS.criticalRecord, HW);
  const labOpen = useCriticalList("open", { enabled: mayReadLab && view === "action" });
  const labClosed = useCriticalList("closed", { enabled: mayReadLab && view === "closed" });
  const radOpen = useRadiologyCriticalList("open", { enabled: mayReadRadiology && view === "action" });
  const radClosed = useRadiologyCriticalList("closed", { enabled: mayReadRadiology && view === "closed" });
  // "open" already holds the overdue entries (each says so in its status).
  const lists = (view === "action" ? [mayReadLab && labOpen, mayReadRadiology && radOpen] : [mayReadLab && labClosed, mayReadRadiology && radClosed]).filter(Boolean);
  const tagged = (list, source) => (list.data?.pages.flatMap((p) => p.entries) ?? []).map((e) => ({ ...e, source: e.source ?? source }));
  const entries = [
    ...(mayReadLab ? tagged(view === "action" ? labOpen : labClosed, "LAB") : []),
    ...(mayReadRadiology ? tagged(view === "action" ? radOpen : radClosed, "RADIOLOGY") : []),
  ];
  const unique = [...new Map(entries.map((e) => [e.id, e])).values()];
  const shown = view === "action" ? byUrgency(unique) : [...unique].sort((a, b) => String(b.closedAt ?? "").localeCompare(String(a.closedAt ?? "")));
  const loading = lists.some((l) => l.isLoading);
  const failed = lists.find((l) => l.isError && !l.data);
  const counts = [mayReadLab && labOpen.data?.pages[0]?.overdueCount, mayReadRadiology && radOpen.data?.pages[0]?.overdueCount].filter((n) => typeof n === "number");
  const overdueCount = counts.length > 0 ? counts.reduce((a, b) => a + b, 0) : undefined;
  const canRecordEntry = (e) => (isRadiology(e) ? canRecordRadiology : canRecordLab);
  return (
    <Stack maw={900}>
      <PageHeader
        title="Critical values"
        action={
          <Button variant="default" loading={lists.some((l) => l.isFetching && !l.isLoading)} onClick={() => lists.forEach((l) => l.refetch())}>
            Refresh
          </Button>
        }
      >
        <Text size="sm" c="dimmed">
          A critical value or finding must be told to the ordering doctor or ward. An entry still open after {CRITICAL_ESCALATION_MINUTES} minutes shows as Overdue. Nobody is sent a message: look at this screen. It updates every minute.
        </Text>
      </PageHeader>
      <Group justify="space-between">
        <SegmentedControl aria-label="Critical values" value={view} onChange={setView} data={VIEWS} />
        {view === "action" && typeof overdueCount === "number" && (
          <Badge size="lg" color={overdueCount > 0 ? "red" : "gray"} variant={overdueCount > 0 ? "filled" : "light"}>
            {overdueCount === 0 ? "None overdue" : `${overdueCount} overdue`}
          </Badge>
        )}
      </Group>
      {loading && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {failed && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(failed.error).message}</Text>
            <Button size="xs" onClick={() => failed.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {!loading && !failed && shown.length === 0 && (
        <Alert color="gray" role="status">
          {view === "action" ? "No critical value is waiting." : "No critical value has been closed yet."}
        </Alert>
      )}
      {shown.length > 0 && (
        <Stack gap="sm" role="list" aria-label={view === "action" ? "Critical values needing action" : "Closed critical values"}>
          {shown.map((e) => (
            <div role="listitem" key={e.id}>
              <EntryCard entry={e} canRecord={canRecordEntry(e)} onRecord={setRecording} />
            </div>
          ))}
        </Stack>
      )}
      {lists.some((l) => l.hasNextPage) && (
        <Button variant="default" onClick={() => lists.forEach((l) => l.hasNextPage && l.fetchNextPage())}>
          Show more
        </Button>
      )}
      <RecordDialog entry={recording} onClose={() => setRecording(null)} />
    </Stack>
  );
}

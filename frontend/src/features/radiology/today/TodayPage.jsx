// Today's studies (/radiology/today): the radiographer's list for today (POST
// /radiology/today/search, read again every 30 s), with the accession number to
// type into the machine.
// - Check in: the radiographer ticks "Name and UHID confirmed with the patient".
// - Contrast studies: Record contrast consent, shown with the creatinine; Start is
//   refused (here and by the server and database) without the consent and a released
//   creatinine from the last 30 days at or below 1.5 mg/dL. There is no override.
// - Start and Finish record the times; machine hours are their difference.
// - A study whose order was cancelled shows "Order cancelled" and cannot be started.
import { useState } from "react";
import { Alert, Badge, Button, Card, Checkbox, Group, Modal, Select, Stack, Text } from "@mantine/core";
import { formatDay } from "../../../shared/when.js";
import { fromUhidText } from "../../patients/index.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatTime } from "../../../shared/when.js";
import { ListFeedback, PatientCell, ShowMore, pagesOf } from "../parts.jsx";
import { useMachines, useStudyStep, useTodayList } from "../radiology.queries.js";
import { BOOKING_STATUS_COLOR, bookingStatusWords, contrastWords, modalityWords, priorityWords, radiologyRefusalText } from "../words.js";

/** Why a study cannot be started now, in words; null when it can. Pure. */
export function startBlocker(study) {
  if (study.orderCancelled) return "The order for this study was cancelled: do not start it. The desk cancels the booking.";
  if (study.usesContrast) {
    if (study.contrast && study.contrast.status !== "OK") return `${contrastWords(study.contrast.status)}.`;
    if (!study.consentRecorded) return "Record the patient's written consent for contrast first.";
  }
  return null;
}

function CheckInDialog({ study, opened, onClose }) {
  const [checked, setChecked] = useState(false);
  const checkIn = useStudyStep(study.bookingId, "check-in");
  return (
    <Modal opened={opened} onClose={onClose} title={`Check in ${study.patient.fullName}`} onExitTransitionEnd={() => { setChecked(false); checkIn.reset(); }}>
      <Stack>
        <Text size="sm">
          Ask the patient to say their name and UHID, and check them against the slip: {study.patient.fullName}, accession <span className="his-mono">{study.accession}</span>.
        </Text>
        <Checkbox label="Name and UHID confirmed with the patient" checked={checked} onChange={(e) => setChecked(e.currentTarget.checked)} />
        {checkIn.isError && (
          <Alert color="red" role="alert">
            {radiologyRefusalText(checkIn.error)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!checked} loading={checkIn.isPending} onClick={() => checkIn.mutate({ version: study.version, idChecked: true }, { onSuccess: onClose })}>
            Check in
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function ConsentDialog({ study, opened, onClose }) {
  const [checked, setChecked] = useState(false);
  const consent = useStudyStep(study.bookingId, "consent");
  return (
    <Modal opened={opened} onClose={onClose} title="Record contrast consent" onExitTransitionEnd={() => { setChecked(false); consent.reset(); }}>
      <Stack>
        <Text size="sm">
          {study.studyName} for {study.patient.fullName}.{" "}
          {study.contrast?.creatinine ? `Latest creatinine ${study.contrast.creatinine.value} mg/dL${study.contrast.creatinine.fromUhid ? ` (${fromUhidText(study.contrast.creatinine.fromUhid)})` : ""}.` : contrastWords(study.contrast?.status)}
        </Text>
        <Checkbox label="Written consent for contrast taken" checked={checked} onChange={(e) => setChecked(e.currentTarget.checked)} />
        <Text size="xs" c="dimmed">
          Your name and the time are recorded with the consent.
        </Text>
        {consent.isError && (
          <Alert color="red" role="alert">
            {radiologyRefusalText(consent.error)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!checked} loading={consent.isPending} onClick={() => consent.mutate({ version: study.version }, { onSuccess: onClose })}>
            Record consent
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function StudyCard({ study }) {
  const [dialog, setDialog] = useState(null);
  const start = useStudyStep(study.bookingId, "start");
  const finish = useStudyStep(study.bookingId, "finish");
  const blocker = study.status === "CHECKED_IN" ? startBlocker(study) : null;
  const contrastOk = study.usesContrast && study.contrast?.status === "OK";
  return (
    <Card withBorder aria-label={`Study of ${study.patient.fullName}`}>
      <Stack gap="xs">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <Stack gap={0}>
            <Group gap="xs">
              <Text fw={700}>{study.studyName}</Text>
              <Badge color={BOOKING_STATUS_COLOR[study.status] ?? "gray"} variant="light">
                {bookingStatusWords(study.status)}
              </Badge>
              {study.priority === "URGENT" && (
                <Badge color="red" variant="filled">
                  {priorityWords(study.priority)}
                </Badge>
              )}
              {study.orderCancelled && (
                <Badge color="red" variant="filled">
                  Order cancelled
                </Badge>
              )}
            </Group>
            <Text size="xs" c="dimmed">
              {modalityWords(study.modality)} · {study.machine.name} · {formatTime(study.startsAt)} to {formatTime(study.endsAt)}
            </Text>
          </Stack>
          <Stack gap={0} align="flex-end">
            <Text size="xs" c="dimmed">
              Accession number
            </Text>
            <Text fw={700} className="his-mono" aria-label="Accession number">
              {study.accession}
            </Text>
          </Stack>
        </Group>
        <PatientCell patient={study.patient} inpatient={study.inpatient} />
        <Text size="sm">Clinical question: {study.clinicalQuestion}</Text>
        {study.usesContrast && study.contrast && (
          <Text size="sm" c={contrastOk ? undefined : "orange.8"}>
            Contrast: {contrastWords(study.contrast.status)}
            {study.contrast.creatinine ? ` (creatinine ${study.contrast.creatinine.value} mg/dL${study.contrast.creatinine.fromUhid ? `, ${fromUhidText(study.contrast.creatinine.fromUhid)}` : ""})` : ""} · consent {study.consentRecorded ? "recorded" : "not recorded"}
          </Text>
        )}
        {study.status !== "BOOKED" && (
          <Text size="xs" c="dimmed">
            Name and UHID {study.idConfirmed ? "confirmed" : "not confirmed"}
          </Text>
        )}
        {blocker && (
          <Alert color="yellow" role="status">
            {blocker}
          </Alert>
        )}
        {[start, finish].map((m, i) =>
          m.isError ? (
            <Alert color="red" role="alert" key={i}>
              {radiologyRefusalText(m.error)}
            </Alert>
          ) : null,
        )}
        <Group>
          {study.status === "BOOKED" && !study.orderCancelled && <Button onClick={() => setDialog("check-in")}>Check in</Button>}
          {study.status === "CHECKED_IN" && study.usesContrast && !study.consentRecorded && !study.orderCancelled && (
            <Button variant="default" onClick={() => setDialog("consent")}>
              Record contrast consent
            </Button>
          )}
          {study.status === "CHECKED_IN" && (
            <Button disabled={blocker !== null} loading={start.isPending} onClick={() => start.mutate({ version: study.version })}>
              Start
            </Button>
          )}
          {study.status === "STARTED" && (
            <Button loading={finish.isPending} onClick={() => finish.mutate({ version: study.version })}>
              Finish
            </Button>
          )}
        </Group>
      </Stack>
      <CheckInDialog study={study} opened={dialog === "check-in"} onClose={() => setDialog(null)} />
      <ConsentDialog study={study} opened={dialog === "consent"} onClose={() => setDialog(null)} />
    </Card>
  );
}

export function TodayPage() {
  const [machineId, setMachineId] = useState(null);
  const machines = useMachines();
  const list = useTodayList(machineId);
  const studies = pagesOf(list, "studies");
  const date = list.data?.pages[0]?.date;
  return (
    <Stack maw={1000}>
      <PageHeader title="Today's studies">
        <Text size="sm" c="dimmed">
          Today's booked studies in time order{date ? ` (${formatDay(date)})` : ""}. Check the patient in, record contrast consent where needed, then Start and Finish. Type the accession number into the machine. It updates every 30 seconds.
        </Text>
      </PageHeader>
      <Select
        label="Machine"
        placeholder="All machines"
        clearable
        data={(machines.data?.machines ?? []).map((m) => ({ value: m.id, label: m.name }))}
        value={machineId}
        onChange={setMachineId}
        w={300}
      />
      <ListFeedback query={list} count={studies.length} empty="No study is booked for today." />
      <Stack gap="sm" role="list" aria-label="Studies today">
        {studies.map((s) => (
          <div role="listitem" key={s.bookingId}>
            <StudyCard study={s} />
          </div>
        ))}
      </Stack>
      <ShowMore query={list} />
    </Stack>
  );
}

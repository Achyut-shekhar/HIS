// Schedule a session (POST /hr/training/sessions, hr.training.manage), and change one that has not started (PATCH /hr/training/sessions/:id): the course,
// the start and end in hospital time, the place, the trainer and the seats. Checked here with the shared schema; the server decides (the start must be in the
// future). One Idempotency-Key per attempt.
import { useState } from "react";
import { NativeSelect, NumberInput, Stack, Text, TextInput } from "@mantine/core";
import { createSessionRequest, updateSessionRequest } from "@his/shared/contracts/hr-lifecycle";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { localToInstant } from "../../inpatient/times.js";
import { workforceRefusalText } from "../words.js";
import { localFromInstant } from "./parts.jsx";
import { useCourses, useCreateSession, useUpdateSession } from "./training.queries.js";

/** session: null to schedule a new one; a Session to change it. onDone(answer): the { session } answer. */
export function ScheduleSessionDialog({ opened, session = null, onClose, onDone }) {
  const editing = session !== null;
  const courses = useCourses(false);
  const create = useCreateSession();
  const update = useUpdateSession();
  const mutation = editing ? update : create;
  const attempt = useAttemptKey();
  const [courseId, setCourseId] = useState("");
  const [startsAt, setStartsAt] = useState(editing ? localFromInstant(session.startsAt) : "");
  const [endsAt, setEndsAt] = useState(editing ? localFromInstant(session.endsAt) : "");
  const [place, setPlace] = useState(editing ? session.place : "");
  const [trainer, setTrainer] = useState(editing ? session.trainer : "");
  const [capacity, setCapacity] = useState(editing ? session.capacity : 20);
  const [problem, setProblem] = useState(null);

  function close() {
    if (mutation.isPending) return;
    mutation.reset();
    setProblem(null);
    onClose();
  }

  function confirm() {
    mutation.reset();
    const start = localToInstant(startsAt);
    const end = localToInstant(endsAt);
    if (!start || !end) {
      setProblem("Enter the start and the end of the session.");
      return;
    }
    let parsed;
    if (editing) {
      const changes = {};
      if (new Date(start).getTime() !== new Date(session.startsAt).getTime() || new Date(end).getTime() !== new Date(session.endsAt).getTime()) {
        changes.startsAt = start;
        changes.endsAt = end;
      }
      if (place.trim() !== session.place) changes.place = place.trim();
      if (trainer.trim() !== session.trainer) changes.trainer = trainer.trim();
      if (Number(capacity) !== session.capacity) changes.capacity = Number(capacity);
      parsed = updateSessionRequest.safeParse({ version: session.version, ...changes });
    } else {
      parsed = createSessionRequest.safeParse({ courseId, startsAt: start, endsAt: end, place: place.trim(), trainer: trainer.trim(), capacity: Number(capacity) });
    }
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Check the form");
      return;
    }
    setProblem(null);
    mutation.mutate(editing ? { id: session.id, body: parsed.data } : { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, {
      onSuccess: (answer) => {
        attempt.renew();
        mutation.reset();
        onDone(answer);
      },
    });
  }

  const pending = mutation.isPending;
  const options = [{ value: "", label: "Choose the course" }, ...(courses.data?.courses ?? []).map((c) => ({ value: c.id, label: c.name }))];
  return (
    <ConfirmDialog
      opened={opened}
      title={editing ? "Change the session" : "Schedule a session"}
      confirmLabel={editing ? "Save changes" : "Schedule session"}
      pending={pending}
      error={problem ?? (mutation.isError ? workforceRefusalText(mutation.error) : null)}
      onConfirm={confirm}
      onCancel={close}
    >
      <Stack gap="sm">
        {editing ? (
          <Text size="sm">
            {session.course.name}. Only a session that has not started can be changed.
          </Text>
        ) : (
          <NativeSelect label="Course" name="courseId" withAsterisk data={options} value={courseId} onChange={(e) => setCourseId(e.currentTarget.value)} disabled={pending} />
        )}
        <TextInput type="datetime-local" label="Starts" description="Hospital time" name="startsAt" value={startsAt} onChange={(e) => setStartsAt(e.currentTarget.value)} disabled={pending} />
        <TextInput type="datetime-local" label="Ends" description="Hospital time, at most 12 hours after the start" name="endsAt" value={endsAt} onChange={(e) => setEndsAt(e.currentTarget.value)} disabled={pending} />
        <TextInput label="Place" name="place" value={place} onChange={(e) => setPlace(e.currentTarget.value)} maxLength={120} disabled={pending} />
        <TextInput label="Trainer" description="An outside trainer is allowed" name="trainer" value={trainer} onChange={(e) => setTrainer(e.currentTarget.value)} maxLength={120} disabled={pending} />
        <NumberInput label="Seats" name="capacity" min={1} max={200} allowDecimal={false} value={capacity} onChange={setCapacity} disabled={pending} />
      </Stack>
    </ConfirmDialog>
  );
}

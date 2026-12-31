// The booking dialog (radiology desk): choose the study (an order item ready to
// book), the machine (only machines of the study's kind), the date and the time;
// Book. The slot length comes from the study; the server checks the hours, the
// 30-day window and double booking, and answers with the accession number and
// the slip, which Print slip prints.
// - One Idempotency-Key per attempt; it changes when the form changes.
// - Opened from the machine calendar (a free time is chosen) or from To book.
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Group, Modal, Select, Stack, Text, TextInput } from "@mantine/core";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { formatDay } from "../../../shared/when.js";
import { AppointmentSlip } from "../print/AppointmentSlip.jsx";
import { PrintSlipButton } from "../print/PrintSlipButton.jsx";
import { useBook, useMachines } from "../radiology.queries.js";
import { isBookable, modalityWords, radiologyRefusalText, slotWords } from "../words.js";
import { bookBody, bookingProblems, bookingWindow, machinesFor } from "./booking-form.js";

const EMPTY = { orderItemId: null, machineId: null, date: "", time: "" };

/** items: the To book items that can be booked; initial: { orderItemId?, machineId?, date?, time? }. */
export function BookingDialog({ opened, onClose, items, initial }) {
  const [form, setForm] = useState(EMPTY);
  const [shown, setShown] = useState(false);
  const [done, setDone] = useState(null);
  const book = useBook();
  const keyRef = useRef(newAttemptKey());
  const machines = useMachines({ enabled: opened });
  const bookable = useMemo(() => items.filter(isBookable), [items]);
  useEffect(() => {
    if (!opened) return;
    setForm({ ...EMPTY, ...initial });
    setShown(false);
    setDone(null);
    book.reset();
    keyRef.current = newAttemptKey();
  }, [opened, initial?.orderItemId, initial?.machineId, initial?.date, initial?.time]);

  const item = bookable.find((i) => i.orderItemId === form.orderItemId) ?? null;
  const choices = machinesFor(machines.data?.machines, item?.modality);
  const problems = bookingProblems({ ...form, slotMinutes: item?.slotMinutes });
  const window = bookingWindow();
  const set = (patch) => {
    book.reset();
    keyRef.current = newAttemptKey(); // a different form is a different attempt
    const next = { ...form, ...patch };
    // A machine of another kind is dropped when the study changes.
    if ("orderItemId" in patch) {
      const study = bookable.find((i) => i.orderItemId === patch.orderItemId);
      if (study && !machinesFor(machines.data?.machines, study.modality).some((m) => m.id === next.machineId)) next.machineId = null;
    }
    setForm(next);
  };

  function submit() {
    setShown(true);
    if (Object.keys(problems).length > 0) return;
    book.mutate({ body: bookBody(form), idempotencyKey: keyRef.current }, { onSuccess: (answer) => setDone(answer) });
  }
  const err = book.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const fieldErr = (f) => (shown ? problems[f] : undefined);

  return (
    <Modal opened={opened} onClose={onClose} title={done ? "Booked" : "Book a study"} size="lg">
      {done ? (
        <Stack>
          <Alert color="green" role="status">
            Booked: <strong className="his-mono">{done.booking.accession}</strong> on {done.booking.machine.name}, {formatDay(form.date)} at {form.time}. The patient will need the slip.
          </Alert>
          <AppointmentSlip slip={done.slip} />
          <Group justify="flex-end">
            <PrintSlipButton bookingId={done.booking.id} slip={done.slip} size="sm" />
            <Button onClick={onClose}>Done</Button>
          </Group>
        </Stack>
      ) : (
        <Stack>
          <Select
            label="Study"
            placeholder="Choose the patient's study"
            searchable
            data={bookable.map((i) => ({ value: i.orderItemId, label: `${i.serviceName}: ${i.patient.fullName}` }))}
            value={form.orderItemId}
            error={fieldErr("orderItemId")}
            allowDeselect={false}
            onChange={(v) => set({ orderItemId: v })}
          />
          {item && (
            <Text size="xs" c="dimmed">
              {modalityWords(item.modality)} · {slotWords(item.slotMinutes)}
              {item.usesContrast ? " · uses contrast" : ""} · clinical question: {item.clinicalQuestion}
            </Text>
          )}
          <Select
            label="Machine"
            placeholder={item ? "Choose the machine" : "Choose the study first"}
            disabled={!item}
            data={choices.map((m) => ({ value: m.id, label: m.name }))}
            value={form.machineId}
            error={fieldErr("machineId")}
            allowDeselect={false}
            onChange={(v) => set({ machineId: v })}
          />
          <Group grow align="flex-start">
            <TextInput label="Date" type="date" min={window.min} max={window.max} value={form.date} error={fieldErr("date")} onChange={(e) => set({ date: e.currentTarget.value })} />
            <TextInput label="Time (08:00 to 20:00)" type="time" step={300} value={form.time} error={fieldErr("time")} onChange={(e) => set({ time: e.currentTarget.value })} />
          </Group>
          {err && uncertain && (
            <Alert color="orange" title="Not sure the booking was made" role="alert">
              <Stack gap="xs">
                <Text size="sm">The answer did not arrive. Retry will not book twice.</Text>
                <Group>
                  <Button size="xs" onClick={submit}>
                    Retry
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}
          {err && !uncertain && (
            <Alert color="red" role="alert">
              {radiologyRefusalText(err)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button loading={book.isPending} onClick={submit}>
              Book
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

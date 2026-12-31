// Book OT (Inpatient care 8), opened from the chart's OT tab by a doctor of the admission's department: the procedure from the
// catalogue and what exactly will be done, the side, the surgeon, the anaesthetist and planned anaesthesia, the theatre, date
// and start time with its free slots, the duration, and the implants needed. The booking starts as "Booked": it is confirmed
// only after the pre-anaesthetic check and the procedure consent. No price is asked or shown.
import { useState } from "react";
import { Alert, Button, Group, Modal, NativeSelect, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { ANAESTHESIA_TYPES, ASSISTANT_TEXT_MAX, BOOKING_NOTES_MAX, IMPLANT_LINES_MAX, IMPLANT_QUANTITY_MAX, IMPLANTS_NOTE_MAX, PROCEDURE_TEXT_MAX, SIDES, createBookingRequest } from "@his/shared/contracts/ot";
import { RETRYABLE } from "@his/shared/problems";
import { fieldErrors } from "../../shared/errors.js";
import { useAttemptKey } from "../inpatient/attempt.js";
import { issuesByField } from "../inpatient/chart/nursing-forms.js";
import { EMPTY_BOOKING, bookingBody, fitsSlot } from "./ot-forms.js";
import { useBookOt, useBookingOptions, useFreeSlots, useImplantSearch } from "./ot.queries.js";
import { WhenFields, validDuration } from "./WhenFields.jsx";
import { anaesthesiaWords, otRefusalText, sideWords } from "./words.js";

const choose = (label) => ({ value: "", label });

/** admissionId: the admission to book for; onClose(); onBooked(booking). */
export function BookOtDialog({ admissionId, onClose, onBooked }) {
  const options = useBookingOptions(admissionId);
  const book = useBookOt(admissionId);
  const attempt = useAttemptKey();
  const [fields, setFields] = useState(EMPTY_BOOKING);
  const [errors, setErrors] = useState({});
  const set = (patch) => setFields((f) => ({ ...f, ...patch }));
  const text = (name) => (e) => set({ [name]: e.currentTarget.value });
  const ready = Boolean(fields.theatreId) && /^\d{4}-\d{2}-\d{2}$/.test(fields.date) && validDuration(fields.duration);
  const slots = useFreeSlots({ date: fields.date, theatreId: fields.theatreId, durationMin: fields.duration }, { enabled: ready });
  const o = options.data;
  const search = useImplantSearch();
  const [implantQ, setImplantQ] = useState("");
  // Every implant found so far, so a chosen line keeps its name when a later search finds others.
  const [known, setKnown] = useState({});
  function findImplants() {
    const q = implantQ.trim();
    if (q === "") return;
    search.mutate({ q }, { onSuccess: (a) => setKnown((k) => ({ ...k, ...Object.fromEntries(a.rows.map((r) => [r.itemId, r])) })) });
  }

  function submit() {
    book.reset();
    const body = bookingBody(fields);
    const parsed = createBookingRequest.safeParse(body);
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error));
      return;
    }
    if (slots.data && !fitsSlot(parsed.data.startAt, parsed.data.durationMin, slots.data.slots)) {
      setErrors({ startAt: "The operation does not fit inside one of the free times shown. Choose a start time inside a free time." });
      return;
    }
    setErrors({});
    book.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: (answer) => {
          attempt.renew();
          onBooked?.(answer.booking);
          onClose();
        },
      },
    );
  }

  const err = book.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const shown = { ...(err?.status === 422 ? fieldErrors(err) : {}), ...errors };
  const busy = book.isPending;
  const addImplant = () => set({ implants: [...fields.implants, { itemId: "", quantity: "1" }] });
  const setImplant = (i, patch) => set({ implants: fields.implants.map((x, j) => (j === i ? { ...x, ...patch } : x)) });

  return (
    <Modal opened onClose={() => !busy && onClose()} size="xl" title="Book OT">
      {options.isError ? (
        <Alert color="red" role="alert">
          <Stack gap="xs">
            <Text size="sm">{otRefusalText(options.error)}</Text>
            <Group>
              <Button size="xs" onClick={() => options.refetch()}>
                Try again
              </Button>
            </Group>
          </Stack>
        </Alert>
      ) : !o ? (
        <Text size="sm">Loading the choices...</Text>
      ) : (
        <Stack gap="sm">
          <NativeSelect
            label="Procedure"
            withAsterisk
            data={[choose("Choose the procedure"), ...o.procedures.map((p) => ({ value: p.serviceId, label: `${p.name} (${p.code})` }))]}
            value={fields.procedureServiceId}
            error={shown.procedureServiceId}
            disabled={busy}
            onChange={text("procedureServiceId")}
          />
          <TextInput
            label="What exactly will be done"
            withAsterisk
            maxLength={PROCEDURE_TEXT_MAX}
            autoComplete="off"
            description="For example: open reduction and internal fixation of the shaft of the femur with a plate."
            value={fields.procedureText}
            error={shown.procedureText}
            disabled={busy}
            onChange={text("procedureText")}
          />
          <Group align="flex-start" grow>
            <NativeSelect label="Side" withAsterisk data={[choose("Choose the side"), ...SIDES.map((s) => ({ value: s, label: sideWords(s) }))]} value={fields.side} error={shown.side} disabled={busy} onChange={text("side")} />
            <NativeSelect
              label="Surgeon"
              withAsterisk
              data={[choose("Choose the surgeon"), ...o.surgeons.map((s) => ({ value: s.staffId, label: s.fullName }))]}
              value={fields.surgeonStaffId}
              error={shown.surgeonStaffId}
              disabled={busy}
              onChange={text("surgeonStaffId")}
            />
          </Group>
          <TextInput label="Assistant (optional)" maxLength={ASSISTANT_TEXT_MAX} autoComplete="off" value={fields.assistantText} error={shown.assistantText} disabled={busy} onChange={text("assistantText")} />
          <Group align="flex-start" grow>
            <NativeSelect
              label="Anaesthetist (optional)"
              data={[choose("Not chosen yet"), ...o.anaesthetists.map((s) => ({ value: s.staffId, label: s.fullName }))]}
              value={fields.anaesthetistStaffId}
              error={shown.anaesthetistStaffId}
              disabled={busy}
              onChange={text("anaesthetistStaffId")}
            />
            <NativeSelect
              label="Planned anaesthesia (optional)"
              data={[choose("Not chosen yet"), ...ANAESTHESIA_TYPES.map((t) => ({ value: t, label: anaesthesiaWords(t) }))]}
              value={fields.plannedAnaesthesia}
              error={shown.plannedAnaesthesia}
              disabled={busy}
              onChange={text("plannedAnaesthesia")}
            />
          </Group>
          <WhenFields value={fields} onChange={set} errors={shown} disabled={busy} />
          <Stack gap="xs" aria-label="Implants needed" role="group">
            <Text size="sm" fw={500}>
              Implants needed
            </Text>
            <Group align="flex-end" gap="xs">
              <TextInput
                label="Find an implant"
                autoComplete="off"
                description="Type part of the name or code, then press Search implants."
                value={implantQ}
                disabled={busy}
                onChange={(e) => setImplantQ(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    findImplants();
                  }
                }}
              />
              <Button variant="default" size="xs" loading={search.isPending} disabled={busy || implantQ.trim() === ""} onClick={findImplants}>
                Search implants
              </Button>
            </Group>
            {search.isError && (
              <Text size="xs" c="red" role="alert">
                {otRefusalText(search.error)}
              </Text>
            )}
            {search.data && search.data.rows.length === 0 && (
              <Text size="xs" c="dimmed">
                No implant matches.
              </Text>
            )}
            {fields.implants.map((line, i) => (
              <Group key={i} align="flex-end" gap="xs">
                <NativeSelect
                  label={`Implant ${i + 1}`}
                  data={[choose("Choose the implant"), ...Object.values(known).map((x) => ({ value: x.itemId, label: `${x.name} (${x.code})` }))]}
                  value={line.itemId}
                  disabled={busy}
                  onChange={(e) => setImplant(i, { itemId: e.currentTarget.value })}
                />
                <TextInput label={`Quantity of implant ${i + 1}`} inputMode="numeric" maxLength={2} w={110} autoComplete="off" value={line.quantity} disabled={busy} onChange={(e) => setImplant(i, { quantity: e.currentTarget.value })} />
                <Button variant="default" size="xs" disabled={busy} onClick={() => set({ implants: fields.implants.filter((_, j) => j !== i) })}>
                  {`Remove implant ${i + 1}`}
                </Button>
              </Group>
            ))}
            {shown.implantsNeeded && (
              <Text size="xs" c="red">
                {shown.implantsNeeded}
              </Text>
            )}
            <Group>
              <Button variant="default" size="xs" disabled={busy || fields.implants.length >= IMPLANT_LINES_MAX} onClick={addImplant}>
                Add implant
              </Button>
              <Text size="xs" c="dimmed">
                At most {IMPLANT_LINES_MAX}, each 1 to {IMPLANT_QUANTITY_MAX}.
              </Text>
            </Group>
            <TextInput label="Implants note (optional)" maxLength={IMPLANTS_NOTE_MAX} autoComplete="off" value={fields.implantsNote} error={shown.implantsNote} disabled={busy} onChange={text("implantsNote")} />
          </Stack>
          <Textarea label="Notes (optional)" autosize minRows={2} maxLength={BOOKING_NOTES_MAX} value={fields.notes} error={shown.notes} disabled={busy} onChange={text("notes")} />
          <Text size="xs" c="dimmed">
            The booking starts as Booked. It is confirmed when the anaesthetist has recorded a pre-anaesthetic check that says fit and the procedure consent is recorded.
          </Text>
          {err && (
            <Alert color="red" role="alert">
              {uncertain ? "Not sure this was saved. Press Book again: it will not be booked twice." : otRefusalText(err)}
            </Alert>
          )}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button loading={busy} onClick={submit}>
              Book
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

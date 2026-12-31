// The machine calendar (/radiology/calendar): one column per machine for the chosen
// day (POST /radiology/calendar, read again every 30 s). A column lists, in time
// order, the bookings (accession number, patient, study, state), downtime (greyed)
// and free time inside the booking hours (08:00 to 20:00). Selecting a free time
// opens the booking dialog with that time; selecting a booking opens its actions.
// Machine hours (minutes from Start to Finish) are shown for each machine.
// The date is in the page, never in the address.
import { useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Group, MultiSelect, SimpleGrid, Stack, Text, TextInput } from "@mantine/core";
import { hospitalDate } from "@his/shared/dates";
import { InpatientPlace } from "../../../shared/InpatientPlace.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant, formatTime } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { ListFeedback } from "../parts.jsx";
import { RADIOLOGY_PERMISSIONS } from "../permissions.js";
import { useCalendar, useMachines, useToBookList } from "../radiology.queries.js";
import { EndDowntimeButton } from "../machines/EndDowntimeButton.jsx";
import { BOOKING_STATUS_COLOR, bookingStatusWords, isBookable, modalityWords } from "../words.js";
import { BookingActionsDialog } from "./BookingActionsDialog.jsx";
import { BookingDialog } from "./BookingDialog.jsx";
import { timeOf } from "./booking-form.js";

/** "1 h 20 min" for machine minutes. */
export function machineHoursWords(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  if (m === 0) return "none";
  const h = Math.floor(m / 60);
  return h > 0 ? `${h} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
}

/** One machine's day in time order: bookings, downtime and free time as { kind, startsAt, ... }. Pure. */
export function timeline(entry) {
  const rows = [
    ...(entry.bookings ?? []).map((b) => ({ kind: "booking", startsAt: b.startsAt, id: b.id, booking: b })),
    ...(entry.downtime ?? []).map((d) => ({ kind: "downtime", startsAt: d.from, id: d.id, downtime: d })),
    ...(entry.free ?? []).map((f) => ({ kind: "free", startsAt: f.startsAt, id: `free-${f.startsAt}`, free: f })),
  ];
  return rows.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

/**
 * The bookings of an out-of-service machine that must be moved to another machine: not yet finished, cancelled or missed, and not over before the machine
 * went out of service (slice 32: a breakdown stops new bookings; the ones already there stay until the desk moves them). Pure; none for a machine in service.
 */
export function bookingsToMove(entry) {
  const since = entry.machine.outOfServiceSince;
  if (!since) return [];
  return (entry.bookings ?? []).filter((b) => (b.status === "BOOKED" || b.status === "CHECKED_IN") && Date.parse(b.endsAt) > Date.parse(since));
}

/** A free interval is offered for booking only if it has not started and fits the shortest study waiting (else 5 minutes). Pure. */
export const freeIsBookable = (free, minSlotMinutes, now = Date.now()) => Date.parse(free.startsAt) >= now && (Date.parse(free.endsAt) - Date.parse(free.startsAt)) / 60_000 >= (minSlotMinutes ?? 5);

function MachineColumn({ entry, canBook, canManage, minSlotMinutes, onBook, onOpen }) {
  const { machine } = entry;
  const toMove = bookingsToMove(entry);
  const outOfService = Boolean(machine.outOfServiceSince);
  return (
    <Card withBorder aria-label={`${machine.name} calendar`}>
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap">
          <Stack gap={0}>
            <Text fw={700}>{machine.name}</Text>
            <Text size="xs" c="dimmed">
              {machine.code} · {modalityWords(machine.modality)}
              {machine.active ? "" : " · not in use"}
            </Text>
          </Stack>
          <Badge variant="light" aria-label={`Machine hours ${machineHoursWords(entry.machineMinutes)}`}>
            Machine hours: {machineHoursWords(entry.machineMinutes)}
          </Badge>
        </Group>
        {outOfService && (
          <Alert color="red" variant="light" p="xs" role="status" aria-label="Out of service">
            <Text size="sm" fw={600}>
              Out of service since {formatInstant(machine.outOfServiceSince)}
            </Text>
            <Text size="xs">
              Nothing new can be booked on this machine.{" "}
              {toMove.length > 0 ? `${toMove.length} ${toMove.length === 1 ? "booking" : "bookings"} on this day to move to another machine.` : "No booking on this day needs moving."}
            </Text>
          </Alert>
        )}
        <Stack gap={6} role="list" aria-label={`${machine.name} day`}>
          {timeline(entry).map((row) => (
            <div role="listitem" key={row.id}>
              {row.kind === "booking" && (
                <Button
                  variant="light"
                  color={BOOKING_STATUS_COLOR[row.booking.status] ?? "gray"}
                  fullWidth
                  h="auto"
                  py={6}
                  styles={{ label: { whiteSpace: "normal", textAlign: "left" } }}
                  onClick={() => onOpen(row.booking, machine)}
                  aria-label={`${row.booking.accession}, ${row.booking.patient.fullName}, ${formatTime(row.booking.startsAt)}`}
                >
                  <Stack gap={0} w="100%">
                    <Text size="sm" fw={600}>
                      {formatTime(row.booking.startsAt)} to {formatTime(row.booking.endsAt)} · {row.booking.patient.fullName}
                    </Text>
                    <Text size="xs">
                      <span className="his-mono">{row.booking.accession}</span> · {row.booking.studyName} · {bookingStatusWords(row.booking.status)}
                      {row.booking.orderCancelled ? " · Order cancelled" : ""}
                      {toMove.some((m) => m.id === row.booking.id) ? " · Move to another machine" : ""}
                    </Text>
                    <InpatientPlace inpatient={row.booking.inpatient} />
                  </Stack>
                </Button>
              )}
              {row.kind === "downtime" && (
                <Alert color="gray" variant="filled" p="xs" role="status" aria-label="Machine downtime">
                  <Group justify="space-between" wrap="nowrap">
                    <Text size="sm">
                      Down {formatTime(row.downtime.from)} to {formatTime(row.downtime.to)}: {row.downtime.reason}
                      {row.downtime.endedAt ? " (ended early)" : ""}
                    </Text>
                    {canManage && !row.downtime.endedAt && Date.parse(row.downtime.to) > Date.now() && <EndDowntimeButton machineId={machine.id} downtime={row.downtime} />}
                  </Group>
                </Alert>
              )}
              {row.kind === "free" && (
                <Group justify="space-between" wrap="nowrap">
                  <Text size="sm" c="dimmed">
                    Free {formatTime(row.free.startsAt)} to {formatTime(row.free.endsAt)}
                  </Text>
                  {canBook && machine.active && !outOfService && freeIsBookable(row.free, minSlotMinutes) && (
                    <Button size="xs" variant="subtle" onClick={() => onBook(machine, row.free)} aria-label={`Book ${machine.name} from ${formatTime(row.free.startsAt)}`}>
                      Book
                    </Button>
                  )}
                </Group>
              )}
            </div>
          ))}
        </Stack>
      </Stack>
    </Card>
  );
}

export function CalendarPage() {
  const { can } = useAuth();
  const canBook = can(RADIOLOGY_PERMISSIONS.bookingManage, { hospitalWide: true });
  const canManage = can(RADIOLOGY_PERMISSIONS.machineManage, { hospitalWide: true });
  const [date, setDate] = useState(() => hospitalDate());
  const [machineIds, setMachineIds] = useState([]);
  const [booking, setBooking] = useState(null);
  const [opened, setOpened] = useState(null);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const machines = useMachines();
  const calendar = useCalendar(date, machineIds, { enabled: validDate });
  const toBook = useToBookList({ enabled: canBook });
  const items = toBook.data?.pages.flatMap((p) => p.items ?? []) ?? [];
  const entries = calendar.data?.machines ?? [];
  const slots = items.filter(isBookable).map((i) => i.slotMinutes).filter(Number.isFinite);
  const minSlot = slots.length > 0 ? Math.min(...slots) : undefined;
  const options = useMemo(() => (machines.data?.machines ?? []).map((m) => ({ value: m.id, label: m.name })), [machines.data]);
  // The booking dialog's open state: the machine and time chosen on a free interval.
  const initial = booking ? { machineId: booking.machine.id, date, time: timeOf(booking.free.startsAt) } : undefined;
  // The open booking is read from the latest calendar, so it never shows a stale version.
  const liveOpen = opened ? entries.flatMap((e) => e.bookings ?? []).find((b) => b.id === opened.cell.id) ?? null : null;
  return (
    <Stack maw={1300}>
      <PageHeader title="Machine calendar">
        <Text size="sm" c="dimmed">
          One column per machine for the chosen day. Select a free time to book it, or a booking to reschedule, cancel or print its slip. Machine hours count from Start to Finish. It updates every 30 seconds.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <TextInput label="Day" type="date" value={date} onChange={(e) => setDate(e.currentTarget.value)} />
        <MultiSelect label="Machines" placeholder="All machines" data={options} value={machineIds} onChange={setMachineIds} clearable w={320} />
        <Button variant="default" onClick={() => setDate(hospitalDate())}>
          Today
        </Button>
      </Group>
      {!validDate && (
        <Alert color="red" role="alert">
          Choose a valid date.
        </Alert>
      )}
      {validDate && <ListFeedback query={calendar} count={entries.length} empty="No machine is set up yet. Add one under Machines." />}
      {entries.length > 0 && (
        <>
          <Text size="sm" fw={600}>
            {formatDay(date)}
          </Text>
          <SimpleGrid cols={{ base: 1, md: 2, xl: 3 }}>
            {entries.map((entry) => (
              <MachineColumn
                key={entry.machine.id}
                entry={entry}
                canBook={canBook}
                canManage={canManage}
                minSlotMinutes={minSlot}
                onBook={(machine, free) => setBooking({ machine, free })}
                onOpen={(cell, machine) => setOpened({ cell, machine })}
              />
            ))}
          </SimpleGrid>
        </>
      )}
      <BookingDialog opened={booking !== null} onClose={() => setBooking(null)} items={items} initial={initial} />
      <BookingActionsDialog cell={liveOpen} machine={opened?.machine} canBook={canBook} onClose={() => setOpened(null)} />
    </Stack>
  );
}

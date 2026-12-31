// One medicine order on the Medicines tab (slice 20): its status, what was ordered, the checks and overrides it was
// saved with, the pharmacy's rejection, its supply, the day's dose slots (or, for a when-needed order, the last dose and
// the next allowed time) and the doctor's Change and Stop. No price. `slotActions` is where the nurse's Give, Hold and
// Refused sit on a slot); `orderActions` is where Give sits on a when-needed order (no slot).
import { Badge, Button, Card, Group, Stack, Text } from "@mantine/core";
import { hospitalDate } from "@his/shared/dates";
import { formatInstant, formatTime } from "../../../shared/when.js";
import { drugTitle } from "../../opd/index.js";
import {
  PROVISIONAL_INTERACTIONS_TEXT,
  allergyWords,
  doseWords,
  medDoseWords,
  medOrderSentence,
  orderStatusWords,
  severityWords,
  slotStateWords,
} from "./medication-words.js";

// Written out here: the colour contrast check reads the names in the file.
const STATUS_COLOR = Object.freeze({
  PENDING_VERIFY: "yellow",
  AWAITING_SECOND_CHECK: "yellow",
  VERIFIED: "green",
  REJECTED: "red",
  STOPPED: "gray",
  COMPLETED: "gray",
});
const SLOT_COLOR = Object.freeze({
  NOT_DUE: "gray",
  DUE: "blue",
  OVERDUE: "orange",
  MISSED: "red",
  GIVEN: "green",
  HELD: "yellow",
  REFUSED: "yellow",
  MISSED_CLOSED: "gray",
});

/** The orders still in play first (waiting, verified), then the finished ones, each group in the server's order. */
export const ACTIVE = new Set(["PENDING_VERIFY", "AWAITING_SECOND_CHECK", "VERIFIED"]);
export const sortOrders = (orders) => [...orders.filter((o) => ACTIVE.has(o.status)), ...orders.filter((o) => !ACTIVE.has(o.status))];

/** The slots of one hospital day, from the window the server answered. */
export const slotsOfDay = (order, date) => (order.slots ?? []).filter((s) => hospitalDate(new Date(s.scheduledFor)) === date);

function SlotChip({ slot, order, slotActions }) {
  const r = slot.record;
  return (
    <Stack gap={2} align="flex-start" role="listitem" aria-label={`${formatTime(slot.scheduledFor)} ${slotStateWords(slot.state)}`}>
      <Badge color={SLOT_COLOR[slot.state] ?? "gray"} variant="light" tt="none" size="lg">
        {formatTime(slot.scheduledFor)} · {slotStateWords(slot.state)}
      </Badge>
      {r && (
        <Text size="xs" c="dimmed" td={r.status === "ENTERED_IN_ERROR" ? "line-through" : undefined}>
          {r.status === "ENTERED_IN_ERROR" ? "Entered in error: " : ""}
          {formatTime(r.administeredAt)}
          {r.late ? " (late entry)" : ""}
          {r.recordedBy?.fullName ? ` · ${r.recordedBy.fullName}` : ""}
        </Text>
      )}
      {slotActions?.(slot, order)}
    </Stack>
  );
}

function SosLine({ order }) {
  const last = order.sos?.lastGivenAt ?? null;
  const next = order.sos?.nextAllowedAt ?? null;
  return (
    <Text size="sm" role="status">
      When needed: {order.indication}, at least {order.minIntervalHours} h apart. {last ? `Last dose ${formatInstant(last)}.` : "No dose given yet."}{" "}
      {next ? `Next allowed ${formatInstant(next)}.` : "May be given when needed."}
    </Text>
  );
}

export function MedicationOrderCard({ order, date, can, onChange, onStop, slotActions, orderActions }) {
  const title = drugTitle(order.item);
  const slots = slotsOfDay(order, date);
  const verified = order.status === "VERIFIED";
  const interactions = order.checks?.interactions ?? [];
  const rejected = order.status === "REJECTED";
  return (
    <Card withBorder padding="sm" aria-label={`Medicine order: ${title}`}>
      <Stack gap="xs">
        <Group justify="space-between" wrap="wrap" align="flex-start">
          <div>
            <Text fw={600}>
              {title}
              {order.item.genericName && order.item.genericName !== order.item.name ? ` · ${order.item.genericName}` : ""}
            </Text>
            <Text size="sm">{medOrderSentence(order)}</Text>
          </div>
          <Group gap={6}>
            {order.item.highAlert && (
              <Badge color="red" variant="filled">
                High alert
              </Badge>
            )}
            <Badge color={STATUS_COLOR[order.status] ?? "gray"} variant="light" tt="none">
              {orderStatusWords(order.status)}
            </Badge>
          </Group>
        </Group>
        <Text size="xs" c="dimmed">
          Ordered {formatInstant(order.orderedAt)} by {order.orderedBy?.fullName}
          {order.startAt ? ` · starts ${formatInstant(order.startAt)}` : ""}
          {order.stopAt ? ` · until ${formatInstant(order.stopAt)}` : ""}
          {order.days ? ` · ${order.days} ${order.days === 1 ? "day" : "days"}` : ""}
          {order.firstDoseNow ? " · first dose now" : ""}
        </Text>
        {order.instructions && <Text size="sm">Instructions: {order.instructions}</Text>}
        {rejected && (
          <Text size="sm" c="red.9" fw={600} role="status">
            Rejected by pharmacy: {order.verification?.rejectionReason}. Order it again if it is still needed.
          </Text>
        )}
        {order.stop && (
          <Text size="sm" c="dimmed">
            Stopped {formatInstant(order.stop.stoppedAt)} by {order.stop.stoppedBy?.fullName}: {order.stop.reason}
          </Text>
        )}
        {order.verification?.verifiedBy && (
          <Text size="xs" c="dimmed">
            Verified by {order.verification.verifiedBy.fullName}
            {order.verification.secondCheckedBy ? `, second check by ${order.verification.secondCheckedBy.fullName}` : ""}
          </Text>
        )}

        <Stack gap={2} aria-label="Checks at ordering">
          <Text size="xs">{allergyWords(order.checks?.allergy)}</Text>
          {order.checks?.allergy?.result === "MATCH" && (
            <Text size="xs" c="dimmed">
              Allergy match overridden: {order.checks.allergy.overrideReason}
            </Text>
          )}
          <Text size="xs" c={order.checks?.dose?.result === "NO_RULE" ? "dimmed" : undefined}>
            {doseWords(order.checks?.dose, order.doseUnit)}
          </Text>
          {order.checks?.dose?.result === "OUT_OF_RANGE" && (
            <Text size="xs" c="dimmed">
              Dose overridden: {order.checks.dose.overrideReason}
            </Text>
          )}
          {interactions.map((f) => (
            <Text key={f.interactionId ?? f.otherOrderId} size="xs">
              {severityWords(f.severity)} interaction with {f.otherItemName}: {f.advice}
              {f.overrideReason ? ` (overridden: ${f.overrideReason})` : ""}
            </Text>
          ))}
          {order.checks?.interactionSet?.provisional && interactions.length > 0 && (
            <Text size="xs" c="dimmed">
              {PROVISIONAL_INTERACTIONS_TEXT}
            </Text>
          )}
        </Stack>

        {order.supply && (verified || order.supply.supplied > 0) && (
          <Text size="xs" c="dimmed" aria-label="Supply">
            Supplied {order.supply.supplied}, given {order.supply.given}, returned {order.supply.returned}, left {order.supply.unitsLeft}
            {order.supply.coversNext24h === true ? ". Covers the next 24 hours." : order.supply.coversNext24h === false ? ". Does not cover the next 24 hours." : ""}
          </Text>
        )}

        {order.frequency === "SOS" && verified && <SosLine order={order} />}
        {order.frequency === "SOS" && verified && orderActions?.(order)}
        {order.frequency !== "SOS" && slots.length > 0 && (
          <Group gap="sm" role="list" aria-label={`Doses of ${title}`}>
            {slots.map((s) => (
              <SlotChip key={s.scheduledFor} slot={s} order={order} slotActions={slotActions} />
            ))}
          </Group>
        )}
        {order.frequency !== "SOS" && slots.length === 0 && ACTIVE.has(order.status) && (
          <Text size="xs" c="dimmed">
            No dose of {medDoseWords(order.dose, order.doseUnit)} falls on this day.
          </Text>
        )}

        {(order.youCan?.change || order.youCan?.stop) && can && (
          <Group gap="xs">
            {order.youCan.change && (
              <Button size="compact-sm" variant="light" aria-label={`Change ${title}`} onClick={() => onChange(order)}>
                Change
              </Button>
            )}
            {order.youCan.stop && (
              <Button size="compact-sm" variant="light" color="red" aria-label={`Stop ${title}`} onClick={() => onStop(order)}>
                Stop
              </Button>
            )}
          </Group>
        )}
      </Stack>
    </Card>
  );
}

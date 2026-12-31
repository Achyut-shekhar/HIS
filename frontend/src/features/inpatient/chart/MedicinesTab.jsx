// The Medicines tab of the chart (Inpatient care 3 to 5, slice 20): every medicine ordered on this admission with its
// status, checks, overrides, the pharmacy's rejection and supply; the day's dose grid (Yesterday, Today, Tomorrow) with the
// state of each slot; when-needed orders with the last dose and the next allowed time. A doctor with
// inpatient.medication.order sees Order medicine, Change and Stop. It reads again every 60 seconds (passively) and after
// every write. No price is shown anywhere here.
import { useState } from "react";
import { Alert, Badge, Button, Group, Loader, SegmentedControl, Stack, Text, Title } from "@mantine/core";
import { addDays, hospitalDate } from "@his/shared/dates";
import { drugTitle } from "../../opd/index.js";
import { formatDay, formatTime } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { INPATIENT_PERMISSIONS } from "../permissions.js";
import { medicationRefusalText } from "../words.js";
import { useEncounterAllergyReview } from "./allergy-gate.jsx";
import { MedicationOrderCard, sortOrders } from "./MedicationOrderCard.jsx";
import { CloseMissedDialog, GiveDialog, HoldDialog, MedicationInErrorDialog, RefusedDialog } from "./DoseDialogs.jsx";
import { MedicationOrderForm } from "./MedicationOrderForm.jsx";
import { PROVISIONAL_INTERACTIONS_TEXT } from "./medication-words.js";
import { ReturnMedicinesDialog, returnableLines } from "./ReturnMedicinesDialog.jsx";
import { StopMedicationDialog } from "./StopMedicationDialog.jsx";
import { useMedications } from "./medication.queries.js";

const DAYS = Object.freeze([
  { value: "yesterday", label: "Yesterday", offset: -1 },
  { value: "today", label: "Today", offset: 0 },
  { value: "tomorrow", label: "Tomorrow", offset: 1 },
]);

/** Which of the nurse's buttons a slot shows, from its state (the server checks every one again). */
export function slotButtons(state, record) {
  if (record?.status === "ACTIVE") return ["error"];
  if (record) state = state === "GIVEN" ? "DUE" : state; // an entered-in-error record: the dose can be charted again
  if (state === "NOT_DUE" || state === "DUE" || state === "OVERDUE") return ["give", "hold", "refused"];
  if (state === "MISSED") return ["missed"];
  return [];
}
const BUTTON_WORDS = { give: "Give", hold: "Hold", refused: "Refused", missed: "Close missed dose", error: "Entered in error" };

export function MedicinesTab({ chart, slotActions: extraSlotActions }) {
  const { can } = useAuth();
  const meds = useMedications(chart.admissionId);
  // The server's `youCan` already knows the department and ward scope; the permission alone is the fallback for an older answer.
  const mayOrder = (chart.youCan?.orderMedicines ?? can(INPATIENT_PERMISSIONS.medicationOrder)) && chart.status === "IN_WARD" && !chart.patient?.deceased;
  const mayChart = (chart.youCan?.administerMedicines ?? can(INPATIENT_PERMISSIONS.medicationAdminister)) && chart.status === "IN_WARD" && !chart.patient?.deceased;
  const allergy = useEncounterAllergyReview(chart, mayOrder);
  const [day, setDay] = useState("today");
  const [dialog, setDialog] = useState(null); // { kind: "order" | "change" | "stop" | "give" | "hold" | "refused" | "missed" | "error" | "return", order?, slot? }
  const orders = sortOrders(meds.data?.orders ?? []);
  const date = addDays(hospitalDate(), DAYS.find((d) => d.value === day).offset);
  // Return medicines follows the server's flag (it stays open for the window after a stay ends); an older answer falls back to the in-ward rule.
  const mayReturn = chart.youCan?.returnMedicines ?? mayChart;
  const canReturn = mayReturn && returnableLines(orders).length > 0;
  const button = (kind, order, slot, label) => (
    <Button key={kind} size="compact-xs" variant={kind === "give" ? "filled" : "light"} color={kind === "error" ? "gray" : undefined} aria-label={`${label} ${drugTitle(order.item)}${slot ? ` at ${formatTime(slot.scheduledFor)}` : ""}`} onClick={() => setDialog({ kind, order, slot })}>
      {label}
    </Button>
  );
  const slotActions = (slot, order) =>
    mayChart && order.youCan?.administer ? (
      <Group gap={4}>
        {slotButtons(slot.state, slot.record).map((k) => button(k, order, slot, BUTTON_WORDS[k]))}
      </Group>
    ) : (
      extraSlotActions?.(slot, order)
    );
  const orderActions = (order) => (mayChart && order.youCan?.administer ? <Group gap={4}>{button("give", order, null, "Give")}</Group> : null);
  const provisional = orders.some((o) => o.checks?.interactionSet?.provisional);

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="wrap">
        <Title order={3} size="h4">
          Medicines
        </Title>
        <Group gap="xs">
          {canReturn && (
            <Button variant="default" onClick={() => setDialog({ kind: "return" })}>
              Return medicines
            </Button>
          )}
          {mayOrder && <Button onClick={() => setDialog({ kind: "order" })}>Order medicine</Button>}
        </Group>
      </Group>
      {meds.isPending && !meds.error && <Loader size="sm" aria-label="Reading the medicines" />}
      {meds.error && !meds.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{medicationRefusalText(meds.error)}</Text>
            <Button size="xs" onClick={() => meds.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {meds.isSuccess && orders.length === 0 && (
        <Text c="dimmed" role="status">
          No medicine has been ordered on this admission yet.
        </Text>
      )}
      {orders.length > 0 && (
        <Group justify="space-between" wrap="wrap">
          <SegmentedControl aria-label="Day of the dose grid" data={DAYS.map((d) => ({ value: d.value, label: d.label }))} value={day} onChange={setDay} />
          <Text size="sm" c="dimmed">
            Doses of {formatDay(date)}. Times are hospital time.
          </Text>
        </Group>
      )}
      {provisional && (
        <Badge color="orange" variant="light" tt="none" w="fit-content">
          {PROVISIONAL_INTERACTIONS_TEXT}
        </Badge>
      )}
      <Stack gap="sm">
        {orders.map((o) => (
          <MedicationOrderCard
            key={o.id}
            order={o}
            date={date}
            can={mayOrder}
            slotActions={slotActions}
            orderActions={orderActions}
            onChange={(order) => setDialog({ kind: "change", order })}
            onStop={(order) => setDialog({ kind: "stop", order })}
          />
        ))}
      </Stack>
      {meds.data && (
        <Text size="xs" c="dimmed">
          The list updates every 60 seconds.
        </Text>
      )}
      {dialog?.kind === "order" && <MedicationOrderForm admissionId={chart.admissionId} allergy={allergy} onClose={() => setDialog(null)} />}
      {dialog?.kind === "change" && <MedicationOrderForm admissionId={chart.admissionId} allergy={allergy} changing={dialog.order} onClose={() => setDialog(null)} />}
      {dialog?.kind === "give" && <GiveDialog order={dialog.order} slot={dialog.slot} onClose={() => setDialog(null)} />}
      {dialog?.kind === "hold" && <HoldDialog order={dialog.order} slot={dialog.slot} onClose={() => setDialog(null)} />}
      {dialog?.kind === "refused" && <RefusedDialog order={dialog.order} slot={dialog.slot} onClose={() => setDialog(null)} />}
      {dialog?.kind === "missed" && <CloseMissedDialog order={dialog.order} slot={dialog.slot} onClose={() => setDialog(null)} />}
      {dialog?.kind === "error" && <MedicationInErrorDialog record={dialog.slot.record} what={`The ${formatTime(dialog.slot.scheduledFor)} dose of ${drugTitle(dialog.order.item)}`} onClose={() => setDialog(null)} />}
      {dialog?.kind === "return" && <ReturnMedicinesDialog admissionId={chart.admissionId} orders={orders} onClose={() => setDialog(null)} />}
      {dialog?.kind === "stop" && <StopMedicationDialog order={dialog.order} onClose={() => setDialog(null)} />}
    </Stack>
  );
}

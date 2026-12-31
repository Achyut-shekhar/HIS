// The Orders panel of the consultation page (slice 5): the visit's own doctor
// searches tests and procedures, picks them with a priority (Routine or
// Urgent) and an optional note, and selects Place orders; placed items show
// their payment status in words, an unpaid one can be cancelled with a reason,
// and Print requisition prints the items for the lab or imaging desk (no
// prices). The searching, selecting and placing is the OrderComposer (shared
// with the inpatient chart, slice 19).
//
// - Place orders is off until the allergy list is reviewed for the current
//   list ("Review the allergy list before ordering"); the server checks the
//   same. Orders can be placed only while the visit is with the doctor.
// - One Idempotency-Key per attempt: Retry after a lost answer never places
//   the orders twice. The key changes when the selection changes.
// - No price is ever sent or shown to the doctor.
// - An imaging study needs a clinical question (the note, at least 5 characters): the
//   note box is then required: Place orders names what is missing and sends nothing (the
//   server and the database refuse an empty one too). For a contrast study the form
//   shows the patient's kidney function status (latest creatinine, or "No creatinine in
//   the last 30 days: order kidney function tests first"); the order still goes through,
//   the radiology department enforces the check before the study starts.
import { useState } from "react";
import { Alert, Button, Card, Group, Stack, Text, Title } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { describeError } from "../../../shared/errors.js";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { CancelOrderItemDialog } from "./CancelOrderItemDialog.jsx";
import { OrderComposer } from "./OrderComposer.jsx";
import { OrderItemsList } from "./OrderItemsList.jsx";
import { RequisitionSlip } from "./RequisitionSlip.jsx";
import { isActiveItem } from "./orders-form.js";
import { usePlaceOrders, useVisitOrders } from "./orders.queries.js";

/**
 * visit: the visit view. canOrder: the visit's own doctor, visit with the doctor.
 * reviewed: the allergy list is reviewed for its current state.
 * defaultPriority: the priority a picked service starts with (an emergency case starts Urgent).
 */
export function OrdersPanel({ visit, canOrder, reviewed, defaultPriority = "ROUTINE" }) {
  const orders = useVisitOrders(visit.id);
  const place = usePlaceOrders(visit.id);
  const { printing, print } = usePrint();
  const [cancelling, setCancelling] = useState(null);
  const items = orders.data?.items ?? [];
  const orderedIds = new Set(items.filter(isActiveItem).map((i) => i.service.id));
  const hasActive = items.some(isActiveItem);

  return (
    <Card withBorder aria-label="Orders">
      <Stack gap="md">
        <Group justify="space-between" wrap="wrap">
          <Title order={4} component="h3">
            Orders
          </Title>
          {hasActive && (
            <Button size="xs" variant="light" leftSection={<IconPrinter size={14} aria-hidden="true" />} onClick={() => print("requisition")}>
              Print requisition
            </Button>
          )}
        </Group>

        {orders.isLoading && (
          <Text size="sm" c="dimmed">
            Reading orders...
          </Text>
        )}
        {orders.isError && !orders.data && (
          <Alert color="red" role="alert">
            <Group justify="space-between">
              <Text size="sm">{describeError(orders.error).message}</Text>
              <Button size="xs" onClick={() => orders.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        )}
        {orders.isSuccess && items.length === 0 && (
          <Text size="sm" c="dimmed">
            Nothing ordered in this visit yet.
          </Text>
        )}
        {items.length > 0 && <OrderItemsList items={items} onCancel={canOrder ? setCancelling : undefined} />}

        {canOrder && (
          <OrderComposer place={place} orderedIds={orderedIds} reviewed={reviewed} defaultPriority={defaultPriority} encounterId={visit.id} onRefused={() => orders.refetch()} />
        )}
      </Stack>
      {canOrder && <CancelOrderItemDialog visitId={visit.id} item={cancelling} onClose={() => setCancelling(null)} />}
      {printing === "requisition" && (
        <PrintRoot>
          <RequisitionSlip visit={visit} items={items} />
        </PrintRoot>
      )}
    </Card>
  );
}

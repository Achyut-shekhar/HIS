// The Orders and results tab (W3, W10): every lab and imaging item ordered on this admission with its progress (Ordered,
// Collected, In the lab, Released; Booked, Done, Reported; Cancelled), a link to the released report with the existing
// report views, Cancel with a reason (until the lab has collected or radiology has checked the patient in), and for a
// doctor Place orders: the OPD order picker, after the allergy review. Orders are charged to the admission's account;
// no price is ever shown on this screen.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Group, Loader, Stack, Table, Text, Textarea, Title } from "@mantine/core";
import { Link } from "react-router";
import { hospitalDate } from "@his/shared/dates";
import { cancelInpatientOrderRequest, ERROR_REASON_MAX } from "@his/shared/contracts/ward-care";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { formatInstant } from "../../../shared/when.js";
import { LAB_PERMISSIONS } from "../../lab/index.js";
import { OrderComposer, orderPriorityWords } from "../../opd/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { RADIOLOGY_PERMISSIONS } from "../../radiology/index.js";
import { wardCareRefusalText } from "../words.js";
import { useEncounterAllergyReview } from "./allergy-gate.jsx";
import { progressWords } from "./chart-words.js";
import { useCancelInpatientOrder, useInpatientOrders, usePlaceInpatientOrders } from "./chart.queries.js";

// Written out here: the colour contrast check reads the names in the file.
const PROGRESS_COLOR = Object.freeze({ ORDERED: "gray", COLLECTED: "blue", IN_LAB: "blue", RELEASED: "green", BOOKED: "blue", DONE: "blue", REPORTED: "green", CANCELLED: "red" });

/** The address of an item's released report in the existing report views; null when there is none. Pure. */
export function reportPath(item) {
  if (!item.report) return null;
  if (item.report.kind === "LAB") return `/lab/tests/${encodeURIComponent(item.id)}/report`;
  if (item.report.kind === "RADIOLOGY") return `/radiology/studies/${encodeURIComponent(item.report.reportId)}/report`;
  return null;
}

function CancelDialog({ admissionId, item, onClose }) {
  const cancel = useCancelInpatientOrder(admissionId, item.id);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(null);

  function confirm() {
    cancel.reset();
    const parsed = cancelInpatientOrderRequest.safeParse({ reason: reason.trim(), version: item.version });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.path[0] === "reason" ? "Say why the order is cancelled (at least 3 characters)" : "This order could not be read: close this and try again");
      return;
    }
    setProblem(null);
    cancel.mutate(parsed.data, { onSuccess: onClose });
  }

  return (
    <ConfirmDialog
      opened
      title="Cancel this order?"
      confirmLabel="Cancel order"
      cancelLabel="Keep the order"
      tone="danger"
      pending={cancel.isPending}
      error={cancel.isError ? wardCareRefusalText(cancel.error) : null}
      onConfirm={confirm}
      onCancel={() => {
        if (!cancel.isPending) onClose();
      }}
    >
      <Stack gap="sm">
        <Text size="sm">{item.service.name} is cancelled and its charge is reversed. It can be cancelled until the lab has collected the sample or radiology has checked the patient in.</Text>
        <Textarea
          label="Why is it cancelled?"
          withAsterisk
          autosize
          minRows={2}
          maxLength={ERROR_REASON_MAX}
          value={reason}
          error={problem}
          disabled={cancel.isPending}
          data-autofocus
          onChange={(e) => {
            setReason(e.currentTarget.value);
            setProblem(null);
          }}
        />
      </Stack>
    </ConfirmDialog>
  );
}

function ReportLink({ item, can, ended }) {
  const to = reportPath(item);
  if (!to) return null;
  const allowed = item.report.kind === "LAB" ? can(LAB_PERMISSIONS.reportRead, { hospitalWide: true }) : can(RADIOLOGY_PERMISSIONS.reportRead, { hospitalWide: true });
  // The records officer reads reports of an ended stay.
  if (!allowed && !(ended && can("records.chart.read", { hospitalWide: true }))) return null;
  return (
    <Anchor component={Link} to={to} size="sm" aria-label={`Open the report of ${item.service.name}`}>
      Open report
    </Anchor>
  );
}

export function OrdersTab({ chart }) {
  const { can } = useAuth();
  const orders = useInpatientOrders(chart.admissionId);
  const place = usePlaceInpatientOrders(chart.admissionId);
  const mayOrder = chart.youCan?.placeOrders === true;
  const allergy = useEncounterAllergyReview(chart, mayOrder);
  const [cancelling, setCancelling] = useState(null);
  const items = orders.data?.items ?? [];
  const today = hospitalDate();
  // The same test twice in a day is refused, so a test already ordered today shows "Ordered" and cannot be added.
  const orderedIds = new Set(items.filter((i) => i.status !== "CANCELLED" && i.orderedOn === today).map((i) => i.service.id));

  return (
    <Stack gap="md">
      <Title order={3} size="h4">
        Orders and results
      </Title>
      {orders.isPending && !orders.error && <Loader size="sm" aria-label="Reading the orders" />}
      {orders.error && !orders.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{wardCareRefusalText(orders.error)}</Text>
            <Button size="xs" onClick={() => orders.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {orders.isSuccess && items.length === 0 && (
        <Text c="dimmed" role="status">
          Nothing has been ordered on this admission yet.
        </Text>
      )}
      {items.length > 0 && (
        <Table striped aria-label="Orders and results">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Test or study</Table.Th>
              <Table.Th>Progress</Table.Th>
              <Table.Th>Ordered</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {items.map((i) => (
              <Table.Tr key={i.id}>
                <Table.Td>
                  <Text fw={600} td={i.status === "CANCELLED" ? "line-through" : undefined}>
                    {i.service.name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {i.service.departmentName} · {orderPriorityWords(i.priority)}
                    {i.note ? ` · ${i.note}` : ""}
                  </Text>
                  {i.status === "CANCELLED" && i.cancelReason && (
                    <Text size="xs" c="dimmed">
                      Cancelled: {i.cancelReason}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    <Badge color={PROGRESS_COLOR[i.progress] ?? "gray"} variant="light">
                      {progressWords(i.progress)}
                    </Badge>
                    {i.critical && (
                      <Badge color="red" variant="filled">
                        Critical value
                      </Badge>
                    )}
                  </Group>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{formatInstant(i.orderedAt)}</Text>
                  <Text size="xs" c="dimmed">
                    {i.orderedBy.fullName}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Group gap="xs" justify="flex-end" wrap="nowrap">
                    <ReportLink item={i} can={can} ended={chart.status === "ENDED"} />
                    {i.canCancel && (
                      <Button size="compact-xs" variant="subtle" color="red" aria-label={`Cancel ${i.service.name}`} onClick={() => setCancelling(i)}>
                        Cancel
                      </Button>
                    )}
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {mayOrder && (
        <Card withBorder aria-label="Place orders">
          <Stack gap="sm">
            <Title order={4} component="h3">
              Place orders
            </Title>
            {allergy.review}
            {allergy.encounterId ? (
              <OrderComposer
                place={place}
                orderedIds={orderedIds}
                reviewed={allergy.reviewed}
                encounterId={allergy.encounterId}
                refusalText={wardCareRefusalText}
                staleCodes={["already_ordered_today"]}
                onRefused={() => orders.refetch()}
              />
            ) : (
              <Loader size="xs" aria-label="Reading the admission" />
            )}
          </Stack>
        </Card>
      )}
      {cancelling && <CancelDialog admissionId={chart.admissionId} item={cancelling} onClose={() => setCancelling(null)} />}
    </Stack>
  );
}

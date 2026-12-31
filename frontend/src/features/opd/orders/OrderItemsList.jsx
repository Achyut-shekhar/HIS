// A visit's placed order items, each with its status in words. Shown to the
// doctor (with Cancel on unpaid items) and, read-only, to the OPD nurse on the
// visit page. An amount shows only when the API sends it; this never works one
// out.
import { Badge, Button, Group, Stack, Text } from "@mantine/core";
import { Money } from "../../../shared/Money.jsx";
import { orderPaymentWords, orderPriorityWords } from "../words.js";
import { isCancellable } from "./orders-form.js";

const STATUS_COLOR = Object.freeze({ DUE: "orange", PAID: "green", PANEL: "blue", FREE: "gray", NO_TARIFF: "yellow", CANCELLED: "red" });

export function OrderItemsList({ items, onCancel }) {
  return (
    <Stack gap="xs" role="list" aria-label="Placed orders">
      {items.map((item) => {
        const status = item.payment?.status;
        return (
          <Group key={item.id} justify="space-between" align="flex-start" wrap="nowrap" role="listitem">
            <Stack gap={0}>
              <Text size="sm" fw={600} td={item.status === "CANCELLED" ? "line-through" : undefined}>
                {item.service.name}
              </Text>
              <Text size="xs" c="dimmed">
                {item.service.departmentName} · {orderPriorityWords(item.priority)}
                {item.note ? ` · ${item.note}` : ""}
                {typeof item.payment?.amountPaise === "number" && status !== "CANCELLED" && (
                  <>
                    {" · "}
                    <Money paise={item.payment.amountPaise} />
                  </>
                )}
              </Text>
              {item.status === "CANCELLED" && item.cancelReason && (
                <Text size="xs" c="dimmed">
                  Cancelled: {item.cancelReason}
                </Text>
              )}
            </Stack>
            <Group gap="xs" wrap="nowrap">
              <Badge variant="light" color={STATUS_COLOR[status] ?? "gray"}>
                {orderPaymentWords(item.status === "CANCELLED" ? "CANCELLED" : status)}
              </Badge>
              {onCancel && isCancellable(item) && (
                <Button size="xs" variant="subtle" color="red" onClick={() => onCancel(item)} aria-label={`Cancel ${item.service.name}`}>
                  Cancel
                </Button>
              )}
            </Group>
          </Group>
        );
      })}
    </Stack>
  );
}

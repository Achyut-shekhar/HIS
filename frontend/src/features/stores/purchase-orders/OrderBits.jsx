// Small pieces the purchase order screens share: the state badge (with Overdue), the above-your-limit mark and the order's lines table.
import { Badge, Group, Table, Text } from "@mantine/core";
import { ABOVE_YOUR_LIMIT_TEXT } from "@his/shared/billing-control-rules";
import { Money } from "../../../shared/Money.jsx";
import { orderStatusWords } from "../words.js";

const COLOURS = Object.freeze({ WAITING: "yellow", APPROVED: "green", PARTLY_RECEIVED: "blue", RECEIVED: "green", REJECTED: "red", CANCELLED: "gray", SHORT_CLOSED: "gray" });

/** The order's state in words, with Overdue beside it when the expected date has passed and goods are still due. */
export function OrderStatus({ order }) {
  return (
    <Group gap={6} wrap="nowrap">
      <Badge color={COLOURS[order.status] ?? "gray"} variant="light">
        {orderStatusWords(order.status)}
      </Badge>
      {order.overdue && (
        <Badge color="red" variant="filled">
          Overdue
        </Badge>
      )}
    </Group>
  );
}

/** Marks an order that is above the viewer's own approval limit. */
export function AboveLimitMark({ order }) {
  if (order.blockedBy !== "above_your_limit") return null;
  return (
    <Badge color="orange" variant="light" title={ABOVE_YOUR_LIMIT_TEXT}>
      Above your limit
    </Badge>
  );
}

/** The order's lines: item, packs, pack size, rate, total and what has come. */
export function OrderLines({ order }) {
  return (
    <Table aria-label="Order lines">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Item</Table.Th>
          <Table.Th ta="right">Packs</Table.Th>
          <Table.Th ta="right">Units a pack</Table.Th>
          <Table.Th ta="right">Rate a pack</Table.Th>
          <Table.Th ta="right">Line total</Table.Th>
          <Table.Th ta="right">Received</Table.Th>
          <Table.Th ta="right">Still due</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {order.lines.map((l) => (
          <Table.Tr key={l.id} data-line={l.id}>
            <Table.Td>
              <Text size="sm">
                {l.item.name} ({l.item.code})
              </Text>
              <Group gap={4}>
                {l.item.essential && (
                  <Badge size="xs" variant="light">
                    Essential
                  </Badge>
                )}
                {l.nonFormulary && (
                  <Badge size="xs" color="orange" variant="light">
                    Non-formulary
                  </Badge>
                )}
              </Group>
            </Table.Td>
            <Table.Td ta="right">{l.packs}</Table.Td>
            <Table.Td ta="right">{l.packSize}</Table.Td>
            <Table.Td ta="right">
              <Money paise={l.ratePackPaise} />
            </Table.Td>
            <Table.Td ta="right">
              <Money paise={l.lineTotalPaise} />
            </Table.Td>
            <Table.Td ta="right">{l.acceptedPacks}</Table.Td>
            <Table.Td ta="right">{l.duePacks}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
      <Table.Tfoot>
        <Table.Tr>
          <Table.Th colSpan={4} ta="right">
            Total
          </Table.Th>
          <Table.Th ta="right">
            <Money paise={order.totalPaise} />
          </Table.Th>
          <Table.Th colSpan={2} />
        </Table.Tr>
      </Table.Tfoot>
    </Table>
  );
}

// What an approver reads for a purchase order (the detail of GET /approvals/:id for pharmacy.purchase_order): the vendor, the expected date, every line with
// its packs, rate and total, the total, a badge on a non-formulary line and on a line whose contract changed. An order above
// the viewer's own purchase limit is marked by the Approvals screens (blockedBy above_your_limit); approving also rechecks every contract rate.
// Detail shape read (as the server's describe sends it; every field but order.lines is read defensively):
//   { order: { number, vendor: { id, name }, expectedDate, note, totalPaise, lines: [{ item: { code, name, essential }, packs, packSize, ratePackPaise,
//     //     lineTotalPaise, nonFormulary: boolean, contractChanged: boolean }] },
//     stale: null | "rate_contract_changed" | string }.
import { Alert, Badge, Group, Paper, Stack, Table, Text } from "@mantine/core";
import { formatRupees, Money } from "../../../shared/Money.jsx";
import { formatDay } from "../../../shared/when.js";
import { Fact } from "../../billing/approvals/Fact.jsx";

const STALE_TEXT = Object.freeze({
  rate_contract_changed: "A rate contract on this order has changed since it was raised, so approving would be refused. Reject it; the purchase officer raises it again.",
  vendor_inactive: "The vendor is no longer active, so approving would be refused. Reject it.",
});

export function PurchaseOrderReview({ request, detail: answer }) {
  const decided = request.status !== "PENDING";
  const o = answer?.order ?? {};
  const lines = Array.isArray(o.lines) ? o.lines : [];
  const total = o.totalPaise ?? lines.reduce((sum, l) => sum + (l.lineTotalPaise ?? 0), 0);
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Fact label="Order">{o.number}</Fact>
          <Fact label="Vendor">{o.vendor?.name}</Fact>
          <Fact label="Expected delivery">{o.expectedDate ? `${formatDay(o.expectedDate)} to the main store` : "-"}</Fact>
          {o.note && (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Note:
              </Text>{" "}
              {o.note}
            </Text>
          )}
          <Fact label="Total">
            <Text span fw={700} inherit>
              {formatRupees(total)}
            </Text>
          </Fact>
        </Stack>
      </Paper>
      <Table aria-label="Lines of the order">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Item</Table.Th>
            <Table.Th ta="right">Packs</Table.Th>
            <Table.Th ta="right">Units a pack</Table.Th>
            <Table.Th ta="right">Rate a pack</Table.Th>
            <Table.Th ta="right">Line total</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {lines.map((l, i) => (
            <Table.Tr key={`${l.item?.code}:${i}`}>
              <Table.Td>
                <Text size="sm">
                  {l.item?.name} ({l.item?.code})
                </Text>
                <Group gap={4}>
                  {l.item?.essential && (
                    <Badge size="xs" variant="light">
                      Essential
                    </Badge>
                  )}
                  {l.nonFormulary && (
                    <Badge size="xs" color="orange" variant="light">
                      Non-formulary
                    </Badge>
                  )}
                  {l.contractChanged && (
                    <Badge size="xs" color="red" variant="light">
                      Contract changed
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
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {!decided && (
        <Alert color="gray" role="note">
          Approving checks every line's contract again, and lets the store receive against this order. You can approve it only up to your purchase limit.
        </Alert>
      )}
      {answer?.stale && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          {STALE_TEXT[answer.stale] ?? "Something on this order changed since it was raised. Reject it, and raise it again if it is still needed."}
        </Alert>
      )}
    </Stack>
  );
}

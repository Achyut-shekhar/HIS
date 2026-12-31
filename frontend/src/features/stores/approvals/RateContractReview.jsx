// What the materials manager or the medical superintendent reads before deciding a rate contract (the detail of GET /approvals/:id for
// pharmacy.rate_contract): a new contract (vendor, item, units in a pack, rate of a pack, valid from and to), or the end of one (the contract as it is
// now and its new last day), and for a new contract what the item's other current contracts charge. Approving writes the contract; it is refused if the vendor
// or item was deactivated or an overlapping contract was approved since.
// Detail shape read (as the server sends it, slice 29 E3):
//   { contractChange: { op: "CREATE" | "END", vendor: { id, name }, item: { id, code, name, essential },
//       packSize, ratePackPaise, validFrom, validTo, note,                       (CREATE: what is proposed; END: the contract as it is now)
//       endsOn,                                                                   (END: the proposed last valid day)
//       otherContracts: [{ vendorName, packSize, ratePackPaise }] },              (CREATE: current contracts of other vendors for the item; may be empty)
//     stale: string | null }
import { Alert, Badge, Paper, Stack, Table, Text } from "@mantine/core";
import { Money } from "../../../shared/Money.jsx";
import { formatDay } from "../../../shared/when.js";
import { Fact } from "../../billing/approvals/Fact.jsx";

const STALE_TEXT = "The vendor or the item was deactivated, or an overlapping contract was approved, since this was proposed. Approving would be refused.";

export function RateContractReview({ request, detail: answer }) {
  const decided = request.status !== "PENDING";
  const c = answer?.contractChange ?? {};
  const ending = c.op === "END";
  const others = c.otherContracts ?? [];
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Fact label="Change">{ending ? "End a contract" : "New contract"}</Fact>
          <Fact label="Vendor">{c.vendor?.name}</Fact>
          <Fact label="Item">
            {c.item?.name} {c.item?.code ? `(${c.item.code})` : ""} {c.item?.essential === true && <Badge color="teal">Essential</Badge>}
          </Fact>
          <Fact label="Units in a pack">{c.packSize}</Fact>
          <Fact label="Rate of a pack">
            <Text span fw={700} inherit>
              <Money paise={c.ratePackPaise} />
            </Text>
          </Fact>
          <Fact label="Valid from">{c.validFrom ? formatDay(c.validFrom) : ""}</Fact>
          <Fact label={ending ? "Valid to now" : "Valid to"}>{c.validTo ? formatDay(c.validTo) : "No end"}</Fact>
          {ending && (
            <Fact label="Last valid day proposed">
              <Text span fw={700} inherit>
                {c.endsOn ? formatDay(c.endsOn) : ""}
              </Text>
            </Fact>
          )}
          {c.note && (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Note:
              </Text>{" "}
              {c.note}
            </Text>
          )}
        </Stack>
      </Paper>
      {!ending && others.length > 0 && (
        <Table withTableBorder aria-label="Other vendors' current contracts for this item" verticalSpacing={4}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Other vendor</Table.Th>
              <Table.Th ta="right">Units in a pack</Table.Th>
              <Table.Th ta="right">Rate of a pack</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {others.map((o, i) => (
              <Table.Tr key={`${o.vendorName}-${i}`}>
                <Table.Td>{o.vendorName}</Table.Td>
                <Table.Td ta="right">{o.packSize}</Table.Td>
                <Table.Td ta="right">
                  <Money paise={o.ratePackPaise} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {!decided && (
        <Alert color="gray" role="note">
          {ending ? "Approving makes the contract end on that day. Orders already approved keep their price." : "Approving makes this the contracted rate for new purchase orders from this vendor. Orders already approved keep their price."}
        </Alert>
      )}
      {answer?.stale && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          {STALE_TEXT} Reject it, and propose again if it is still needed.
        </Alert>
      )}
    </Stack>
  );
}

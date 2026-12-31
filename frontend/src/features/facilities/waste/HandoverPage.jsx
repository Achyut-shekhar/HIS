// One handover (/facilities/waste/handovers/:handoverId, facilities.waste.read): the lines, the entries it took, the operator's weight with the difference flag
// (Add operator's weight, once, when the server's youCan.addOperatorWeight says so) and Print handover (one page, for the operator's signature and the file).
import { useState } from "react";
import { Anchor, Badge, Button, Group, Stack, Table, Text } from "@mantine/core";
import { Link, useParams } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { OperatorWeightDialog } from "./dialogs.jsx";
import { HandoverSlip } from "./HandoverSlip.jsx";
import { CategoryBadge, QueryState, kg } from "./parts.jsx";
import { useWasteHandover } from "./waste.queries.js";

export function HandoverPage() {
  const { handoverId } = useParams();
  const query = useWasteHandover(handoverId);
  const { printing, print } = usePrint();
  const [weighing, setWeighing] = useState(false);
  const h = query.data?.handover;
  return (
    <Stack maw={1000}>
      <PageHeader
        title={h ? `Handover ${h.number}` : "Handover"}
        action={
          h && (
            <>
              {h.youCan.addOperatorWeight && <Button variant="default" onClick={() => setWeighing(true)}>Add operator&apos;s weight</Button>}
              <Button onClick={() => print("handover")}>Print handover</Button>
            </>
          )
        }
      />
      <Anchor component={Link} to="/facilities/waste/report" size="sm">
        Back to the waste report
      </Anchor>
      <QueryState query={query} what="the handover" />
      {h && (
        <>
          <Text size="sm">
            Handed over {formatInstant(h.handedOverAt)} by {h.handedOverBy.fullName}. Operator {h.operator.name}, authorisation {h.operator.authorisationNo}. Vehicle {h.vehicleNo}, collector {h.collectorName}
            {h.manifestNo ? `, manifest ${h.manifestNo}` : ""}.
          </Text>
          <Table withTableBorder aria-label="Handover lines">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Category</Table.Th>
                <Table.Th>Bags</Table.Th>
                <Table.Th>Weight</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {h.lines.map((l) => (
                <Table.Tr key={l.category}>
                  <Table.Td>
                    <CategoryBadge category={l.category} />
                  </Table.Td>
                  <Table.Td>{l.bags}</Table.Td>
                  <Table.Td>{kg(l.grams)}</Table.Td>
                </Table.Tr>
              ))}
              <Table.Tr>
                <Table.Th>Total</Table.Th>
                <Table.Th>{h.totalBags}</Table.Th>
                <Table.Th>{kg(h.totalGrams)}</Table.Th>
              </Table.Tr>
            </Table.Tbody>
          </Table>
          {h.operatorGrams !== null ? (
            <Group gap="xs">
              <Text size="sm">Operator&apos;s weight {kg(h.operatorGrams)}.</Text>
              {h.difference && (
                <Text size="sm">
                  Difference {kg(Math.abs(h.difference.differenceGrams))} ({h.difference.percent}%).
                </Text>
              )}
              {h.difference?.flagged && (
                <Badge color="red" variant="filled">
                  Difference over 5%
                </Badge>
              )}
            </Group>
          ) : (
            <Text size="sm" c="dimmed">
              The operator&apos;s weight is not recorded yet.
            </Text>
          )}
          <Text fw={600}>Entries on this handover ({h.entryCount})</Text>
          <Table withTableBorder aria-label="Entries on this handover">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Unit</Table.Th>
                <Table.Th>Date</Table.Th>
                <Table.Th>Category</Table.Th>
                <Table.Th>Bags</Table.Th>
                <Table.Th>Weight</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {h.entries.map((e) => (
                <Table.Tr key={e.id}>
                  <Table.Td>{e.unit.name}</Table.Td>
                  <Table.Td>{formatDay(e.date)}</Table.Td>
                  <Table.Td>
                    <CategoryBadge category={e.category} />
                  </Table.Td>
                  <Table.Td>{e.bags}</Table.Td>
                  <Table.Td>{kg(e.grams)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {weighing && <OperatorWeightDialog handover={h} onClose={() => setWeighing(false)} />}
          {printing === "handover" && (
            <PrintRoot>
              <HandoverSlip handover={h} printedAt={new Date().toISOString()} />
            </PrintRoot>
          )}
        </>
      )}
    </Stack>
  );
}

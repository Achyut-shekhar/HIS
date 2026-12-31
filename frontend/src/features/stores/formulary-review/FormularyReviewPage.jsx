// Formulary review (/stores/formulary-review; slice 29, E9; workflows Pharmacy and stores 8): what the pharmacy could not give in the last 90 days, to
// decide what the formulary should hold. Four read-only tables: medicines asked for that are not in the formulary, approved non-formulary uses with their
// reasons, medicines out of stock, and formulary medicines with no use in 180 days. A link opens the Formulary page, where a change is proposed.
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useFormularyReview } from "./formulary-review.queries.js";

function Section({ title, note, empty, rows, head, children }) {
  return (
    <Card withBorder aria-label={title}>
      <Stack gap="sm">
        <Title order={3} size="h4">
          {title}
        </Title>
        <Text size="xs" c="dimmed">
          {note}
        </Text>
        {rows.length === 0 ? (
          <Text size="sm" c="dimmed" role="status">
            {empty}
          </Text>
        ) : (
          <Table aria-label={`${title}, table`} verticalSpacing={4}>
            <Table.Thead>
              <Table.Tr>
                {head.map((h) => (
                  <Table.Th key={h}>{h}</Table.Th>
                ))}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>{children}</Table.Tbody>
          </Table>
        )}
      </Stack>
    </Card>
  );
}

const Item = ({ r }) => (
  <Table.Td>
    {r.itemName}{" "}
    <Text span size="xs" c="dimmed">
      {r.itemCode}
    </Text>{" "}
    {r.essential && <Badge color="teal">Essential</Badge>}
  </Table.Td>
);

export function FormularyReviewPage() {
  const query = useFormularyReview();
  const d = query.data;
  return (
    <Stack maw={1000}>
      <PageHeader title="Formulary review">
        <Text size="sm" c="dimmed">
          Read-only. To add, change or remove a medicine, propose the change on the{" "}
          <Anchor component={Link} to="/pharmacy/formulary" size="sm">
            Formulary page
          </Anchor>
          .
        </Text>
      </PageHeader>
      {query.error && !d && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(query.error).message}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {d && (
        <>
          <Text size="sm" role="status">
            The last 90 days: {formatDay(d.from)} to {formatDay(d.to)}.
          </Text>
          <Section title="Asked for, not in the formulary" note="Medicines asked for at the counter that the formulary does not hold." empty="Nothing was asked for that is not in the formulary." rows={d.notInFormulary} head={["Medicine", "Times asked", "Last asked"]}>
            {d.notInFormulary.map((r) => (
              <Table.Tr key={r.itemId}>
                <Item r={r} />
                <Table.Td>{r.count}</Table.Td>
                <Table.Td>{formatInstant(r.lastAt)}</Table.Td>
              </Table.Tr>
            ))}
          </Section>
          <Section title="Approved non-formulary uses" note="Medicines outside the formulary that the medical superintendent approved for a patient, with the reasons given." empty="No non-formulary medicine was approved." rows={d.nonFormularyUses} head={["Medicine", "Times approved", "Reasons"]}>
            {d.nonFormularyUses.map((r) => (
              <Table.Tr key={r.itemId}>
                <Item r={r} />
                <Table.Td>{r.count}</Table.Td>
                <Table.Td>
                  <Stack gap={2}>
                    {r.reasons.map((reason, i) => (
                      <Text key={i} size="sm">
                        {reason}
                      </Text>
                    ))}
                  </Stack>
                </Table.Td>
              </Table.Tr>
            ))}
          </Section>
          <Section title="Out of stock" note="Medicines the pharmacy could not give because there was no stock." empty="No medicine was out of stock when asked for." rows={d.outOfStock} head={["Medicine", "Times out of stock", "Last"]}>
            {d.outOfStock.map((r) => (
              <Table.Tr key={r.itemId}>
                <Item r={r} />
                <Table.Td>{r.count}</Table.Td>
                <Table.Td>{formatInstant(r.lastAt)}</Table.Td>
              </Table.Tr>
            ))}
          </Section>
          <Section title="No use in 180 days" note="Formulary medicines with no dispense, ward dispense, operation theatre use or issue in the last 180 days." empty="Every formulary medicine was used in the last 180 days." rows={d.noUse180} head={["Medicine", "Last used"]}>
            {d.noUse180.map((r) => (
              <Table.Tr key={r.itemId}>
                <Item r={r} />
                <Table.Td>{r.lastUsedOn ? formatDay(r.lastUsedOn) : "Never"}</Table.Td>
              </Table.Tr>
            ))}
          </Section>
        </>
      )}
    </Stack>
  );
}

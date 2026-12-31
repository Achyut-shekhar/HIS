// The estimate (Admission 2): bed class and expected days; the server prices every line from the admission's price
// list. A new estimate supersedes the old one (none is changed). Print estimate prints the latest. Extra services
// are not asked for here yet (the admission desk has no catalogue search); the contract allows them.
import { useState } from "react";
import { Alert, Button, Card, Group, NumberInput, Select, Stack, Table, Text, Title } from "@mantine/core";
import { BED_CLASSES, BED_CLASS_LABELS, ESTIMATE_DAYS_MAX, ESTIMATE_DAYS_MIN } from "@his/shared/contracts/inpatient";
import { Money } from "../../../shared/Money.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { useAdmissionPost } from "../inpatient.queries.js";
import { EstimateSlip } from "../print/EstimateSlip.jsx";
import { admissionRefusalText } from "../words.js";

const CLASS_OPTIONS = BED_CLASSES.map((c) => ({ value: c, label: BED_CLASS_LABELS[c] }));

export function EstimateCard({ admission, mayEdit }) {
  const { estimate } = admission;
  const post = useAdmissionPost(admission.id);
  const attempt = useAttemptKey();
  const { printing, print } = usePrint();
  const [editing, setEditing] = useState(false);
  const [bedClass, setBedClass] = useState(estimate?.bedClass ?? admission.requestedWardType);
  const [days, setDays] = useState(estimate?.expectedDays ?? 3);
  const [problem, setProblem] = useState(null);

  function save() {
    if (!Number.isInteger(days) || days < ESTIMATE_DAYS_MIN || days > ESTIMATE_DAYS_MAX) {
      setProblem(`Enter the expected days, ${ESTIMATE_DAYS_MIN} to ${ESTIMATE_DAYS_MAX}`);
      return;
    }
    setProblem(null);
    post.mutate(
      { path: "estimates", body: { bedClass, expectedDays: days, extras: [] }, idempotencyKey: attempt.key() },
      {
        onSuccess: () => {
          attempt.renew();
          setEditing(false);
        },
      },
    );
  }

  return (
    <Card withBorder aria-label="Estimate">
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={3} size="h4">
            Estimate
          </Title>
          <Group gap="xs">
            {estimate && (
              <Button size="xs" variant="default" onClick={() => print("estimate")}>
                Print estimate
              </Button>
            )}
            {mayEdit && !editing && (
              <Button size="xs" onClick={() => setEditing(true)}>
                {estimate ? "New estimate" : "Make an estimate"}
              </Button>
            )}
          </Group>
        </Group>
        {!estimate && !editing && (
          <Text size="sm" c="dimmed">
            No estimate has been made yet.
          </Text>
        )}
        {editing && (
          <Stack gap="xs">
            <Group align="flex-start">
              <Select label="Bed class" data={CLASS_OPTIONS} allowDeselect={false} value={bedClass} onChange={(v) => { attempt.renew(); setBedClass(v); }} disabled={post.isPending} />
              <NumberInput
                label="Expected days"
                min={ESTIMATE_DAYS_MIN}
                max={ESTIMATE_DAYS_MAX}
                allowDecimal={false}
                allowNegative={false}
                value={days}
                error={problem}
                disabled={post.isPending}
                onChange={(v) => {
                  attempt.renew(); // a changed form is a new attempt
                  setDays(typeof v === "number" ? v : null);
                }}
              />
            </Group>
            {post.isError && (
              <Alert color="red" role="alert">
                {admissionRefusalText(post.error)}
              </Alert>
            )}
            <Group>
              <Button size="xs" loading={post.isPending} onClick={save}>
                Save estimate
              </Button>
              <Button size="xs" variant="subtle" color="gray" disabled={post.isPending} onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </Group>
          </Stack>
        )}
        {estimate && (
          <>
            <Text size="sm" c="dimmed">
              Estimate {estimate.versionNo}, {BED_CLASS_LABELS[estimate.bedClass]}, {estimate.expectedDays} days, on {estimate.priceListName}, made {formatInstant(estimate.createdAt)} by{" "}
              {estimate.createdBy.fullName}. A new estimate replaces this one.
            </Text>
            <Table aria-label="Estimate lines">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Service</Table.Th>
                  <Table.Th ta="right">Quantity</Table.Th>
                  <Table.Th ta="right">Price</Table.Th>
                  <Table.Th ta="right">Amount</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {estimate.lines.map((l) => (
                  <Table.Tr key={l.serviceId}>
                    <Table.Td>{l.serviceName}</Table.Td>
                    <Table.Td ta="right">{l.quantity}</Table.Td>
                    <Table.Td ta="right">{l.priced ? <Money paise={l.unitPricePaise} /> : "Price not set"}</Table.Td>
                    <Table.Td ta="right">{l.priced ? <Money paise={l.lineTotalPaise} /> : "-"}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
              <Table.Tfoot>
                <Table.Tr>
                  <Table.Th colSpan={3} ta="right">
                    Total (priced lines only)
                  </Table.Th>
                  <Table.Th ta="right">
                    <Money paise={estimate.totalPaise} />
                  </Table.Th>
                </Table.Tr>
              </Table.Tfoot>
            </Table>
          </>
        )}
      </Stack>
      {printing === "estimate" && estimate && (
        <PrintRoot>
          <EstimateSlip admission={admission} estimate={estimate} />
        </PrintRoot>
      )}
    </Card>
  );
}

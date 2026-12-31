// Claim upload days (/billing/insurance/payer-rules; E5, BI14): for each insurer, TPA and scheme, the days after the gate pass within which the claim
// must be submitted (a claim not submitted by then is flagged Upload overdue). Every change is a new history row. The billing head sets it; anyone with
// insurance read sees it. A payer with no row uses the default.
import { useState } from "react";
import { Alert, Badge, Button, Center, Group, Loader, Modal, NumberInput, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { CLAIM_UPLOAD_DAYS_MAX, CLAIM_UPLOAD_DAYS_MIN } from "@his/shared/insurance-rules";
import { payerRuleRequest } from "@his/shared/contracts/insurance";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { usePayerRules, useSetPayerRule } from "./insurance.queries.js";
import { insuranceWords } from "./words.js";

function SetDialog({ rule, onClose }) {
  const set = useSetPayerRule();
  const [days, setDays] = useState(rule.claimUploadDays);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  function submit(e) {
    e.preventDefault();
    if (set.isPending) return;
    const parsed = payerRuleRequest.safeParse({ claimUploadDays: typeof days === "number" ? days : Number.NaN, note: note.trim() === "" ? null : note.trim() });
    if (!parsed.success) return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message]).reverse()));
    setErrors({});
    set.mutate({ priceListId: rule.priceListId, body: parsed.data }, { onSuccess: onClose });
  }
  return (
    <Modal opened centered onClose={() => !set.isPending && onClose()} title={<Title order={4} component="span">{`Claim upload days: ${rule.payerName}`}</Title>}>
      <form noValidate onSubmit={submit}>
        <Stack>
          <NumberInput
            label="Days after the gate pass"
            description={`From ${CLAIM_UPLOAD_DAYS_MIN} to ${CLAIM_UPLOAD_DAYS_MAX}`}
            min={CLAIM_UPLOAD_DAYS_MIN}
            max={CLAIM_UPLOAD_DAYS_MAX}
            allowDecimal={false}
            allowNegative={false}
            value={days}
            onChange={setDays}
            error={errors.claimUploadDays}
            data-autofocus
          />
          <TextInput label="Note (optional)" value={note} onChange={(e) => setNote(e.currentTarget.value)} error={errors.note} maxLength={300} />
          {set.error && (
            <Alert color="red" role="alert">
              {insuranceWords(set.error)}
            </Alert>
          )}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={set.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={set.isPending}>
              Save
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

export function PayerRulesPage() {
  const query = usePayerRules();
  const [editing, setEditing] = useState(null);
  const data = query.data;
  return (
    <Stack maw={1100}>
      <PageHeader title="Claim upload days">
        <Text size="sm" c="dimmed">
          Days after the gate pass within which a claim must be submitted to each payer.{data ? ` A payer with no setting uses ${data.defaultUploadDays} days.` : ""}
        </Text>
      </PageHeader>
      {query.error && !data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{insuranceWords(query.error)}</Text>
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
      {data && data.rules.length === 0 && (
        <Text c="dimmed" role="status">
          No payer of type insurer, TPA or scheme is set up.
        </Text>
      )}
      {data && data.rules.length > 0 && (
        <Table striped aria-label="Claim upload days">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Payer</Table.Th>
              <Table.Th ta="right">Days</Table.Th>
              <Table.Th>Set</Table.Th>
              <Table.Th>History</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.rules.map((r) => (
              <Table.Tr key={r.priceListId}>
                <Table.Td>{r.payerName}</Table.Td>
                <Table.Td ta="right">
                  {r.claimUploadDays}{" "}
                  {r.isDefault && (
                    <Badge size="xs" variant="light" color="gray">
                      Default
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>{r.setBy ? `${formatInstant(r.effectiveFrom)} by ${r.setBy.fullName}` : "Not set"}</Table.Td>
                <Table.Td>
                  {r.history.length === 0 ? (
                    "-"
                  ) : (
                    <Stack gap={2}>
                      {r.history.map((h, i) => (
                        <Text size="xs" key={i}>
                          {h.claimUploadDays} days, {formatInstant(h.setAt)} by {h.setBy.fullName}
                          {h.note ? `: ${h.note}` : ""}
                        </Text>
                      ))}
                    </Stack>
                  )}
                </Table.Td>
                <Table.Td>
                  {data.youCan.set && (
                    <Button size="xs" variant="default" onClick={() => setEditing(r)} aria-label={`Change the upload days of ${r.payerName}`}>
                      Change
                    </Button>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {editing && <SetDialog rule={editing} onClose={() => setEditing(null)} />}
    </Stack>
  );
}

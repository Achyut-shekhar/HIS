// "Create purchase order" from Below reorder level (main store): choose a vendor; the selected items that the vendor has a current rate contract for become
// order lines, with packs = the suggestion in whole packs of the contract's pack size, rounded up (you may change them). An item with no current contract
// with that vendor is left out and said so. No price is typed or sent: the server prices the lines. One Idempotency-Key per attempt.
import { useRef, useState } from "react";
import { Alert, Button, Group, Modal, Select, Stack, Table, Text, TextInput } from "@mantine/core";
import { useNavigate } from "react-router";
import { addDays, hospitalDate } from "@his/shared/dates";
import { packsToCover } from "@his/shared/stores-rules";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { buildOrder, newOrderLine } from "../purchase-orders/order-form.js";
import { useRaisePurchaseOrder, useStoreVendors } from "../purchase-orders/purchase-orders.queries.js";
import { storesRefusalText } from "../words.js";
import { useVendorContracts } from "./reorder.queries.js";

export function CreateOrderDialog({ rows, canReadContracts, onClose }) {
  const navigate = useNavigate();
  const vendors = useStoreVendors("");
  const raise = useRaisePurchaseOrder();
  const keyRef = useRef(newAttemptKey());
  const [vendorId, setVendorId] = useState(null);
  const [expectedDate, setExpectedDate] = useState(addDays(hospitalDate(), 7));
  const [packsTyped, setPacksTyped] = useState({}); // itemId -> text the user typed instead of the suggestion
  const [errors, setErrors] = useState({});
  const contracts = useVendorContracts(vendorId, { enabled: canReadContracts && Boolean(vendorId) });
  const byItem = new Map((contracts.data?.contracts ?? []).map((c) => [c.item.id, c]));
  const priced = vendorId && contracts.isSuccess;
  const suggestedPacks = (row) => Math.max(1, packsToCover(row.suggestedUnits, byItem.get(row.itemId)?.packSize ?? 1));
  const packsOf = (row) => packsTyped[row.itemId] ?? String(suggestedPacks(row));
  const included = priced ? rows.filter((r) => byItem.has(r.itemId)) : [];
  const left = priced ? rows.filter((r) => !byItem.has(r.itemId)) : [];
  const pending = raise.isPending;
  const err = raise.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);

  function touched() {
    keyRef.current = newAttemptKey();
    raise.reset();
  }
  function send(body) {
    raise.mutate({ body, idempotencyKey: keyRef.current }, { onSuccess: (answer) => navigate(`/stores/purchase-orders/${answer.order.id}`) });
  }
  function submit(e) {
    e.preventDefault();
    if (pending) return;
    const lines = included.map((r) => ({ ...newOrderLine({ id: r.itemId, name: r.itemName, code: r.itemCode }), packs: packsOf(r) }));
    const built = buildOrder({ vendorId, expectedDate, note: "", lines, today: hospitalDate() });
    if (built.errors) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    send(built.body);
  }
  return (
    <Modal opened onClose={onClose} title="Create purchase order" size="lg">
      <form noValidate onSubmit={submit}>
        <Stack>
          <Text size="sm" c="dimmed">
            {rows.length} selected {rows.length === 1 ? "item" : "items"}. Choose the vendor: only items it has a current rate contract for go on the order.
          </Text>
          <Group align="flex-start">
            <Select
              label="Vendor"
              name="vendor"
              withAsterisk
              w={280}
              data={(vendors.data?.vendors ?? []).map((v) => ({ value: v.id, label: v.name }))}
              value={vendorId}
              error={errors.vendorId}
              disabled={pending}
              onChange={(v) => {
                setVendorId(v);
                setErrors({});
                touched();
              }}
            />
            <TextInput
              type="date"
              label="Expected delivery date"
              name="expectedDate"
              withAsterisk
              w={190}
              value={expectedDate}
              error={errors.expectedDate}
              disabled={pending}
              onChange={(e) => {
                setExpectedDate(e.currentTarget.value);
                setErrors({});
                touched();
              }}
            />
          </Group>
          {!canReadContracts && (
            <Alert color="gray" role="note">
              You cannot read rate contracts, so the packs cannot be worked out here. Raise the order from Purchase orders instead.
            </Alert>
          )}
          {contracts.isError && (
            <Alert color="red" role="alert">
              {describeError(contracts.error).message}
            </Alert>
          )}
          {priced && included.length === 0 && (
            <Alert color="orange" role="status">
              This vendor has no current rate contract for any selected item.
            </Alert>
          )}
          {included.length > 0 && (
            <Table aria-label="Lines of the new order">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Item</Table.Th>
                  <Table.Th ta="right">Suggested units</Table.Th>
                  <Table.Th ta="right">Units a pack</Table.Th>
                  <Table.Th ta="right">Rate a pack</Table.Th>
                  <Table.Th>Packs</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {included.map((r) => {
                  const c = byItem.get(r.itemId);
                  return (
                    <Table.Tr key={r.itemId}>
                      <Table.Td>{r.itemName}</Table.Td>
                      <Table.Td ta="right">{r.suggestedUnits}</Table.Td>
                      <Table.Td ta="right">{c.packSize}</Table.Td>
                      <Table.Td ta="right">
                        <Money paise={c.ratePackPaise} />
                      </Table.Td>
                      <Table.Td>
                        <TextInput
                          aria-label={`Packs of ${r.itemName}`}
                          name={`packs-${r.itemId}`}
                          inputMode="numeric"
                          autoComplete="off"
                          maxLength={6}
                          w={90}
                          value={packsOf(r)}
                          disabled={pending}
                          onChange={(e) => {
                            const typed = e.currentTarget.value;
                            setPacksTyped((p) => ({ ...p, [r.itemId]: typed }));
                            touched();
                          }}
                        />
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          )}
          {left.length > 0 && (
            <Alert color="gray" role="note" title="Left out: no current contract with this vendor">
              {left.map((r) => r.itemName).join(", ")}
            </Alert>
          )}
          {Object.keys(errors).some((k) => !["vendorId", "expectedDate"].includes(k)) && (
            <Text size="sm" c="red.9" role="alert">
              Check the packs: whole packs from 1.
            </Text>
          )}
          {uncertain && (
            <Alert color="orange" title="Not sure this was saved" role="alert">
              <Stack gap="xs">
                <Text size="sm">The answer did not arrive. Retry will not raise the order twice.</Text>
                <Group>
                  <Button size="xs" onClick={() => raise.variables && send(raise.variables.body)}>
                    Retry
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}
          {err && !uncertain && (
            <Alert color="red" role="alert">
              {storesRefusalText(err)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={pending}>
              Back
            </Button>
            <Button type="submit" loading={pending} disabled={included.length === 0}>
              Raise the order
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

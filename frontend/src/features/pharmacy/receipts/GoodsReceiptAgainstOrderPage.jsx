// Goods receipt, Against an order (/pharmacy/goods-receipts/against-order[/:orderId]): the store keeper picks an approved or part-received order, enters the
// vendor's invoice number and date, and per order line the batches that arrived: batch, expiry, the MRP printed on the pack, and whole packs accepted,
// damaged and excess. Pack size and cost come from the order: nothing is priced here. Only accepted packs go into the main store; damaged and excess packs
// are recorded, never stocked; a batch with under 90 days to expiry is rejected (said beforehand). What is still due shows per line.
// One Idempotency-Key per attempt; it changes when the form changes. Retry after "Not sure this was saved" sends the same key.
// Receipts without an order (the OPD pharmacy and the OT store) stay on Goods receipt; the lists below show both kinds.
import { useRef, useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Group, Loader, SegmentedControl, Select, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { Link, useParams } from "react-router";
import { hospitalDate } from "@his/shared/dates";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { ReceiptsList } from "../../stores/purchase-orders/ReceiptsList.jsx";
import { STORES_PERMISSIONS } from "../../stores/permissions.js";
import { orderStatusWords, storesRefusalText } from "../../stores/words.js";
import { useDirectReceipts, usePurchaseOrder, usePurchaseOrders, useReceiveAgainstOrder } from "../../stores/purchase-orders/purchase-orders.queries.js";
import { ReceiptModeSwitch } from "./ReceiptModeSwitch.jsx";
import { buildOrderReceipt, lineSummary, MAX_BATCHES_PER_LINE, newBatch, TEXT_MAX, willBeRejected } from "./order-receipt-form.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function OrderPicker({ value, onChange, disabled }) {
  const approved = usePurchaseOrders({ status: "APPROVED" });
  const partly = usePurchaseOrders({ status: "PARTLY_RECEIVED" });
  const orders = [...(approved.data?.pages.flatMap((p) => p.orders) ?? []), ...(partly.data?.pages.flatMap((p) => p.orders) ?? [])];
  const more = approved.hasNextPage || partly.hasNextPage;
  const failed = (approved.isError && !approved.data) || (partly.isError && !partly.data);
  return (
    <Stack gap={4}>
      <Select
        label="Purchase order"
        name="order"
        withAsterisk
        placeholder={approved.isPending || partly.isPending ? "Loading orders" : "Choose the order"}
        w={420}
        searchable
        data={orders.map((o) => ({ value: o.id, label: `${o.number}, ${o.vendor.name} (${orderStatusWords(o.status)})` }))}
        value={value}
        disabled={disabled}
        nothingFoundMessage="No approved order is waiting for goods"
        onChange={onChange}
      />
      {failed && (
        <Alert color="red" role="alert">
          {describeError(approved.error ?? partly.error).message}
        </Alert>
      )}
      {more && (
        <Group>
          <Button
            size="xs"
            variant="subtle"
            onClick={() => {
              if (approved.hasNextPage) approved.fetchNextPage();
              if (partly.hasNextPage) partly.fetchNextPage();
            }}
          >
            Show more orders
          </Button>
        </Group>
      )}
    </Stack>
  );
}

function BatchFields({ line, batch, errors = {}, disabled, onChange, onRemove, rejected }) {
  const title = line.item.name;
  const field = (name, label, props = {}) => (
    <TextInput
      label={label}
      aria-label={`${label} for ${title}, batch ${batch.index + 1}`}
      name={`${name}-${batch.key}`}
      autoComplete="off"
      spellCheck={false}
      value={batch[name]}
      error={errors[name]}
      disabled={disabled}
      onChange={(e) => onChange(batch.key, { [name]: e.currentTarget.value })}
      {...props}
    />
  );
  return (
    <Stack gap={4}>
      <Group align="flex-start" gap="sm" wrap="wrap">
        {field("batchNo", "Batch number", { w: 150, maxLength: TEXT_MAX })}
        {field("expiryDate", "Expiry date", { type: "date", w: 165 })}
        {field("mrp", "MRP per pack (rupees)", { w: 150, inputMode: "decimal" })}
        {field("packs", "Packs accepted", { w: 110, inputMode: "numeric", maxLength: 6 })}
        {field("damagedPacks", "Damaged packs", { w: 110, inputMode: "numeric", maxLength: 6 })}
        {field("excessPacks", "Excess packs", { w: 110, inputMode: "numeric", maxLength: 6 })}
        <Button mt={24} size="xs" variant="subtle" color="red" leftSection={<IconTrash size={14} aria-hidden="true" />} disabled={disabled} aria-label={`Remove batch ${batch.index + 1} of ${title}`} onClick={() => onRemove(batch.key)}>
          Remove
        </Button>
      </Group>
      {rejected && (
        <Text size="xs" c="orange.9" role="status">
          Expires within 90 days: the packs of this batch will be rejected and not stocked.
        </Text>
      )}
    </Stack>
  );
}

function ReceiptLineCard({ line, rows, errors = {}, today, disabled, onChange, onAdd, onRemove }) {
  const sum = lineSummary(line, rows, today);
  return (
    <Card withBorder role="listitem" aria-label={`Order line: ${line.item.name}`} data-line={line.id}>
      <Stack gap="xs">
        <Group justify="space-between">
          <Text fw={600}>
            {line.item.name} ({line.item.code})
          </Text>
          <Group gap="xs">
            <Badge variant="light">Ordered {line.packs}</Badge>
            <Badge variant="light">Received before {line.acceptedPacks}</Badge>
            <Badge variant="light" color={line.duePacks > 0 ? "yellow" : "green"}>
              Due {line.duePacks}
            </Badge>
            <Badge variant="light" color="gray">
              {line.packSize} units a pack
            </Badge>
          </Group>
        </Group>
        {rows.map((b, index) => (
          <BatchFields key={b.key} line={line} batch={{ ...b, index }} errors={errors[b.key]} disabled={disabled} onChange={(key, patch) => onChange(line.id, key, patch)} onRemove={(key) => onRemove(line.id, key)} rejected={willBeRejected(b, today)} />
        ))}
        {errors.batches && (
          <Text size="sm" c="red.9" role="alert">
            {errors.batches}
          </Text>
        )}
        <Group justify="space-between">
          <Button size="xs" variant="light" disabled={disabled || rows.length >= MAX_BATCHES_PER_LINE} aria-label={`Add a batch of ${line.item.name}`} onClick={() => onAdd(line.id)}>
            Add a batch
          </Button>
          <Text size="xs" c={sum.over ? "red.9" : "dimmed"} aria-label={`Summary for ${line.item.name}`}>
            Accepted {sum.acceptedPacks}, damaged {sum.damagedPacks}, excess {sum.excessPacks}, rejected {sum.rejectedPacks}; still due {sum.stillDuePacks}
          </Text>
        </Group>
      </Stack>
    </Card>
  );
}

export function DirectReceiptsCard() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const query = useDirectReceipts({ from, to });
  const rows = query.data?.receipts ?? [];
  return (
    <Stack gap="sm">
      <Group align="flex-end">
        <TextInput type="date" label="From" name="from" w={170} value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput type="date" label="To" name="to" w={170} value={to} onChange={(e) => setTo(e.currentTarget.value)} />
      </Group>
      {query.isLoading && <Loader size="sm" />}
      {query.isError && !query.data && (
        <Alert color="red" role="alert">
          {describeError(query.error).message}
        </Alert>
      )}
      {query.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No receipt without an order in these dates.
        </Text>
      )}
      {rows.length > 0 && (
        <Table aria-label="Receipts without an order">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Received</Table.Th>
              <Table.Th>Store</Table.Th>
              <Table.Th>Vendor</Table.Th>
              <Table.Th>Invoice</Table.Th>
              <Table.Th ta="right">Lines</Table.Th>
              <Table.Th>By</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>{formatInstant(r.receivedAt)}</Table.Td>
                <Table.Td>{r.storeCode}</Table.Td>
                <Table.Td>{r.vendorName}</Table.Td>
                <Table.Td>
                  {r.invoiceNo} ({formatDay(r.invoiceDate)})
                </Table.Td>
                <Table.Td ta="right">{r.lineCount}</Table.Td>
                <Table.Td>{r.receivedBy?.fullName ?? "-"}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}

export function GoodsReceiptAgainstOrderPage() {
  const params = useParams();
  const { can } = useAuth();
  const [orderId, setOrderId] = useState(UUID.test(params.orderId ?? "") ? params.orderId : null);
  const orderQuery = usePurchaseOrder(orderId, { enabled: Boolean(orderId) });
  const order = orderQuery.data?.order;
  const receive = useReceiveAgainstOrder(orderId);
  const keyRef = useRef(newAttemptKey());
  const today = hospitalDate();
  const [invoiceNo, setInvoiceNo] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [rows, setRows] = useState({}); // order line id -> batch rows
  const [errors, setErrors] = useState({});
  const [saved, setSaved] = useState(null);
  const [listMode, setListMode] = useState("order");
  const pending = receive.isPending;
  const mayList = can(STORES_PERMISSIONS.purchaseRead, { hospitalWide: true });

  function touched() {
    keyRef.current = newAttemptKey(); // another body is another attempt
    receive.reset();
    setSaved(null);
  }
  const pick = (id) => {
    setOrderId(id);
    setRows({});
    setErrors({});
    touched();
  };
  const changeBatch = (lineId, key, patch) => {
    setRows((r) => ({ ...r, [lineId]: (r[lineId] ?? []).map((b) => (b.key === key ? { ...b, ...patch } : b)) }));
    setErrors((e) => ({ ...e, [lineId]: undefined, lines: undefined }));
    touched();
  };
  const addBatch = (lineId) => {
    setRows((r) => ({ ...r, [lineId]: [...(r[lineId] ?? []), newBatch()] }));
    touched();
  };
  const removeBatch = (lineId, key) => {
    setRows((r) => ({ ...r, [lineId]: (r[lineId] ?? []).filter((b) => b.key !== key) }));
    touched();
  };

  function send(body) {
    receive.mutate(
      { body, idempotencyKey: keyRef.current },
      {
        onSuccess: (answer) => {
          const rejected = answer.receipt.lines.reduce((n, l) => n + l.rejectedPacks, 0);
          const accepted = answer.receipt.lines.reduce((n, l) => n + l.acceptedPacks, 0);
          setSaved({ accepted, rejected, status: answer.order.status });
          setRows({});
          setInvoiceNo("");
          setInvoiceDate("");
          keyRef.current = newAttemptKey();
        },
      },
    );
  }
  function submit() {
    if (pending || !order) return;
    const built = buildOrderReceipt({ invoiceNo, invoiceDate, order, rows, today });
    if (built.errors) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    setSaved(null);
    send(built.body);
  }

  const err = receive.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const receivable = order && order.youCan.receive;
  return (
    <Stack maw={1100}>
      <PageHeader title="Goods receipt: against an order">
        <Text size="sm" c="dimmed">
          Receive the vendor's delivery against an approved purchase order, into the main store. Pack size and cost come from the order. Damaged and excess packs are recorded but not stocked; a batch expiring within 90 days is rejected.
        </Text>
      </PageHeader>
      <ReceiptModeSwitch mode="order" />
      {saved && (
        <Alert color="green" role="status" title="Goods receipt saved">
          {saved.accepted} packs are in the main store{saved.rejected > 0 ? `; ${saved.rejected} packs were rejected for short expiry and not stocked` : ""}. The order is now {orderStatusWords(saved.status).toLowerCase()}.
        </Alert>
      )}
      <OrderPicker value={orderId} onChange={pick} disabled={pending} />
      {orderId && orderQuery.isPending && !orderQuery.isError && <Loader size="sm" />}
      {orderQuery.isError && !order && (
        <Alert color="red" role="alert">
          {describeError(orderQuery.error).message}
        </Alert>
      )}
      {order && !receivable && (
        <Alert color="orange" role="status">
          This order cannot be received against now ({orderStatusWords(order.status).toLowerCase()}).
        </Alert>
      )}
      {order && receivable && (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Stack>
            <Text size="sm">
              Order {order.number}, {order.vendor.name}, expected {formatDay(order.expectedDate)}
              {order.overdue ? " (overdue)" : ""}.{" "}
              <Anchor component={Link} to={`/stores/purchase-orders/${order.id}`} size="sm">
                Open the order
              </Anchor>
            </Text>
            <Group align="flex-start" gap="md" wrap="wrap">
              <TextInput
                label="Invoice number"
                name="invoiceNo"
                withAsterisk
                autoComplete="off"
                spellCheck={false}
                maxLength={TEXT_MAX}
                w={220}
                value={invoiceNo}
                error={errors.invoiceNo}
                disabled={pending}
                onChange={(e) => {
                  setInvoiceNo(e.currentTarget.value);
                  setErrors((x) => ({ ...x, invoiceNo: undefined }));
                  touched();
                }}
              />
              <TextInput
                type="date"
                label="Invoice date"
                name="invoiceDate"
                withAsterisk
                w={190}
                value={invoiceDate}
                error={errors.invoiceDate}
                disabled={pending}
                onChange={(e) => {
                  setInvoiceDate(e.currentTarget.value);
                  setErrors((x) => ({ ...x, invoiceDate: undefined }));
                  touched();
                }}
              />
            </Group>
            {errors.lines && (
              <Text size="sm" c="red.9" role="alert">
                {errors.lines}
              </Text>
            )}
            <Stack gap="sm" role="list" aria-label="Order lines">
              {order.lines.map((line) => (
                <ReceiptLineCard key={line.id} line={line} rows={rows[line.id] ?? []} errors={errors[line.id]} today={today} disabled={pending} onChange={changeBatch} onAdd={addBatch} onRemove={removeBatch} />
              ))}
            </Stack>
            {uncertain && (
              <Alert color="orange" title="Not sure this was saved" role="alert">
                <Stack gap="xs">
                  <Text size="sm">The answer did not arrive. Retry will not receive the stock twice.</Text>
                  {describeError(err).reference && <Text size="xs">Reference for IT: {describeError(err).reference}</Text>}
                  <Group>
                    <Button size="xs" onClick={() => receive.variables && send(receive.variables.body)}>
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
            <Group>
              <Button type="submit" loading={pending} disabled={Object.values(rows).every((r) => r.length === 0)}>
                Save goods receipt
              </Button>
            </Group>
          </Stack>
        </form>
      )}
      {(orderId || mayList) && (
        <Card withBorder aria-label="Receipts">
          <Stack gap="sm">
            <Group justify="space-between">
              <Title order={3} size="h4">
                Receipts
              </Title>
              {orderId && mayList && (
                <SegmentedControl
                  aria-label="Which receipts"
                  value={listMode}
                  onChange={setListMode}
                  data={[
                    { value: "order", label: "Against this order" },
                    { value: "direct", label: "Without an order" },
                  ]}
                />
              )}
            </Group>
            {orderId && (listMode === "order" || !mayList) && <ReceiptsList orderId={orderId} title="Receipts of this order" />}
            {mayList && (!orderId || listMode === "direct") && <DirectReceiptsCard />}
          </Stack>
        </Card>
      )}
    </Stack>
  );
}

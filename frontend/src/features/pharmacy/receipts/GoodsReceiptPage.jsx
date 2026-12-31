// Goods receipt (/pharmacy/goods-receipts): stock in for the OPD pharmacy
// (POST /pharmacy/goods-receipts), and the recent receipts.
//
// - The vendor, the invoice number and date, then a line per drug and batch:
//   find the drug (the formulary search), add it, then batch, expiry, pack
//   size, quantity in units, and MRP and cost per pack in rupees.
// - A batch expiring within 90 days is refused by the server (422
//   too_close_to_expiry); receiving a batch again with another expiry, pack
//   size or MRP is refused too (409 batch_mismatch).
// - One Idempotency-Key per attempt; it changes when the form changes. Retry
//   after "Not sure this was saved" sends the same key.
import { useRef, useState } from "react";
import { Alert, Button, Card, Group, Loader, Select, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { drugTitle } from "../../opd/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { PHARMACY_PERMISSIONS } from "../permissions.js";
import { RECEIPT_STORE_CODES } from "@his/shared/contracts/pharmacy";
import { useCreateGoodsReceipt, useGoodsReceipts, useReceiptItemSearch, useVendors } from "../pharmacy.queries.js";
import { kindWords, isStockOnly } from "../masters/formulary-form.js";
import { goodsReceiptRefusalText } from "../words.js";
import { ReceiptModeSwitch } from "./ReceiptModeSwitch.jsx";
import { buildReceipt, MAX_LINES, newReceiptLine, TEXT_MAX } from "./receipt-form.js";

const OT_STORE_CODE = "OT";

// Where a receipt can put stock: the shared list of store codes, in words (the server serves nothing more to choose from).
const STORE_WORDS = Object.freeze({ OPD_PHARMACY: "OPD pharmacy", OT: "OT store" });
const STORE_OPTIONS = RECEIPT_STORE_CODES.map((code) => ({ value: code, label: STORE_WORDS[code] ?? code }));

function ItemSearch({ disabled, onAdd, full, anyKind, storeCode }) {
  const search = useReceiptItemSearch({ storeCode });
  const noun = anyKind ? "item" : "drug";
  const [words, setWords] = useState("");
  const found = search.data ?? [];
  const find = () => {
    if (words.trim().length > 0) search.mutate(words.trim());
  };
  return (
    <Card withBorder aria-label={`Find ${anyKind ? "an item" : "a drug"}`}>
      <Stack gap="xs">
        {/* Not a <form>: this card sits inside the receipt's own form, and a form inside a form is submitted by the browser itself (the page reloads and the receipt typed so far is lost). */}
        <Group align="flex-end">
          <TextInput
            label={`Find ${anyKind ? "an item" : "a drug"} to add`}
            name="item-search"
            autoComplete="off"
            spellCheck={false}
            w={320}
            value={words}
            disabled={disabled}
            onChange={(e) => setWords(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault(); // Enter searches; it does not save the receipt
                find();
              }
            }}
          />
          <Button type="button" variant="default" loading={search.isPending} disabled={disabled} onClick={find}>
            Search {noun}s
          </Button>
        </Group>
        {search.isError && (
          <Alert color="red" role="alert">
            {describeError(search.error).message}
          </Alert>
        )}
        {search.isSuccess && found.length === 0 && (
          <Text size="sm" c="dimmed" role="status">
            {anyKind ? "No item matches." : "No drug in the formulary matches."}
          </Text>
        )}
        {found.length > 0 && (
          <Stack gap={4} role="list" aria-label={anyKind ? "Items found" : "Drugs found"}>
            {found.map((item) => (
              <Group key={item.id} justify="space-between" role="listitem">
                <Text size="sm">
                  {drugTitle(item)}
                  {isStockOnly(item) ? ` (${kindWords(item.kind).toLowerCase()}${item.unitWord ? `, ${item.unitWord}` : ""})` : ""}
                </Text>
                <Button size="xs" variant="light" disabled={disabled || full} aria-label={`Add ${drugTitle(item)}`} onClick={() => onAdd(item)}>
                  Add
                </Button>
              </Group>
            ))}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

function LineFields({ line, errors = {}, disabled, onChange, onRemove }) {
  const title = drugTitle(line.item);
  const field = (name, label, props = {}) => (
    <TextInput
      label={label}
      aria-label={`${label} for ${title}`}
      name={`${name}-${line.key}`}
      autoComplete="off"
      spellCheck={false}
      value={line[name]}
      error={errors[name]}
      disabled={disabled}
      onChange={(e) => onChange(line.key, { [name]: e.currentTarget.value })}
      {...props}
    />
  );
  return (
    <Card withBorder role="listitem" aria-label={`Receipt line: ${title}`}>
      <Stack gap="xs">
        <Group justify="space-between">
          <Text fw={600}>{title}</Text>
          <Button size="xs" variant="subtle" color="red" leftSection={<IconTrash size={14} aria-hidden="true" />} disabled={disabled} onClick={() => onRemove(line.key)} aria-label={`Remove ${title}`}>
            Remove
          </Button>
        </Group>
        <Group align="flex-start" gap="sm" wrap="wrap">
          {field("batchNo", "Batch number", { w: 160, maxLength: TEXT_MAX })}
          {field("expiryDate", "Expiry date", { type: "date", w: 170 })}
          {field("packSize", "Pack size (units)", { w: 130, inputMode: "numeric", maxLength: 6 })}
          {field("quantity", "Quantity (units)", { w: 130, inputMode: "numeric", maxLength: 6 })}
          {field("mrp", "MRP per pack (rupees)", { w: 160, inputMode: "decimal" })}
          {field("cost", "Cost per pack (rupees)", { w: 160, inputMode: "decimal" })}
        </Group>
      </Stack>
    </Card>
  );
}

function RecentReceipts() {
  const q = useGoodsReceipts();
  const rows = q.data?.receipts ?? [];
  return (
    <Card withBorder aria-label="Recent goods receipts">
      <Stack gap="sm">
        <Title order={3} size="h4">
          Recent goods receipts
        </Title>
        {q.isLoading && <Loader size="sm" />}
        {q.isError && !q.data && (
          <Alert color="red" role="alert">
            {describeError(q.error).message}
          </Alert>
        )}
        {q.isSuccess && rows.length === 0 && (
          <Text size="sm" c="dimmed" role="status">
            No goods receipt yet.
          </Text>
        )}
        {rows.length > 0 && (
          <Table aria-label="Goods receipts">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Received</Table.Th>
                <Table.Th>Vendor</Table.Th>
                <Table.Th>Invoice</Table.Th>
                <Table.Th ta="right">Lines</Table.Th>
                <Table.Th ta="right">Cost</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td>{formatInstant(r.receivedAt)}</Table.Td>
                  <Table.Td>{r.vendor?.name}</Table.Td>
                  <Table.Td>
                    {r.invoiceNo} ({formatDay(r.invoiceDate)})
                  </Table.Td>
                  <Table.Td ta="right">{r.lineCount}</Table.Td>
                  <Table.Td ta="right">
                    <Money paise={r.totalCostPaise} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Card>
  );
}

export function GoodsReceiptPage() {
  const { can } = useAuth();
  const vendors = useVendors();
  // The store a receipt goes into: the one chosen, else the OPD pharmacy.
  const [storeCode, setStoreCode] = useState(RECEIPT_STORE_CODES[0]);
  const otStore = storeCode === OT_STORE_CODE;
  const create = useCreateGoodsReceipt();
  const keyRef = useRef(newAttemptKey());
  const [vendorId, setVendorId] = useState(null);
  const [invoiceNo, setInvoiceNo] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [lines, setLines] = useState([]);
  const [errors, setErrors] = useState({});
  const [saved, setSaved] = useState(false);
  const pending = create.isPending;

  function touched() {
    keyRef.current = newAttemptKey(); // another body is another attempt
    create.reset();
    setSaved(false);
  }
  const changeLine = (key, patch) => {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    setErrors((e) => ({ ...e, [key]: undefined }));
    touched();
  };

  function send(body) {
    create.mutate(
      { body, idempotencyKey: keyRef.current },
      {
        onSuccess: () => {
          setSaved(true);
          setLines([]);
          setInvoiceNo("");
          setInvoiceDate("");
          setVendorId(null);
          keyRef.current = newAttemptKey();
        },
      },
    );
  }

  function submit() {
    if (pending) return;
    const built = buildReceipt({ vendorId, invoiceNo, invoiceDate, lines, storeCode });
    if (built.errors) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    setSaved(false);
    send(built.body);
  }

  const err = create.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <Stack maw={1100}>
      <PageHeader title="Goods receipt">
        <Text size="sm" c="dimmed">
          Record stock coming in from a vendor, batch by batch. Choose the OT store to receive consumables and implants. A batch expiring within 90 days of today is refused.
        </Text>
      </PageHeader>
      <ReceiptModeSwitch mode="direct" />
      {saved && (
        <Alert color="green" role="status" title="Goods receipt saved">
          The stock is in. Check it on Stock.
        </Alert>
      )}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Group align="flex-start" gap="md" wrap="wrap">
            <Select
              label="Store"
              name="store"
              description="Where the stock goes in"
              allowDeselect={false}
              data={STORE_OPTIONS}
              value={storeCode}
              disabled={pending}
              w={220}
              onChange={(v) => {
                setStoreCode(v);
                touched();
              }}
            />
            <Select
              label="Vendor"
              name="vendor"
              withAsterisk
              data={(vendors.data?.vendors ?? []).map((v) => ({ value: v.id, label: v.name }))}
              value={vendorId}
              error={errors.vendorId}
              disabled={pending}
              w={280}
              onChange={(v) => {
                setVendorId(v);
                setErrors((e) => ({ ...e, vendorId: undefined }));
                touched();
              }}
            />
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
          {vendors.isError && (
            <Alert color="red" role="alert">
              {describeError(vendors.error).message}
            </Alert>
          )}
          <ItemSearch
            anyKind={otStore}
            storeCode={storeCode}
            disabled={pending}
            full={lines.length >= MAX_LINES}
            onAdd={(item) => {
              setLines((ls) => [...ls, newReceiptLine(item)]);
              setErrors((e) => ({ ...e, lines: undefined }));
              touched();
            }}
          />
          {errors.lines && (
            <Text size="sm" c="red.9" role="alert">
              {errors.lines}
            </Text>
          )}
          <Stack gap="sm" role="list" aria-label="Receipt lines">
            {lines.map((l) => (
              <LineFields
                key={l.key}
                line={l}
                errors={errors[l.key]}
                disabled={pending}
                onChange={changeLine}
                onRemove={(key) => {
                  setLines((ls) => ls.filter((x) => x.key !== key));
                  touched();
                }}
              />
            ))}
          </Stack>
          {uncertain && (
            <Alert color="orange" title="Not sure this was saved" role="alert">
              <Stack gap="xs">
                <Text size="sm">The answer did not arrive. Retry will not receive the stock twice.</Text>
                {describeError(err).reference && <Text size="xs">Reference for IT: {describeError(err).reference}</Text>}
                <Group>
                  <Button size="xs" onClick={() => create.variables && send(create.variables.body)}>
                    Retry
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}
          {err && !uncertain && (
            <Alert color="red" role="alert">
              {goodsReceiptRefusalText(err)}
            </Alert>
          )}
          <Group>
            <Button type="submit" loading={pending} disabled={lines.length === 0}>
              Save goods receipt
            </Button>
          </Group>
        </Stack>
      </form>
      {can(PHARMACY_PERMISSIONS.stockRead, { hospitalWide: true }) && <RecentReceipts />}
    </Stack>
  );
}


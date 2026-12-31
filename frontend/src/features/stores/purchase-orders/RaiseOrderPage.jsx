// Raise a purchase order (/stores/purchase-orders/new). The vendor, the expected delivery date, a note and the items with whole packs. There is no price
// to type: the server prices each line from the vendor's current rate contract (an item with no contract is refused and named), and the order goes to
// approval on the spot. One Idempotency-Key per attempt; it changes when the form changes. Retry after "Not sure this was saved" sends the same key.
import { useRef, useState } from "react";
import { Alert, Button, Card, Group, Select, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { useNavigate } from "react-router";
import { hospitalDate } from "@his/shared/dates";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { storesRefusalText } from "../words.js";
import { buildOrder, MAX_LINES, newOrderLine, NOTE_MAX, refusedItemIds } from "./order-form.js";
import { StoreItemSearch } from "./StoreItemSearch.jsx";
import { useRaisePurchaseOrder, useStoreVendors } from "./purchase-orders.queries.js";

export function RaiseOrderPage() {
  const navigate = useNavigate();
  const vendors = useStoreVendors("");
  const raise = useRaisePurchaseOrder();
  const keyRef = useRef(newAttemptKey());
  const [vendorId, setVendorId] = useState(null);
  const [expectedDate, setExpectedDate] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState([]);
  const [errors, setErrors] = useState({});
  const pending = raise.isPending;
  const err = raise.error;
  const refused = refusedItemIds(err);

  function touched() {
    keyRef.current = newAttemptKey(); // another body is another attempt
    raise.reset();
  }
  const changeLine = (key, packs) => {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, packs } : l)));
    setErrors((e) => ({ ...e, [key]: undefined }));
    touched();
  };

  function send(body) {
    raise.mutate(
      { body, idempotencyKey: keyRef.current },
      { onSuccess: (answer) => navigate(`/stores/purchase-orders/${answer.order.id}`) },
    );
  }
  function submit() {
    if (pending) return;
    const built = buildOrder({ vendorId, expectedDate, note, lines, today: hospitalDate() });
    if (built.errors) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    send(built.body);
  }

  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <Stack maw={1000}>
      <PageHeader title="Raise a purchase order" parents={[{ label: "Purchase orders", to: "/stores/purchase-orders" }]}>
        <Text size="sm" c="dimmed">
          Choose the vendor and the items and packs. Each line is priced from the vendor's current rate contract; you do not type a price. The order goes to approval when you save it.
        </Text>
      </PageHeader>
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
              label="Vendor"
              name="vendor"
              withAsterisk
              data={(vendors.data?.vendors ?? []).map((v) => ({ value: v.id, label: v.name }))}
              value={vendorId}
              error={errors.vendorId}
              disabled={pending}
              w={300}
              onChange={(v) => {
                setVendorId(v);
                setErrors((e) => ({ ...e, vendorId: undefined }));
                touched();
              }}
            />
            <TextInput
              type="date"
              label="Expected delivery date"
              name="expectedDate"
              withAsterisk
              w={210}
              value={expectedDate}
              error={errors.expectedDate}
              disabled={pending}
              onChange={(e) => {
                setExpectedDate(e.currentTarget.value);
                setErrors((x) => ({ ...x, expectedDate: undefined }));
                touched();
              }}
            />
          </Group>
          {vendors.isError && (
            <Alert color="red" role="alert">
              {describeError(vendors.error).message}
            </Alert>
          )}
          <Textarea
            label="Note"
            name="note"
            autosize
            minRows={1}
            maxLength={NOTE_MAX}
            value={note}
            error={errors.note}
            disabled={pending}
            onChange={(e) => {
              setNote(e.currentTarget.value);
              touched();
            }}
          />
          <StoreItemSearch
            disabled={pending}
            full={lines.length >= MAX_LINES}
            onAdd={(item) => {
              setLines((ls) => (ls.some((l) => l.item.id === item.id) ? ls : [...ls, newOrderLine(item)]));
              setErrors((e) => ({ ...e, lines: undefined }));
              touched();
            }}
          />
          {errors.lines && (
            <Text size="sm" c="red.9" role="alert">
              {errors.lines}
            </Text>
          )}
          <Stack gap="sm" role="list" aria-label="Order lines">
            {lines.map((l) => (
              <Card key={l.key} withBorder role="listitem" aria-label={`Order line: ${l.item.name}`}>
                <Group justify="space-between" align="flex-start">
                  <Stack gap={2}>
                    <Text fw={600}>
                      {l.item.name} ({l.item.code})
                    </Text>
                    {refused.has(l.item.id) && (
                      <Text size="sm" c="red.9" role="alert">
                        Refused: see the message below.
                      </Text>
                    )}
                  </Stack>
                  <Group align="flex-start">
                    <TextInput
                      label="Packs"
                      aria-label={`Packs of ${l.item.name}`}
                      name={`packs-${l.key}`}
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={6}
                      w={110}
                      value={l.packs}
                      error={errors[l.key]?.packs}
                      disabled={pending}
                      onChange={(e) => changeLine(l.key, e.currentTarget.value)}
                    />
                    <Button
                      mt={24}
                      size="xs"
                      variant="subtle"
                      color="red"
                      leftSection={<IconTrash size={14} aria-hidden="true" />}
                      aria-label={`Remove ${l.item.name}`}
                      disabled={pending}
                      onClick={() => {
                        setLines((ls) => ls.filter((x) => x.key !== l.key));
                        touched();
                      }}
                    >
                      Remove
                    </Button>
                  </Group>
                </Group>
              </Card>
            ))}
          </Stack>
          {uncertain && (
            <Alert color="orange" title="Not sure this was saved" role="alert">
              <Stack gap="xs">
                <Text size="sm">The answer did not arrive. Retry will not raise the order twice.</Text>
                {describeError(err).reference && <Text size="xs">Reference for IT: {describeError(err).reference}</Text>}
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
          <Group>
            <Button type="submit" loading={pending} disabled={lines.length === 0}>
              Raise the order
            </Button>
          </Group>
        </Stack>
      </form>
    </Stack>
  );
}

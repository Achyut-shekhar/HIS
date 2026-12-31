// "Propose a contract" on Rate contracts (slice 29, E3): choose the vendor and the item, how many units a pack holds, the rate of one pack in rupees (the
// landed cost, tax included), the first day and an optional last day, and an optional note. The rate is read into whole paise by the money helpers and the
// request is checked with the shared schema. Sent for approval: nothing changes until the materials manager or the medical superintendent approves.
// One Idempotency-Key per attempt; "Not sure this was saved" with Retry (same key, same body) when the answer did not arrive.
import { useState } from "react";
import { Alert, Button, Group, Modal, NumberInput, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import { proposeRateContractRequest } from "@his/shared/contracts/stores";
import { hospitalDate } from "@his/shared/dates";
import { RETRYABLE } from "@his/shared/problems";
import { readRupees } from "../../billing/cashier/cashier-money.js";
import { issuesByField } from "../../billing/packages/ProposalDialog.jsx";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { storesRefusalText } from "../words.js";
import { LookupPicker, itemOptions, vendorOptions } from "./LookupPicker.jsx";
import { useProposeRateContract, useStoreItemSearch, useStoreVendorSearch } from "./rate-contracts.queries.js";

export function ProposeContractDialog({ onClose, onSent }) {
  const mutation = useProposeRateContract();
  const attempt = useAttemptKey();
  const [vendor, setVendor] = useState(null);
  const [item, setItem] = useState(null);
  const [packSize, setPackSize] = useState("");
  const [rate, setRate] = useState("");
  const [validFrom, setValidFrom] = useState(() => hospitalDate());
  const [validTo, setValidTo] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});

  function send(body) {
    mutation.mutate({ body, idempotencyKey: attempt.keyFor(body) }, { onSuccess: (answer) => onSent(answer) });
  }
  function submit() {
    if (mutation.isPending) return;
    const own = {};
    const read = readRupees(rate);
    if (!read.ok) own.ratePackPaise = read.message ?? "Type the rate of one pack in rupees";
    const parsed = proposeRateContractRequest.safeParse({
      vendorId: vendor?.id,
      itemId: item?.id,
      packSize: packSize === "" ? undefined : Number(packSize),
      ratePackPaise: read.ok ? read.paise : undefined,
      validFrom,
      validTo: validTo === "" ? null : validTo,
      note: note.trim() === "" ? null : note.trim(),
    });
    if (!parsed.success) {
      const fields = issuesByField(parsed.error);
      setErrors({ ...fields, ...own, ...(fields.vendorId ? { vendorId: "Choose the vendor" } : {}), ...(fields.itemId ? { itemId: "Choose the item" } : {}) });
      return;
    }
    if (Object.keys(own).length > 0) return setErrors(own);
    setErrors({});
    send(parsed.data);
  }
  const err = mutation.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const pending = mutation.isPending;
  return (
    <Modal
      opened
      centered
      size="lg"
      onClose={() => !pending && onClose()}
      title={
        <Title order={4} component="span">
          Propose a rate contract
        </Title>
      }
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">The materials manager or the medical superintendent decides. Purchase orders take their price only from an approved contract.</Text>
          <LookupPicker label="Vendor" placeholder="Type part of the vendor's name" useSearch={useStoreVendorSearch} pick={vendorOptions} value={vendor} onChange={setVendor} error={errors.vendorId} disabled={pending} />
          <LookupPicker label="Item" placeholder="Type part of the item's name or code" useSearch={useStoreItemSearch} pick={itemOptions} value={item} onChange={setItem} error={errors.itemId} disabled={pending} />
          <NumberInput label="Units in a pack" description="Tablets, ampoules or pieces in one pack" withAsterisk min={1} allowDecimal={false} disabled={pending} value={packSize} error={errors.packSize} onChange={(v) => setPackSize(v === "" ? "" : String(v))} />
          <TextInput label="Rate of one pack (rupees)" description="The landed cost, tax included" withAsterisk inputMode="decimal" autoComplete="off" spellCheck={false} disabled={pending} value={rate} error={errors.ratePackPaise} onChange={(e) => setRate(e.currentTarget.value)} />
          <Group grow align="flex-start">
            <TextInput type="date" label="Valid from" withAsterisk disabled={pending} value={validFrom} error={errors.validFrom} onChange={(e) => setValidFrom(e.currentTarget.value)} />
            <TextInput type="date" label="Valid to" description="Leave empty for no end" disabled={pending} value={validTo} error={errors.validTo} onChange={(e) => setValidTo(e.currentTarget.value)} />
          </Group>
          <Textarea label="Note" autosize minRows={2} maxLength={300} disabled={pending} value={note} error={errors.note} onChange={(e) => setNote(e.currentTarget.value)} />
          {err &&
            (uncertain ? (
              <Alert color="orange" title="Not sure this was saved" role="alert">
                <Stack gap="xs">
                  <Text size="sm">The answer did not arrive. Retry will not do it twice.</Text>
                  <Group>
                    <Button size="xs" onClick={() => mutation.variables && send(mutation.variables.body)}>
                      Retry
                    </Button>
                  </Group>
                </Stack>
              </Alert>
            ) : (
              <Alert color="red" role="alert">
                {storesRefusalText(err)}
              </Alert>
            ))}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" loading={pending}>
              Send for approval
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

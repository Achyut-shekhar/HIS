// Propose change (Billing 1): a new package with its first version, a new version, a package price for a payer from a date, or
// deactivating a package. The billing executive proposes; the billing head decides in the Approvals inbox (kind billing.package_change).
// Old bills keep the version and price they were made with. Prices are typed in rupees and read into paise by the shared money helper.
// A proposal carries the package's row version it was based on: if another change to the package is approved first, approving this one
// is refused as stale. One Idempotency-Key per attempt.
import { useState } from "react";
import { NativeSelect, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { packageChangeRequest } from "@his/shared/contracts/packages";
import { PACKAGE_CHANGE_OP_LABELS, PACKAGE_DESCRIPTION_MAX, PACKAGE_NAME_MAX } from "@his/shared/package-rules";
import { readRupees } from "../cashier/cashier-money.js";
import { payerLabel } from "../words.js";
import { usePayers, useProposePackageChange } from "./packages.queries.js";
import { ProposalDialog } from "./ProposalDialog.jsx";
import { emptyVersion, VersionFields, versionFromState } from "./VersionFields.jsx";
import { packageChangeRefusalText } from "./words.js";

/** Zod issues as { reason, form }: the reason's own message, and every other message in one line each. */
function errorsOf(error, extra = []) {
  const reason = error?.issues.find((i) => i.path[0] === "reason")?.message;
  const others = (error?.issues ?? []).filter((i) => i.path[0] !== "reason").map((i) => i.message);
  const form = [...extra, ...others].join(". ");
  return { ...(reason ? { reason } : {}), ...(form ? { form } : {}) };
}

/** `ops`: the kinds of change offered; `pkg`: the package the change is to ({ id, version, ... }), null for a new package. */
export function ProposePackageChangeDialog({ ops, pkg = null, onClose, onSent }) {
  const propose = useProposePackageChange();
  const payers = usePayers({ enabled: ops.includes("PRICE_SET") });
  const [op, setOp] = useState(ops[0]);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [version, setVersion] = useState(emptyVersion);
  const [priceListId, setPriceListId] = useState("");
  const [price, setPrice] = useState("");
  const [validFrom, setValidFrom] = useState(emptyVersion().validFrom);
  const [validTo, setValidTo] = useState("");

  function build(reason) {
    const extra = [];
    let candidate;
    if (op === "PACKAGE_CREATE") {
      const v = versionFromState(version);
      extra.push(...v.problems);
      candidate = { op, code: code.trim(), name: name.trim(), description: description.trim() === "" ? null : description.trim(), version: v.version, reason };
    } else if (op === "VERSION_ADD") {
      const v = versionFromState(version);
      extra.push(...v.problems);
      candidate = { op, packageId: pkg.id, packageVersion: pkg.version, version: v.version, reason };
    } else if (op === "PRICE_SET") {
      const read = readRupees(price);
      if (!read.ok) extra.push(read.message ?? "Enter the package price in rupees");
      candidate = { op, packageId: pkg.id, packageVersion: pkg.version, priceListId, pricePaise: read.ok ? read.paise : 0, validFrom, validTo: validTo === "" ? null : validTo, reason };
    } else {
      candidate = { op, packageId: pkg.id, packageVersion: pkg.version, reason };
    }
    const parsed = packageChangeRequest.safeParse(candidate);
    if (!parsed.success || extra.length > 0) return { errors: errorsOf(parsed.success ? null : parsed.error, extra) };
    return { body: parsed.data };
  }

  return (
    <ProposalDialog
      title="Propose change"
      intro="The billing head decides. Nothing changes until it is approved, and bills already made keep the version and price they were made with."
      reasonLabel="Why is this change proposed?"
      mutation={propose}
      refusalText={packageChangeRefusalText}
      check={build}
      onClose={onClose}
      onSent={onSent}
    >
      {({ errors, pending }) => (
        <Stack gap="sm">
          {ops.length > 1 && (
            <NativeSelect label="Kind of change" data={ops.map((o) => ({ value: o, label: PACKAGE_CHANGE_OP_LABELS[o] }))} value={op} disabled={pending} onChange={(e) => setOp(e.currentTarget.value)} />
          )}
          {pkg && (
            <Text size="sm">
              Package: <b>{pkg.name}</b> ({pkg.code})
            </Text>
          )}
          {op === "PACKAGE_CREATE" && (
            <>
              <TextInput label="Package code" description="2 to 24 letters, digits, _ or -, starting with a letter" autoComplete="off" value={code} disabled={pending} withAsterisk onChange={(e) => setCode(e.currentTarget.value)} />
              <TextInput label="Package name" maxLength={PACKAGE_NAME_MAX} value={name} disabled={pending} withAsterisk onChange={(e) => setName(e.currentTarget.value)} />
              <Textarea label="Description (optional)" maxLength={PACKAGE_DESCRIPTION_MAX} autosize minRows={2} value={description} disabled={pending} onChange={(e) => setDescription(e.currentTarget.value)} />
            </>
          )}
          {(op === "PACKAGE_CREATE" || op === "VERSION_ADD") && <VersionFields value={version} onChange={setVersion} disabled={pending} />}
          {op === "PRICE_SET" && (
            <>
              <NativeSelect
                label="Payer"
                data={[{ value: "", label: payers.isPending ? "Reading the payers..." : "Choose the payer" }, ...(payers.data?.payers ?? []).map((p) => ({ value: p.id, label: p.payerType === "CASH" ? "Cash" : `${p.name} (${payerLabel(p.payerType)})` }))]}
                value={priceListId}
                disabled={pending}
                withAsterisk
                onChange={(e) => setPriceListId(e.currentTarget.value)}
              />
              <TextInput label="Package price in rupees" inputMode="decimal" autoComplete="off" value={price} disabled={pending} withAsterisk onChange={(e) => setPrice(e.currentTarget.value)} />
              <TextInput label="Valid from" type="date" value={validFrom} disabled={pending} withAsterisk onChange={(e) => setValidFrom(e.currentTarget.value)} />
              <TextInput label="Valid to (optional)" type="date" value={validTo} disabled={pending} onChange={(e) => setValidTo(e.currentTarget.value)} />
            </>
          )}
          {op === "PACKAGE_DEACTIVATE" && <Text size="sm">An inactive package cannot be attached to new admissions. Admissions it is already attached to keep it.</Text>}
          {errors.form && (
            <Text size="sm" c="red" role="alert">
              {errors.form}
            </Text>
          )}
        </Stack>
      )}
    </ProposalDialog>
  );
}

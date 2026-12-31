// The Payer field of the admission form (Admission 1, closes AD4.1): "As on the visit" (the default), Cash, or a panel from the active price
// lists (GET /billing/payers). A panel also needs the panel's reference number. Shown only to someone who may read the payer list; for
// anyone else the admission keeps the visit's payer, as before. The panel list is the server's: nothing is typed as a price.
import { NativeSelect, Stack, TextInput } from "@mantine/core";
import { visitPayer } from "@his/shared/contracts/opd";
import { MAX_REFERENCE_LENGTH } from "@his/shared/billing-limits";
import { useAuth } from "../../platform/auth/index.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { usePayers } from "../packages/packages.queries.js";
import { payerLabel } from "../words.js";

export const NO_PAYER_CHOSEN = Object.freeze({ priceListId: "", payerType: "", reference: "" });

/**
 * The `payer` of the start request for the chosen value: null (as on the visit) when nothing was chosen, { kind: "CASH" }, or
 * { kind: "PANEL", priceListId, reference }. Returns { payer } or { error } (a word for the reference box).
 */
export function payerFromChoice(choice) {
  if (!choice?.priceListId) return { payer: null };
  if (choice.payerType === "CASH") return { payer: { kind: "CASH" } };
  const parsed = visitPayer.safeParse({ kind: "PANEL", priceListId: choice.priceListId, reference: (choice.reference ?? "").trim() });
  return parsed.success ? { payer: parsed.data } : { error: parsed.error.issues[0]?.message ?? "Check the payer" };
}

export function PayerField({ value, onChange, disabled = false, error = null }) {
  const { can } = useAuth();
  const mayRead = can(BILLING_PERMISSIONS.payerRead, { hospitalWide: true });
  const payers = usePayers({ enabled: mayRead });
  if (!mayRead) return null;
  const list = payers.data?.payers ?? [];
  const chosen = list.find((p) => p.id === value.priceListId);
  const options = [
    { value: "", label: "As on the visit" },
    ...list.map((p) => ({ value: p.id, label: p.payerType === "CASH" ? "Cash" : `${p.name} (${payerLabel(p.payerType)})` })),
  ];
  return (
    <Stack gap="xs">
      <NativeSelect
        label="Payer"
        data={options}
        value={value.priceListId}
        disabled={disabled || payers.isPending}
        description={payers.isError ? "The payers could not be read. The visit's payer is used." : undefined}
        onChange={(e) => {
          const p = list.find((x) => x.id === e.currentTarget.value);
          onChange({ priceListId: p?.id ?? "", payerType: p?.payerType ?? "", reference: "" });
        }}
      />
      {chosen && chosen.payerType !== "CASH" && (
        <TextInput
          label="Panel reference number"
          description="The number the panel gave for this patient"
          name="panelReference"
          autoComplete="off"
          maxLength={MAX_REFERENCE_LENGTH}
          value={value.reference}
          error={error}
          disabled={disabled}
          withAsterisk
          onChange={(e) => onChange({ ...value, reference: e.currentTarget.value })}
        />
      )}
    </Stack>
  );
}
